-- What went wrong with the user's connected key, so MailFlow can say so once (a banner and a
-- line in Settings, each service in its own words) and stop sending requests that cannot succeed.
--   issue:       'key_rejected' | 'no_credit' | 'daily_quota', NULL when the key is fine
--   issue_until: when to try the key again; NULL with an issue = not until the user changes it
-- Saving a key or switching back to it clears both (src/lib/mailflow-db.ts).

ALTER TABLE user_ai_provider ADD COLUMN IF NOT EXISTS issue TEXT;
ALTER TABLE user_ai_provider ADD COLUMN IF NOT EXISTS issue_until TIMESTAMPTZ;

INSERT INTO schema_migrations (name)
VALUES ('015_ai_provider_issue.sql')
ON CONFLICT (name) DO NOTHING;
