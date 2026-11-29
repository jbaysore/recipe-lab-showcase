CREATE TABLE session_guests (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES cooking_sessions(id) ON DELETE CASCADE,
  share_token_id TEXT NOT NULL REFERENCES share_tokens(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  display_label TEXT NOT NULL DEFAULT 'Guest',
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
) STRICT;
CREATE INDEX session_guests_session ON session_guests(session_id) WHERE revoked_at IS NULL;
