-- How many AI requests each user made in the current window, per kind of request
-- (src/lib/ai-limit.ts). Kept in the database rather than server memory because the
-- app runs on several serverless instances that share no memory. One row per user and
-- kind; it is reset in place when its window has passed, so the table stays small.

CREATE TABLE IF NOT EXISTS ai_rate_limits (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, bucket)
);

INSERT INTO schema_migrations (name)
VALUES ('013_ai_rate_limits.sql')
ON CONFLICT (name) DO NOTHING;
