// A pretend MailFlow server for the /demo page. While the demo is open, the browser's
// fetch answers every request to /api/* from the in-memory sample mailbox below, so the
// real app's components run unchanged with sample data. Nothing reaches Gmail, Google
// Calendar, the AI provider or the database; a reload starts the demo over.
import { classifyPriorityWithReason, type Priority } from "@/lib/mail-priority";
import { EMPTY_ABOUT, parseUserAbout, type UserAbout } from "@/lib/user-about";
import { summarySection, deviceDay } from "@/lib/summary-sections";
import { AI_PROVIDER_INFO, cleanApiKey, isAiProvider, keyHint, type AiConnection } from "@/lib/ai-provider";
import type { Mail, MailTodo, SavedDraft } from "../mail-detail";
import type { ComposeDraft } from "../compose-window";
import { DEMO_USER, ME, buildMailbox, calendarSeed, type DemoAnalysis, type DemoMessage } from "./demo-data";

type Todo = Omit<MailTodo, "status"> & { status: MailTodo["status"]; audience?: string };
type EventState = { status: "pending" | "saved" | "dismissed"; details: Record<string, unknown> };
type FileRef = { filename: string; mimeType: string; size: number; downloadUrl: string };
type ReplyDraft = { draftId: string; sourceId: string; messageId: string; action: SavedDraft["action"]; to: string; cc: string; bcc: string; html: string; text: string; attachments: FileRef[] };
type CalendarEvent = ReturnType<typeof calendarSeed>[number];
type Answer = { id: string; answer: "yes" | "no"; about: "audience" | "kind"; text: string };

// ---------------------------------------------------------------- state

type State = {
  messages: Map<string, DemoMessage>;
  archived: Set<string>;
  manualPriority: Map<string, Priority>;
  analysed: Set<string>;
  todos: Map<string, Todo>;
  eventStates: Map<string, Record<string, EventState>>;
  replyStates: Map<string, unknown>;
  replyDrafts: Map<string, ReplyDraft>;
  composeDrafts: Map<string, ComposeDraft & { messageId: string }>;
  events: CalendarEvent[];
  about: UserAbout;
  answers: Answer[];
  aiConnection: AiConnection;
  nextId: number;
};

function createState(): State {
  const messages = new Map(buildMailbox().map((message) => [message.id, message]));
  const state: State = {
    messages, archived: new Set(), manualPriority: new Map(), analysed: new Set(), todos: new Map(), eventStates: new Map(),
    replyStates: new Map(), replyDrafts: new Map(), composeDrafts: new Map(), events: calendarSeed(), about: { ...EMPTY_ABOUT }, answers: [], aiConnection: null, nextId: 1,
  };
  // The sample mailbox starts with one unfinished new message in Drafts.
  const budget = messages.get("demo-draft-budget");
  if (budget) state.composeDrafts.set("draft-budget", { draftId: "draft-budget", messageId: budget.id, to: budget.to, cc: "", bcc: "", subject: budget.subject, html: textToHtml(budget.text), attachments: [] });
  return state;
}

let state: State | null = null;
const store = () => (state ??= createState());
const newId = (prefix: string) => `${prefix}-${store().nextId++}`;

// ---------------------------------------------------------------- helpers

const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char] ?? char));
function textToHtml(text: string) {
  return text.split(/\n{2,}/).map((block) => `<div>${escapeHtml(block).replace(/\n/g, "<br>")}</div>`).join("<div><br></div>");
}
function messageHtml(text: string) {
  return `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#202124">${escapeHtml(text).replace(/\n/g, "<br>")}</body></html>`;
}
const htmlToText = (html: string) => html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(div|p|li)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\n{3,}/g, "\n\n").trim();
/** How a reply greets someone: the first name, or the whole name after a title ("Professor Kim"). */
function firstName(from: string) {
  const name = (from.match(/^\s*"?([^"<]*?)"?\s*</)?.[1] ?? from).trim();
  const [first] = name.split(/\s+/);
  return /^(?:professor|prof\.?|dr\.?)$/i.test(first ?? "") ? name : first || "there";
}
/** A greeting name for a typed recipient: the display name, else "Jordan" from jordan.park@… */
function recipientName(value: string) {
  if (/</.test(value)) return firstName(value);
  const local = addressOf(value).split("@")[0] ?? "";
  const first = local.split(/[._+-]/)[0] ?? "";
  return first ? first[0].toUpperCase() + first.slice(1) : "";
}
const addressOf = (value: string) => (value.match(/<([^>]+)>/)?.[1] ?? value).trim().toLowerCase();
const snippetOf = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 180);

