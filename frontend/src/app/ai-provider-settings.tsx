"use client";

import { useEffect, useId, useState } from "react";
import { AI_PROVIDERS, AI_PROVIDER_INFO, aiIssueWarning, modelName, type AiConnection, type AiProvider, type AiSettings } from "@/lib/ai-provider";
import { announceAiSettingsChange } from "@/lib/ai-issue-events";

// Each service in its own colours: Claude's coral, ChatGPT's black, Gemini's blue.
const BUTTON: Record<AiProvider, string> = {
  anthropic: "bg-[#d97757] text-white hover:bg-[#c4643f] focus-visible:ring-[#d97757]/40",
  openai: "bg-[#0d0d0d] text-white hover:bg-[#2a2a2a] focus-visible:ring-white/40 dark:ring-1 dark:ring-white/20",
  google: "bg-[#1a73e8] text-white hover:bg-[#1765cc] focus-visible:ring-[#1a73e8]/40",
};

function Logo({ provider }: { provider: AiProvider }) {
  const [missing, setMissing] = useState(false);
  if (missing) return null;
  // Official marks go in public/brand/ (claude.svg, and a white chatgpt.svg for the black button).
  // eslint-disable-next-line @next/next/no-img-element -- A small static SVG; next/image adds nothing here.
  return <img src={AI_PROVIDER_INFO[provider].logo} alt="" width={18} height={18} className="h-[18px] w-[18px] shrink-0" onError={() => setMissing(true)} />;
}

const errorText = (provider: AiProvider, code: string) => {
  const { product, company, keyPrefix } = AI_PROVIDER_INFO[provider];
  if (code === "invalid_key_format") return `That doesn’t look like a ${product} API key. It starts with “${keyPrefix}”.`;
  if (code === "key_rejected") return `${company} rejected this key. Check that it is active and try again.`;
  if (code === "provider_unavailable") return `Couldn’t reach ${company} to check the key. Try again in a moment.`;
  if (code === "too_many_attempts") return "Too many keys tried. Wait about 10 minutes, then try again.";
  return "Couldn’t save. Please try again.";
};

/**
 * Settings: which AI MailFlow uses. Two modes, switched with the toggle:
 *   - Built-in AI: MailFlow's own Gemini models (the only mode until a key is connected).
 *   - Your key: every AI feature (summaries, priorities, drafts) runs on the user's one connected key,
 *     and only on it; switching back keeps the key stored for later.
 */
