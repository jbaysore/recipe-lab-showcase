import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const ownerCredentials = sqliteTable('owner_credentials', {
  id: integer('id').primaryKey(),
  passwordHash: text('password_hash').notNull(),
  passwordChangedAt: text('password_changed_at').notNull(),
  createdAt: text('created_at').notNull(),
});

export const authSessions = sqliteTable('auth_sessions', {
  id: text('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  deviceLabel: text('device_label').notNull().default('Unknown device'),
  createdAt: text('created_at').notNull(),
  expiresAt: text('expires_at').notNull(),
  revokedAt: text('revoked_at'),
  lastSeenAt: text('last_seen_at').notNull(),
});

export const ingredients = sqliteTable('ingredients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  normalizedName: text('normalized_name').notNull().unique(),
  caloriesPer100g: real('calories_per_100g'),
  proteinPer100g: real('protein_per_100g'),
  carbohydratePer100g: real('carbohydrate_per_100g'),
  fatPer100g: real('fat_per_100g'),
  dataSource: text('data_source'),
  sourceId: text('source_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const ingredientAliases = sqliteTable('ingredient_aliases', {
  id: text('id').primaryKey(),
  ingredientId: text('ingredient_id').notNull(),
  alias: text('alias').notNull(),
  normalizedAlias: text('normalized_alias').notNull().unique(),
  createdAt: text('created_at').notNull(),
});

export const ingredientConversions = sqliteTable('ingredient_conversions', {
  id: text('id').primaryKey(),
  ingredientId: text('ingredient_id').notNull(),
  fromUnit: text('from_unit').notNull(),
  toUnit: text('to_unit').notNull(),
  factor: real('factor').notNull(),
  provenance: text('provenance').notNull(),
  isManualOverride: integer('is_manual_override', { mode: 'boolean' }).notNull().default(false),
});

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  ingredientId: text('ingredient_id'),
  brand: text('brand'),
  name: text('name').notNull(),
  barcode: text('barcode').unique(),
  packageSizeValue: real('package_size_value'),
  packageSizeUnit: text('package_size_unit'),
  servingValue: real('serving_value'),
  servingUnit: text('serving_unit'),
  caloriesPerServing: real('calories_per_serving'),
  proteinPerServing: real('protein_per_serving'),
  carbohydratePerServing: real('carbohydrate_per_serving'),
  fatPerServing: real('fat_per_serving'),
  dataSource: text('data_source').notNull(),
  sourceId: text('source_id'),
  isManualOverride: integer('is_manual_override', { mode: 'boolean' }).notNull().default(false),
  aisle: text('aisle'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const ingredientProductPreferences = sqliteTable('ingredient_product_preferences', {
  ingredientId: text('ingredient_id').notNull(),
  productId: text('product_id').notNull(),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
});

export const recipes = sqliteTable('recipes', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  yieldLabel: text('yield_label').notNull().default('1 batch'),
  servings: real('servings'),
  totalMinutes: integer('total_minutes'),
  caloriesPerServing: real('calories_per_serving'),
  proteinPerServing: real('protein_per_serving'),
  carbohydratePerServing: real('carbohydrate_per_serving'),
  fatPerServing: real('fat_per_serving'),
  favorite: integer('favorite', { mode: 'boolean' }).notNull().default(false),
  makeAgain: integer('make_again', { mode: 'boolean' }),
  rating: integer('rating'),
  ready: integer('ready', { mode: 'boolean' }).notNull().default(false),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  coverMediaId: text('cover_media_id'),
  sourceName: text('source_name'),
  sourceUrl: text('source_url'),
  currentRevisionId: text('current_revision_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const recipeRevisions = sqliteTable('recipe_revisions', {
  id: text('id').primaryKey(),
  recipeId: text('recipe_id').notNull(),
  revisionNumber: integer('revision_number').notNull(),
  snapshotJson: text('snapshot_json').notNull(),
  createdAt: text('created_at').notNull(),
});

export const recipeWorkingDrafts = sqliteTable('recipe_working_drafts', {
  recipeId: text('recipe_id').primaryKey(),
  draftJson: text('draft_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const variants = sqliteTable('variants', {
  id: text('id').primaryKey(),
  recipeId: text('recipe_id').notNull(),
  name: text('name').notNull(),
  baseRevisionId: text('base_revision_id').notNull(),
  favorite: integer('favorite', { mode: 'boolean' }).notNull().default(false),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  coverMediaId: text('cover_media_id'),
  hasConflicts: integer('has_conflicts', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const variantOverrides = sqliteTable('variant_overrides', {
  id: text('id').primaryKey(),
  variantId: text('variant_id').notNull(),
  fieldPath: text('field_path').notNull(),
  valueJson: text('value_json').notNull(),
  baseValueHash: text('base_value_hash').notNull(),
});

export const tags = sqliteTable('tags', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  normalizedName: text('normalized_name').notNull().unique(),
  createdAt: text('created_at').notNull(),
});

export const recipeTags = sqliteTable('recipe_tags', {
  recipeId: text('recipe_id').notNull(),
  tagId: text('tag_id').notNull(),
});

export const recipePhotos = sqliteTable('recipe_photos', {
  recipeId: text('recipe_id').notNull(),
  mediaId: text('media_id').notNull(),
  provenance: text('provenance').notNull().default('authoring'),
  displayOrder: integer('display_order').notNull(),
});

export const filterPresets = sqliteTable('filter_presets', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  queryJson: text('query_json').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const completions = sqliteTable('completions', {
  id: text('id').primaryKey(),
  recipeId: text('recipe_id').notNull(),
  completedAt: text('completed_at').notNull(),
  snapshotJson: text('snapshot_json').notNull(),
  rating: integer('rating'),
  makeAgain: integer('make_again', { mode: 'boolean' }),
  createdAt: text('created_at').notNull(),
});

export const media = sqliteTable('media', {
  id: text('id').primaryKey(),
  originalFilename: text('original_filename').notNull(),
  storageFilename: text('storage_filename').notNull().unique(),
  mimeType: text('mime_type').notNull(),
  byteSize: integer('byte_size').notNull(),
  width: integer('width'),
  height: integer('height'),
  sha256: text('sha256').notNull(),
  thumbnailFilename: text('thumbnail_filename'),
  createdAt: text('created_at').notNull(),
});

export const backgroundJobs = sqliteTable('background_jobs', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  payloadJson: text('payload_json').notNull(),
  status: text('status').notNull(),
  attempts: integer('attempts').notNull().default(0),
  runAfter: text('run_after').notNull(),
  lockedAt: text('locked_at'),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});
