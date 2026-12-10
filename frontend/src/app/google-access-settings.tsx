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

type Removal = GoogleService | "all";

/**
 * Settings → Google access: what MailFlow may use, and a way to take each part back.
 *
 * Google revokes a grant only as a whole, so removing one service ends all of MailFlow's
 * access and then goes straight to Google's consent screen for the service that is kept
 * (/api/google/disconnect). The confirmation says so before anything happens.
 */
export function GoogleAccessSettings({ access }: { access: GoogleAccess | null }) {
  const [confirming, setConfirming] = useState<Removal | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const granted = access ?? { gmail: true, calendar: true };

  async function remove(removal: Removal) {
    if (working) return;
    setWorking(true);
    setError("");
    const keep = removal === "all" ? [] : SERVICES.map((service) => service.id).filter((id) => id !== removal && granted[id]);
    try {
      const response = await fetch("/api/google/disconnect", {
        method: "POST",
        mode: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keep }),
      });
      const data = await response.json().catch(() => ({})) as { next?: string };
      if (!response.ok || !data.next) throw new Error("Disconnect failed");
      try { window.sessionStorage.removeItem(GOOGLE_REAUTH_ATTEMPT_KEY); } catch { /* storage may be blocked */ }
      window.location.replace(data.next);
    } catch {
      setError("Couldn’t reach Google, so nothing was removed. Please try again.");
      setWorking(false);
    }
  }

  function explain(removal: Removal) {
    if (removal === "all") return "MailFlow’s access to your Google account ends now and you are signed out. Your MailFlow settings stay; signing in again asks Google for access afresh.";
    const kept = SERVICES.filter((service) => service.id !== removal && granted[service.id]);
    if (kept.length === 0) return "This is the only Google service MailFlow uses, so removing it also signs you out.";
    const rest = kept.map((service) => service.name).join(" and ");
    return `Google doesn’t let an app give back just one permission, so MailFlow ends all of its Google access first. Google’s permission page then opens and asks only for ${rest}: tick its checkbox there, or ${rest} stays off too. If you close that page instead, you are signed out and nothing stays connected.`;
  }

  const confirmBox = (removal: Removal, label: string) => confirming === removal && (
    <div className="mt-2 rounded-lg border border-mail-danger-line bg-mail-danger-tint px-3 py-2.5 text-xs leading-5 text-mail-danger">
      <p>{explain(removal)}</p>
      <div className="mt-2 flex items-center gap-3">
        <button type="button" onClick={() => void remove(removal)} aria-disabled={working} className="rounded-lg bg-mail-danger px-3 py-1.5 font-bold text-white aria-disabled:cursor-wait aria-disabled:opacity-70">{working ? "Removing…" : label}</button>
        <button type="button" onClick={() => setConfirming(null)} disabled={working} className="font-semibold hover:underline disabled:opacity-50">Cancel</button>
      </div>
    </div>
  );

  return (
    <section className="mt-6 border-t border-mail-line pt-5" aria-labelledby="google-access-title">
      <h3 id="google-access-title" className="px-1 text-xs font-semibold text-mail-muted">Google access</h3>
      <p className="mt-1 px-1 text-xs leading-5 text-mail-muted">What MailFlow may use in your Google account. Turn either off at any time and back on later.</p>
      <ul className="mt-3 space-y-2">
        {SERVICES.map((service) => {
          const on = granted[service.id];
          return (
            <li key={service.id} className="rounded-xl border border-mail-line px-3 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-semibold">
                    {service.name}
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${on ? "bg-mail-success-tint text-mail-success" : "bg-mail-muted-surface text-mail-muted"}`}>{on ? "On" : "Off"}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-mail-muted">{service.use}</p>
                </div>
                {on ? (
                  <button type="button" onClick={() => { setError(""); setConfirming(service.id); }} disabled={working || !access}
                    className="shrink-0 text-xs font-semibold text-mail-danger hover:underline disabled:opacity-50">Remove access</button>
                ) : (
                  <a href={`/api/google/connect?services=${service.id}`} className="shrink-0 text-xs font-semibold text-mail-accent hover:underline">Connect</a>
                )}
              </div>
              {confirmBox(service.id, `Remove ${service.name} access`)}
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-1">
        <button type="button" onClick={() => { setError(""); setConfirming("all"); }} disabled={working}
          className="text-xs font-semibold text-mail-danger hover:underline disabled:opacity-50">Disconnect Google account</button>
        <a href={GOOGLE_CONNECTIONS_URL} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-mail-accent hover:underline">
          Review in your Google Account<span aria-hidden="true"> ↗</span><span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
      {confirmBox("all", "Disconnect")}
      {error && <p role="alert" className="mt-2 px-1 text-xs text-mail-danger">{error}</p>}
    </section>
  );
}
