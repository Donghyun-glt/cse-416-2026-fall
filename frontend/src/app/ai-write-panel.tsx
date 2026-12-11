"use client";

import { useEffect, useRef, useState } from "react";
import type { ReplyLength, ReplyTone } from "@/lib/reply-draft";
import { chip, primaryButton } from "./ui";
import { GIcon } from "./mail-detail";

// The same three tone and length steps as the AI reply panel in the message view.
const AI_TONES: [ReplyTone, string][] = [["friendly", "Casual"], ["professional", "Polite"], ["formal", "Formal"]];
const AI_LENGTHS: [ReplyLength, string][] = [["short", "Short"], ["medium", "Medium"], ["long", "Detailed"]];
// Gemini is often briefly overloaded; the request is quietly tried again a few times first.
export const AI_ATTEMPTS = 3;
export const AI_MAX_WAIT_SECONDS = 8;
export const aiWriteErrors: Record<string, string> = {
  ai_rate_limited: "AI is busy right now. Try again in a moment.",
  ai_user_limit: "You’ve reached MailFlow’s AI limit for now. Try again later.",
  ai_provider_account: "Your connected AI service refused the request. Check the API key or its credit, or switch to Built-in AI in Settings.",
  ai_unavailable: "AI is overloaded right now (Gemini is turning requests away). Try again in a minute.",
  ai_not_configured: "AI drafting is not configured on this server.",
  ai_empty_response: "AI did not return a draft. Try rephrasing your request.",
  gmail_fetch_failed: "Could not load the original message for the AI draft. Try again.",
};

export type AiWriteInput = {
  instructions: string;
  tone: ReplyTone;
  length: ReplyLength;
  signal: AbortSignal;
  /** Reports a retry while Gemini is busy ("Trying again (2 of 3)"). */
  onRetry: (nextAttempt: number) => void;
};

/**
 * State of a "Write with AI" panel: the request, tone and length, the running request
 * (cancellable), its error, and one step of undo. `write` asks the AI and puts its text
 * in the editor; `snapshot`/`restore` save and bring back what was there before.
 */
export function useAiWriter<T>({ write, snapshot, restore }: {
  write: (input: AiWriteInput) => Promise<void>;
  snapshot: () => T;
  restore: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState("");
  const [tone, setTone] = useState<ReplyTone>("professional");
  const [length, setLength] = useState<ReplyLength>("medium");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState("");
  const [undo, setUndo] = useState<{ value: T } | null>(null);
  const abort = useRef<AbortController | null>(null);
  // Closing the composer stops a request that is still running or waiting to retry.
  useEffect(() => () => abort.current?.abort(), []);

  const run = async () => {
    const instructions = request.trim();
    if (!instructions || busy) return;
    setBusy(true);
    setError("");
    setRetry("");
    const controller = new AbortController();
    abort.current = controller;
    const before = snapshot();
    try {
      await write({ instructions, tone, length, signal: controller.signal, onRetry: (next) => setRetry(`AI is busy. Trying again (${next} of ${AI_ATTEMPTS})…`) });
      setUndo({ value: before });
      // The request stays in the box, so it can be tweaked and sent again.
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "AI could not write a draft. Try again.");
    } finally {
      if (abort.current === controller) abort.current = null;
      setBusy(false);
      setRetry("");
    }
  };
  const cancel = () => abort.current?.abort();
  const undoLast = () => {
    if (!undo) return;
    restore(undo.value);
    setUndo(null);
  };
  const close = () => { cancel(); setOpen(false); };
  return { open, setOpen, close, request, setRequest, tone, setTone, length, setLength, busy, error, retry, canUndo: Boolean(undo), run, cancel, undo: undoLast };
}

export type AiWriter = ReturnType<typeof useAiWriter>;

/** The "✦ Write with AI" panel: what to write, tone, length, and Write / Revise. */
export function AiWritePanel({ ai, hasDraft, emptyPlaceholder, revisePlaceholder, maxLength = 1000, className = "" }: {
  ai: AiWriter;
  /** Whether the editor already holds text (the button then revises it). */
  hasDraft: boolean;
  emptyPlaceholder: string;
  revisePlaceholder: string;
  maxLength?: number;
  className?: string;
}) {
  if (!ai.open) return null;
  return (
    <div className={`bg-gradient-to-b from-mail-accent-tint/70 to-transparent px-4 py-3 ${className}`} role="group" aria-label="Write with AI">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-mail-accent">✦ Write with AI</span>
        <button type="button" onClick={ai.close} aria-label="Close Write with AI" className="flex h-6 w-6 items-center justify-center rounded-full text-mail-secondary hover:bg-mail-hover"><GIcon name="close" className="h-3.5 w-3.5" /></button>
      </div>
      <textarea value={ai.request} onChange={(event) => ai.setRequest(event.target.value)} rows={2} maxLength={maxLength} disabled={ai.busy} autoFocus
        onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); event.stopPropagation(); void ai.run(); } }}
        aria-label="What should this email say?"
        placeholder={hasDraft ? revisePlaceholder : emptyPlaceholder}
        className="block w-full resize-none rounded-[10px] border border-mail-line bg-mail-surface px-3 py-2 text-[13px] leading-5 text-foreground outline-none placeholder:text-mail-muted focus:border-mail-accent-line focus:ring-2 focus:ring-mail-accent/20 disabled:opacity-60" />
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex items-center gap-1" role="radiogroup" aria-label="Tone">
          {AI_TONES.map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={ai.tone === value} onClick={() => ai.setTone(value)} className={`${chip(ai.tone === value)} h-7 px-2.5`}>{label}</button>)}
        </span>
        <span className="flex items-center gap-1" role="radiogroup" aria-label="Length">
          {AI_LENGTHS.map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={ai.length === value} onClick={() => ai.setLength(value)} className={`${chip(ai.length === value)} h-7 px-2.5`}>{label}</button>)}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {ai.canUndo && !ai.busy && <button type="button" onClick={ai.undo} className="text-xs font-bold text-mail-secondary underline-offset-2 hover:underline">Undo</button>}
          {ai.busy && <button type="button" onClick={ai.cancel} className="text-xs font-bold text-mail-secondary underline-offset-2 hover:underline">Cancel</button>}
          <button type="button" onClick={() => void ai.run()} disabled={!ai.request.trim() || ai.busy} className={`${primaryButton} h-8 px-3 py-0 text-xs`}>
            {ai.busy ? "Writing…" : hasDraft ? "✦ Revise" : "✦ Write draft"}
          </button>
        </span>
      </div>
      {ai.retry && <p role="status" className="mt-2 text-xs text-mail-accent">{ai.retry}</p>}
      {ai.error && <p role="alert" className="mt-2 text-xs text-mail-danger">{ai.error}</p>}
      {ai.canUndo && !ai.error && !ai.busy && <p role="status" className="mt-2 text-xs text-mail-muted">AI wrote this draft. Check it before you send.</p>}
    </div>
  );
}

/** The toggle in a composer's bottom bar. */
export function AiWriteButton({ ai }: { ai: AiWriter }) {
  return (
    <button type="button" onClick={() => ai.setOpen((open) => !open)} aria-expanded={ai.open} title="Write with AI"
      className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-extrabold transition ${ai.open ? "bg-mail-accent-tint text-mail-accent" : "text-mail-accent hover:bg-mail-accent-tint"}`}>
      <GIcon name="sparkle" className="h-4 w-4" /><span className="hidden sm:inline">Write with AI</span>
    </button>
  );
}
