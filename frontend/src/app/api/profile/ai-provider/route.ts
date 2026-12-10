import { type NextRequest, NextResponse } from "next/server";
import { google } from "googleapis";
import { createGoogleOAuthClient } from "@/lib/google";
import { attachGmailSessionToUser, getGmailSessionWithUser } from "@/lib/gmail-session";
import { deleteAiProvider, getAiProvider, saveAiProvider, upsertUser } from "@/lib/mailflow-db";
import { cleanApiKey, isAiProvider, type AiConnection, type AiSettings } from "@/lib/ai-provider";
import { aiModel, verifyApiKey } from "@/lib/llm";
import { takeAiAllowance } from "@/lib/ai-limit";

/**
 * /api/profile/ai-provider: the AI service the user connected in Settings.
 *   GET    -> { connection: { provider, keyHint, updatedAt } | null, model }   (null = MailFlow's built-in AI;
 *             model = the model ID the user's AI requests run on now)
 *   PUT    body: { provider: "anthropic" | "openai", apiKey: string } -> { connection }
 *          The key is checked with the provider first and stored encrypted; it is never sent back.
 *   DELETE -> { connection: null }
 */
async function currentUser(request: NextRequest, create: boolean) {
  const sessionId = request.cookies.get("gmail_session")?.value;
  const session = sessionId ? await getGmailSessionWithUser(sessionId) : undefined;
  if (!sessionId || !session) return undefined;
  let userId = session.userId;
  if (userId === null && create) {
    // A session that has not used a stored feature yet is not linked to a user row.
    const auth = createGoogleOAuthClient(); auth.setCredentials(session.tokens);
    const profile = await google.gmail({ version: "v1", auth }).users.getProfile({ userId: "me" });
    userId = await upsertUser(profile.data.emailAddress ?? "");
    await attachGmailSessionToUser(sessionId, userId);
  }
  return { userId };
}
const signedOut = () => NextResponse.json({ connected: false }, { status: 401 });
const failed = (action: string, error: unknown) => {
  console.error(`AI provider could not be ${action}`, error instanceof Error ? error.message : error);
  return NextResponse.json({ error: "ai_provider_failed" }, { status: 502 });
};
const noStore = { headers: { "Cache-Control": "no-store" } };

export async function GET(request: NextRequest) {
  try {
    const user = await currentUser(request, false);
    if (!user) return signedOut();
    const stored = user.userId === null ? null : await getAiProvider(user.userId);
    const connection: AiConnection = stored ? { provider: stored.provider, keyHint: stored.keyHint, updatedAt: stored.updatedAt } : null;
    const settings: AiSettings = { connection, model: aiModel(stored ? { provider: stored.provider, apiKey: stored.apiKey } : null) };
    return NextResponse.json(settings, noStore);
  } catch (error) { return failed("read", error); }
}

export async function PUT(request: NextRequest) {
  const body = await request.json().catch(() => null) as { provider?: unknown; apiKey?: unknown } | null;
  if (!isAiProvider(body?.provider)) return NextResponse.json({ error: "invalid_provider" }, { status: 400 });
  const provider = body.provider;
  const apiKey = cleanApiKey(provider, body.apiKey);
  if (!apiKey) return NextResponse.json({ error: "invalid_key_format" }, { status: 400 });
  try {
    const user = await currentUser(request, true);
    if (!user) return signedOut();
    // Few checks per user: enough to fix a typo, too few to test a list of stolen keys.
    if (!(await takeAiAllowance(user.userId, "verify")).allowed) return NextResponse.json({ error: "too_many_attempts" }, { status: 429 });
    const check = await verifyApiKey(provider, apiKey);
    if (check === "invalid") return NextResponse.json({ error: "key_rejected" }, { status: 400 });
    if (check === "unavailable") return NextResponse.json({ error: "provider_unavailable" }, { status: 503 });
    const updatedAt = await saveAiProvider(user.userId!, provider, apiKey);
    const settings: AiSettings = { connection: { provider, keyHint: apiKey.slice(-4), updatedAt }, model: aiModel({ provider, apiKey }) };
    return NextResponse.json(settings, noStore);
  } catch (error) { return failed("saved", error); }
}

export async function DELETE(request: NextRequest) {
  try {
    const user = await currentUser(request, false);
    if (!user) return signedOut();
    if (user.userId !== null) await deleteAiProvider(user.userId);
    const settings: AiSettings = { connection: null, model: aiModel(null) };
    return NextResponse.json(settings, noStore);
  } catch (error) { return failed("removed", error); }
}