function keywordPriority(message: DemoMessage): Priority {
  return classifyPriorityWithReason({ payload: { headers: [{ name: "From", value: message.from }, { name: "Subject", value: message.subject }] }, snippet: snippetOf(message.text) }).priority;
}
/** The label shown: the user's own choice, else the AI's (once analysed), else the keyword rules'. */
function priorityOf(message: DemoMessage): Priority {
  const s = store();
  return s.manualPriority.get(message.id) ?? (s.analysed.has(message.id) && message.analysis ? message.analysis.priority : keywordPriority(message));
}

function toMail(message: DemoMessage, full: boolean): Mail {
  const s = store();
  const analysed = s.analysed.has(message.id);
  return {
    id: message.id, subject: message.subject, from: message.from, to: message.to, cc: message.cc, unsubscribeUrl: message.unsubscribeUrl,
    date: new Date(message.receivedAt).toUTCString(), receivedAt: message.receivedAt, snippet: snippetOf(message.text),
    ...(analysed && message.analysis ? { summary: message.analysis.summary } : {}),
    html: full ? messageHtml(message.text) : "", unread: message.unread, starred: message.starred, draft: message.box === "draft",
    priority: priorityOf(message), attachments: full ? message.attachments : [], partial: !full,
    hasDraft: [...s.replyDrafts.values()].some((draft) => draft.sourceId === message.id),
  };
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
function wait(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const timer = window.setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { window.clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
  });
}
const thinking = (min: number, max: number, signal?: AbortSignal | null) => wait(min + Math.random() * (max - min), signal);

function inMailbox(message: DemoMessage, mode: string) {
  const s = store();
  const live = message.box !== "spam" && message.box !== "trash";
  switch (mode) {
    case "inbox": return message.box === "inbox" && !s.archived.has(message.id);
    case "all": return live && message.box !== "draft";
    case "starred": return live && message.starred;
    case "sent": return message.box === "sent";
    case "drafts": return message.box === "draft";
    case "spam": return message.box === "spam";
    case "trash": return message.box === "trash";
    default: return false;
  }
}

function matchesSearch(message: DemoMessage, query: string) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean).map((term) => term.replace(/^(?:from|to|subject):/, ""));
  const haystack = `${message.from} ${message.to} ${message.subject} ${message.text} ${message.attachments.map((file) => file.filename).join(" ")}`.toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

// ---------------------------------------------------------------- AI stand-ins

function analysisFor(message: DemoMessage): DemoAnalysis {
  return message.analysis ?? {
    priority: keywordPriority(message), importance: "normal", relevance: "recipient_info",
    summary: snippetOf(message.text).slice(0, 140), reason: "Nothing in this email needs action from you.", candidates: [],
  };
}

function analysisResponse(message: DemoMessage, fresh: boolean) {
  const s = store();
  const analysis = analysisFor(message);
  const todo = s.todos.get(message.id) ?? null;
  return {
    analysis: {
      importance: analysis.importance, relevance: analysis.relevance, priority: analysis.priority, reason: analysis.reason, summary: analysis.summary,
      keyPoints: [], candidates: analysis.candidates, reviewNotes: [],
      signals: { automated: Boolean(message.unsubscribeUrl) || /no-?reply|notification/i.test(message.from), directAction: Boolean(analysis.todo), timeSensitive: analysis.priority === "urgent", activeBlocker: false },
    },
    candidates: analysis.candidates, eventStates: s.eventStates.get(message.id) ?? {}, todo: todo && todoView(todo),
    ...(fresh ? { priority: priorityOf(message), prioritySaved: true } : { stored: true }), version: "demo",
  };
}

