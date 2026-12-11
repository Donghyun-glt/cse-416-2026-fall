// Every AI request MailFlow makes goes through here. There are two modes, which the user
// switches between in Settings:
//   - Built-in AI (no key connected, or the connected key switched off): MailFlow's own Gemini
//     free-tier models, tried in turn by gemini.ts (GEMINI_MODELS).
//   - Your key (Claude, ChatGPT or Gemini): only the user's own key is used. A model that is busy or down hands the request
//     to a lighter model of the same service on the same key; nothing ever goes to the built-in
//     Gemini models, so the user's mail reaches only the service they chose.
// Failures are reported as GeminiError with the same codes, so the routes' retry and error
// handling works the same whichever service answered.
//
// When the key itself stops working (rejected, out of credit, a Gemini key's daily quota used
// up) the problem is recorded with the key (AiAccountError.issue), Settings and the banner show
// it in that service's words, and requests stop going to the service until it can work again
// (the user changes the key or switches back to it, or the recorded time passes).
import Anthropic from "@anthropic-ai/sdk";
import { GeminiError, generateText as generateWithGemini, generateWithKey as generateWithGeminiKey, geminiModel, geminiModels, type GenerateOptions } from "./gemini";
import { AI_PROVIDER_INFO, issueStands, type AiIssue, type AiIssueKind, type AiProvider, type AiProviderInfo } from "./ai-provider";
import { clearAiProviderIssue, getAiProvider, recordAiProviderIssue } from "./mailflow-db";

/** `userId` and `issue` come from aiChoiceFor: whose key it is (to record problems) and what is already known to be wrong with it. */
export type AiChoice = { provider: AiProvider; apiKey: string; userId?: number; issue?: AiIssue | null } | null;

/** The user's key cannot work as it is: an account problem (provider_account) of a known kind. */
export class AiAccountError extends GeminiError {
  readonly issue: AiIssueKind;
  /** When to try the key again (ms since epoch), or null: not until the user changes something. */
  readonly retryAt: number | null;
  constructor(message: string, status: number, issue: AiIssueKind, retryAt: number | null = null) {
    super(message, status, "provider_account");
    this.issue = issue;
    this.retryAt = retryAt;
  }
}

// After "no credit", the key is tried again this long after: enough to stop a burst of failing
// requests, short enough that adding credit takes effect soon (switching back to the key also retries at once).
const NO_CREDIT_PAUSE_MS = 10 * 60_000;
// A 429 that holds a Gemini model this long is its daily quota, not a busy minute.
const DAILY_QUOTA_MIN_MS = 10 * 60_000;

const envModel = (name: string, fallback: string) => process.env[name]?.trim() || fallback;

/** The models a request may use on the user's key, best first: the service's main model, then its lighter one. */
export function providerModels(provider: AiProvider): string[] {
  const info = AI_PROVIDER_INFO[provider];
  return Array.from(new Set([envModel(info.modelEnv, info.model), envModel(info.fallbackModelEnv, info.fallbackModel)]));
}

/** The service this user's AI requests go to: their key if connected and switched on, else null (built-in models). Never throws. */
export async function aiChoiceFor(userId: number | null): Promise<AiChoice> {
  if (userId === null) return null;
  try {
    const stored = await getAiProvider(userId);
    return stored?.active ? { provider: stored.provider, apiKey: stored.apiKey, userId, issue: stored.issue } : null;
  } catch (error) {
    console.error("AI provider could not be read; using the built-in models", error instanceof Error ? error.message : error);
    return null;
  }
}

/** The model a choice tries first, for cache keys and the `model` field the routes return. */
export function aiModel(choice: AiChoice) {
  return choice ? providerModels(choice.provider)[0] : geminiModel();
}

/** The models tried after the first one, in order, for Settings (the built-in list, or the service's lighter model). */
export function aiFallbackModels(choice: AiChoice) {
  return (choice ? providerModels(choice.provider) : geminiModels()).slice(1);
}

export async function generateText(choice: AiChoice, prompt: string, options: GenerateOptions = {}): Promise<string> {
  if (!choice) return generateWithGemini(prompt, options);
  // A known problem that still stands: answer at once instead of sending a request that cannot succeed.
  if (choice.issue && issueStands(choice.issue)) throw issueError(choice.provider, choice.issue.kind, choice.issue.until ? Date.parse(choice.issue.until) : null);
  try {
    const text = await tryModels(choice, prompt, options);
    // The key works again after a recorded problem ran out: forget it, so the warning goes away.
    if (choice.issue && choice.userId !== undefined) await clearAiProviderIssue(choice.userId).catch(() => undefined);
    return text;
  } catch (error) {
    if (error instanceof AiAccountError && choice.userId !== undefined) {
      await recordAiProviderIssue(choice.userId, error.issue, error.retryAt === null ? null : new Date(error.retryAt))
        .catch((cause) => console.error("AI key problem could not be recorded", cause instanceof Error ? cause.message : cause));
    }
    throw error;
  }
}

