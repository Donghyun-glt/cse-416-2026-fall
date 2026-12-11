// Per-user limits on AI requests. They cap what one account (or someone holding its
// session) can spend, which matters most when the requests run on the user's own API key,
// and keep one account from using up the built-in Gemini models' shared free quota.
//
// Each kind of request has two caps, both generous so that normal use never meets them:
//   - a 5-minute cap that stops a runaway loop or a script quickly;
//   - a 24-hour cap on the day's total. A heavy day (a full inbox analysed several times
//     over, dozens of drafts) stays far below it.
// Key checks get only a short cap: enough to fix a typo, too few to test a list of stolen keys.
import { countAiRequest } from "./mailflow-db";

export type AiLimit = { limit: number; windowSeconds: number; perDay: number | null };

const DAY_SECONDS = 24 * 60 * 60;

export const AI_LIMITS: Record<"analysis" | "draft" | "verify", AiLimit> = {
  /** Reading an email for its priority, summary, events and to-do. A busy first visit reads about 120. */
  analysis: { limit: 300, windowSeconds: 5 * 60, perDay: 5000 },
  /** Writing: reply drafts, Write with AI, and the "Is this for you?" note. */
  draft: { limit: 60, windowSeconds: 5 * 60, perDay: 1000 },
  /** Checking an API key in Settings. */
  verify: { limit: 5, windowSeconds: 10 * 60, perDay: null },
};
export type AiLimitBucket = keyof typeof AI_LIMITS;

/**
 * Counts this request against each of its caps and says whether it may go ahead; when not,
 * retryAfterSeconds is the wait until the cap it hit starts over. A user not linked to an
 * account yet has no row to count against and is let through. If counting fails, the request
 * goes ahead too: a database hiccup must not switch the AI off for everyone.
 */
export async function takeAiAllowance(userId: number | null, bucket: AiLimitBucket): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  if (userId === null) return { allowed: true, retryAfterSeconds: 0 };
  const { limit, windowSeconds, perDay } = AI_LIMITS[bucket];
  const caps = [{ key: bucket as string, limit, seconds: windowSeconds }];
  if (perDay !== null) caps.push({ key: `${bucket}:day`, limit: perDay, seconds: DAY_SECONDS });
  try {
    const counts = await Promise.all(caps.map((cap) => countAiRequest(userId, cap.key, cap.seconds)));
    const waits = counts.flatMap(({ count, remainingSeconds }, index) => count > caps[index].limit ? [remainingSeconds] : []);
    return waits.length === 0 ? { allowed: true, retryAfterSeconds: 0 } : { allowed: false, retryAfterSeconds: Math.max(...waits) };
  } catch (error) {
    console.error("AI request could not be counted; letting it through", error instanceof Error ? error.message : error);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}
