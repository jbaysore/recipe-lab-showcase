CREATE TABLE recipe_photos (
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE RESTRICT,
  provenance TEXT NOT NULL DEFAULT 'authoring' CHECK (provenance IN ('authoring', 'import', 'cooking')),
  display_order INTEGER NOT NULL,
  PRIMARY KEY (recipe_id, media_id),
  UNIQUE (recipe_id, display_order)
) STRICT, WITHOUT ROWID;

CREATE INDEX recipe_photos_media_lookup ON recipe_photos(media_id);
