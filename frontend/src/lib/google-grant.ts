import { query } from "./postgres";
import { open, seal } from "./data-vault";

// The user's Google refresh token, kept across sign-outs (db/migrations/011_google_grants.sql).
// Every function here is best effort: if the table is missing (migration not run yet) or the
// database fails, sign-in simply shows Google's consent page again, as it used to.

const CONTEXT = "google_grants.refresh_token";

export async function saveRefreshToken(userId: number, refreshToken: string) {
  try {
    await query(`
      INSERT INTO google_grants (user_id, refresh_token_ciphertext)
      VALUES ($1, $2)
      ON CONFLICT (user_id) DO UPDATE SET refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext, updated_at = NOW()
    `, [userId, seal(userId, CONTEXT, refreshToken)]);
  } catch (error) {
    console.error("Google refresh token could not be kept", error instanceof Error ? error.message : String(error));
  }
}

export async function loadRefreshToken(userId: number): Promise<string | null> {
  try {
    const { rows } = await query<{ refresh_token_ciphertext: string }>("SELECT refresh_token_ciphertext FROM google_grants WHERE user_id = $1", [userId]);
    return rows[0] ? open(userId, CONTEXT, rows[0].refresh_token_ciphertext) : null;
  } catch (error) {
    console.error("Kept Google refresh token could not be read", error instanceof Error ? error.message : String(error));
    return null;
  }
}

/** Throws when the row may still be there, so "Change Google access" never claims a reset it did not do. */
export async function deleteRefreshToken(userId: number) {
  await query("DELETE FROM google_grants WHERE user_id = $1", [userId]).catch((error: unknown) => {
    // A missing table means nothing was ever kept.
    if ((error as { code?: unknown })?.code !== "42P01") throw error;
  });
}
