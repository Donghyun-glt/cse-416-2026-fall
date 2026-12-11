// Who a reply goes to, filled in the way Gmail does it. Shared by the composer (to fill the
// To/Cc fields the user can then change) and the send route (for replies sent without
// fields, such as the AI panel's "Send reply"). No I/O, so both run the same rules.
//
//   Reply      To: the Reply-To address, else the sender
//   Reply all  To: that address plus the original To; Cc: the original Cc
//   Answering a message the user sent goes to the people it went to, not back to the user.
// The user's own address is always left out, and each address appears once (whatever its capitals).

export type ReplySource = { from: string; replyTo?: string; to: string; cc: string };

/** The bare address in "Name <a@b.c>" or "a@b.c" (empty when there is none). */
export function addressOf(value: string) {
  const match = value.replace(/[\r\n]+/g, " ").match(/<([^<>\s]+@[^<>\s]+)>|([^\s,<>"]+@[^\s,<>"]+)/);
  return match?.[1] ?? match?.[2] ?? "";
}

/** The addresses in a header such as To or Cc. Commas inside quoted names ("Lim, D." <d@x>) do not split. */
export function addressList(value: string) {
  return value.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(addressOf).filter(Boolean);
}

export function replyRecipients(source: ReplySource, me: string, mode: "reply" | "replyAll"): { to: string[]; cc: string[] } {
  const self = me.trim().toLowerCase();
  const seen = new Set<string>(self ? [self] : []);
  const take = (addresses: string[]) => addresses.filter((address) => {
    const key = address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const fromMe = Boolean(self) && addressOf(source.from).toLowerCase() === self;
  if (fromMe) {
    const to = take(addressList(source.to));
    // A message the user sent only to themselves is answered to themselves.
    return { to: to.length > 0 ? to : [me.trim()], cc: mode === "replyAll" ? take(addressList(source.cc)) : [] };
  }
  const author = addressOf(source.replyTo || "") || addressOf(source.from);
  const to = take([author, ...(mode === "replyAll" ? addressList(source.to) : [])].filter(Boolean));
  return { to, cc: mode === "replyAll" ? take(addressList(source.cc)) : [] };
}