function todoView(todo: Todo): MailTodo {
  return { task: todo.task, dueDate: todo.dueDate, dueIsEvent: todo.dueIsEvent, reasons: todo.reasons, confirmAudience: todo.confirmAudience, status: todo.status };
}

async function analyse(message: DemoMessage, signal?: AbortSignal | null) {
  const s = store();
  if (s.analysed.has(message.id)) return analysisResponse(message, false);
  await thinking(700, 1600, signal);
  if (!s.analysed.has(message.id)) {
    s.analysed.add(message.id);
    const plan = message.analysis?.todo;
    if (plan && message.box !== "sent" && !s.todos.has(message.id)) s.todos.set(message.id, { ...plan, status: "open" });
  }
  return analysisResponse(message, true);
}

const toneGreeting = { friendly: "Hi", professional: "Hello", concise: "Hi", formal: "Dear" } as const;
const toneClosing = { friendly: "Thanks!", professional: "Best regards,", concise: "Thanks,", formal: "Sincerely," } as const;
type Tone = keyof typeof toneGreeting;

function replyDraft(message: DemoMessage, input: { tone?: string; length?: string; instructions?: string; regenerate?: boolean }) {
  const instructions = (input.instructions ?? "").toLowerCase();
  let tone = (input.tone && input.tone in toneGreeting ? input.tone : "professional") as Tone;
  let length = input.length === "short" || input.length === "long" ? input.length : "medium";
  if (/formal/.test(instructions)) tone = "formal";
  if (/casual|friendly/.test(instructions)) tone = "friendly";
  if (/short|brief/.test(instructions)) length = "short";
  if (/long|detail/.test(instructions)) length = "long";
  const name = firstName(message.from);
  const core = message.analysis?.replyCore ?? `thank you for your email about ${message.subject.toLowerCase()}`;
  if (/korean|한국어|한글/.test(instructions)) {
    return `${name}님, 안녕하세요.\n\n보내주신 메일(${message.subject}) 잘 받았습니다. 내용 확인했고, 필요한 부분은 정리해서 다시 연락드리겠습니다.\n\n감사합니다.\n${DEMO_USER.name}`;
  }
  const declining = /decline|can't|cannot|not able|no\b/.test(instructions);
  const sentence = declining
    ? `Thank you for letting me know. Unfortunately, I won't be able to make it this time, but I'll follow up with what I can share.`
    : `Thank you for your message. I wanted to let you know that ${core}.`;
  const extra = length === "short" ? "" : length === "medium" ? "\n\nPlease let me know if you need anything else from me." : "\n\nIf anything changes on your side, just reply to this email and I'll adjust. I'm also happy to go over the details in person if that is easier.\n\nPlease let me know if you need anything else from me.";
  const greeting = `${toneGreeting[tone]} ${name},`;
  return `${greeting}\n\n${sentence}${extra}\n\n${toneClosing[tone]}\n${DEMO_USER.name.split(" ")[0]}`;
}

