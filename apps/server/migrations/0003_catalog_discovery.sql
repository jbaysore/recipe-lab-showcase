CREATE TABLE filter_presets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  query_json TEXT NOT NULL CHECK (json_valid(query_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX completions_catalog_history ON completions(recipe_id, completed_at DESC);