export function AiProviderSettings() {
  const [connection, setConnection] = useState<AiConnection | undefined>(undefined); // undefined = loading
  const [model, setModel] = useState(""); // The model MailFlow's AI runs on now, as the server reports it.
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState<AiProvider | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const titleId = useId(), keyId = useId();

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/profile/ai-provider", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null) as Partial<AiSettings> | null;
        if (!response.ok || !data || !("connection" in data)) throw new Error("load_failed");
        setConnection(data.connection ?? null); setModel(data.model ?? "");
      })
      .catch(() => { if (!controller.signal.aborted) setLoadFailed(true); });
    return () => controller.abort();
  }, []);

  const start = (provider: AiProvider) => { setEditing(provider); setApiKey(""); setMessage(null); };
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || busy || !apiKey.trim()) return;
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/profile/ai-provider", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: editing, apiKey }) });
      const data = await response.json().catch(() => null) as (Partial<AiSettings> & { error?: string }) | null;
      if (!response.ok || !data?.connection) throw new Error(data?.error ?? "save_failed");
      setConnection(data.connection); setModel(data.model ?? ""); setEditing(null); setApiKey("");
      announceAiSettingsChange();
      setMessage({ kind: "ok", text: `Connected. MailFlow’s AI now runs on ${data.model ? modelName(data.model) : AI_PROVIDER_INFO[data.connection.provider].product}.` });
    } catch (cause) { setMessage({ kind: "error", text: errorText(editing, cause instanceof Error ? cause.message : "") }); }
    finally { setBusy(false); }
  }
  async function switchMode(active: boolean) {
    // Choosing the key again while it is paused retries it (the server clears the problem).
    if (busy || !connection || (connection.active === active && !(active && connection.issue))) return;
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/profile/ai-provider", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active }) });
      const data = await response.json().catch(() => null) as (Partial<AiSettings> & { error?: string }) | null;
      if (!response.ok || !data?.connection) throw new Error(data?.error ?? "switch_failed");
      setConnection(data.connection); setModel(data.model ?? "");
      announceAiSettingsChange();
      setMessage({ kind: "ok", text: active ? `Now using your ${AI_PROVIDER_INFO[data.connection.provider].product} key.` : "Now using MailFlow’s built-in AI. Your key stays saved." });
    } catch { setMessage({ kind: "error", text: "Couldn’t switch. Please try again." }); }
    finally { setBusy(false); }
  }
  async function disconnect() {
    if (busy) return;
    setBusy(true); setMessage(null);
    try {
      const response = await fetch("/api/profile/ai-provider", { method: "DELETE" });
      if (!response.ok) throw new Error("disconnect_failed");
      const data = await response.json().catch(() => null) as Partial<AiSettings> | null;
      setConnection(null); setModel(data?.model ?? "");
      announceAiSettingsChange();
      setMessage({ kind: "ok", text: "Key removed. MailFlow uses its built-in AI." });
    } catch { setMessage({ kind: "error", text: "Couldn’t disconnect. Please try again." }); }
    finally { setBusy(false); }
  }

  const connected = connection ? AI_PROVIDER_INFO[connection.provider] : null;
  const usingKey = Boolean(connection?.active);
  const modeButton = (selected: boolean) => `flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${selected ? "bg-mail-surface text-foreground shadow-sm" : "text-mail-muted hover:text-foreground"}`;
  return (
    <section className="mt-6 border-t border-mail-line pt-5" aria-labelledby={titleId}>
      <h3 id={titleId} className="px-1 text-xs font-semibold text-mail-muted">AI model</h3>
      <p className="mt-1 px-1 text-xs leading-5 text-mail-muted">
        MailFlow uses its built-in AI. Connect one Claude, ChatGPT or Gemini API key to run every AI feature on that service instead; usage is billed to your API account. You can switch back and forth without removing the key.
      </p>

      <div role="radiogroup" aria-label="AI used by MailFlow" className="mt-3 flex gap-1 rounded-xl bg-mail-muted-surface p-1">
        <button type="button" role="radio" aria-checked={!usingKey} onClick={() => void switchMode(false)} disabled={busy || !connection} className={modeButton(!usingKey)}>Built-in AI</button>
        <button type="button" role="radio" aria-checked={usingKey} onClick={() => void switchMode(true)} disabled={busy || !connection}
          title={connection ? undefined : "Connect a key first"} className={modeButton(usingKey)}>
          {connected ? `My ${connected.product} key` : "My API key"}
        </button>
      </div>
      <p className="mt-1.5 px-1 text-[11px] leading-4 text-mail-muted">
        {usingKey && connected
          ? `Only your ${connected.product} key is used. If ${connected.company} is busy, a lighter ${connected.product} model answers on the same key; if the key fails, you’ll see why instead of MailFlow switching AI.`
          : connection ? "MailFlow’s own Gemini models answer. Your key stays saved but is not used." : "MailFlow’s own Gemini models answer. Connect a key below to use your own service."}
      </p>

      <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-mail-line px-3 py-2.5">
        <div className="min-w-0">
          <p className="text-sm font-semibold">{connection === undefined ? (loadFailed ? "Couldn’t load" : "Loading…") : connected ? connected.product : "No key connected"}</p>
          <p className="mt-0.5 text-xs text-mail-muted">{connection && connected ? `${connected.company} API key ending in ${connection.keyHint}${connection.active ? "" : " · saved, not in use"}` : "One key per account"}</p>
          {connection?.issue && (
            <p role="status" className="mt-1.5 rounded-md bg-mail-warning-tint px-2 py-1 text-[11px] leading-4 text-mail-warning">
              {aiIssueWarning(connection.provider, connection.issue.kind, connection.issue.until ? new Date(connection.issue.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : undefined).text}
              {" "}{connection.active ? "Your key is paused: use Built-in AI, or fix it and choose your key again to retry." : ""}
            </p>
          )}
          {model && <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-mail-muted-surface px-2 py-0.5 text-[11px] font-semibold text-mail-secondary" title={model}>
            <span className="h-1.5 w-1.5 rounded-full bg-mail-success" aria-hidden="true" />Model: {modelName(model)}
          </p>}
        </div>
        {connection && <button type="button" onClick={() => void disconnect()} disabled={busy} className="shrink-0 rounded-lg border border-mail-line px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-mail-muted-surface disabled:opacity-50">Remove key</button>}
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        {AI_PROVIDERS.map((provider) => (
          // Waits for the current state, but a failed load must not lock the buttons for good.
          <button key={provider} type="button" onClick={() => start(provider)} disabled={busy || (connection === undefined && !loadFailed)}
            aria-expanded={editing === provider}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-center text-[12px] font-bold leading-tight transition focus-visible:outline-none focus-visible:ring-4 disabled:opacity-50 ${BUTTON[provider]}`}>
            <Logo provider={provider} />
            {/* One key per account: connecting another service replaces the stored key. */}
            {connection?.provider === provider ? `Change ${AI_PROVIDER_INFO[provider].product} key` : connection ? `Switch to ${AI_PROVIDER_INFO[provider].product}` : `Connect ${AI_PROVIDER_INFO[provider].product}`}
          </button>
        ))}
      </div>

      {editing && (
        <form onSubmit={save} className="mt-3 rounded-lg border border-mail-line bg-mail-muted-surface px-3 py-3 text-xs leading-5">
          <label htmlFor={keyId} className="block font-semibold text-mail-secondary">{AI_PROVIDER_INFO[editing].company} API key</label>
          <input id={keyId} type="password" autoComplete="off" spellCheck={false} value={apiKey} onChange={(event) => setApiKey(event.target.value)}
            placeholder={`${AI_PROVIDER_INFO[editing].keyPrefix}…`} disabled={busy}
            className="mt-1 w-full rounded-lg border border-mail-line bg-mail-surface px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-mail-accent/40 disabled:opacity-60" />
          <p className="mt-2 text-mail-muted">
            An API key, not a {AI_PROVIDER_INFO[editing].subscription} subscription. Your email text is then sent to {AI_PROVIDER_INFO[editing].company} for AI features.{" "}
            <a href={AI_PROVIDER_INFO[editing].keyUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-mail-accent hover:underline">
              Get a key<span aria-hidden="true"> ↗</span><span className="sr-only"> (opens in a new tab)</span>
            </a>
            {AI_PROVIDER_INFO[editing].dataNote && <span className="mt-1 block">{AI_PROVIDER_INFO[editing].dataNote}</span>}
          </p>
          <p className="mt-2 rounded-md bg-mail-warning-tint px-2.5 py-2 text-mail-warning">
            <span className="font-semibold">Protect your spending:</span> create a key just for MailFlow and set a spending limit for it, so a mistake or misuse can never cost more than you chose.{" "}
            <a href={AI_PROVIDER_INFO[editing].limitsUrl} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
              Set a limit in the {AI_PROVIDER_INFO[editing].company} console<span aria-hidden="true"> ↗</span><span className="sr-only"> (opens in a new tab)</span>
            </a>
          </p>
          <div className="mt-2 flex items-center gap-3">
            <button type="submit" disabled={busy || !apiKey.trim()} className="rounded-lg bg-[#5944d8] px-3 py-1.5 font-bold text-white hover:bg-[#4936c2] disabled:opacity-50">{busy ? "Checking…" : "Save"}</button>
            <button type="button" onClick={() => setEditing(null)} disabled={busy} className="font-semibold text-mail-secondary hover:underline disabled:opacity-50">Cancel</button>
          </div>
        </form>
      )}
      {loadFailed && connection === undefined && !message && <p role="alert" className="mt-2 px-1 text-xs text-mail-danger">Couldn’t load your AI setting. You can still connect a service.</p>}
      {message && <p role={message.kind === "error" ? "alert" : "status"} className={`mt-2 px-1 text-xs ${message.kind === "error" ? "text-mail-danger" : "text-mail-success"}`}>{message.text}</p>}
    </section>
  );
}
