import { randomBytes } from "node:crypto";
import type { gmail_v1 } from "googleapis";
import { replyRecipients } from "./reply-recipients";

// Everything needed to turn what the composer submits into a MIME message.
// Shared by the send route and the draft route so a saved draft is exactly
// the message that would have been sent.

function headersOf(message: gmail_v1.Schema$Message) {
  return new Map(
    (message.payload?.headers ?? []).map((header) => [
      header.name?.toLowerCase() ?? "",
      header.value ?? "",
    ]),
  );
}

function decodeBody(value: string) {
  return Buffer.from(value, "base64url").toString("utf8");
}

function plainBody(part: gmail_v1.Schema$MessagePart | undefined): string | null {
  if (!part) return null;
  if (part.mimeType === "text/plain" && part.body?.data) return decodeBody(part.body.data);
  for (const child of part.parts ?? []) {
    const body = plainBody(child);
    if (body) return body;
  }
  return null;
}

function cleanHeader(value: string) {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function encodedHeader(value: string) {
  const clean = cleanHeader(value);
  return /^[\x20-\x7E]*$/.test(clean)
    ? clean
    : `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

function emailAddress(value: string) {
  const match = cleanHeader(value).match(/<([^<>\s]+@[^<>\s]+)>|([^\s,<>]+@[^\s,<>]+)/);
  return match?.[1] ?? match?.[2] ?? "";
}

/**
 * The original's Date header the way Gmail writes it above a quote ("Wed, Dec 9, 2026 at 10:00 AM"),
 * in the sender's own time zone (the header's offset); the header as it is if it cannot be read.
 */
function quoteDate(value: string) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return cleanHeader(value);
  const offset = value.match(/([+-])(\d{2})(\d{2})\s*(?:\([^)]*\))?\s*$/);
  const minutes = offset ? (offset[1] === "-" ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) : 0;
  const local = new Date(time + minutes * 60_000);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(local);
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", hour: "numeric", minute: "2-digit" }).format(local);
  return `${day} at ${clock}`;
}

/** "Name <a@b.c>" the way Gmail writes a person in a forward's header: the name in bold, the address as a mail link. */
function forwardedPerson(value: string) {
  const clean = cleanHeader(value);
  const match = clean.match(/^\s*"?([^"<]*?)"?\s*<([^<>\s]+@[^<>\s]+)>\s*$/);
  if (!match) return escapeHtml(clean);
  const [, name, address] = match;
  const link = `&lt;<a href="mailto:${escapeHtml(address)}">${escapeHtml(address)}</a>&gt;`;
  return name ? `<strong class="gmail_sendername" dir="auto">${escapeHtml(name)}</strong> <span dir="auto">${link}</span>` : `<span dir="auto">${link}</span>`;
}

function prefixedSubject(subject: string, prefix: "Re:" | "Fwd:") {
  const clean = cleanHeader(subject || "(no subject)");
  return new RegExp(`^${prefix.slice(0, -1)}:`, "i").test(clean) ? clean : `${prefix} ${clean}`;
}

function quote(value: string) {
  return value.replace(/\r\n/g, "\n").split("\n").map((line) => `> ${line}`).join("\r\n");
}

function base64Lines(value: Buffer | string) {
  const encoded = Buffer.isBuffer(value)
    ? value.toString("base64")
    : Buffer.from(value, "utf8").toString("base64");
  return encoded.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

type OutgoingAttachment = { filename: string; mimeType: string; data: Buffer };

function attachmentParts(part: gmail_v1.Schema$MessagePart | undefined, result: gmail_v1.Schema$MessagePart[] = []) {
  if (!part) return result;
  const headers = new Map((part.headers ?? []).map((header) => [header.name?.toLowerCase() ?? "", header.value ?? ""]));
  const disposition = (headers.get("content-disposition") ?? "").toLowerCase();
  if (part.filename && !disposition.startsWith("inline") && (part.body?.attachmentId || part.body?.data)) {
    result.push(part);
  }
  for (const child of part.parts ?? []) attachmentParts(child, result);
  return result;
}

// Vercel caps request bodies at 4.5 MB, and Gmail's simple send endpoint has a
// similar ceiling, so new attachments are limited to 4 MB in total.
const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;

function escapeHtml(value: string) {
  return value.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char] ?? char));
}

function textToHtml(value: string) {
  return escapeHtml(value).replace(/\r?\n/g, "<br>");
}

/**
 * The composer only produces simple formatting (fonts, sizes, bold, lists).
 * Anything that could run code or load remote content is removed before the
 * HTML is put into an outgoing message.
 */
function sanitizeComposedHtml(value: string) {
  return value
    .slice(0, 200_000)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|object|embed|svg|math|form|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(?:script|style|iframe|object|embed|svg|math|form|template|noscript|link|meta|base|input|button|textarea|select|img|video|audio|source)\b[^>]*>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s+(?:href|src|action|formaction|xlink:href)\s*=\s*(?:"\s*(?:javascript|data|vbscript):[^"]*"|'\s*(?:javascript|data|vbscript):[^']*'|(?:javascript|data|vbscript):[^\s>]+)/gi, "")
    // Inside style attributes only, so ordinary text that mentions url( is untouched.
    .replace(/(\sstyle\s*=\s*)("[^"]*"|'[^']*')/gi, (_match, prefix: string, styles: string) => `${prefix}${styles.replace(/expression\s*\(|url\s*\(|@import/gi, "")}`);
}

type MimePart = { headers: string[]; body: string };

function mimeBoundary() {
  return `mailflow_${randomBytes(16).toString("hex")}`;
}

function multipart(subtype: "alternative" | "mixed" | "related", parts: MimePart[]): MimePart {
  const boundary = mimeBoundary();
  const lines: string[] = [];
  for (const part of parts) lines.push(`--${boundary}`, ...part.headers, "", part.body);
  lines.push(`--${boundary}--`);
  return { headers: [`Content-Type: multipart/${subtype}; boundary="${boundary}"`], body: lines.join("\r\n") };
}

function textPart(subtype: "plain" | "html", value: string): MimePart {
  return { headers: [`Content-Type: text/${subtype}; charset=UTF-8`, "Content-Transfer-Encoding: base64"], body: base64Lines(value) };
}

/** An image the quoted original shows inline (<img src="cid:…">), carried with its Content-ID so it still shows. */
type InlineImage = OutgoingAttachment & { contentId: string };

function inlinePart(image: InlineImage): MimePart {
  const mimeType = /^[\w.+-]+\/[\w.+-]+$/.test(image.mimeType) ? image.mimeType : "application/octet-stream";
  const filename = encodeURIComponent(cleanHeader(image.filename).replace(/["\\]/g, "_") || "image");
  return {
    headers: [`Content-Type: ${mimeType}; name*=UTF-8''${filename}`, "Content-Transfer-Encoding: base64", `Content-ID: <${cleanHeader(image.contentId)}>`, `Content-Disposition: inline; filename*=UTF-8''${filename}`],
    body: base64Lines(image.data),
  };
}

function attachmentPart(attachment: OutgoingAttachment): MimePart {
  const filename = cleanHeader(attachment.filename).replace(/["\\]/g, "_") || "attachment";
  const encodedFilename = encodeURIComponent(filename);
  const mimeType = /^[\w.+-]+\/[\w.+-]+$/.test(attachment.mimeType) ? attachment.mimeType : "application/octet-stream";
  return {
    headers: [
      `Content-Type: ${mimeType}; name*=UTF-8''${encodedFilename}`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename*=UTF-8''${encodedFilename}`,
    ],
    body: base64Lines(attachment.data),
  };
}

/**
 * Builds the message the way Gmail does: a plain-text and an HTML version of
 * the body (multipart/alternative) when there is formatting, wrapped in
 * multipart/mixed when there are attachments.
 */
function rawMessage(headers: Record<string, string>, content: { text: string; html?: string }, attachments: OutgoingAttachment[] = [], inline: InlineImage[] = []) {
  // Images the HTML shows inline travel next to it (multipart/related), as Gmail sends them.
  const htmlPart = content.html && inline.length > 0
    ? multipart("related", [textPart("html", content.html), ...inline.map(inlinePart)])
    : content.html ? textPart("html", content.html) : null;
  const bodyPart = htmlPart
    ? multipart("alternative", [textPart("plain", content.text), htmlPart])
    : textPart("plain", content.text);
  const root = attachments.length > 0 ? multipart("mixed", [bodyPart, ...attachments.map(attachmentPart)]) : bodyPart;
  const lines = Object.entries(headers)
    .filter(([, value]) => Boolean(value))
    .map(([name, value]) => `${name}: ${value}`);
  lines.push("MIME-Version: 1.0", ...root.headers, "", root.body);
  return Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
}

export const DRAFT_SOURCE_HEADER = "X-MailFlow-Source";
export const DRAFT_ACTION_HEADER = "X-MailFlow-Action";
export const COMPOSE_DRAFT_HEADER = "X-MailFlow-Compose";
// A reply or forward draft keeps its recipient fields exactly as typed (mistakes included) in these,
// so the composer can show them again; the real To/Cc/Bcc get only the valid addresses.
const TYPED_HEADER = "X-MailFlow-Typed";
const QUOTE_START = '<br><div class="gmail_quote">';
const BODY_OPEN = '<div dir="ltr">';

function bodyOf(part: gmail_v1.Schema$MessagePart | undefined, mimeType: string): string | null {
  if (!part) return null;
  if (part.mimeType === mimeType && part.body?.data && !part.filename) return decodeBody(part.body.data);
  for (const child of part.parts ?? []) {
    const body = bodyOf(child, mimeType);
    if (body) return body;
  }
  return null;
}

/** The original message's HTML made safe to quote: its <body> only, without scripts, frames, forms or event handlers. Images and styles stay, as in Gmail's quote. */
function quotableHtml(value: string) {
  const body = value.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? value;
  return body
    .slice(0, 500_000)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|iframe|object|embed|form|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(?:script|iframe|object|embed|form|template|noscript|link|meta|base|input|button|textarea|select)\b[^>]*>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s+(?:href|src|action|formaction|xlink:href)\s*=\s*(?:"\s*(?:javascript|vbscript):[^"]*"|'\s*(?:javascript|vbscript):[^']*'|(?:javascript|vbscript):[^\s>]+)/gi, "");
}

/** Readable text from an HTML-only message, for the plain-text quote (instead of Gmail's 200-character snippet). */
function htmlToText(value: string) {
  return (value.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? value)
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|tr|li|h[1-6]|table|blockquote)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/&amp;/gi, "&")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Parts the original shows inline by Content-ID (<img src="cid:…">), with their ids. */
function inlineImageParts(part: gmail_v1.Schema$MessagePart | undefined, html: string, result: { part: gmail_v1.Schema$MessagePart; contentId: string }[] = []) {
  if (!part) return result;
  const headers = new Map((part.headers ?? []).map((header) => [header.name?.toLowerCase() ?? "", header.value ?? ""]));
  const contentId = (headers.get("content-id") ?? "").replace(/^<|>$/g, "").trim();
  if (contentId && (part.body?.attachmentId || part.body?.data) && html.includes(`cid:${contentId}`)) result.push({ part, contentId });
  for (const child of part.parts ?? []) inlineImageParts(child, html, result);
  return result;
}

