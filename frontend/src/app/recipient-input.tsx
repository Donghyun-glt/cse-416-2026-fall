"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { type MailContact, matchContacts } from "@/lib/mail-contacts";
import { initials } from "@/lib/initials";
import { Avatar } from "./ui";

// ----- Contact list -----
// Fetched once and shared by every recipient field; refreshed after a while so people the
// user has just written to start showing up.
const REFRESH_MS = 10 * 60_000;
let contactsLoad: { promise: Promise<MailContact[]>; at: number } | null = null;

export function loadContacts() {
  if (!contactsLoad || Date.now() - contactsLoad.at > REFRESH_MS) {
    const load = { at: Date.now(), promise: Promise.resolve([] as MailContact[]) };
    load.promise = fetch("/api/gmail/contacts")
      .then((response) => {
        if (!response.ok) throw new Error(`contacts_${response.status}`);
        return response.json() as Promise<{ contacts?: MailContact[] }>;
      })
      .then((data) => data.contacts ?? [])
      .catch(() => {
        if (contactsLoad === load) contactsLoad = null; // Try again next time instead of keeping a failure.
        return [];
      });
    contactsLoad = load;
  }
  return contactsLoad.promise;
}

/**
 * Puts the people a message was just sent to at the top of the suggestions at once,
 * instead of waiting for the list to be rebuilt from Gmail.
 */
export function rememberRecipients(...fields: string[]) {
  const sent = fields.join(",").split(/[,;]/).map((part) => part.match(/<([^<>\s]+@[^<>\s]+)>/)?.[1] ?? part.trim())
    .map((email) => email.toLowerCase()).filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
  if (!contactsLoad || sent.length === 0) return;
  const unique = [...new Set(sent)];
  contactsLoad.promise = contactsLoad.promise.then((list) => [
    ...unique.map((email) => list.find((contact) => contact.email === email) ?? { name: "", email }),
    ...list.filter((contact) => !unique.includes(contact.email)),
  ]);
}

function useContacts() {
  const [contacts, setContacts] = useState<MailContact[]>([]);
  useEffect(() => {
    let active = true;
    void loadContacts().then((list) => { if (active) setContacts(list); });
    return () => { active = false; };
  }, []);
  return contacts;
}

/** The recipient being typed: the part of the field between the separators around the caret. */
function tokenAt(value: string, caret: number) {
  const start = Math.max(value.lastIndexOf(",", caret - 1), value.lastIndexOf(";", caret - 1)) + 1;
  const ends = [value.indexOf(",", caret), value.indexOf(";", caret)].filter((index) => index >= 0);
  const end = ends.length ? Math.min(...ends) : value.length;
  return { start, end, text: value.slice(start, end) };
}

/**
 * A To/Cc/Bcc field that suggests people as the user types, like Gmail: a few letters of
 * a name or address bring up matching people from the user's mail. Arrow keys move through
 * the list, Enter or Tab picks one, and the field stays plain comma-separated text.
 */
export function RecipientInput({ value, onChange, className, ...inputProps }: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  "aria-label": string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const contacts = useContacts();
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [caret, setCaret] = useState(value.length);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const token = tokenAt(value, caret);
  const suggestions = useMemo(() => {
    const already = value.split(/[,;]/).map((part) => part.trim().toLowerCase()).filter(Boolean);
    return matchContacts(contacts, token.text, already);
  }, [contacts, token.text, value]);
  const showList = open && suggestions.length > 0;
  const activeIndex = Math.min(active, suggestions.length - 1);

  const pick = (contact: MailContact) => {
    const before = value.slice(0, token.start).replace(/\s*$/, "");
    const after = value.slice(token.end).replace(/^[,;\s]*/, "");
    const head = `${before}${before ? " " : ""}${contact.email}, `;
    const next = head + after;
    onChange(next);
    setOpen(false);
    setCaret(head.length);
    requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.setSelectionRange(head.length, head.length); });
  };

  return (
    <span className="relative flex min-w-0 flex-1">
      <input ref={inputRef} {...inputProps} value={value} type="text" inputMode="email" autoComplete="off" spellCheck={false}
        role="combobox" aria-expanded={showList} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={showList ? `${listId}-${activeIndex}` : undefined}
        onChange={(event) => { onChange(event.target.value); setCaret(event.target.selectionStart ?? event.target.value.length); setOpen(true); setActive(0); }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? value.length)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (!showList) return;
          if (event.key === "ArrowDown") { event.preventDefault(); setActive((activeIndex + 1) % suggestions.length); }
          else if (event.key === "ArrowUp") { event.preventDefault(); setActive((activeIndex - 1 + suggestions.length) % suggestions.length); }
          else if ((event.key === "Enter" || event.key === "Tab") && !event.nativeEvent.isComposing) { event.preventDefault(); pick(suggestions[activeIndex]); }
          else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); }
        }}
        className={className} />
      {showList && (
        <ul id={listId} role="listbox" className="absolute left-0 top-full z-30 mt-1 w-[min(380px,calc(100vw-48px))] overflow-hidden rounded-xl border border-mail-line bg-mail-surface py-1 shadow-[0_12px_32px_rgba(21,17,26,0.18)]">
          {suggestions.map((contact, index) => (
            <li key={contact.email} id={`${listId}-${index}`} role="option" aria-selected={index === activeIndex}
              // Picking with the mouse must not blur the field first (that would close the list).
              onMouseDown={(event) => { event.preventDefault(); pick(contact); }}
              onMouseEnter={() => setActive(index)}
              className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${index === activeIndex ? "bg-mail-hover" : ""}`}>
              <Avatar label={initials(contact.name || contact.email)} seed={contact.email} className="h-8 w-8 text-[10px]" />
              <span className="min-w-0 flex-1">
                {contact.name && <span className="block truncate text-[13px] font-semibold text-foreground">{contact.name}</span>}
                <span className={`block truncate ${contact.name ? "text-xs text-mail-secondary" : "text-[13px] text-foreground"}`}>{contact.email}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
