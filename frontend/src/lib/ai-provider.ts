// The AI services a user can connect in Settings instead of MailFlow's built-in models.
// No I/O here, so Settings and the server validate keys with the same rules.

export const AI_PROVIDERS = ["anthropic", "openai"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** `limitsUrl`: where the user caps what a key may spend in that provider's console. */
export const AI_PROVIDER_INFO: Record<AiProvider, { product: string; company: string; keyUrl: string; limitsUrl: string; keyPrefix: string; logo: string }> = {
  anthropic: { product: "Claude", company: "Anthropic", keyUrl: "https://console.anthropic.com/settings/keys", limitsUrl: "https://console.anthropic.com/settings/limits", keyPrefix: "sk-ant-", logo: "/brand/claude.svg" },
  openai: { product: "ChatGPT", company: "OpenAI", keyUrl: "https://platform.openai.com/api-keys", limitsUrl: "https://platform.openai.com/settings/organization/limits", keyPrefix: "sk-", logo: "/brand/chatgpt.svg" },
};

/** What Settings shows about the connected service; never the key itself. */
export type AiConnection = { provider: AiProvider; keyHint: string; updatedAt: string } | null;

export const isAiProvider = (value: unknown): value is AiProvider => AI_PROVIDERS.includes(value as AiProvider);

/** The key trimmed, or null when it cannot be one for that provider (wrong prefix, spaces, length). */
export function cleanApiKey(provider: AiProvider, value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim();
  if (key.length < 20 || key.length > 400 || /\s/.test(key) || !key.startsWith(AI_PROVIDER_INFO[provider].keyPrefix)) return null;
  // An Anthropic key also starts with "sk-"; keep the two apart so a key is not tried on the wrong service.
  if (provider === "openai" && key.startsWith(AI_PROVIDER_INFO.anthropic.keyPrefix)) return null;
  return key;
}

/** What Settings shows: the connected service (or null) and the model MailFlow's AI runs on now. */
export type AiSettings = { connection: AiConnection; model: string };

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