export type DraftContent = { action: "reply" | "replyAll" | "forward"; to: string; cc: string; bcc: string; html: string; text: string; madeByMailFlow: boolean };

/**
 * Recovers what the user wrote from a saved draft, leaving out the quoted
 * original (it is added again when the draft is saved or sent).
 */
export function readDraftContent(message: gmail_v1.Schema$Message): DraftContent {
  const headers = headersOf(message);
  const marker = headers.get(DRAFT_ACTION_HEADER.toLowerCase()) ?? "";
  const madeByMailFlow = Boolean(headers.get(DRAFT_SOURCE_HEADER.toLowerCase()));
  const action = marker === "reply" || marker === "replyAll" || marker === "forward"
    ? marker
    : /^\s*fwd?:/i.test(headers.get("subject") ?? "") ? "forward" : headers.get("cc") ? "replyAll" : "reply";

  const plain = bodyOf(message.payload, "text/plain") ?? "";
  const text = plain.split(/\r?\n\r?\n(?=On [^\r\n]* wrote:|-{5,} ?Forwarded message ?-{5,})/)[0].trim();

  let html = bodyOf(message.payload, "text/html") ?? "";
  if (html) {
    const ownQuote = html.indexOf(QUOTE_START);
    const anyQuote = html.search(/<div class="gmail_quote/i);
    if (madeByMailFlow && ownQuote >= 0 && html.startsWith(BODY_OPEN)) {
      // MailFlow wrote this wrapper itself, so it can be removed exactly.
      html = html.slice(BODY_OPEN.length, ownQuote).replace(/<\/div>$/, "");
    } else if (anyQuote >= 0) {
      html = html.slice(0, anyQuote).replace(/(?:<br\s*\/?>\s*)+$/i, "");
    }
    html = sanitizeComposedHtml(html);
  } else {
    html = textToHtml(text);
  }
  const field = (name: string) => cleanHeader(decodedHeader(headers.get(`${TYPED_HEADER}-${name}`.toLowerCase()) || headers.get(name.toLowerCase()) || ""));
  return { action, to: field("To"), cc: field("Cc"), bcc: field("Bcc"), html, text: text || html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), madeByMailFlow };
}

