"use client";

import { useEffect, useId, useState } from "react";
import { AI_PROVIDERS, AI_PROVIDER_INFO, aiIssueWarning, modelName, type AiConnection, type AiProvider, type AiSettings } from "@/lib/ai-provider";
import { announceAiSettingsChange } from "@/lib/ai-issue-events";

// Each service in its own colours: Claude's coral, ChatGPT's black, Gemini's deep navy (darker than
// the bright blue in the Gemini mark, so the mark stays visible on it).
const BUTTON: Record<AiProvider, string> = {
  anthropic: "bg-[#d97757] text-white hover:bg-[#c4643f] focus-visible:ring-[#d97757]/40",
  openai: "bg-[#0d0d0d] text-white hover:bg-[#2a2a2a] focus-visible:ring-white/40 dark:ring-1 dark:ring-white/20",
  google: "bg-[#0e1a40] text-white hover:bg-[#18275a] focus-visible:ring-[#4c8df6]/40 dark:ring-1 dark:ring-white/20",
};

function Logo({ provider }: { provider: AiProvider }) {
  const [missing, setMissing] = useState(false);
  if (missing) return null;
  // Official marks go in public/brand/ (claude.svg, a white chatgpt.svg for the black button, and gemini.png,
// a 72 px copy of Google_Gemini_icon_2025.svg.webp so the button does not load the 960 px original).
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
  const [fallbacks, setFallbacks] = useState<string[]>([]); // The models tried next, in order, when that one is busy.
  const [loadFailed, setLoadFailed] = useState(false);
  const [editing, setEditing] = useState<AiProvider | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [keyView, setKeyView] = useState(false); // "My API key" picked without a key yet: show where to connect one.
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const titleId = useId(), keyId = useId();

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/profile/ai-provider", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null) as Partial<AiSettings> | null;
        if (!response.ok || !data || !("connection" in data)) throw new Error("load_failed");
        setConnection(data.connection ?? null); setModel(data.model ?? ""); setFallbacks(data.fallbacks ?? []);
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
      setConnection(data.connection); setModel(data.model ?? ""); setFallbacks(data.fallbacks ?? []); setEditing(null); setApiKey("");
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
      setConnection(data.connection); setModel(data.model ?? ""); setFallbacks(data.fallbacks ?? []);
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
      setConnection(null); setModel(data?.model ?? ""); setFallbacks(data?.fallbacks ?? []); setKeyView(false); setEditing(null);
      announceAiSettingsChange();
      setMessage({ kind: "ok", text: "Key removed. MailFlow uses its built-in AI." });
    } catch { setMessage({ kind: "error", text: "Couldn’t disconnect. Please try again." }); }
    finally { setBusy(false); }
  }

  const connected = connection ? AI_PROVIDER_INFO[connection.provider] : null;
  const usingKey = Boolean(connection?.active);
  // The key section (key card, connect buttons) shows only for "My API key": while the key is in use,
  // or after the user picked that card to connect one. In Built-in mode none of it is needed.
  const showKeySection = usingKey || keyView;
  const choose = (wantKey: boolean) => {
    if (busy) return;
    setMessage(null);
    if (!wantKey) { setKeyView(false); setEditing(null); if (usingKey) void switchMode(false); return; }
    setKeyView(true);
    if (connection) void switchMode(true); // A saved key: switch to it (and retry it if it was paused).
  };
  return (
    <section className="mt-6 border-t border-mail-line pt-5" aria-labelledby={titleId}>
      {/* The tab is already called "AI model", so the heading is for screen readers only. */}
      <h3 id={titleId} className="sr-only">AI model</h3>
      <p className="px-1 text-xs leading-5 text-mail-muted">Choose which AI writes summaries, priorities and drafts.</p>

      {/* Two cards, one per choice: the chosen one is outlined in purple with a check and "In use",
          so it is plain at a glance which AI runs, even with a key saved but switched off. */}
      <div role="radiogroup" aria-label="AI used by MailFlow" className="mt-3 grid grid-cols-2 gap-2">
        {([
          { key: false, title: "Built-in AI", detail: "MailFlow’s Gemini · free" },
          { key: true, title: connected ? `My ${connected.product} key` : "My API key", detail: connection && connected ? `${connected.company} · …${connection.keyHint}` : "Claude, ChatGPT or Gemini" },
        ] as const).map((option) => {
          const selected = option.key === showKeySection;
          // "In use" marks what actually runs: Built-in stays in use until a key is connected.
          const inUse = option.key === usingKey;
          return (
            <button key={String(option.key)} type="button" role="radio" aria-checked={selected} onClick={() => choose(option.key)}
              disabled={busy}
              className={`flex min-w-0 items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mail-accent ${selected
                ? "border-mail-accent bg-mail-accent-tint"
                : "border-mail-line hover:bg-mail-muted-surface disabled:opacity-50"} disabled:cursor-default`}>
              <span className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border ${selected ? "border-mail-accent bg-mail-accent text-white" : "border-mail-line-strong"}`} aria-hidden="true">
                {selected && <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="size-2.5"><path d="m3.5 8.5 3 3 6-7" /></svg>}
              </span>
              <span className="min-w-0">
                <span className={`block truncate text-[13px] font-bold ${selected ? "text-mail-accent" : "text-foreground"}`}>{option.title}</span>
                <span className="mt-0.5 block truncate text-[11px] text-mail-muted">{option.detail}</span>
                {inUse && <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-mail-surface px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-mail-accent">In use</span>}
              </span>
            </button>
          );
        })}
      </div>

      {/* What answers now: the first model, then the ones tried in turn when it is busy (never another service). */}
      <div className="mt-3 rounded-xl border border-mail-line px-3 py-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-mail-muted">Now running</p>
        <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold" title={model || undefined}>
          <span className={`size-1.5 rounded-full ${connection?.active && connection.issue ? "bg-mail-warning" : "bg-mail-success"}`} aria-hidden="true" />
          {model ? modelName(model) : connection === undefined ? (loadFailed ? "Couldn’t load" : "Loading…") : "—"}
        </p>
        {fallbacks.length > 0 && <p className="mt-1 text-[11px] leading-4 text-mail-muted">If it’s busy: {fallbacks.map(modelName).join(" → ")}</p>}
        <p className="mt-1.5 text-[11px] leading-4 text-mail-muted">
          {usingKey && connected
            ? `Runs on your ${connected.company} key only. If the key fails, you’ll see why; MailFlow never switches AI on its own.`
            : "MailFlow’s own Gemini models, free to use."}
        </p>
      </div>

      {showKeySection && (<>
        <h4 className="mt-5 px-1 text-xs font-semibold text-mail-muted">Your API key</h4>
        {!connection && <p className="mt-1 px-1 text-[11px] leading-4 text-mail-accent">Built-in AI stays in use until you connect a key.</p>}
        <p className="mt-1 px-1 text-[11px] leading-4 text-mail-muted">One key per account: Claude, ChatGPT or Gemini. Usage is billed to your API account, and the key stays saved when you switch to Built-in AI.</p>
        <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-mail-line px-3 py-2.5">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-semibold">{connection === undefined ? (loadFailed ? "Couldn’t load" : "Loading…") : connected ? connected.product : "No key connected"}</p>
            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-mail-muted">
              {connection && connected ? <>Key ending in {connection.keyHint}
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${connection.active ? "bg-mail-accent-tint text-mail-accent" : "bg-mail-muted-surface text-mail-muted"}`}>{connection.active ? "In use" : "Saved · not in use"}</span>
              </> : "Connect one below"}
            </p>
            {connection?.issue && (
              <p role="status" className="mt-1.5 rounded-md bg-mail-warning-tint px-2 py-1 text-[11px] leading-4 text-mail-warning">
                {aiIssueWarning(connection.provider, connection.issue.kind, connection.issue.until ? new Date(connection.issue.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : undefined).text}
                {" "}{connection.active ? "Your key is paused: use Built-in AI, or fix it and choose your key again to retry." : ""}
              </p>
            )}
          </div>
          {connection && <button type="button" onClick={() => void disconnect()} disabled={busy} className="shrink-0 rounded-lg border border-mail-line px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-mail-muted-surface disabled:opacity-50">Remove key</button>}
        </div>

        <div className="mt-2 grid grid-cols-3 gap-2">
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
      </>)}

      {loadFailed && connection === undefined && !message && <p role="alert" className="mt-2 px-1 text-xs text-mail-danger">Couldn’t load your AI setting. You can still connect a service.</p>}
      {message && <p role={message.kind === "error" ? "alert" : "status"} className={`mt-2 px-1 text-xs ${message.kind === "error" ? "text-mail-danger" : "text-mail-success"}`}>{message.text}</p>}
    </section>
  );
}
