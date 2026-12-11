-- Settings switches between the user's own key and MailFlow's built-in AI without deleting the key.
-- use_own_key = FALSE keeps the key stored (still encrypted) but every AI request uses the built-in
-- models (src/lib/llm.ts). Connecting a key switches it on.
-- The fixed list of providers moves to the application (src/lib/ai-provider.ts), so another
-- service can be added without a migration.

ALTER TABLE user_ai_provider ADD COLUMN IF NOT EXISTS use_own_key BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE user_ai_provider DROP CONSTRAINT IF EXISTS user_ai_provider_provider_check;

INSERT INTO schema_migrations (name)
VALUES ('014_ai_provider_mode.sql')
ON CONFLICT (name) DO NOTHING;
