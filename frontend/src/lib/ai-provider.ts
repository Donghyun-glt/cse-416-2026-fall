// The AI services a user can connect in Settings instead of MailFlow's built-in models.
// No I/O here, so Settings and the server validate keys with the same rules.
//
// MailFlow accepts keys for exactly these three services. Each is one entry in AI_PROVIDER_INFO (plus
// its button colours in ai-provider-settings.tsx); the database keeps any provider id
// (014_ai_provider_mode.sql dropped the fixed list). A user connects one key at a time:
// connecting another service replaces the stored key.

export const AI_PROVIDERS = ["anthropic", "openai", "google"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** How MailFlow talks to a service: Anthropic's Messages API, OpenAI's Chat Completions API, or Gemini's generateContent (gemini.ts). */
export type AiApi = "anthropic" | "openai-chat" | "gemini";

export type AiProviderInfo = {
  product: string;
  company: string;
  /** The consumer plan people confuse with an API key ("an API key, not a … subscription"). */
  subscription: string;
  keyUrl: string;
  /** Where the user adds credit or fixes billing. */
  billingUrl: string;
  /** Where the user caps what a key may spend in that provider's console. */
  limitsUrl: string;
  keyPrefix: string;
  logo: string;
  api: AiApi;
  /** For "openai-chat" and "gemini": the API root that the key check's /models hangs off. */
  baseUrl?: string;
  /** Shown when connecting: how the service may use what is sent with this kind of key, if worth knowing. */
  dataNote?: string;
  /**
   * The model each request tries first, and a lighter one on the same key for when that model is
   * busy or down. The environment variables named next to them override both.
   */
  model: string;
  fallbackModel: string;
  modelEnv: string;
  fallbackModelEnv: string;
};

export const AI_PROVIDER_INFO: Record<AiProvider, AiProviderInfo> = {
  anthropic: {
    product: "Claude", company: "Anthropic", subscription: "Claude Pro or Max",
    keyUrl: "https://console.anthropic.com/settings/keys", billingUrl: "https://console.anthropic.com/settings/billing", limitsUrl: "https://console.anthropic.com/settings/limits",
    keyPrefix: "sk-ant-", logo: "/brand/claude.svg", api: "anthropic",
    model: "claude-sonnet-5-5", fallbackModel: "claude-haiku-5-5", modelEnv: "ANTHROPIC_MODEL", fallbackModelEnv: "ANTHROPIC_FALLBACK_MODEL",
  },
  openai: {
    product: "ChatGPT", company: "OpenAI", subscription: "ChatGPT Plus or Pro",
    keyUrl: "https://platform.openai.com/api-keys", billingUrl: "https://platform.openai.com/settings/organization/billing/overview", limitsUrl: "https://platform.openai.com/settings/organization/limits",
    keyPrefix: "sk-", logo: "/brand/chatgpt.svg", api: "openai-chat", baseUrl: "https://api.openai.com/v1",
    model: "gpt-6.1-terra", fallbackModel: "gpt-6-luna", modelEnv: "OPENAI_MODEL", fallbackModelEnv: "OPENAI_FALLBACK_MODEL",
  },
  google: {
    product: "Gemini", company: "Google", subscription: "Google AI Pro or Ultra",
    keyUrl: "https://aistudio.google.com/apikey", billingUrl: "https://console.cloud.google.com/billing", limitsUrl: "https://console.cloud.google.com/apis/api/generativelanguage.googleapis.com/quotas",
    keyPrefix: "AIza", logo: "/brand/gemini.png", api: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    dataNote: "On a free-tier key Google may use what is sent to improve its products; a key on a project with billing turned on is not used that way.",
    // Not GEMINI_MODEL(S): those name MailFlow's own built-in models.
    model: "gemini-3.8-flash", fallbackModel: "gemini-3.5-flash-lite", modelEnv: "GEMINI_USER_MODEL", fallbackModelEnv: "GEMINI_USER_FALLBACK_MODEL",
  },
};

/**
 * What stopped the user's key working. key_rejected: the service refused the key (until it is changed);
 * no_credit: the account has no credit or hit its spending limit; daily_quota: a Gemini key used up
 * its daily requests (until Google's reset). `until`: ISO time to try again, null = not by itself.
 */
export const AI_ISSUE_KINDS = ["key_rejected", "no_credit", "daily_quota"] as const;
export type AiIssueKind = (typeof AI_ISSUE_KINDS)[number];
export type AiIssue = { kind: AiIssueKind; until: string | null };
export const isAiIssueKind = (value: unknown): value is AiIssueKind => AI_ISSUE_KINDS.includes(value as AiIssueKind);

/** Whether a recorded issue still stands at `now` (an expired one is tried again). */
export const issueStands = (issue: AiIssue | null | undefined, now = Date.now()) =>
  Boolean(issue && (issue.until === null || Date.parse(issue.until) > now));

/**
 * The warning each service gets, in its own words: what happened, and the one place to fix it.
 * `resetsAt` is the local time a daily quota comes back, already formatted by the caller.
 */
export function aiIssueWarning(provider: AiProvider, kind: AiIssueKind, resetsAt?: string): { text: string; fixLabel: string; fixUrl: string } {
  const info = AI_PROVIDER_INFO[provider];
  if (kind === "key_rejected") return { text: `${info.company} rejected your ${info.product} API key. It may have been deleted or disabled.`, fixLabel: `Check your ${info.product} key`, fixUrl: info.keyUrl };
  if (kind === "daily_quota") return { text: `Your Gemini API key has used up today’s free requests.${resetsAt ? ` They come back at ${resetsAt}.` : " They come back at midnight Pacific time."}`, fixLabel: "See your quota", fixUrl: info.limitsUrl };
  if (provider === "anthropic") return { text: "Your Anthropic API credit has run out.", fixLabel: "Add credit", fixUrl: info.billingUrl };
  if (provider === "openai") return { text: "Your OpenAI API credit has run out, or the key reached its spending limit.", fixLabel: "Add credit", fixUrl: info.billingUrl };
  return { text: "Google refused your Gemini key for billing: the project’s billing account needs attention.", fixLabel: "Check billing", fixUrl: info.billingUrl };
}

/**
 * What Settings shows about the connected service; never the key itself.
 * `active`: whether MailFlow's AI runs on this key now. When false the key stays stored but
 * every request uses the built-in models, as if no key were connected.
 * `issue`: a problem that has paused the key, or null.
 */
export type AiConnection = { provider: AiProvider; keyHint: string; updatedAt: string; active: boolean; issue: AiIssue | null } | null;

export const isAiProvider = (value: unknown): value is AiProvider => AI_PROVIDERS.includes(value as AiProvider);

/** The key trimmed, or null when it cannot be one for that provider (wrong prefix, spaces, length). */
export function cleanApiKey(provider: AiProvider, value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim();
  const { keyPrefix } = AI_PROVIDER_INFO[provider];
  if (key.length < 20 || key.length > 400 || /\s/.test(key) || !key.startsWith(keyPrefix)) return null;
  // Some prefixes contain others (an Anthropic key also starts with "sk-"): a key that matches
  // another service's longer prefix is that service's, so it is not tried on this one.
  const belongsElsewhere = AI_PROVIDERS.some((other) => {
    const otherPrefix = AI_PROVIDER_INFO[other].keyPrefix;
    return other !== provider && otherPrefix.length > keyPrefix.length && key.startsWith(otherPrefix);
  });
  return belongsElsewhere ? null : key;
}

/**
 * What Settings shows: the connected service (or null), the model MailFlow's AI tries first now,
 * and the models it moves on to, in order, when that one is busy or down.
 */
export type AiSettings = { connection: AiConnection; model: string; fallbacks?: string[] };

const MODEL_NAMES: Record<string, string> = {
  "claude-haiku-5-5": "Claude Haiku 5.5", "claude-sonnet-5-5": "Claude Sonnet 5.5", "claude-opus-5-5": "Claude Opus 5.5",
  "gpt-6.1-terra": "GPT-6.1 Terra", "gpt-6.2-astra": "GPT-6.2 Astra", "gpt-6-luna": "GPT-6 Luna",
};
/** A readable name for a model ID ("claude-sonnet-5-5" -> "Claude Sonnet 5.5"); unknown IDs are shown as they are. */
export function modelName(id: string) {
  if (MODEL_NAMES[id]) return MODEL_NAMES[id];
  const gemini = id.match(/^gemini-(\d+(?:\.\d+)?)-(.+)$/);
  if (gemini) return `Gemini ${gemini[1]} ${gemini[2].split("-").map((part) => part[0].toUpperCase() + part.slice(1)).join("-")}`;
  return id;
}

/** The last four characters, shown as "…abcd" so the user can tell which key is in use. */
export const keyHint = (key: string) => key.slice(-4);
