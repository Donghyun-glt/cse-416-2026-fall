// Minimal Gemini API client. Uses the REST endpoint directly so no extra
// dependency is needed; the free tier of gemini-3.5-flash-lite is enough for
// development and testing (see .env.example for GEMINI_API_KEY).
//
// Free-tier limits (requests/minute, requests/day) are counted per model, so GEMINI_MODELS
// lists several models, best first: a request that a model refuses with 429 goes straight to
// the next one, and the refusing model is skipped for a while (see cooldownUntil below).
// GEMINI_MODEL (a single name) still works when GEMINI_MODELS is not set.

const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/** `provider_account`: the user's own connected service refused the key or has no credit (see llm.ts). */
export type GeminiErrorCode = "not_configured" | "rate_limited" | "request_failed" | "empty_response" | "provider_account";

// No TS parameter properties here: the test runner loads .ts files with Node's
// strip-only type stripping, which rejects that syntax.
export class GeminiError extends Error {
  readonly status: number;
  readonly code: GeminiErrorCode;
  /** True when the same request may well succeed a little later (Gemini overloaded, empty answer). */
  readonly retryable: boolean;
  /** For a 429: how long this model should be skipped, in ms (0 when unknown or not a 429). */
  readonly cooldownMs: number;

  constructor(message: string, status: number, code: GeminiErrorCode, retryable = false, cooldownMs = 0) {
    super(message);
    this.name = "GeminiError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.cooldownMs = cooldownMs;
  }
}

const RETRY_DELAY_MS = 1500;
// Finish reasons that mean the model will not answer this prompt at all, so asking again is pointless.
const REFUSED = new Set(["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"]);

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}

/** Models to try, best first: GEMINI_MODELS (comma separated), else GEMINI_MODEL, else the default. */
export function geminiModels(): string[] {
  const listed = (process.env.GEMINI_MODELS ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  if (listed.length > 0) return Array.from(new Set(listed));
  return [process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL];
}

/** The first (preferred) model. It stays the same whichever model actually answered, so cache keys built from it are stable. */
export function geminiModel() {
  return geminiModels()[0];
}

// When a model answers 429 it is skipped until this time (ms since epoch). Kept in server memory:
// each serverless instance learns it on its own, which only costs the odd extra 429.
const cooldownUntil = new Map<string, number>();
const DEFAULT_COOLDOWN_MS = 60_000;

/** ms from `now` until the next midnight in Pacific time, when Gemini's daily request quota resets. */
function msUntilPacificMidnight(now: number) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(new Date(now));
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  const elapsedSeconds = part("hour") * 3600 + part("minute") * 60 + part("second");
  return Math.max((86_400 - elapsedSeconds) * 1000, DEFAULT_COOLDOWN_MS);
}

/**
 * How long to skip a model after a 429. A per-day quota (quotaId contains "PerDay") lasts until the
 * daily reset; otherwise the retry delay Gemini suggests, else a minute (the per-minute quotas).
 */
function rateLimitCooldownMs(error: GenerateContentResponse["error"], now: number) {
  const details = error?.details ?? [];
  const quotaIds = details.flatMap((detail) => detail.violations ?? []).map((violation) => violation.quotaId ?? "");
  if (quotaIds.some((id) => /PerDay/i.test(id))) return msUntilPacificMidnight(now);
  const suggested = parseFloat(details.map((detail) => detail.retryDelay).find(Boolean) ?? "");
  if (suggested > 0) return Math.min(Math.max(Math.ceil(suggested) * 1000, 5_000), 120_000);
  return DEFAULT_COOLDOWN_MS;
}

export type GenerateOptions = {
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  /**
   * Longest wait for one attempt. When Gemini is overloaded it can hold a request for
   * most of a minute before refusing it; ending that attempt early leaves time for the retry.
   */
  attemptTimeoutMs?: number;
  responseJsonSchema?: Record<string, unknown>;
};

type GenerateContentResponse = {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  error?: {
    message?: string;
    details?: Array<{ retryDelay?: string; violations?: Array<{ quotaId?: string }> }>;
  };
};

