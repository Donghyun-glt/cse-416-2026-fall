// Per-user limits on AI requests. They cap what one account (or someone holding its
// session) can spend, which matters most when the requests run on the user's own
// Claude or ChatGPT API key. Sized so normal use never meets them: the first visit of
// a busy day analyses up to 100 Daily Briefing emails plus 20 for Summary.
import { countAiRequest } from "./mailflow-db";

export const AI_LIMITS = {
  /** Reading an email for its priority, summary, events and to-do. */
  analysis: { limit: 200, windowSeconds: 5 * 60 },
  /** Writing: reply drafts, Write with AI, and the "Is this for you?" note. */
  draft: { limit: 30, windowSeconds: 5 * 60 },
  /** Checking an API key in Settings; also stops the check being used to test stolen keys. */
  verify: { limit: 5, windowSeconds: 10 * 60 },
} as const;
export type AiLimitBucket = keyof typeof AI_LIMITS;

/**
 * Counts this request and says whether it may go ahead. A user not linked to an account
 * yet has no row to count against and is let through. If the count itself fails, the
 * request goes ahead too: a database hiccup must not switch the AI off for everyone.
 */
export async function takeAiAllowance(userId: number | null, bucket: AiLimitBucket): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  if (userId === null) return { allowed: true, retryAfterSeconds: 0 };
  const { limit, windowSeconds } = AI_LIMITS[bucket];
  try {
    const { count, remainingSeconds } = await countAiRequest(userId, bucket, windowSeconds);
    return count <= limit ? { allowed: true, retryAfterSeconds: 0 } : { allowed: false, retryAfterSeconds: remainingSeconds };
  } catch (error) {
    console.error("AI request could not be counted; letting it through", error instanceof Error ? error.message : error);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}
