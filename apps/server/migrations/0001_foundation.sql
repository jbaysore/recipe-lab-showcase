CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE owner_credentials (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  password_hash TEXT NOT NULL,
  password_changed_at TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE auth_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  device_label TEXT NOT NULL DEFAULT 'Unknown device',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_seen_at TEXT NOT NULL
) STRICT;
CREATE INDEX auth_sessions_token_lookup ON auth_sessions(token_hash, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE media (
  id TEXT PRIMARY KEY,
  original_filename TEXT NOT NULL,
  storage_filename TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
  width INTEGER,
  height INTEGER,
  sha256 TEXT NOT NULL,
  thumbnail_filename TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE ingredients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  calories_per_100g REAL,
  protein_per_100g REAL,
  carbohydrate_per_100g REAL,
  fat_per_100g REAL,
  data_source TEXT,
  source_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE ingredient_aliases (
  id TEXT PRIMARY KEY,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  normalized_alias TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE ingredient_conversions (
  id TEXT PRIMARY KEY,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  from_unit TEXT NOT NULL,
  to_unit TEXT NOT NULL,
  factor REAL NOT NULL CHECK (factor > 0),
  provenance TEXT NOT NULL,
  is_manual_override INTEGER NOT NULL DEFAULT 0 CHECK (is_manual_override IN (0, 1)),
  UNIQUE (ingredient_id, from_unit, to_unit)
) STRICT;

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  ingredient_id TEXT REFERENCES ingredients(id) ON DELETE RESTRICT,
  brand TEXT,
  name TEXT NOT NULL,
  barcode TEXT UNIQUE,
  package_size_value REAL,
  package_size_unit TEXT,
  serving_value REAL,
  serving_unit TEXT,
  calories_per_serving REAL,
  protein_per_serving REAL,
  carbohydrate_per_serving REAL,
  fat_per_serving REAL,
  data_source TEXT NOT NULL,
  source_id TEXT,
  is_manual_override INTEGER NOT NULL DEFAULT 0 CHECK (is_manual_override IN (0, 1)),
  aisle TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE ingredient_product_preferences (
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  PRIMARY KEY (ingredient_id, product_id)
) STRICT;
CREATE UNIQUE INDEX one_default_product_per_ingredient
  ON ingredient_product_preferences(ingredient_id) WHERE is_default = 1;

CREATE TABLE recipes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  yield_label TEXT NOT NULL DEFAULT '1 batch',
  servings REAL CHECK (servings IS NULL OR servings > 0),
  total_minutes INTEGER CHECK (total_minutes IS NULL OR total_minutes >= 0),
  calories_per_serving REAL,
  protein_per_serving REAL,
  carbohydrate_per_serving REAL,
  fat_per_serving REAL,
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  make_again INTEGER CHECK (make_again IS NULL OR make_again IN (0, 1)),
  rating INTEGER CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  ready INTEGER NOT NULL DEFAULT 0 CHECK (ready IN (0, 1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  cover_media_id TEXT REFERENCES media(id) ON DELETE SET NULL,
  source_name TEXT,
  source_url TEXT,
  current_revision_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX recipes_catalog ON recipes(archived, ready, title);

CREATE TABLE recipe_revisions (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE RESTRICT,
  revision_number INTEGER NOT NULL CHECK (revision_number > 0),
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  created_at TEXT NOT NULL,
  UNIQUE (recipe_id, revision_number)
) STRICT;

CREATE TRIGGER recipe_current_revision_must_belong
BEFORE UPDATE OF current_revision_id ON recipes
WHEN NEW.current_revision_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM recipe_revisions WHERE id = NEW.current_revision_id AND recipe_id = NEW.id
)
BEGIN
  SELECT RAISE(ABORT, 'Current revision must belong to recipe');
END;

CREATE TABLE recipe_working_drafts (
  recipe_id TEXT PRIMARY KEY REFERENCES recipes(id) ON DELETE CASCADE,
  draft_json TEXT NOT NULL CHECK (json_valid(draft_json)),
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE variants (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  base_revision_id TEXT NOT NULL REFERENCES recipe_revisions(id) ON DELETE RESTRICT,
  favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0, 1)),
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  cover_media_id TEXT REFERENCES media(id) ON DELETE SET NULL,
  has_conflicts INTEGER NOT NULL DEFAULT 0 CHECK (has_conflicts IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (recipe_id, name)
) STRICT;
CREATE UNIQUE INDEX one_default_variant_per_recipe ON variants(recipe_id) WHERE is_default = 1;

CREATE TABLE variant_overrides (
  id TEXT PRIMARY KEY,
  variant_id TEXT NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
  field_path TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK (json_valid(value_json)),
  base_value_hash TEXT NOT NULL,
  UNIQUE (variant_id, field_path)
) STRICT;

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  normalized_name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE recipe_tags (
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
  PRIMARY KEY (recipe_id, tag_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE variant_tags (
  variant_id TEXT NOT NULL REFERENCES variants(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
  PRIMARY KEY (variant_id, tag_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE ingredient_sections (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES recipe_revisions(id) ON DELETE RESTRICT,
  name TEXT NOT NULL DEFAULT '',
  display_order INTEGER NOT NULL,
  UNIQUE (revision_id, display_order)
) STRICT;

CREATE TABLE recipe_ingredients (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES recipe_revisions(id) ON DELETE RESTRICT,
  section_id TEXT REFERENCES ingredient_sections(id) ON DELETE RESTRICT,
  ingredient_id TEXT REFERENCES ingredients(id) ON DELETE RESTRICT,
  raw_text TEXT NOT NULL,
  quantity REAL,
  unit TEXT,
  preparation TEXT,
  is_optional INTEGER NOT NULL DEFAULT 0 CHECK (is_optional IN (0, 1)),
  is_to_taste INTEGER NOT NULL DEFAULT 0 CHECK (is_to_taste IN (0, 1)),
  default_product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  display_order INTEGER NOT NULL
) STRICT;

CREATE TABLE equipment_entries (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES recipe_revisions(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  size_or_capacity TEXT,
  alternatives TEXT,
  display_order INTEGER NOT NULL
) STRICT;

CREATE TABLE instruction_steps (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES recipe_revisions(id) ON DELETE RESTRICT,
  body TEXT NOT NULL,
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  activity_type TEXT CHECK (activity_type IS NULL OR activity_type IN ('active', 'hands_off')),
  temperature_value REAL,
  temperature_unit TEXT CHECK (temperature_unit IS NULL OR temperature_unit IN ('F', 'C')),
  display_order INTEGER NOT NULL,
  UNIQUE (revision_id, display_order)
) STRICT;

CREATE TABLE step_dependencies (
  step_id TEXT NOT NULL REFERENCES instruction_steps(id) ON DELETE CASCADE,
  depends_on_step_id TEXT NOT NULL REFERENCES instruction_steps(id) ON DELETE CASCADE,
  PRIMARY KEY (step_id, depends_on_step_id),
  CHECK (step_id <> depends_on_step_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE step_ingredient_allocations (
  step_id TEXT NOT NULL REFERENCES instruction_steps(id) ON DELETE CASCADE,
  recipe_ingredient_id TEXT NOT NULL REFERENCES recipe_ingredients(id) ON DELETE CASCADE,
  quantity REAL,
  unit TEXT,
  PRIMARY KEY (step_id, recipe_ingredient_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE recipe_components (
  id TEXT PRIMARY KEY,
  parent_revision_id TEXT NOT NULL REFERENCES recipe_revisions(id) ON DELETE RESTRICT,
  component_revision_id TEXT NOT NULL REFERENCES recipe_revisions(id) ON DELETE RESTRICT,
  required_yield REAL NOT NULL CHECK (required_yield > 0),
  required_yield_unit TEXT NOT NULL,
  CHECK (parent_revision_id <> component_revision_id)
) STRICT;

CREATE TABLE overlap_comments (
  id TEXT PRIMARY KEY,
  revision_id TEXT NOT NULL REFERENCES recipe_revisions(id) ON DELETE CASCADE,
  after_step_id TEXT REFERENCES instruction_steps(id) ON DELETE CASCADE,
  comment TEXT NOT NULL,
  generated INTEGER NOT NULL DEFAULT 1 CHECK (generated IN (0, 1)),
  display_order INTEGER NOT NULL
) STRICT;

CREATE TABLE cooking_sessions (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE RESTRICT,
  revision_id TEXT NOT NULL REFERENCES recipe_revisions(id) ON DELETE RESTRICT,
  variant_id TEXT REFERENCES variants(id) ON DELETE RESTRICT,
  scale REAL NOT NULL CHECK (scale > 0),
  session_state_json TEXT NOT NULL CHECK (json_valid(session_state_json)),
  status TEXT NOT NULL CHECK (status IN ('preparing', 'cooking', 'completed', 'discarded')),
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  updated_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX one_active_cooking_session ON cooking_sessions((1))
  WHERE status IN ('preparing', 'cooking');

CREATE TABLE session_checkoffs (
  session_id TEXT NOT NULL REFERENCES cooking_sessions(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('ingredient', 'step', 'equipment')),
  item_id TEXT NOT NULL,
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (session_id, item_type, item_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE session_notes (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES cooking_sessions(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE session_timers (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES cooking_sessions(id) ON DELETE CASCADE,
  step_id TEXT REFERENCES instruction_steps(id) ON DELETE SET NULL,
  label TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0),
  started_at TEXT,
  ends_at TEXT,
  state TEXT NOT NULL CHECK (state IN ('idle', 'running', 'paused', 'completed', 'cancelled')),
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX running_timer_expiry ON session_timers(ends_at) WHERE state = 'running';

CREATE TABLE completions (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE RESTRICT,
  completed_at TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  rating INTEGER CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  make_again INTEGER CHECK (make_again IS NULL OR make_again IN (0, 1)),
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE share_tokens (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('cooking', 'recipe_snapshot', 'shopping')),
  token_hash TEXT NOT NULL UNIQUE,
  scope_id TEXT NOT NULL,
  snapshot_json TEXT CHECK (snapshot_json IS NULL OR json_valid(snapshot_json)),
  created_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT
) STRICT;

CREATE TABLE aisles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL UNIQUE,
  precise_location TEXT
) STRICT;

CREATE TABLE shopping_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  quantity_text TEXT,
  normalized_key TEXT NOT NULL,
  aisle_id TEXT REFERENCES aisles(id) ON DELETE SET NULL,
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  display_order INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE shopping_item_memory (
  normalized_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  aisle_id TEXT REFERENCES aisles(id) ON DELETE SET NULL,
  last_used_at TEXT NOT NULL
) STRICT;