async function tryModels(choice: NonNullable<AiChoice>, prompt: string, options: GenerateOptions): Promise<string> {
  let lastError: GeminiError | undefined;
  for (const model of providerModels(choice.provider)) {
    try {
      return await callModel(choice, model, prompt, options);
    } catch (error) {
      // Only a busy or failing model is worth a lighter one; a rejected key, no credit or a
      // refused prompt would fail the same way on every model of the service. A Gemini daily
      // quota is counted per model, so the lighter model may still have requests left.
      const dailyQuota = error instanceof AiAccountError && error.issue === "daily_quota";
      const worthAnother = error instanceof GeminiError && (error.retryable || error.code === "rate_limited" || dailyQuota);
      if (!worthAnother || options.signal?.aborted) throw error;
      // The daily quota is reported only when every model has used it up; otherwise the other model's failure.
      if (!dailyQuota || !lastError) lastError = error;
    }
  }
  throw lastError as GeminiError;
}

/** The error for a problem already known to stand, in that service's words. */
function issueError(provider: AiProvider, kind: AiIssueKind, retryAt: number | null) {
  const { product, company } = AI_PROVIDER_INFO[provider];
  if (kind === "key_rejected") return keyRejected(product);
  if (kind === "daily_quota") return new AiAccountError("Your Gemini API key has used up today’s free requests. Switch to Built-in AI in Settings, or wait for the daily reset.", 429, "daily_quota", retryAt);
  return noCredit(company);
}

function callModel(choice: NonNullable<AiChoice>, model: string, prompt: string, options: GenerateOptions) {
  const info = AI_PROVIDER_INFO[choice.provider];
  if (info.api === "anthropic") return generateWithClaude(choice.apiKey, model, prompt, options);
  if (info.api === "gemini") return generateWithOwnGemini(choice.apiKey, model, prompt, options);
  return generateWithOpenAIChat(info, choice.apiKey, model, prompt, options);
}

// Reasoning models spend part of the output budget thinking, so they get more room than
// the visible answer needs; 16k keeps a non-streaming request well inside HTTP timeouts.
const outputBudget = (visible = 1024) => Math.min(16_000, Math.max(4_000, visible * 3));
const keyRejected = (product: string) => new AiAccountError(`Your ${product} API key was rejected. Check it in Settings, or switch to Built-in AI there.`, 401, "key_rejected");
const noCredit = (company: string) => new AiAccountError(`Your ${company} account has no API credit left. Add credit, or switch to Built-in AI in Settings.`, 402, "no_credit", Date.now() + NO_CREDIT_PAUSE_MS);
// The routes' per-attempt limits (attemptTimeoutMs) are tuned for Gemini's quick failures when it is
// overloaded; a connected model that thinks before answering only gets the route's overall deadline.
const PROVIDER_TIMEOUT_MS = 60_000;

// ---------------------------------------------------------------- Anthropic Messages API

async function generateWithClaude(apiKey: string, model: string, prompt: string, options: GenerateOptions, withSchema = true): Promise<string> {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: PROVIDER_TIMEOUT_MS });
  const schema = withSchema ? options.responseJsonSchema : undefined;
  try {
    const response = await client.beta.messages.create({
      model,
      max_tokens: outputBudget(options.maxOutputTokens),
      // A request one model declines is run again on another (by category) inside the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      // Structured work (analysis, compose) runs at low effort to finish inside the routes' deadlines;
      // free-text reply drafts get medium.
      output_config: { effort: options.responseJsonSchema ? "low" : "medium", ...(schema ? { format: { type: "json_schema", schema } } : {}) },
      messages: [{ role: "user", content: prompt }],
    }, { signal: options.signal });
    if (response.stop_reason === "refusal") throw new GeminiError("Claude declined this request.", 422, "empty_response");
    const text = response.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("").trim();
    if (!text) throw new GeminiError("Claude returned an empty answer.", 502, "empty_response", true);
    return text;
  } catch (error) {
    if (error instanceof GeminiError) throw error;
    if (error instanceof Anthropic.APIUserAbortError || options.signal?.aborted) throw new GeminiError("Claude did not answer in time.", 504, "request_failed", true);
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw keyRejected("Claude");
    if (error instanceof Anthropic.RateLimitError) throw new GeminiError("Claude rate limit reached. Try again in a moment.", 429, "rate_limited");
    if (error instanceof Anthropic.BadRequestError && /credit balance/i.test(error.message)) throw noCredit("Anthropic");
    // A schema Claude's structured outputs cannot take: ask again with the format given in the prompt only.
    if (error instanceof Anthropic.BadRequestError && schema) return generateWithClaude(apiKey, model, prompt, options, false);
    if (error instanceof Anthropic.APIConnectionError || (error instanceof Anthropic.APIError && (error.status ?? 0) >= 500)) {
      throw new GeminiError("Claude is temporarily unavailable.", 503, "request_failed", true);
    }
    throw new GeminiError(error instanceof Error ? error.message : "Claude request failed.", 502, "request_failed");
  }
}

