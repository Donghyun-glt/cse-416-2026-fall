"use client";

import { useEffect, useState } from "react";
import { AI_PROVIDER_INFO, aiIssueWarning, type AiConnection, type AiSettings } from "@/lib/ai-provider";
import { AI_SETTINGS_EVENT, announceAiSettingsChange } from "@/lib/ai-issue-events";

/** The stored connection, or undefined when it cannot be read (no banner then; each feature still shows its own error). */
async function readConnection(signal: AbortSignal): Promise<AiConnection | undefined> {
  try {
    const response = await fetch("/api/profile/ai-provider", { cache: "no-store", signal });
    const data = await response.json().catch(() => null) as Partial<AiSettings> | null;
    return response.ok && data && "connection" in data ? data.connection ?? null : undefined;
  } catch { return undefined; }
}

/**
 * A banner above every mail screen while the user's own AI key is paused by a problem (rejected,
 * out of credit, a Gemini key's daily quota used up), in that service's words. The key is used
 * only by the user's choice, so nothing switches automatically: "Use Built-in AI" switches to
 * MailFlow's models, "Try again" clears the problem after the user fixed it.
 */
export function AiIssueBanner() {
  const [connection, setConnection] = useState<AiConnection>(null);
  const [dismissed, setDismissed] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let controller = new AbortController();
    const read = () => {
      controller.abort(); controller = new AbortController();
      readConnection(controller.signal).then((next) => { if (next !== undefined) setConnection(next); });
    };
    read();
    window.addEventListener(AI_SETTINGS_EVENT, read);
    return () => { controller.abort(); window.removeEventListener(AI_SETTINGS_EVENT, read); };
  }, []);

  const issue = connection?.active ? connection.issue : null;
  if (!connection || !issue) return null;
  const issueId = `${connection.provider}:${issue.kind}:${issue.until ?? ""}`;
  if (dismissed === issueId) return null;

  const resetsAt = issue.until ? new Date(issue.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : undefined;
  const warning = aiIssueWarning(connection.provider, issue.kind, resetsAt);
  const { product } = AI_PROVIDER_INFO[connection.provider];

  async function switchKey(active: boolean) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/profile/ai-provider", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active }) });
      const data = await response.json().catch(() => null) as Partial<AiSettings> | null;
      if (!response.ok || !data || !("connection" in data)) throw new Error("switch_failed");
      setConnection(data.connection ?? null);
      announceAiSettingsChange();
    } catch { setError("Couldn’t change the AI setting. Please try again."); }
    finally { setBusy(false); }
  }

  return (
    <div role="alert" className="mb-5 rounded-[14px] border border-mail-line bg-mail-warning-tint px-4 py-3 text-sm text-mail-warning">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 leading-5"><span className="font-bold">{product} is paused.</span> {warning.text}</p>
        <button type="button" onClick={() => setDismissed(issueId)} aria-label="Dismiss" className="shrink-0 rounded-full px-2 text-lg leading-none hover:bg-mail-surface">×</button>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void switchKey(false)} disabled={busy} className="rounded-lg bg-[#5944d8] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#4936c2] disabled:opacity-50">Use Built-in AI</button>
        <a href={warning.fixUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-mail-line bg-mail-surface px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-mail-muted-surface">
          {warning.fixLabel}<span aria-hidden="true"> ↗</span><span className="sr-only"> (opens in a new tab)</span>
        </a>
        <button type="button" onClick={() => void switchKey(true)} disabled={busy} className="rounded-lg px-3 py-1.5 text-xs font-semibold hover:underline disabled:opacity-50">I fixed it, try again</button>
      </div>
      {error && <p className="mt-2 text-xs text-mail-danger">{error}</p>}
    </div>
  );
}
