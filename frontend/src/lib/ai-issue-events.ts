// Browser side: tells the AI-issue banner (and anything else showing the AI setting) to read
// /api/profile/ai-provider again. Sent when a request comes back saying the user's own key
// failed (provider_account), and when Settings or the banner change the setting.

export const AI_SETTINGS_EVENT = "mailflow:ai-settings";

export function announceAiSettingsChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(AI_SETTINGS_EVENT));
}

/** Call with the error code of a failed AI request; only an account problem with the user's key is passed on. */
export function noteAiError(code: string | null | undefined) {
  if (code === "provider_account" || code === "ai_provider_account") announceAiSettingsChange();
}