// ---------------------------------------------------------------- Gemini on the user's own key

/** The same request as the built-in models (gemini.ts), on the user's key; a refused key becomes an account problem. */
async function generateWithOwnGemini(apiKey: string, model: string, prompt: string, options: GenerateOptions): Promise<string> {
  try {
    return await generateWithGeminiKey(apiKey, model, prompt, options);
  } catch (error) {
    if (!(error instanceof GeminiError)) throw error;
    // Gemini answers a bad key with 400 ("API key not valid"), a key without access with 401/403.
    if (error.status === 401 || error.status === 403 || (error.status === 400 && /api.?key/i.test(error.message))) throw keyRejected("Gemini");
    // A project whose billing account is closed or unpaid.
    if (/billing/i.test(error.message) && error.status < 500 && error.code !== "rate_limited") throw noCredit("Google Cloud");
    // gemini.ts holds a model until Google's daily reset when the 429 is a per-day quota.
    if (error.code === "rate_limited" && error.cooldownMs >= DAILY_QUOTA_MIN_MS) {
      throw new AiAccountError("Your Gemini API key has used up today’s free requests. Switch to Built-in AI in Settings, or wait for the daily reset.", 429, "daily_quota", Date.now() + error.cooldownMs);
    }
    throw error;
  }
}

// ---------------------------------------------------------------- OpenAI-style Chat Completions API

type ChatResponse = { choices?: Array<{ message?: { content?: string | null; refusal?: string | null } }>; error?: { message?: string; code?: string } };

async function generateWithOpenAIChat(info: AiProviderInfo, apiKey: string, model: string, prompt: string, options: GenerateOptions, withSchema = true): Promise<string> {
  const { product, company } = info;
  const schema = withSchema ? options.responseJsonSchema : undefined;
  const signals = [options.signal, AbortSignal.timeout(PROVIDER_TIMEOUT_MS)].filter((signal): signal is AbortSignal => Boolean(signal));
  let response: Response;
  try {
    response = await fetch(`${info.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        max_completion_tokens: outputBudget(options.maxOutputTokens),
        ...(schema ? { response_format: { type: "json_schema", json_schema: { name: "mailflow_output", schema, strict: false } } } : {}),
      }),
      signal: AbortSignal.any(signals),
    });
  } catch {
    throw new GeminiError(`${product} did not answer in time.`, 504, "request_failed", true);
  }
  const data = await response.json().catch(() => ({})) as ChatResponse;
  if (response.status === 401 || response.status === 403) throw keyRejected(product);
  if (response.status === 402) throw noCredit(company);
  if (response.status === 429) {
    if (data.error?.code === "insufficient_quota") throw noCredit(company);
    throw new GeminiError(`${product} rate limit reached. Try again in a moment.`, 429, "rate_limited");
  }
  if (response.status === 400 && schema) return generateWithOpenAIChat(info, apiKey, model, prompt, options, false);
  if (response.status >= 500) throw new GeminiError(`${product} is temporarily unavailable.`, 503, "request_failed", true);
  if (!response.ok) throw new GeminiError(data.error?.message ?? `${product} request failed (${response.status}).`, response.status, "request_failed");
  const message = data.choices?.[0]?.message;
  if (message?.refusal) throw new GeminiError(`${product} declined this request.`, 422, "empty_response");
  const text = message?.content?.trim() ?? "";
  if (!text) throw new GeminiError(`${product} returned an empty answer.`, 502, "empty_response", true);
  return text;
}

// ---------------------------------------------------------------- key check

/**
 * Whether a key works, checked with the provider's free model listing (no tokens are used).
 * "invalid" = the provider rejected it; "unavailable" = the provider could not be reached.
 */
export async function verifyApiKey(provider: AiProvider, apiKey: string): Promise<"ok" | "invalid" | "unavailable"> {
  const info = AI_PROVIDER_INFO[provider];
  try {
    if (info.api === "anthropic") {
      await new Anthropic({ apiKey, maxRetries: 0, timeout: 10_000 }).models.list({ limit: 1 });
      return "ok";
    }
    if (info.api === "gemini") {
      const response = await fetch(`${info.baseUrl}/models?pageSize=1`, { headers: { "x-goog-api-key": apiKey }, signal: AbortSignal.timeout(10_000) });
      if (response.ok) return "ok";
      return [400, 401, 403].includes(response.status) ? "invalid" : "unavailable";
    }
    const response = await fetch(`${info.baseUrl}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) });
    if (response.ok) return "ok";
    return response.status === 401 || response.status === 403 ? "invalid" : "unavailable";
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return "invalid";
    return "unavailable";
  }
}
