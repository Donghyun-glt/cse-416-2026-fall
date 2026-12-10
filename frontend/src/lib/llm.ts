// Every AI request MailFlow makes goes through here. A user who connected Claude or
// ChatGPT in Settings has their requests sent there with their own API key; everyone
// else uses MailFlow's built-in models (GEMINI_MODELS, see gemini.ts). Failures are
// reported as GeminiError with the same codes, so the routes' retry and error handling
// works the same whichever service answered.
import Anthropic from "@anthropic-ai/sdk";
import { GeminiError, generateText as generateWithGemini, geminiModel, type GenerateOptions } from "./gemini";
import type { AiProvider } from "./ai-provider";
import { getAiProvider } from "./mailflow-db";

export type AiChoice = { provider: AiProvider; apiKey: string } | null;

// Defaults sized for email work: fast enough for the analysis deadline, and modest cost on the user's own key.
const ANTHROPIC_MODEL = () => process.env.ANTHROPIC_MODEL?.trim() || "claude-sonnet-5-5";
const OPENAI_MODEL = () => process.env.OPENAI_MODEL?.trim() || "gpt-6.1-terra";
const OPENAI_URL = "https://api.openai.com/v1";

/** The service this user's AI requests go to: theirs if connected, else null (built-in models). Never throws. */
export async function aiChoiceFor(userId: number | null): Promise<AiChoice> {
  if (userId === null) return null;
  try {
    const stored = await getAiProvider(userId);
    return stored ? { provider: stored.provider, apiKey: stored.apiKey } : null;
  } catch (error) {
    console.error("AI provider could not be read; using the built-in models", error instanceof Error ? error.message : error);
    return null;
  }
}

/** The model a choice uses, for cache keys and the `model` field the routes return. */
export function aiModel(choice: AiChoice) {
  if (!choice) return geminiModel();
  return choice.provider === "anthropic" ? ANTHROPIC_MODEL() : OPENAI_MODEL();
}

export async function generateText(choice: AiChoice, prompt: string, options: GenerateOptions = {}): Promise<string> {
  if (!choice) return generateWithGemini(prompt, options);
  return choice.provider === "anthropic" ? generateWithClaude(choice.apiKey, prompt, options) : generateWithOpenAI(choice.apiKey, prompt, options);
}

// Reasoning models spend part of the output budget thinking, so they get more room than
// the visible answer needs; 16k keeps a non-streaming request well inside HTTP timeouts.
const outputBudget = (visible = 1024) => Math.min(16_000, Math.max(4_000, visible * 3));
const keyRejected = (product: string) => new GeminiError(`Your ${product} API key was rejected. Check it in Settings, or disconnect it to use MailFlow's built-in AI.`, 401, "provider_account");
// The routes' per-attempt limits (attemptTimeoutMs) are tuned for Gemini's quick failures when it is
// overloaded; a connected model that thinks before answering only gets the route's overall deadline.
const PROVIDER_TIMEOUT_MS = 60_000;

// ---------------------------------------------------------------- Claude

async function generateWithClaude(apiKey: string, prompt: string, options: GenerateOptions, withSchema = true): Promise<string> {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: PROVIDER_TIMEOUT_MS });
  const schema = withSchema ? options.responseJsonSchema : undefined;
  try {
    const response = await client.beta.messages.create({
      model: ANTHROPIC_MODEL(),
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
    // A schema Claude's structured outputs cannot take: ask again with the format given in the prompt only.
    if (error instanceof Anthropic.BadRequestError && /credit balance/i.test(error.message)) {
      throw new GeminiError("Your Anthropic account has no API credit left. Add credit or disconnect Claude in Settings.", 400, "provider_account");
    }
    if (error instanceof Anthropic.BadRequestError && schema) return generateWithClaude(apiKey, prompt, options, false);
    if (error instanceof Anthropic.APIConnectionError || (error instanceof Anthropic.APIError && (error.status ?? 0) >= 500)) {
      throw new GeminiError("Claude is temporarily unavailable.", 503, "request_failed", true);
    }
    throw new GeminiError(error instanceof Error ? error.message : "Claude request failed.", 502, "request_failed");
  }
}

// ---------------------------------------------------------------- ChatGPT (OpenAI API)

type ChatResponse = { choices?: Array<{ message?: { content?: string | null; refusal?: string | null } }>; error?: { message?: string; code?: string } };

async function generateWithOpenAI(apiKey: string, prompt: string, options: GenerateOptions, withSchema = true): Promise<string> {
  const schema = withSchema ? options.responseJsonSchema : undefined;
  const signals = [options.signal, AbortSignal.timeout(PROVIDER_TIMEOUT_MS)].filter((signal): signal is AbortSignal => Boolean(signal));
  let response: Response;
  try {
    response = await fetch(`${OPENAI_URL}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: OPENAI_MODEL(),
        messages: [{ role: "user", content: prompt }],
        max_completion_tokens: outputBudget(options.maxOutputTokens),
        ...(schema ? { response_format: { type: "json_schema", json_schema: { name: "mailflow_output", schema, strict: false } } } : {}),
      }),
      signal: AbortSignal.any(signals),
    });
  } catch {
    throw new GeminiError("ChatGPT did not answer in time.", 504, "request_failed", true);
  }
  const data = await response.json().catch(() => ({})) as ChatResponse;
  if (response.status === 401 || response.status === 403) throw keyRejected("OpenAI");
  if (response.status === 429) {
    if (data.error?.code === "insufficient_quota") throw new GeminiError("Your OpenAI account has no API credit left. Add credit or disconnect ChatGPT in Settings.", 429, "provider_account");
    throw new GeminiError("ChatGPT rate limit reached. Try again in a moment.", 429, "rate_limited");
  }
  if (response.status === 400 && schema) return generateWithOpenAI(apiKey, prompt, options, false);
  if (response.status >= 500) throw new GeminiError("ChatGPT is temporarily unavailable.", 503, "request_failed", true);
  if (!response.ok) throw new GeminiError(data.error?.message ?? `ChatGPT request failed (${response.status}).`, response.status, "request_failed");
  const message = data.choices?.[0]?.message;
  if (message?.refusal) throw new GeminiError("ChatGPT declined this request.", 422, "empty_response");
  const text = message?.content?.trim() ?? "";
  if (!text) throw new GeminiError("ChatGPT returned an empty answer.", 502, "empty_response", true);
  return text;
}

// ---------------------------------------------------------------- key check

/**
 * Whether a key works, checked with the provider's free model listing (no tokens are used).
 * "invalid" = the provider rejected it; "unavailable" = the provider could not be reached.
 */
export async function verifyApiKey(provider: AiProvider, apiKey: string): Promise<"ok" | "invalid" | "unavailable"> {
  try {
    if (provider === "anthropic") {
      await new Anthropic({ apiKey, maxRetries: 0, timeout: 10_000 }).models.list({ limit: 1 });
      return "ok";
    }
    const response = await fetch(`${OPENAI_URL}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) });
    if (response.ok) return "ok";
    return response.status === 401 || response.status === 403 ? "invalid" : "unavailable";
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return "invalid";
    return "unavailable";
  }
}