export type OutgoingInput = { action?: string; to?: string; cc?: string; bcc?: string; subject?: string; body?: string; html?: string; draftId?: string };
type OutgoingFailure = { error: string; status: number };

/** Reads either request format: JSON (plain text) or form data (formatting and files). */
export async function readOutgoingRequest(request: Request): Promise<{ input: OutgoingInput; uploads: OutgoingAttachment[] } | OutgoingFailure> {
  const input: OutgoingInput = {};
  const uploads: OutgoingAttachment[] = [];
  if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    if (!form) return { error: "invalid_message", status: 400 };
    for (const key of ["action", "to", "cc", "bcc", "subject", "body", "html", "draftId"] as const) {
      const value = form.get(key);
      if (typeof value === "string") input[key] = value;
    }
    let totalBytes = 0;
    for (const entry of form.getAll("files")) {
      if (typeof entry === "string") continue;
      totalBytes += entry.size;
      if (totalBytes > MAX_ATTACHMENT_BYTES) return { error: "attachments_too_large", status: 413 };
      uploads.push({ filename: entry.name || "attachment", mimeType: entry.type || "application/octet-stream", data: Buffer.from(await entry.arrayBuffer()) });
    }
  } else {
    Object.assign(input, await request.json().catch(() => ({})));
  }
  return { input, uploads };
}

