import { type NextRequest, NextResponse } from "next/server";
import { google, type gmail_v1 } from "googleapis";
import { createGoogleOAuthClient } from "@/lib/google";
import { getGmailSessionWithUser } from "@/lib/gmail-session";
import { type MailContact, parseAddressHeader, rankContacts } from "@/lib/mail-contacts";

// How much mail the suggestions are built from. Each read costs 5 of Gmail's ~250
// quota units a second, so the reads go out a few at a time.
const SENT_SAMPLE = 200;
const RECEIVED_SAMPLE = 150;
const CONCURRENCY = 20;
const CACHE_MS = 10 * 60_000;
// A list built while Gmail turned some reads away is incomplete, so it is rebuilt soon.
const PARTIAL_CACHE_MS = 60_000;
const CACHE_LIMIT = 200;

// Built lists are kept per mailbox for a few minutes, so opening Compose again is instant.
const cache = new Map<string, { contacts: MailContact[]; until: number }>();
const building = new Map<string, Promise<{ contacts: MailContact[]; complete: boolean }>>();

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function listIds(gmail: gmail_v1.Gmail, q: string, max: number) {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const { data } = await gmail.users.messages.list({ userId: "me", q, maxResults: Math.min(500, max - ids.length), pageToken, fields: "messages/id,nextPageToken" });
    for (const message of data.messages ?? []) if (message.id) ids.push(message.id);
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken && ids.length < max);
  return ids;
}

/** A message's address headers; `null` if it was deleted meanwhile, `undefined` if Gmail kept refusing the read. */
async function readHeaders(gmail: gmail_v1.Gmail, id: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      const { data } = await gmail.users.messages.get({ userId: "me", id, format: "metadata", metadataHeaders: ["From", "To", "Cc", "Bcc"], fields: "internalDate,payload/headers" });
      return data;
    } catch (error) {
      const code = Number((error as { code?: unknown })?.code);
      // A message deleted meanwhile is skipped; a refused read is tried twice more.
      if (code === 404) return null;
      if (attempt >= 2 || ![403, 429, 500, 502, 503, 504].includes(code)) return undefined;
      await wait(500 * (attempt + 1) + Math.random() * 300);
    }
  }
}

async function buildContacts(gmail: gmail_v1.Gmail, myEmail: string) {
  const [sentIds, receivedIds] = await Promise.all([
    listIds(gmail, "in:sent", SENT_SAMPLE),
    // Promotions and social updates are rarely people the user writes back to.
    listIds(gmail, "-in:sent -in:drafts -in:spam -in:trash -category:promotions -category:social -category:forums", RECEIVED_SAMPLE),
  ]);
  const jobs = [...sentIds.map((id) => ({ id, sent: true })), ...receivedIds.map((id) => ({ id, sent: false }))];
  const messages: { sent: boolean; date: number; addresses: MailContact[] }[] = [];
  let next = 0;
  let failed = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      const data = await readHeaders(gmail, job.id);
      if (data === undefined) failed++;
      if (!data) continue;
      const header = (name: string) => data.payload?.headers?.filter((item) => item.name?.toLowerCase() === name).map((item) => item.value ?? "").join(", ") ?? "";
      const addresses = job.sent ? parseAddressHeader([header("to"), header("cc"), header("bcc")].join(", ")) : parseAddressHeader(header("from"));
      messages.push({ sent: job.sent, date: Number(data.internalDate ?? 0), addresses });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
  return { contacts: rankContacts(messages, myEmail), complete: failed === 0 };
}

/**
 * GET /api/gmail/contacts
 * People the user has mailed with (recipients of their sent mail and senders of the mail
 * they receive), best first, for To/Cc/Bcc autocomplete. Built from Gmail with the access
 * the app already has, so no Contacts permission is needed.
 */
export async function GET(request: NextRequest) {
  const sessionId = request.cookies.get("gmail_session")?.value;
  const session = sessionId ? await getGmailSessionWithUser(sessionId) : undefined;
  if (!sessionId || !session) return NextResponse.json({ connected: false, contacts: [] }, { status: 401 });

  const auth = createGoogleOAuthClient();
  auth.setCredentials(session.tokens);
  const gmail = google.gmail({ version: "v1", auth });
  try {
    const { data: profile } = await gmail.users.getProfile({ userId: "me", fields: "emailAddress" });
    const myEmail = profile.emailAddress ?? "";
    const key = myEmail.toLowerCase();
    const cached = cache.get(key);
    if (cached && cached.until > Date.now()) return NextResponse.json({ contacts: cached.contacts }, { headers: { "Cache-Control": "private, no-store" } });

    let pending = building.get(key);
    if (!pending) {
      pending = buildContacts(gmail, myEmail).finally(() => building.delete(key));
      building.set(key, pending);
    }
    const { contacts, complete } = await pending;
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    cache.set(key, { contacts, until: Date.now() + (complete ? CACHE_MS : PARTIAL_CACHE_MS) });
    return NextResponse.json({ contacts }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Contact suggestions failed", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "gmail_request_failed", contacts: [] }, { status: 502 });
  }
}
