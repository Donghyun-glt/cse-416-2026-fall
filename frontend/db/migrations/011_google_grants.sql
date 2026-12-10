-- Signing out keeps what the user allowed MailFlow to use in Google.
-- Google hands out a refresh token only when its consent page is shown. Keeping the user's
-- latest one (encrypted for that user, data-vault.ts) lets the next sign-in skip that page:
-- the account chooser alone, with the same Gmail/Calendar choices as before.
-- "Change Google access" in Settings revokes the grant at Google and deletes this row.

CREATE TABLE IF NOT EXISTS google_grants (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_ciphertext TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO schema_migrations (name)
VALUES ('011_google_grants.sql')
ON CONFLICT (name) DO NOTHING;