function composeDraftFromRequest(input: { instructions?: string; tone?: string; length?: string; to?: string; subject?: string; currentBody?: string }) {
  const request = (input.instructions ?? "").trim();
  const tone = (input.tone && input.tone in toneGreeting ? input.tone : "professional") as Tone;
  const recipient = input.to ? recipientName(input.to.split(",")[0]) : "";
  if (/[가-힣]/.test(request)) {
    return { subject: input.subject || request.slice(0, 40), body: `${recipient ? `${recipient}님, ` : ""}안녕하세요.\n\n${request}\n\n확인 부탁드립니다.\n\n감사합니다.\n${DEMO_USER.name}` };
  }
  // "ask Jordan to move our meeting to Friday" -> the favour itself: "move our meeting to Friday".
  const favour = request.match(/^(?:please\s+)?(?:ask|request|remind)\s+\S+\s+(?:to|if (?:we|they|he|she) can)\s+(.+?)\.?$/i)?.[1];
  const topic = (favour ?? request.replace(/^(?:please\s+)?(?:tell|email|write to|send|let)\s+\S+\s+(?:that|about|know)?\s*/i, "")).replace(/\.$/, "");
  const subject = input.subject || (topic ? topic.replace(/^\w/, (c) => c.toUpperCase()).slice(0, 60) : "Quick question");
  const ask = favour
    ? `Would it be possible to ${favour.replace(/^\w/, (c) => c.toLowerCase())}?`
    : topic ? `I'm writing about ${topic.replace(/^\w/, (c) => c.toLowerCase())}.` : "I'm writing to follow up on our last conversation.";
  const more = input.length === "short" ? "" : "\n\nPlease let me know what works best for you, and I'll plan around it.";
  const opening = input.currentBody ? `${input.currentBody.trim()}\n\n` : "";
  return { subject, body: `${toneGreeting[tone]}${recipient ? ` ${recipient}` : ""},\n\n${opening}${ask}${more}\n\n${toneClosing[tone]}\n${DEMO_USER.name.split(" ")[0]}` };
}

// ---------------------------------------------------------------- drafts and sending

async function filesFrom(form: FormData): Promise<FileRef[]> {
  return form.getAll("files").flatMap((value) => value instanceof File
    ? [{ filename: value.name, mimeType: value.type || "application/octet-stream", size: value.size, downloadUrl: URL.createObjectURL(value) }]
    : []);
}
const field = (form: FormData, name: string) => String(form.get(name) ?? "");

function addSent(to: string, cc: string, subject: string, text: string, attachments: FileRef[]) {
  const message: DemoMessage = {
    id: newId("sent"), box: "sent", from: ME, to, cc, subject, text, receivedAt: Date.now(), unread: false, starred: false, unsubscribeUrl: "",
    attachments: attachments.map((file, index) => ({ partId: String(index + 1), filename: file.filename, mimeType: file.mimeType, size: file.size, inline: false, previewUrl: file.downloadUrl, downloadUrl: file.downloadUrl })),
  };
  store().messages.set(message.id, message);
  return message;
}

function invalidAddresses(list: string) {
  return list.split(",").map((part) => part.trim()).filter(Boolean).filter((part) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(addressOf(part)));
}

function removeReplyDraft(draftId: string) {
  const s = store();
  const draft = s.replyDrafts.get(draftId);
  if (!draft) return;
  s.replyDrafts.delete(draftId);
  s.messages.delete(draft.messageId);
}
function removeComposeDraft(draftId: string) {
  const s = store();
  const draft = s.composeDrafts.get(draftId);
  if (!draft) return;
  s.composeDrafts.delete(draftId);
  s.messages.delete(draft.messageId);
}

function replySubject(action: string, subject: string) {
  if (action === "forward") return /^fwd?:/i.test(subject) ? subject : `Fwd: ${subject}`;
  return /^re:/i.test(subject) ? subject : `Re: ${subject}`;
}
function replyRecipients(source: DemoMessage, action: string, forwardTo: string) {
  if (action === "forward") return forwardTo;
  if (action === "replyAll") {
    const others = [source.to, source.cc].join(",").split(",").map((part) => part.trim()).filter((part) => part && addressOf(part) !== DEMO_USER.email);
    return [source.from, ...others].join(", ");
  }
  return source.from;
}

// ---------------------------------------------------------------- routes

type Body = { json?: Record<string, unknown>; form?: FormData };
async function readBody(init: RequestInit): Promise<Body> {
  if (init.body instanceof FormData) return { form: init.body };
  if (typeof init.body === "string") {
    try { return { json: JSON.parse(init.body) as Record<string, unknown> }; } catch { return {}; }
  }
  return {};
}

