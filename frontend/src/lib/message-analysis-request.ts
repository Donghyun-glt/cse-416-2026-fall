// Browser side of POST /api/gmail/messages/[id]/calendar-suggestions, shared by the
// Daily Briefing cards, the Summary tab and the opened message's insights panel.
import { fetchWithRetry } from "./retry-fetch";
import { noteAiError } from "./ai-issue-events";

/**
 * Asks the server to analyse one message (or read back its stored analysis).
 * When the server answers with Retry-After (AI rate limit, or Gemini briefly
 * unavailable) it waits that long and asks again, up to three attempts in all.
 * Returns the last response; the caller reads its body.
 */
export async function requestMessageAnalysis(messageId: string, signal?: AbortSignal): Promise<Response> {
  const response = await fetchWithRetry(`/api/gmail/messages/${encodeURIComponent(messageId)}/calendar-suggestions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    signal,
  }, { attempts: 3, maxWaitSeconds: 30 });
  // The Daily Briefing and Summary keep Gmail's snippet when analysis fails, so a problem with the
  // user's own key would go unnoticed there: pass it to the banner (read from a copy, the caller reads the body).
  if (!response.ok) void response.clone().json().then((data: { error?: string } | null) => noteAiError(data?.error)).catch(() => undefined);
  return response;
}