/** Splits what the user typed in a recipient field; anything that is not an address is reported, not dropped. */
function recipientList(value: unknown) {
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const token of cleanHeader(typeof value === "string" ? value : "").split(/[,;]/).map((part) => part.trim()).filter(Boolean)) {
    const address = emailAddress(token);
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) valid.push(address); else invalid.push(token.slice(0, 80));
  }
  return { list: [...new Set(valid)].join(", "), invalid };
}

/**
 * Builds a brand-new message (the Compose window): To/Cc/Bcc, subject, body and
 * new attachments. It answers nothing, so it starts its own conversation.
 */
export function buildNewMessage(input: OutgoingInput, uploads: OutgoingAttachment[], options: { draft?: boolean } = {}): { raw: string } | (OutgoingFailure & { invalid?: string[] }) {
  const to = recipientList(input.to), cc = recipientList(input.cc), bcc = recipientList(input.bcc);
  const subject = cleanHeader(typeof input.subject === "string" ? input.subject : "").slice(0, 500);
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const composedHtml = body && typeof input.html === "string" && input.html.trim() ? sanitizeComposedHtml(input.html) : "";
  const content = { text: body, html: composedHtml ? `${BODY_OPEN}${composedHtml}</div>` : undefined };
  if (options.draft) {
    // A draft is saved whatever state it is in: half-typed or mistyped addresses, no
    // recipient, no text. The real headers get only the valid addresses (so Gmail and
    // other clients show the draft normally); the fields exactly as typed travel in
    // MailFlow's own headers so the Compose window can restore them.
    const typed = (value: unknown) => typeof value === "string" && value.trim() ? encodedHeader(value.slice(0, 2000)) : "";
    return { raw: rawMessage({
      [COMPOSE_DRAFT_HEADER]: "1", [`${COMPOSE_DRAFT_HEADER}-To`]: typed(input.to), [`${COMPOSE_DRAFT_HEADER}-Cc`]: typed(input.cc), [`${COMPOSE_DRAFT_HEADER}-Bcc`]: typed(input.bcc),
      To: to.list, Cc: cc.list, Bcc: bcc.list, Subject: subject ? encodedHeader(subject) : "",
    }, content, uploads) };
  }
  const invalid = [...to.invalid, ...cc.invalid, ...bcc.invalid];
  if (invalid.length > 0) return { error: "invalid_recipient", status: 400, invalid };
  if (!to.list && !cc.list && !bcc.list) return { error: "recipient_missing", status: 400 };
  if (!subject && !body && uploads.length === 0) return { error: "empty_message", status: 400 };
  // Gmail fills in From and delivers to the Bcc addresses without showing them to the others.
  return { raw: rawMessage({ To: to.list, Cc: cc.list, Bcc: bcc.list, Subject: subject ? encodedHeader(subject) : "" }, content, uploads) };
}

function decodedHeader(value: string) {
  return value.replace(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/gi, (_match, data: string) => Buffer.from(data, "base64").toString("utf8"));
}

