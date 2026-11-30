// One-time: replaces the plain candidate keys in calendar_event_states with keyed hashes.
// A candidate key holds a suggested event's date, start time and kind, and sometimes its
// title (see candidateKeys in src/lib/calendar-suggestion.ts); the app now stores only
// storedCandidateKey() of it (src/lib/mailflow-db.ts). Each row's details are encrypted
// under its key, so they are re-encrypted under the hashed key at the same time.
//   node --env-file=<env file> scripts/hash-calendar-keys.mjs           counts only, changes nothing
//   node --env-file=<env file> scripts/hash-calendar-keys.mjs --apply   converts in one transaction
// The env file must hold the same DATABASE_URL and DATA_ENCRYPTION_KEY (or SESSION_SECRET)
// as the deployed app. Safe to run again: rows whose key is already hashed are skipped.
// Until this runs, the app still reads the old rows, and replaces each one the next time
// the user adds or dismisses that event.
import process from "node:process";
import pg from "pg";
import { withVerifiedSsl } from "../src/lib/database-url.mjs";
import { isSealed, lookupToken, openJson, sealJson } from "../src/lib/data-vault.ts";

const apply = process.argv.includes("--apply");
const connectionString = process.env.DATABASE_URL?.trim();
if (!connectionString) { console.error("DATABASE_URL must be configured."); process.exit(1); }
const pool = new pg.Pool({ connectionString: withVerifiedSsl(connectionString), max: 1 });
const client = await pool.connect();

// Must match storedCandidateKey in src/lib/mailflow-db.ts.
const hashedKey = (userId, gmailMessageId, key) => lookupToken(userId, `calendar_event_states.candidate_key:${gmailMessageId}`, key);
const isHashed = (key) => key.startsWith("h:v1:");
const detailsContext = (gmailMessageId, key) => `calendar_event_states.details:${gmailMessageId}:${key}`;

try {
  await client.query("BEGIN");
  const rows = (await client.query("SELECT user_id, gmail_message_id, candidate_key, status, details FROM calendar_event_states")).rows;
  const plain = rows.filter((row) => !isHashed(row.candidate_key));
  const stored = new Set(rows.map((row) => `${row.user_id}\0${row.gmail_message_id}\0${row.candidate_key}`));

  // Safety check, as in encrypt-existing-data.mjs: encrypted details must open with this
  // env file's key, or this file holds a different key than the deployed app.
  let sealedSeen = 0, sealedOpened = 0;
  for (const row of rows) {
    if (!isSealed(row.details?.enc)) continue;
    sealedSeen++;
    if (openJson(row.user_id, detailsContext(row.gmail_message_id, row.candidate_key), row.details) !== null) sealedOpened++;
  }
  console.log(`Key check: ${sealedOpened} of ${sealedSeen} encrypted event detail(s) open with this key.`);
  if (apply && sealedSeen > 0 && sealedOpened === 0) throw new Error("This env file's key does not match the deployed app's key. Nothing was changed.");

  let converted = 0, replaced = 0, unreadable = 0;
  for (const row of plain) {
    const newKey = hashedKey(row.user_id, row.gmail_message_id, row.candidate_key);
    const where = [row.user_id, row.gmail_message_id, row.candidate_key];
    // The app already wrote this event under its hashed key (a newer decision): drop the old row.
    if (stored.has(`${row.user_id}\0${row.gmail_message_id}\0${newKey}`)) {
      replaced++;
      if (apply) await client.query("DELETE FROM calendar_event_states WHERE user_id = $1 AND gmail_message_id = $2 AND candidate_key = $3", where);
      continue;
    }
    const details = isSealed(row.details?.enc) ? openJson(row.user_id, detailsContext(row.gmail_message_id, row.candidate_key), row.details) : row.details ?? {};
    if (details === null) { unreadable++; continue; } // Encrypted with some other key: left as it is.
    converted++;
    if (apply) await client.query(
      "UPDATE calendar_event_states SET candidate_key = $4, details = $5::jsonb WHERE user_id = $1 AND gmail_message_id = $2 AND candidate_key = $3",
      [...where, newKey, sealJson(row.user_id, detailsContext(row.gmail_message_id, newKey), details)],
    );
  }

  const verb = apply ? "" : "to be ";
  console.log(`calendar_event_states: ${rows.length - plain.length} row(s) already hashed; ${converted} ${verb}converted; ${replaced} older duplicate(s) ${verb}removed.`);
  if (unreadable) console.log(`${unreadable} row(s) have details encrypted with another key and were left unchanged.`);
  await client.query(apply ? "COMMIT" : "ROLLBACK");
  if (!apply) console.log("Dry run: nothing was changed. Run again with --apply to convert.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  client.release();
  await pool.end();
}