export async function generateText(prompt: string, options: GenerateOptions = {}): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "your-gemini-api-key") {
    throw new GeminiError("GEMINI_API_KEY is not configured.", 500, "not_configured");
  }

  // Gemini sometimes answers 500/503 ("overloaded"), hangs, or returns no text for a
  // request that works a moment later, so after a whole pass over the models that failed
  // this way, one quick second pass hides most of those failures.
  // The caller's signal bounds both passes together.
  try {
    return await tryModels(apiKey, prompt, options);
  } catch (error) {
    if (!(error instanceof GeminiError) || !error.retryable || options.signal?.aborted) throw error;
    await wait(RETRY_DELAY_MS, options.signal).catch(() => { throw timedOut(); });
    return tryModels(apiKey, prompt, options);
  }
}

/**
 * One pass over the models that are not cooling down, best first. A 429 or a temporary failure
 * moves on to the next model (a 429 also puts that model on cooldown); anything else, such as a
 * rejected request or a refused prompt, is final. When no model is left, the error to report is
 * a temporary failure if there was one (worth a second pass), else the rate limit.
 */
async function tryModels(apiKey: string, prompt: string, options: GenerateOptions): Promise<string> {
  const ready = geminiModels().filter((model) => (cooldownUntil.get(model) ?? 0) <= Date.now());
  if (ready.length === 0) {
    throw new GeminiError("Gemini rate limit reached on every model. Try again in a moment.", 429, "rate_limited");
  }

  let lastError: GeminiError | undefined;
  for (const model of ready) {
    try {
      return await attempt(apiKey, model, prompt, options);
    } catch (error) {
      if (!(error instanceof GeminiError)) throw error;
      if (error.code === "rate_limited") {
        cooldownUntil.set(model, Date.now() + (error.cooldownMs || DEFAULT_COOLDOWN_MS));
      } else if (!error.retryable) {
        throw error;
      }
      if (options.signal?.aborted) throw error;
      if (!lastError?.retryable) lastError = error;
    }
  }
  throw lastError as GeminiError;
}

function timedOut() {
  return new GeminiError("Gemini did not answer in time (it is probably overloaded).", 504, "request_failed", true);
}

/**
 * One request on a key and model the caller chooses: a user's own Gemini key (llm.ts). It skips the
 * built-in model list and its cooldowns, which belong to MailFlow's shared free-tier key.
 */
export function generateWithKey(apiKey: string, model: string, prompt: string, options: GenerateOptions = {}): Promise<string> {
  return attempt(apiKey, model, prompt, options);
}

/** One request, ended early by attemptTimeoutMs; running out of time counts as a temporary failure. */
async function attempt(apiKey: string, model: string, prompt: string, options: GenerateOptions): Promise<string> {
  const signals = [options.signal, options.attemptTimeoutMs ? AbortSignal.timeout(options.attemptTimeoutMs) : undefined].filter((signal): signal is AbortSignal => Boolean(signal));
  const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
  try {
    return await requestText(apiKey, model, prompt, { ...options, signal });
  } catch (error) {
    if (signal?.aborted && !(error instanceof GeminiError)) throw timedOut();
    throw error;
  }
}

async function requestText(apiKey: string, model: string, prompt: string, options: GenerateOptions): Promise<string> {
  const response = await fetch(`${API_BASE}/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: options.temperature ?? 0.7,
        maxOutputTokens: options.maxOutputTokens ?? 1024,
        ...(options.responseJsonSchema ? { responseMimeType: "application/json", responseJsonSchema: options.responseJsonSchema } : {}),
      },
    }),
    signal: options.signal,
  });

  const data = await response.json().catch(() => ({})) as GenerateContentResponse;
  if (response.status === 429) {
    throw new GeminiError("Gemini rate limit reached. Try again in a moment.", 429, "rate_limited", false, rateLimitCooldownMs(data.error, Date.now()));
  }
  if (!response.ok) {
    throw new GeminiError(data.error?.message ?? `Gemini request failed (${response.status}).`, response.status, "request_failed", response.status >= 500);
  }

  const candidate = data.candidates?.[0];
  const text = (candidate?.content?.parts ?? []).map((part) => part.text ?? "").join("").trim();
  if (!text) {
    const reason = candidate?.finishReason ?? "none";
    throw new GeminiError(`Gemini returned an empty response (finish reason: ${reason}).`, 502, "empty_response", !REFUSED.has(reason));
  }
  return text;
}