async function handle(url: URL, init: RequestInit): Promise<Response> {
  const s = store();
  const method = (init.method ?? "GET").toUpperCase();
  const path = url.pathname;
  const params = url.searchParams;
  const body = await readBody(init);
  const signal = init.signal;
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  // ----- account
  if (path === "/api/google/profile") return json({ name: DEMO_USER.name, email: DEMO_USER.email, picture: "", access: { gmail: true, calendar: true } });
  if (path === "/api/google/logout") return json({ ok: true });
  if (path === "/api/google/disconnect") return json({ next: "/demo" });
  if (path === "/api/profile/about") {
    if (method === "GET") return json({ about: s.about });
    if (method === "DELETE") { s.about = { ...EMPTY_ABOUT }; return json({ ok: true }); }
    const about = parseUserAbout(body.json);
    if (!about) return json({ error: "invalid_about" }, 400);
    s.about = about;
    return json({ about });
  }
  if (path === "/api/profile/ai-provider") {
    // The demo keeps the choice for this tab only; a key is never checked with or sent to the service.
    // The demo cannot read the server's model settings, so it shows the defaults.
    const model = () => s.aiConnection?.active ? AI_PROVIDER_INFO[s.aiConnection.provider].model : "gemini-3.5-flash-lite";
    const fallbacks = () => s.aiConnection?.active ? [AI_PROVIDER_INFO[s.aiConnection.provider].fallbackModel] : ["gemini-3.1-flash-lite", "gemini-3.8-flash"];
    if (method === "GET") return json({ connection: s.aiConnection, model: model(), fallbacks: fallbacks() });
    if (method === "DELETE") { s.aiConnection = null; return json({ connection: null, model: model(), fallbacks: fallbacks() }); }
    if (method === "PATCH") {
      const active = body.json?.active;
      if (typeof active !== "boolean") return json({ error: "invalid_mode" }, 400);
      if (!s.aiConnection) return json({ error: "no_key" }, 409);
      s.aiConnection = { ...s.aiConnection, active };
      return json({ connection: s.aiConnection, model: model(), fallbacks: fallbacks() });
    }
    const provider = body.json?.provider;
    if (!isAiProvider(provider)) return json({ error: "invalid_provider" }, 400);
    const apiKey = cleanApiKey(provider, body.json?.apiKey);
    if (!apiKey) return json({ error: "invalid_key_format" }, 400);
    await thinking(500, 900, signal);
    s.aiConnection = { provider, keyHint: keyHint(apiKey), updatedAt: new Date().toISOString(), active: true, issue: null };
    return json({ connection: s.aiConnection, model: model(), fallbacks: fallbacks() });
  }
  if (path === "/api/profile/answers") {
    if (method === "GET") return json({ answers: s.answers });
    const id = params.get("id");
    s.answers = id ? s.answers.filter((answer) => answer.id !== id) : [];
    return json({ ok: true });
  }

  // ----- calendar
  if (path === "/api/calendar/events") {
    if (method === "GET") {
      const from = Date.parse(params.get("start") ?? "") || 0;
      const to = Date.parse(params.get("end") ?? "") || Number.MAX_SAFE_INTEGER;
      const time = (value: string, allDay: boolean) => allDay ? new Date(`${value}T00:00:00`).getTime() : Date.parse(value);
      return json({ events: s.events.filter((event) => time(event.start, event.allDay) < to && time(event.end, event.allDay) > from) });
    }
    const input = body.json ?? {};
    const title = String(input.title ?? "").trim();
    if (!title || !input.start || !input.end) return json({ error: "invalid_event" }, 400);
    await thinking(300, 600, signal);
    const event = { id: newId("event"), title, start: String(input.start), end: String(input.end), allDay: Boolean(input.allDay), location: String(input.location ?? ""), url: "" };
    s.events.push(event);
    const sourceId = typeof input.sourceMessageId === "string" ? input.sourceMessageId : "";
    const key = typeof input.sourceCandidateKey === "string" ? input.sourceCandidateKey : "";
    if (sourceId && key) {
      const states = s.eventStates.get(sourceId) ?? {};
      states[key] = { status: "saved", details: { ...(states[key]?.details ?? {}), title } };
      s.eventStates.set(sourceId, states);
    }
    return json({ event });
  }

  // ----- compose
  if (path === "/api/gmail/contacts") {
    const seen = new Map<string, { name: string; email: string }>();
    for (const message of s.messages.values()) {
      for (const part of [message.from, message.to, message.cc].join(",").split(",")) {
        const email = addressOf(part);
        if (!email.includes("@") || email === DEMO_USER.email || /^(?:no-?reply|notifications?|newsletter|deals|winner)@/.test(email)) continue;
        seen.set(email, { name: (part.match(/^\s*"?([^"<]*?)"?\s*</)?.[1] ?? "").trim(), email });
      }
    }
    return json({ contacts: [...seen.values()] });
  }
  if (path === "/api/gmail/compose/ai-draft") {
    await thinking(800, 1500, signal);
    return json(composeDraftFromRequest(body.json ?? {}));
  }
  if (path === "/api/gmail/compose/draft") {
    if (method === "GET") {
      const draft = [...s.composeDrafts.values()].find((item) => item.messageId === params.get("messageId"));
      return json({ draft: draft ? { draftId: draft.draftId, to: draft.to, cc: draft.cc, bcc: draft.bcc, subject: draft.subject, html: draft.html, attachments: draft.attachments } : null });
    }
    if (method === "DELETE") { removeComposeDraft(params.get("draftId") ?? ""); return json({ ok: true }); }
    const form = body.form ?? new FormData();
    const draftId = field(form, "draftId") || newId("draft");
    const previous = s.composeDrafts.get(draftId);
    const messageId = previous?.messageId ?? newId("draft-message");
    const html = field(form, "html");
    const draft = { draftId, messageId, to: field(form, "to"), cc: field(form, "cc"), bcc: field(form, "bcc"), subject: field(form, "subject"), html, attachments: await filesFrom(form) };
    s.composeDrafts.set(draftId, draft);
    s.messages.set(messageId, { id: messageId, box: "draft", from: ME, to: draft.to, cc: draft.cc, subject: draft.subject || "(no subject)", text: field(form, "body") || htmlToText(html), receivedAt: Date.now(), unread: false, starred: false, unsubscribeUrl: "", attachments: [] });
    return json({ draftId });
  }
  if (path === "/api/gmail/compose") {
    const form = body.form ?? new FormData();
    const to = field(form, "to"), cc = field(form, "cc"), bcc = field(form, "bcc");
    if (!`${to}${cc}${bcc}`.trim()) return json({ error: "recipient_missing" }, 400);
    const invalid = [to, cc, bcc].flatMap(invalidAddresses);
    if (invalid.length) return json({ error: "invalid_recipient", invalid }, 400);
    const text = field(form, "body") || htmlToText(field(form, "html"));
    const subject = field(form, "subject");
    if (!subject.trim() && !text.trim()) return json({ error: "empty_message" }, 400);
    await thinking(400, 800, signal);
    addSent(to, cc, subject || "(no subject)", text, await filesFrom(form));
    removeComposeDraft(field(form, "draftId"));
    return json({ ok: true });
  }

  // ----- mail lists
  if (path === "/api/gmail/messages/changes") return json({ changed: false, historyId: "demo" });
  if (path === "/api/gmail/messages/insights") {
    const ids = Array.isArray(body.json?.ids) ? (body.json.ids as unknown[]).filter((id): id is string => typeof id === "string") : [];
    const insights: Record<string, unknown> = {};
    for (const id of ids) {
      const message = s.messages.get(id);
      if (!message || !s.analysed.has(id)) continue;
      const analysis = analysisFor(message);
      insights[id] = { analysis: { summary: analysis.summary, reason: analysis.reason }, candidates: analysis.candidates, eventStates: s.eventStates.get(id) ?? {} };
    }
    return json({ insights });
  }
  if (path === "/api/gmail/messages") {
    const newestFirst = (a: DemoMessage, b: DemoMessage) => b.receivedAt - a.receivedAt;
    const all = [...s.messages.values()].sort(newestFirst);
    const mode = params.get("mode");
    if (mode === "summary") {
      const listed = all.filter((message) => s.todos.has(message.id) && s.todos.get(message.id)!.status !== "not_relevant" && message.box !== "trash" && message.box !== "spam");
      const recent = all.filter((message) => message.box === "inbox" && message.receivedAt > Date.now() - 14 * 86_400_000 && !s.analysed.has(message.id));
      return json({
        connected: true, historyId: "demo", pending: recent.slice(0, 20).map((message) => message.id),
        messages: listed.map((message) => ({ ...toMail(message, false), todo: todoView(s.todos.get(message.id)!) })),
      });
    }
    let list: DemoMessage[];
    if (!mode) {
      const after = Number(params.get("after")) || 0;
      list = all.filter((message) => message.box === "inbox" && !s.archived.has(message.id) && message.receivedAt >= after);
    } else {
      list = all.filter((message) => inMailbox(message, mode));
      if (params.get("attachment") === "1") list = list.filter((message) => message.attachments.length > 0);
      if (params.get("unread") === "1") list = list.filter((message) => message.unread);
      const query = (params.get("q") ?? "").trim();
      if (query) list = list.filter((message) => matchesSearch(message, query));
    }
    return json({ connected: true, historyId: "demo", resultSizeEstimate: list.length, messages: list.map((message) => toMail(message, false)) });
  }

  // ----- one message
  const match = path.match(/^\/api\/gmail\/messages\/([^/]+)(?:\/(.+))?$/);
  if (match) {
    const id = decodeURIComponent(match[1]);
    const sub = match[2] ?? "";
    const message = s.messages.get(id);
    if (!message) return json({ error: "not_found" }, 404);

    if (!sub) {
      if (method === "GET") return json({ message: toMail(message, true) });
      if (method === "DELETE") { message.box = "trash"; return json({ ok: true }); }
      const action = body.json?.action;
      if (action === "read") message.unread = false;
      else if (action === "unread") message.unread = true;
      else if (action === "star") message.starred = Boolean(body.json?.starred);
      else if (action === "priority" && ["urgent", "fyi", "low"].includes(String(body.json?.priority))) { s.manualPriority.set(id, body.json!.priority as Priority); return json({ priority: body.json!.priority }); }
      else if (action === "archive") s.archived.add(id);
      else if (action === "spam") message.box = "spam";
      else if (action === "notSpam" || action === "restore") { message.box = message.from === ME ? "sent" : "inbox"; if (action === "restore") s.archived.add(id); }
      else return json({ error: "invalid_action" }, 400);
      return json({ ok: true });
    }

    if (sub === "calendar-suggestions") return json(await analyse(message, signal));
    if (sub === "calendar-suggestions/state") {
      const input = body.json ?? {};
      if (typeof input.key === "string") {
        const states = s.eventStates.get(id) ?? {};
        states[input.key] = { status: (input.status as EventState["status"]) ?? "pending", details: (input.details as Record<string, unknown>) ?? {} };
        s.eventStates.set(id, states);
      }
      return json({ ok: true });
    }
    if (sub === "todo") {
      const input = body.json ?? {};
      const current = s.todos.get(id);
      if (input.status === "open" || input.status === "done" || input.status === "not_relevant") {
        if (!current) {
          if (input.status === "open") s.todos.set(id, { task: message.subject, dueDate: null, reasons: ["manual"], confirmAudience: false, status: "open" });
        } else {
          current.status = input.status;
          if (input.status === "open" && summarySection(current, typeof input.today === "string" ? input.today : deviceDay()) === null) current.reasons = [...current.reasons, "manual"];
        }
      } else if (typeof input.forMe === "boolean" && current) {
        s.answers = [...s.answers, { id: newId("answer"), answer: input.forMe ? "yes" : "no", about: "audience", text: current.audience ?? message.from.replace(/\s*<.*/, "") }];
        if (input.forMe) current.confirmAudience = false; else current.status = "not_relevant";
      } else if (input.resolved === "reply" && current) {
        current.reasons = current.reasons.filter((reason) => reason !== "reply");
        if (current.reasons.length === 0) current.status = "done";
      }
      const todo = s.todos.get(id);
      return json({ todo: todo ? todoView(todo) : null });
    }
    if (sub === "reply-state") {
      if (method === "GET") return json({ state: s.replyStates.get(id) ?? null });
      if (method === "DELETE") s.replyStates.delete(id); else s.replyStates.set(id, body.json ?? null);
      return json({ ok: true });
    }
    if (sub === "reply-draft") {
      await thinking(700, 1400, signal);
      return json({ draft: replyDraft(message, body.json ?? {}), cached: false });
    }
    if (sub === "draft") {
      if (method === "GET") {
        const draft = message.box === "draft"
          ? [...s.replyDrafts.values()].find((item) => item.messageId === id)
          : [...s.replyDrafts.values()].find((item) => item.sourceId === id);
        const saved: SavedDraft | null = draft ? { draftId: draft.draftId, messageId: draft.messageId, action: draft.action, to: draft.to, cc: draft.cc, bcc: draft.bcc, html: draft.html, text: draft.text, attachments: draft.attachments } : null;
        return json({ sourceId: message.box === "draft" ? draft?.sourceId ?? null : null, draft: saved });
      }
      if (method === "DELETE") { removeReplyDraft(params.get("draftId") ?? ""); return json({ ok: true }); }
      const form = body.form ?? new FormData();
      const draftId = field(form, "draftId") || newId("reply-draft");
      const action = (["reply", "replyAll", "forward"].includes(field(form, "action")) ? field(form, "action") : "reply") as ReplyDraft["action"];
      const previous = s.replyDrafts.get(draftId);
      const messageId = previous?.messageId ?? newId("draft-message");
      const text = field(form, "body");
      s.replyDrafts.set(draftId, { draftId, sourceId: id, messageId, action, to: field(form, "to"), cc: field(form, "cc"), bcc: field(form, "bcc"), html: field(form, "html"), text, attachments: await filesFrom(form) });
      // The composer sends the recipient fields the user sees (filled in as Gmail does, then edited).
      s.messages.set(messageId, { id: messageId, box: "draft", from: ME, to: form.has("to") ? field(form, "to") : replyRecipients(message, action, ""), cc: field(form, "cc"), subject: replySubject(action, message.subject), text, receivedAt: Date.now(), unread: false, starred: false, unsubscribeUrl: "", attachments: [], replyTo: id });
      return json({ draftId });
    }
    if (sub === "send") {
      await thinking(400, 800, signal);
      if (body.form) {
        const form = body.form;
        const action = field(form, "action");
        // The composer's To/Cc/Bcc, as on the real server: mistyped addresses are reported, and someone must be named.
        const to = form.has("to") ? field(form, "to") : replyRecipients(message, action, "");
        const cc = field(form, "cc"), bcc = field(form, "bcc");
        const invalid = [to, cc, bcc].flatMap((value) => invalidAddresses(value));
        if (invalid.length) return json({ error: "invalid_recipient", invalid }, 400);
        if (!`${to}${cc}${bcc}`.trim()) return json({ error: action === "forward" ? "forward_address_missing" : "recipient_missing" }, 400);
        addSent(to, cc, replySubject(action, message.subject), field(form, "body"), await filesFrom(form));
        removeReplyDraft(field(form, "draftId"));
      } else {
        const action = String(body.json?.action ?? "reply");
        addSent(replyRecipients(message, action, ""), "", replySubject(action, message.subject), String(body.json?.body ?? ""), []);
      }
      return json({ ok: true });
    }
    if (sub.startsWith("attachments/")) return json({ error: "not_found" }, 404);
  }

  return json({ error: "demo_unsupported" }, 404);
}

// ---------------------------------------------------------------- install

let realFetch: typeof fetch | null = null;

/** Route this page's /api requests to the demo server. Safe to call more than once. */
export function installDemoApi() {
  if (realFetch) return;
  realFetch = window.fetch;
  const passThrough = realFetch;
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return passThrough(input, init);
    return handle(url, init ?? {});
  };
}

/** Give the page its normal fetch back (leaving the demo). The sample mailbox is kept for this tab. */
export function uninstallDemoApi() {
  if (!realFetch) return;
  window.fetch = realFetch;
  realFetch = null;
}
