import type { gmail_v1 } from "googleapis";

// Emails are rendered as-is, so the payload is much larger than a text
// conversion. Cap each message so a 10-message response stays reasonable.
const MAX_HTML_LENGTH = 200_000;

export type GmailAttachment = {
  partId: string;
  filename: string;
  mimeType: string;
  size: number;
  inline: boolean;
  previewUrl: string;
  downloadUrl: string;
};

function decodeBase64Url(value: string) {
  return Buffer.from(value, "base64url").toString("utf8");
}

function findBodyByMimeType(
  part: gmail_v1.Schema$MessagePart | undefined,
  mimeType: "text/plain" | "text/html",
): string | null {
  if (!part) return null;

  if (part.mimeType === mimeType && part.body?.data && !isAttachmentPart(part)) {
    return decodeBase64Url(part.body.data);
  }

  for (const child of part.parts ?? []) {
    const body = findBodyByMimeType(child, mimeType);
    if (body) return body;
  }

  return null;
}

function isAttachmentPart(part: gmail_v1.Schema$MessagePart) {
  const disposition = (partHeaders(part).get("content-disposition") ?? "").toLowerCase();
  return Boolean(part.filename) || disposition.startsWith("attachment");
}

function partHeaders(part: gmail_v1.Schema$MessagePart) {
  return new Map(
    (part.headers ?? []).map((header) => [
      header.name?.toLowerCase() ?? "",
      header.value ?? "",
    ]),
  );
}

function attachmentPath(messageId: string, partId: string, download = false) {
  const path = `/api/gmail/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(partId)}`;
  return download ? `${path}?download=1` : path;
}

function collectAttachments(
  messageId: string,
  part: gmail_v1.Schema$MessagePart | undefined,
  referencedContentIds: Set<string>,
  attachments: GmailAttachment[] = [],
  contentIds = new Map<string, GmailAttachment>(),
) {
  if (!part) return { attachments, contentIds };

  const headers = partHeaders(part);
  const contentId = (headers.get("content-id") ?? "").trim().replace(/^<|>$/g, "").toLowerCase();
  const hasFileBody = Boolean(part.body?.attachmentId || (part.body?.data && part.filename));

  if (part.partId && hasFileBody) {
    const filename = part.filename || contentId || `attachment-${part.partId}`;
    const attachment: GmailAttachment = {
      partId: part.partId,
      filename,
      mimeType: part.mimeType || "application/octet-stream",
      size: part.body?.size ?? 0,
      // Gmail only hides a part from the attachment list when the HTML body
      // really embeds it via cid:. Outlook/Exchange put a Content-ID (and often
      // "inline") on ordinary PDFs too, which previously hid them entirely.
      inline: Boolean(contentId) && referencedContentIds.has(contentId),
      previewUrl: attachmentPath(messageId, part.partId),
      downloadUrl: attachmentPath(messageId, part.partId, true),
    };
    attachments.push(attachment);
    if (contentId) contentIds.set(contentId, attachment);
  }

  for (const child of part.parts ?? []) {
    collectAttachments(messageId, child, referencedContentIds, attachments, contentIds);
  }
  return { attachments, contentIds };
}

function normalizeContentId(rawContentId: string) {
  let contentId = rawContentId.trim().replace(/^<|>$/g, "").toLowerCase();
  try {
    contentId = decodeURIComponent(contentId);
  } catch {
    // Keep the original Content-ID when it is not URL encoded.
  }
  return contentId;
}