/** Recovers the Compose window's fields from a draft that answers no other message. */
export function readNewDraft(message: gmail_v1.Schema$Message) {
  const headers = headersOf(message);
  const field = (name: string) => decodedHeader(headers.get(`${COMPOSE_DRAFT_HEADER}-${name}`.toLowerCase()) || headers.get(name.toLowerCase()) || "");
  const text = (bodyOf(message.payload, "text/plain") ?? "").trim();
  let html = bodyOf(message.payload, "text/html") ?? "";
  if (html.startsWith(BODY_OPEN) && html.endsWith("</div>")) html = html.slice(BODY_OPEN.length, -"</div>".length);
  return { to: field("To"), cc: field("Cc"), bcc: field("Bcc"), subject: cleanHeader(headers.get("subject") ?? ""), html: html ? sanitizeComposedHtml(html) : textToHtml(text), text };
}

/**
 * Builds the reply, reply-all, or forward for the message `id`.
 * A draft may still be missing its forward recipient; a message being sent may not.
 */
export async function buildOutgoingMessage(
  gmail: gmail_v1.Gmail,
  id: string,
  input: OutgoingInput,
  uploads: OutgoingAttachment[],
  options: { draft?: boolean } = {},
): Promise<{ raw: string; threadId?: string } | (OutgoingFailure & { invalid?: string[] })> {
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const composedHtml = body && typeof input.html === "string" && input.html.trim() ? sanitizeComposedHtml(input.html) : "";
  if (input.action !== "reply" && input.action !== "replyAll" && input.action !== "forward") return { error: "invalid_message", status: 400 };
  // A reply needs something said; a forward may go with no note of its own, as in Gmail.
  if (!body && input.action !== "forward") return { error: "invalid_message", status: 400 };

  const original = await gmail.users.messages.get({ userId: "me", id, format: "full" });
  const originalHeaders = headersOf(original.data);
  const subject = originalHeaders.get("subject") ?? "(no subject)";
  const from = originalHeaders.get("from") ?? "";
  const date = originalHeaders.get("date") ?? "";
  const messageId = cleanHeader(originalHeaders.get("message-id") ?? "");
  const references = cleanHeader(originalHeaders.get("references") ?? "");
  // Many messages (newsletters, school notices) have only an HTML version: quote that, not the snippet.
  const originalHtmlSource = bodyOf(original.data.payload, "text/html") ?? "";
  const originalText = plainBody(original.data.payload) || (originalHtmlSource ? htmlToText(originalHtmlSource) : "") || original.data.snippet || "";
  const originalHtml = originalHtmlSource ? quotableHtml(originalHtmlSource) : textToHtml(originalText);
  const inlineFound = inlineImageParts(original.data.payload, originalHtml);
  const inline = await Promise.all(inlineFound.map(async ({ part, contentId }) => ({
    filename: part.filename || "image",
    mimeType: part.mimeType || "application/octet-stream",
    contentId,
    data: Buffer.from((part.body?.attachmentId
      ? (await gmail.users.messages.attachments.get({ userId: "me", messageId: id, id: part.body.attachmentId })).data.data
      : part.body?.data) ?? "", "base64url"),
  })));
  // What the user wrote, as HTML: the composer's formatting, or the plain text (a reply sent from the AI panel).
  const ownHtml = composedHtml || textToHtml(body);
  // An HTML version only when there is formatting to keep (the user's, or the original's); plain text otherwise.
  const withHtml = Boolean(composedHtml || originalHtmlSource);
  const threadId = original.data.threadId ?? undefined;
  // Drafts remember which message they answer and how, so MailFlow can reopen
  // them in the composer. Sent mail is rebuilt without these headers.
  const draftMarkers: Record<string, string> = options.draft
    ? { [DRAFT_SOURCE_HEADER]: cleanHeader(id), [DRAFT_ACTION_HEADER]: input.action }
    : {};

  // Recipient fields the user filled in (the composer always sends them); without them a reply
  // goes where Gmail would send it (replyRecipients). A draft keeps whatever is valid so far.
  const typedFields = ["to", "cc", "bcc"].some((key) => typeof input[key as "to" | "cc" | "bcc"] === "string");
  const typed = { to: recipientList(input.to), cc: recipientList(input.cc), bcc: recipientList(input.bcc) };
  const invalid = [...typed.to.invalid, ...typed.cc.invalid, ...typed.bcc.invalid];
  if (typedFields && !options.draft && invalid.length > 0) return { error: "invalid_recipient", status: 400, invalid };
  const typedHeaders: Record<string, string> = typedFields && options.draft
    ? Object.fromEntries((["To", "Cc", "Bcc"] as const).map((name) => {
        const value = input[name.toLowerCase() as "to" | "cc" | "bcc"];
        return [`${TYPED_HEADER}-${name}`, typeof value === "string" && value.trim() ? encodedHeader(value.slice(0, 2000)) : ""];
      }))
    : {};

  if (input.action === "reply" || input.action === "replyAll") {
    let to: string, cc = "", bcc = "";
    if (typedFields) {
      ({ to, cc, bcc } = { to: typed.to.list, cc: typed.cc.list, bcc: typed.bcc.list });
      if (!to && !cc && !bcc && !options.draft) return { error: "recipient_missing", status: 400 };
    } else {
      const me = (await gmail.users.getProfile({ userId: "me" })).data.emailAddress ?? "";
      const filled = replyRecipients({ from, replyTo: originalHeaders.get("reply-to") ?? "", to: originalHeaders.get("to") ?? "", cc: originalHeaders.get("cc") ?? "" }, me, input.action);
      if (filled.to.length === 0) return { error: "reply_address_missing", status: 400 };
      to = filled.to.join(", ");
      cc = filled.cc.join(", ");
    }
    const raw = rawMessage({
      ...draftMarkers,
      ...typedHeaders,
      To: to,
      Cc: cc,
      Bcc: bcc,
      Subject: encodedHeader(prefixedSubject(subject, "Re:")),
      "In-Reply-To": messageId,
      References: cleanHeader(`${references} ${messageId}`),
    }, {
      text: `${body}\r\n\r\nOn ${quoteDate(date)} ${cleanHeader(from)} wrote:\r\n${quote(originalText)}`,
      html: withHtml ? `<div dir="ltr">${ownHtml}</div><br><div class="gmail_quote"><div dir="ltr">On ${escapeHtml(quoteDate(date))} ${escapeHtml(cleanHeader(from))} wrote:<br></div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${originalHtml}</blockquote></div>` : undefined,
    }, uploads, inline);
    return { raw, threadId };
  }

  // A forward has no one to go to until the user names them (To, Cc or Bcc).
  if (!typed.to.list && !typed.cc.list && !typed.bcc.list && !options.draft) return { error: "forward_address_missing", status: 400 };
  // Images already carried inline with the quote are not attached a second time.
  const attachments = await Promise.all(attachmentParts(original.data.payload).filter((part) => !inlineFound.some((found) => found.part === part)).map(async (part) => {
    const encoded = part.body?.attachmentId
      ? (await gmail.users.messages.attachments.get({
          userId: "me",
          messageId: id,
          id: part.body.attachmentId,
        })).data.data
      : part.body?.data;
    return {
      filename: part.filename || "attachment",
      mimeType: part.mimeType || "application/octet-stream",
      data: Buffer.from(encoded ?? "", "base64url"),
    };
  }));
  const raw = rawMessage({
    ...draftMarkers,
    ...typedHeaders,
    To: typed.to.list,
    Cc: typed.cc.list,
    Bcc: typed.bcc.list,
    Subject: encodedHeader(prefixedSubject(subject, "Fwd:")),
    // As Gmail does, the forward points at the original, so it joins the original's conversation.
    "In-Reply-To": messageId,
    References: cleanHeader(`${references} ${messageId}`),
  }, {
    text: `${body ? `${body}\r\n\r\n` : ""}---------- Forwarded message ---------\r\nFrom: ${cleanHeader(from)}\r\nDate: ${quoteDate(date)}\r\nSubject: ${cleanHeader(subject)}\r\nTo: ${cleanHeader(originalHeaders.get("to") ?? "")}\r\n\r\n${originalText}`,
    html: withHtml ? `${body ? `<div dir="ltr">${ownHtml}</div><br>` : ""}<div class="gmail_quote"><div dir="ltr">---------- Forwarded message ---------<br>From: ${forwardedPerson(from)}<br>Date: ${escapeHtml(quoteDate(date))}<br>Subject: ${escapeHtml(cleanHeader(subject))}<br>To: ${escapeHtml(cleanHeader(originalHeaders.get("to") ?? ""))}<br><br></div>${originalHtml}</div>` : undefined,
  }, [...attachments, ...uploads], inline);
  // Like Gmail, the forward is filed in the original's conversation (for the user; recipients see a new one).
  return { raw, threadId };
}
