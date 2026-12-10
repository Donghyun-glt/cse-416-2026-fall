-- The AI provider a user connected in Settings (their own Claude or ChatGPT API key).
-- Without a row, MailFlow uses its built-in models (GEMINI_MODELS). The key is
-- encrypted by the application with the user's own key before it is stored
-- (src/lib/data-vault.ts); key_hint keeps only its last four characters so
-- Settings can show which key is connected without ever decrypting it for display.

CREATE TABLE IF NOT EXISTS user_ai_provider (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('anthropic', 'openai')),
  api_key TEXT NOT NULL,
  key_hint TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO schema_migrations (name)
VALUES ('012_ai_provider.sql')
ON CONFLICT (name) DO NOTHING;
