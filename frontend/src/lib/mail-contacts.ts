/** Someone the user has mailed with, for recipient autocomplete in the composers. */
export type MailContact = { name: string; email: string };

// Mailbox-only addresses: nobody reads mail sent to them, so they are never suggested.
const UNREPLYABLE = /^(?:no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster|bounces?)(?:[+@-]|$)/i;

/**
 * Every address in a To/Cc/From header, with its display name when there is one:
 * `"Kim, Jane" <jane@x.com>, bob@y.com` gives Jane's and Bob's entries.
 */
export function parseAddressHeader(value: string): MailContact[] {
  const result: MailContact[] = [];
  const pattern = /(?:"((?:[^"\\]|\\.)*)"|([^",<>]*?))\s*<([^<>\s]+@[^<>\s]+)>|([^\s,;<>"]+@[^\s,;<>"]+)/g;
  for (const match of value.matchAll(pattern)) {
    const email = (match[3] ?? match[4] ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    const name = (match[1] ?? match[2] ?? "").replace(/\\(.)/g, "$1").replace(/^[\s,;]+|\s+$/g, "").replace(/^'(.*)'$/, "$1");
    result.push({ name: name.includes("@") ? "" : name, email });
  }
  return result;
}

type Tally = { name: string; email: string; score: number; last: number };

/**
 * Ranks the people in a set of messages like Gmail's suggestions: people the user has
 * written to count three times as much as people who wrote to the user, and recent
 * mail counts more than old mail. The user's own address and no-reply addresses are left out.
 */
export function rankContacts(messages: { sent: boolean; date: number; addresses: MailContact[] }[], myEmail: string, limit = 500): MailContact[] {
  const me = myEmail.trim().toLowerCase();
  const now = Date.now();
  const people = new Map<string, Tally>();
  for (const message of messages) {
    // Mail from the last month counts fully; a year-old message about a third as much.
    const ageDays = Math.max(0, (now - message.date) / 86_400_000);
    const weight = (message.sent ? 3 : 1) / (1 + ageDays / 180);
    for (const { name, email } of message.addresses) {
      if (email === me || UNREPLYABLE.test(email)) continue;
      const entry = people.get(email) ?? { name: "", email, score: 0, last: 0 };
      entry.score += weight;
      // The most recent display name wins (people fix or change theirs).
      if (name && message.date >= entry.last) entry.name = name;
      entry.last = Math.max(entry.last, message.date);
      people.set(email, entry);
    }
  }
  return [...people.values()]
    .sort((a, b) => b.score - a.score || b.last - a.last)
    .slice(0, limit)
    .map(({ name, email }) => ({ name, email }));
}

/**
 * Suggestions for what has been typed so far: contacts whose address, or any word of
 * whose name, starts with it (so "ki" finds "Jane Kim" and "kim.j@..."), best-ranked first.
 * Addresses already in the field are skipped.
 */
export function matchContacts(contacts: readonly MailContact[], typed: string, exclude: readonly string[] = [], limit = 6): MailContact[] {
  const needle = typed.trim().toLowerCase();
  if (!needle) return [];
  const skip = new Set(exclude.map((value) => value.toLowerCase()));
  const result: MailContact[] = [];
  for (const contact of contacts) {
    if (skip.has(contact.email)) continue;
    const words = [contact.email, ...contact.email.split("@")[0].split(/[._-]/), ...contact.name.toLowerCase().split(/\s+/), contact.name.toLowerCase()];
    if (words.some((word) => word.startsWith(needle))) result.push(contact);
    if (result.length === limit) break;
  }
  return result;
}
