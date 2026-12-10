"use client";

import { useState } from "react";
import { GOOGLE_REAUTH_ATTEMPT_KEY } from "@/lib/google-login";
import type { GoogleAccess, GoogleService } from "@/lib/google";

const SERVICES: { id: GoogleService; name: string; use: string }[] = [
  { id: "gmail", name: "Gmail", use: "Read, sort, reply to and send your mail" },
  { id: "calendar", name: "Google Calendar", use: "Show your events and add the ones you approve" },
];

/** Google's page where the user sees and removes every app with access to their account. */
const GOOGLE_CONNECTIONS_URL = "https://myaccount.google.com/connections";

/**
 * Settings → Google access: what MailFlow may use now, and one way to change it.
 *
 * "Change Google access" starts over (/api/google/disconnect): MailFlow's access is removed
 * at Google, then Google's consent page asks for Gmail and Calendar afresh, so the user
 * ticks exactly what they want. Signing out keeps the choices; this is the only reset.
 */
export function GoogleAccessSettings({ access }: { access: GoogleAccess | null }) {
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const granted = access ?? { gmail: true, calendar: true };

  async function changeAccess() {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      const response = await fetch("/api/google/disconnect", { method: "POST", mode: "same-origin" });
      const data = await response.json().catch(() => ({})) as { next?: string };
      if (!response.ok || !data.next) throw new Error("Disconnect failed");
      try { window.sessionStorage.removeItem(GOOGLE_REAUTH_ATTEMPT_KEY); } catch { /* storage may be blocked */ }
      window.location.replace(data.next);
    } catch {
      setError("Couldn’t reach Google, so nothing changed. Please try again.");
      setWorking(false);
    }
  }

  return (
    <section className="mt-6 border-t border-mail-line pt-5" aria-labelledby="google-access-title">
      <h3 id="google-access-title" className="px-1 text-xs font-semibold text-mail-muted">Google access</h3>
      <ul className="mt-3 space-y-2">
        {SERVICES.map((service) => {
          const on = granted[service.id];
          return (
            <li key={service.id} className="flex items-center justify-between gap-3 rounded-xl border border-mail-line px-3 py-2.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{service.name}</p>
                <p className="mt-0.5 text-xs text-mail-muted">{service.use}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${on ? "bg-mail-success-tint text-mail-success" : "bg-mail-muted-surface text-mail-muted"}`}>{on ? "On" : "Off"}</span>
            </li>
          );
        })}
      </ul>

      {confirming ? (
        <div className="mt-3 rounded-lg border border-mail-line bg-mail-muted-surface px-3 py-2.5 text-xs leading-5">
          <p>You’ll be signed out, then Google asks again for Gmail and Calendar. Tick the ones MailFlow may use.</p>
          <div className="mt-2 flex items-center gap-3">
            <button type="button" onClick={() => void changeAccess()} aria-disabled={working}
              className="rounded-lg bg-[#5944d8] px-3 py-1.5 font-bold text-white hover:bg-[#4936c2] aria-disabled:cursor-wait aria-disabled:opacity-70">{working ? "Opening Google…" : "Continue"}</button>
            <button type="button" onClick={() => setConfirming(false)} disabled={working} className="font-semibold text-mail-secondary hover:underline disabled:opacity-50">Cancel</button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1">
          <button type="button" onClick={() => { setError(""); setConfirming(true); }} disabled={!access}
            className="rounded-lg border border-mail-line px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-mail-muted-surface disabled:opacity-50">Change Google access</button>
          <a href={GOOGLE_CONNECTIONS_URL} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-mail-accent hover:underline">
            Review in your Google Account<span aria-hidden="true"> ↗</span><span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      )}
      {error && <p role="alert" className="mt-2 px-1 text-xs text-mail-danger">{error}</p>}
    </section>
  );
}