function referencedContentIdsOf(html: string | null) {
  const ids = new Set<string>();
  if (!html) return ids;
  for (const match of html.matchAll(/cid:([^"'\s)>]+)/gi)) ids.add(normalizeContentId(match[1]));
  return ids;
}

function restoreInlineImages(html: string, contentIds: Map<string, GmailAttachment>) {
  return html.replace(
    /\bsrc\s*=\s*(["'])cid:([^"']+)\1/gi,
    (match, quote: string, rawContentId: string) => {
      const contentId = normalizeContentId(rawContentId);
      const attachment = contentIds.get(contentId);
      return attachment ? `src=${quote}${attachment.previewUrl}${quote}` : match;
    },
  );
}

// Outlook/MSO conditional comments (e.g. `<!--[if !mso]><!-->...<!--<![endif]-->`)
// are sometimes left dangling in Gmail's extracted text, since they rely on
// quirky, non-standard comment parsing that a plain regex-based stripper like
// the one below doesn't fully close. Remove them explicitly before anything else.
function stripCommentArtifacts(value: string) {
  return value
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<!--\[if[^\]]*\]>/gi, "")
    .replace(/<!\[endif\]-->/gi, "")
    .replace(/<!-->/g, "");
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  copy: "©",
  reg: "®",
  trade: "™",
  // Zero-width/formatting entities used purely as filler (see
  // stripInvisibleChars below) - decode to nothing rather than a real char.
  shy: "",
  zwnj: "",
  zwj: "",
};

function decodeEntities(value: string) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(
      /&([a-z]+);/gi,
      (match, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? match,
    );
}

// Marketing newsletters commonly pad the inbox preview text with long runs of
// invisible/zero-width characters (soft hyphen, zero-width space/joiner, the
// combining grapheme joiner, BOM, word joiner) so only the intended preheader
// shows in the inbox list. In a text rendering they become stray glyphs.
const INVISIBLE_CHARS = /[­​‌‍⁠﻿͏]/g;

function stripInvisibleChars(value: string) {
  return value.replace(INVISIBLE_CHARS, "");
}

// Gmail's "text/plain" part is sometimes generated from the HTML template and
// can still contain leftover markup/comment artifacts. Only used when a
// message has no HTML part at all.
function cleanPlainText(text: string) {
  return stripInvisibleChars(
    decodeEntities(stripCommentArtifacts(text).replace(/<[^>]+>/g, "")),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// The body is rendered inside an iframe sandboxed without `allow-scripts`, so
// nothing here can execute. These removals are defense in depth, and they drop
// the tags that would otherwise pull in outside documents or override the
// wrapper document's own <base>.
function sanitizeEmailHtml(html: string) {
  return (
    html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<(iframe|object|embed|applet)[\s\S]*?<\/\1>/gi, "")
      .replace(/<title[\s\S]*?<\/title>/gi, "")
      .replace(/<\/?(script|iframe|object|embed|applet|base|meta|link|form)\b[^>]*>/gi, "")
      // Unwrap the message's own document shell so it nests cleanly in the
      // wrapper below. Only the tags go - the <style> rules inside <head> are
      // what make the message look like the original, so they stay.
      .replace(/<!doctype[^>]*>/gi, "")
      .replace(/<\/?(html|head|body)\b[^>]*>/gi, "")
      .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/javascript:/gi, "blocked:")
      // MailFlow always shows mail on a light card. A message's own dark-mode rules
      // (e.g. Google Calendar's) would otherwise turn its text near-white on that card
      // whenever the reader's system is in dark mode, so those rules are made to never match.
      .replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi, "not all")
  );
}

// A complete document for the iframe's srcdoc. The email keeps its own <style>
// rules (that is what makes it look like the original), so this only supplies
// the defaults Gmail also applies: a readable base font, constrained images so
// wide templates cannot blow out the column, and links opening in a new tab.
function buildEmailDocument(bodyHtml: string) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<base target="_blank">
<style>
  :root { color-scheme: light; }
  /* Transparent so the translucent card behind the iframe shows through.
     Messages that set their own bgcolor still paint it, as they do in Gmail. */
  html, body { margin: 0; padding: 0; background: transparent; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
      "Apple SD Gothic Neo", "Malgun Gothic", "Helvetica Neue", Arial, sans-serif;
    font-size: 15px;
    line-height: 1.65;
    color: #202124;
    overflow-x: auto;
    word-break: break-word;
  }
  img { max-width: 100%; height: auto; border: 0; }
  a { color: #1a73e8; }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

// Gmail shows an "Unsubscribe" link next to the sender for bulk mail. Prefer
// the https target from List-Unsubscribe, falling back to its mailto: target.
function unsubscribeUrl(header: string) {
  const targets = [...header.matchAll(/<([^>]+)>/g)].map((match) => match[1].trim());
  return targets.find((target) => /^https:\/\//i.test(target))
    ?? targets.find((target) => /^mailto:/i.test(target))
    ?? "";
}

/**
 * When the message landed in this mailbox: the timestamp of the topmost Received header (the
 * last hop, written by Google on delivery). Gmail's own list shows this time. internalDate can
 * equal the sender's Date header instead, which is minutes early for bulk mail. Falls back to
 * internalDate when there is no usable Received header.
 */
function deliveredAt(message: gmail_v1.Schema$Message) {
  const internal = Number(message.internalDate) || 0;
  const received = message.payload?.headers?.find((header) => header.name?.toLowerCase() === "received")?.value ?? "";
  const stamp = Date.parse(received.slice(received.lastIndexOf(";") + 1).trim());
  if (!received.includes(";") || Number.isNaN(stamp)) return internal;
  // A Received stamp far from internalDate is a broken server clock, not the delivery time.
  if (internal && (stamp < internal - 86_400_000 || stamp > internal + 7 * 86_400_000)) return internal;
  return stamp;
}

export function parseGmailMessage(message: gmail_v1.Schema$Message) {
  const headers = new Map(
    (message.payload?.headers ?? []).map((header) => [
      header.name?.toLowerCase() ?? "",
      header.value ?? "",
    ]),
  );

  // Prefer the HTML part: it is what Gmail itself renders, and what carries the
  // layout. The plain-text part is only a fallback for text-only messages, and
  // gets wrapped so every message renders through the same path.
  const htmlBody = findBodyByMimeType(message.payload, "text/html");
  const plainBody = findBodyByMimeType(message.payload, "text/plain");
  const { attachments, contentIds } = collectAttachments(
    message.id ?? "",
    message.payload,
    referencedContentIdsOf(htmlBody),
  );

  const content = htmlBody
    ? restoreInlineImages(sanitizeEmailHtml(htmlBody), contentIds).slice(0, MAX_HTML_LENGTH)
    : `<pre style="white-space: pre-wrap; font: inherit; margin: 0;">${escapeHtml(
        cleanPlainText(plainBody ?? message.snippet ?? ""),
      )}</pre>`;

  return {
    id: message.id ?? "",
    threadId: message.threadId ?? "",
    subject: headers.get("subject") || "(제목 없음)",
    from: headers.get("from") || "알 수 없는 발신자",
    date: headers.get("date") || "",
    /** When the message was delivered here (ms). Gmail shows this time, not the sender's Date header. */
    receivedAt: deliveredAt(message),
    /** Where replies should go when the sender asks (mailing lists, no-reply senders); empty when not set. */
    replyTo: headers.get("reply-to") || "",
    to: headers.get("to") || "",
    cc: headers.get("cc") || "",
    unsubscribeUrl: unsubscribeUrl(headers.get("list-unsubscribe") ?? ""),
    snippet: message.snippet ?? "",
    unread: message.labelIds?.includes("UNREAD") ?? false,
    starred: message.labelIds?.includes("STARRED") ?? false,
    draft: message.labelIds?.includes("DRAFT") ?? false,
    attachments,
    html: buildEmailDocument(content),
  };
}
