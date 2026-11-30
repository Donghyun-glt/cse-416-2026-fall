import { type NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { createHash } from "node:crypto";
import { createGoogleOAuthClient } from "@/lib/google";
import { attachGmailSessionToUser, getGmailSessionWithUser } from "@/lib/gmail-session";
import { parseGmailMessage } from "@/lib/gmail-message";
import { emailBodyToText } from "@/lib/reply-draft";
import { generateText, GeminiError, geminiModel } from "@/lib/gemini";
import { decideTodo, profileForPrompt } from "@/lib/summary-todo";
import { candidateKeys, type CalendarSuggestion } from "@/lib/calendar-suggestion";
import { ANALYSIS_VERSION, analysisPrompt, analysisSchema, validateMailAnalysis, type AnalysisContext } from "@/lib/mail-analysis";
import { createTodoItem, getCalendarEventStates, getMessageInsight, getTodoItem, getUserAbout, listSummaryAnswers, recordPriority, saveMessageInsight, upsertUser, type CalendarEventState, type TodoItem } from "@/lib/mailflow-db";

// A message is analysed once. The validated result (summary, suggested events, review
// notes) is stored per user + message and returned as-is afterwards, so its category
// and events never change on their own. The memory cache below only covers the short
// window before that first result is stored, and requests that race each other.
const cache = new Map<string, { raw: unknown; expires: number }>();
const pending = new Map<string, Promise<unknown>>();
async function analyze(source: string, context: AnalysisContext, key: string) {
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.raw;
  if (pending.has(key)) return pending.get(key)!;
  const work = (async () => {
    // 45 s in all; one attempt may use 25 s, so a request Gemini holds while overloaded still leaves time to retry.
    const response = await generateText(analysisPrompt(source, context), { temperature: 0, maxOutputTokens: 6500, responseJsonSchema: analysisSchema, signal: AbortSignal.timeout(45000), attemptTimeoutMs: 25000 });
    const raw: unknown = JSON.parse(response);
    validateMailAnalysis(raw, source, context); // Never cache malformed responses.
    if (cache.size >= 100) cache.delete(cache.keys().next().value!);
    cache.set(key, { raw, expires: Date.now() + 10 * 60_000 });
    return raw;
  })();
  pending.set(key, work);
  try { return await work; } finally { pending.delete(key); }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const sessionId = request.cookies.get("gmail_session")?.value;
  const session = sessionId ? await getGmailSessionWithUser(sessionId) : undefined;
  if (!session) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const { id } = await params;
  const options = await request.json().catch(() => ({})) as { timeZone?: unknown };
  let timeZone: string | undefined;
  if (typeof options.timeZone === "string" && options.timeZone.length < 100) {
    try { new Intl.DateTimeFormat("en", { timeZone: options.timeZone }); timeZone = options.timeZone; } catch { /* Reference dates fall back to UTC with a review warning. */ }
  }
  const storedResponse = async (userId: number) => {
    const stored = await getMessageInsight(userId, id) as { candidates?: CalendarSuggestion[] } | null;
    if (!stored) return null;
    const [eventStates, todo] = await Promise.all([getCalendarEventStates(userId, id, candidateKeys(stored.candidates ?? [])), getTodoItem(userId, id)]);
    return NextResponse.json({ analysis: stored, candidates: stored.candidates ?? [], eventStates, todo, stored: true, prioritySaved: false, version: ANALYSIS_VERSION }, { headers: { "Cache-Control": "no-store" } });
  };
  if (session.userId !== null) {
    try {
      const response = await storedResponse(session.userId);
      if (response) return response; // Already decided: no Gmail fetch, no LLM call, no priority change.
    } catch { console.error("Stored message insight could not be read"); } // Fall back to a live analysis.
  }
  try {
    const auth = createGoogleOAuthClient(); auth.setCredentials(session.tokens);
    const gmail = google.gmail({ version: "v1", auth });
    const original = (await gmail.users.messages.get({ userId: "me", id, format: "full" })).data;
    // Mail the user sent to others is not analysed; mail they sent to themselves is also in
    // their inbox (SENT and INBOX), and is analysed like any other received message.
    const labels = original.labelIds ?? [];
    const sentToOthers = labels.includes("SENT") && !labels.includes("INBOX");
    if (sentToOthers || labels.some((label) => ["SPAM", "TRASH", "DRAFT"].includes(label))) return NextResponse.json({ candidates: [], note: "This message is not eligible for automatic content analysis." });
    let superseded = false;
    if (original.threadId) {
      const thread = (await gmail.users.threads.get({ userId: "me", id: original.threadId, format: "metadata", metadataHeaders: ["Date"] })).data;
      const latest = thread.messages?.filter((message) => !message.labelIds?.includes("DRAFT")).sort((a, b) => Number(a.internalDate ?? 0) - Number(b.internalDate ?? 0)).at(-1);
      superseded = Boolean(latest && latest.id !== id);
    }
    const mail = parseGmailMessage(original);
    // Preserve tables, preparation sections, and forwarded context. The model
    // must distinguish the latest instructions from quoted historical material.
    const body = emailBodyToText(mail.html);
    const fullSource = `${mail.subject}\n\n${body}`;
    const source = fullSource.slice(0, 40000);
    const profile = (await gmail.users.getProfile({ userId: "me" })).data;
    const recipient = profile.emailAddress ?? "";
    const sentAt = Number.isFinite(Date.parse(mail.date)) ? mail.date : new Date(Number(original.internalDate)).toISOString();
    // The user's own Settings entries, read-only here: analysis may use them but never writes them.
    const about = session.userId === null ? null : await getUserAbout(session.userId).catch(() => null);
    const recipientProfile = profileForPrompt(about);
    // What they answered before when Summary asked "Is this for you?" (also read-only here).
    const answers = session.userId === null ? [] : await listSummaryAnswers(session.userId).catch(() => []);
    const context: AnalysisContext = { recipientProfile, ...(answers.length > 0 ? { recipientAnswers: answers } : {}), sentAt, now: new Date().toISOString(), recipient, from: mail.from, to: mail.to, cc: mail.cc, timeZone, superseded, truncated: fullSource.length > source.length, automated: Boolean(mail.unsubscribeUrl) || /no-?reply|notification/i.test(mail.from) };
    const key = createHash("sha256").update(JSON.stringify([ANALYSIS_VERSION, geminiModel(), recipient, id, source, sentAt, timeZone, superseded, recipientProfile, answers])).digest("hex");
    const raw = await analyze(source, context, key);
    const analysis = validateMailAnalysis(raw, source, context);
    // Classification failure/storage failure must not turn into a false "no event".
    // An automatic result can never overwrite a manual priority, including races.
    let priority = analysis.priority;
    let prioritySaved = false;
    const eventStates: Record<string, CalendarEventState> = {};
    let todo: TodoItem | null = null;
    try {
      const userId = session.userId ?? await upsertUser(recipient);
      if (session.userId === null && sessionId) await attachGmailSessionToUser(sessionId, userId);
      // Key points quote the email at length and are not shown anywhere, so they are not kept.
      const first = await saveMessageInsight({ userId, gmailMessageId: id, version: ANALYSIS_VERSION, analysis: { ...analysis, keyPoints: [] } })
        .catch(() => { console.error("Message insight could not be stored"); return true; });
      if (!first) {
        // Another request decided this message a moment ago; its result is the one that stands.
        const response = await storedResponse(userId);
        if (response) return response;
      }
      // Summary tab: a separate decision from the priority recorded below. Neither reads the other.
      if (!superseded) {
        try {
          const decision = decideTodo((raw as { todo?: unknown }).todo, { source, sentAt, now: new Date(context.now), timeZone, automated: context.automated, about, answers, events: analysis.candidates });
          if (decision) await createTodoItem({ userId, gmailMessageId: id, ...decision });
          todo = await getTodoItem(userId, id);
        } catch { console.error("Summary to-do could not be stored"); }
      }
      const storedReason = analysis.priority === "urgent" ? "Full-body analysis found a personal action with a near-term date or active blocker"
        : analysis.importance === "high" ? "Full-body analysis found a consequential personal action or important information"
        : analysis.importance === "low" ? "Full-body analysis found optional or unrelated content without a personal obligation"
        : "Full-body analysis found informational content or insufficient evidence for urgency";
      priority = await recordPriority({ userId, gmailMessageId: id, priority: analysis.priority, source: "automatic", reason: storedReason, signals: analysis.signals }) ?? analysis.priority;
      prioritySaved = true;
    } catch { console.error("Content analysis priority could not be saved"); }
    return NextResponse.json({ analysis, candidates: analysis.candidates, eventStates, todo, priority, prioritySaved, version: ANALYSIS_VERSION }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof GeminiError) {
      // Gemini's own message (never email content) says why, e.g. "The model is overloaded".
      console.error("Gemini email analysis failed", error.code, error.status, error.message);
      // Retry-After tells the browser this is worth asking again (it waits that many
      // seconds); a missing key or a rejected request is not.
      if (error.code === "rate_limited") return NextResponse.json({ error: error.code }, { status: 429, headers: { "Retry-After": "15" } });
      if (error.retryable) return NextResponse.json({ error: error.code }, { status: 503, headers: { "Retry-After": "5" } });
      return NextResponse.json({ error: error.code }, { status: error.code === "not_configured" ? 503 : 502 });
    }
    // The error's kind and message only (never email content), so the cause shows in the log.
    console.error("Email content analysis failed", error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    return NextResponse.json({ error: "analysis_failed" }, { status: 502 });
  }
}
