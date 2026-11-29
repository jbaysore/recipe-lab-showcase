import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import {
  applyVariantOverrides,
  calculateRecipeTiming,
  catalogQuerySchema,
  estimateDraftNutrition,
  filterPresetInputSchema,
  recipeDraftSchema,
  scaleAndCombineIngredients,
  withBasePath,
  type CatalogFilters,
  type CatalogQuery,
  type NutritionLookup,
  type RecipeDraft,
  type RecipeSummary,
} from '@recipe-lab/shared';

const idParamsSchema = z.object({ id: z.string().uuid() });
const variantStateSchema = z
  .object({ favorite: z.boolean().optional(), archived: z.boolean().optional() })
  .refine((value) => Object.keys(value).length > 0, 'No changes supplied.');

type RecipeRow = {
  id: string;
  title: string;
  description: string;
  yieldLabel: string;
  servings: number | null;
  totalMinutes: number | null;
  caloriesPerServing: number | null;
  proteinPerServing: number | null;
  carbohydratePerServing: number | null;
  fatPerServing: number | null;
  favorite: number;
  makeAgain: number | null;
  rating: number | null;
  ready: number;
  archived: number;
  coverMediaId: string | null;
  sourceName: string | null;
  currentRevisionId: string | null;
  createdAt: string;
  updatedAt: string;
  snapshotJson: string;
};

type VariantRow = {
  id: string;
  recipeId: string;
  name: string;
  favorite: number;
  archived: number;
  isDefault: number;
  coverMediaId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CatalogEntry = RecipeSummary & { searchText: string };

export function registerCatalogRoutes(fastify: FastifyInstance) {
  fastify.get('/api/recipes', { preHandler: fastify.requireOwner }, async (request) => {
    const parameters = request.query as {
      query?: string;
      q?: string;
      archived?: string;
      sort?: string;
    };
    const query = catalogQuerySchema.parse(
      parameters.query
        ? JSON.parse(parameters.query)
        : {
            search: parameters.q ?? '',
            view: parameters.archived === 'true' ? 'archive' : 'catalog',
            sort: parameters.sort === 'newest' ? 'newest' : 'alphabetical',
          },
    );
    const allEntries = buildCatalogEntries(fastify, query);
    const recipes = filterAndSortCatalog(allEntries, query);
    const facetsFrom = [
      ...buildCatalogEntries(fastify, catalogQuerySchema.parse({ view: 'catalog' })),
      ...buildCatalogEntries(fastify, catalogQuerySchema.parse({ view: 'drafts' })),
    ];
    return {
      recipes,
      total: recipes.length,
      facets: {
        tags: uniqueSorted(facetsFrom.flatMap((entry) => entry.tags)),
        ingredients: uniqueSorted(facetsFrom.flatMap((entry) => entry.ingredientNames)),
        sources: uniqueSorted(
          facetsFrom.flatMap((entry) => (entry.sourceName ? [entry.sourceName] : [])),
        ),
      },
    };
  });

  fastify.patch(
    '/api/variants/:id/state',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const input = variantStateSchema.parse(request.body);
      const fields: string[] = [];
      const values: Array<number | string> = [];
      if (input.favorite !== undefined) {
        fields.push('favorite = ?');
        values.push(input.favorite ? 1 : 0);
      }
      if (input.archived !== undefined) {
        fields.push('archived = ?');
        values.push(input.archived ? 1 : 0);
      }
      fields.push('updated_at = ?');
      values.push(new Date().toISOString(), id);
      const result = fastify.database.sqlite
        .prepare(`UPDATE variants SET ${fields.join(', ')} WHERE id = ?`)
        .run(...values);
      return result.changes
        ? { id, ...input }
        : reply.code(404).send({ error: 'NOT_FOUND', message: 'Variant not found.' });
    },
  );

  fastify.get('/api/filter-presets', { preHandler: fastify.requireOwner }, async () => ({
    presets: presetRows(fastify),
  }));

  fastify.post(
    '/api/filter-presets',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const input = filterPresetInputSchema.parse(request.body);
      const id = randomUUID();
      const now = new Date().toISOString();
      try {
        fastify.database.sqlite
          .prepare(
            'INSERT INTO filter_presets (id, name, query_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
          )
          .run(id, input.name, JSON.stringify(input.query), now, now);
      } catch (error) {
        if (String(error).includes('UNIQUE'))
          return reply.code(409).send({
            error: 'PRESET_EXISTS',
            message: 'A filter preset with that name already exists.',
          });
        throw error;
      }
      return reply.code(201).send({ id, ...input, createdAt: now, updatedAt: now });
    },
  );

  fastify.delete(
    '/api/filter-presets/:id',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      const { id } = idParamsSchema.parse(request.params);
      const result = fastify.database.sqlite
        .prepare('DELETE FROM filter_presets WHERE id = ?')
        .run(id);
      return result.changes
        ? reply.code(204).send()
        : reply.code(404).send({ error: 'NOT_FOUND', message: 'Preset not found.' });
    },
  );

  fastify.get('/api/history', { preHandler: fastify.requireOwner }, async (request) => {
    const query = z
      .object({
        recipeId: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query);
    const where = query.recipeId ? 'WHERE c.recipe_id = ?' : '';
    const parameters = query.recipeId ? [query.recipeId] : [];
    const total = fastify.database.sqlite
      .prepare(`SELECT COUNT(*) AS count FROM completions c ${where}`)
      .get(...parameters) as { count: number };
    const rows = fastify.database.sqlite
      .prepare(
        `SELECT c.id, c.recipe_id AS recipeId, r.title AS recipeTitle, c.completed_at AS completedAt,
         c.rating, c.make_again AS makeAgain, c.snapshot_json AS snapshotJson
         FROM completions c JOIN recipes r ON r.id = c.recipe_id ${where}
         ORDER BY c.completed_at DESC LIMIT ?`,
      )
      .all(...parameters, query.limit) as Array<{
      id: string;
      recipeId: string;
      recipeTitle: string;
      completedAt: string;
      rating: number | null;
      makeAgain: number | null;
      snapshotJson: string;
    }>;
    return {
      entries: rows.map((row) => {
        const snapshot = JSON.parse(row.snapshotJson) as unknown;
        const metadata = isRecord(snapshot) ? snapshot : {};
        return {
          id: row.id,
          recipeId: row.recipeId,
          recipeTitle: row.recipeTitle,
          variantId: typeof metadata.variantId === 'string' ? metadata.variantId : null,
          variantName: typeof metadata.variantName === 'string' ? metadata.variantName : null,
          completedAt: row.completedAt,
          rating: row.rating,
          makeAgain: row.makeAgain == null ? null : Boolean(row.makeAgain),
          snapshot,
        };
      }),
      total: total.count,
    };
  });
}

export function filterAndSortCatalog(entries: CatalogEntry[], query: CatalogQuery) {
  const search = normalize(query.search);
  const filtered = entries.filter((entry) => {
    if (search && !entry.searchText.includes(search)) return false;
    const nutrition =
      query.filters.nutritionBasis === 'whole_recipe'
        ? entry.nutritionWholeRecipe
        : entry.nutritionPerServing;
    return (
      inRange(entry.totalMinutes, query.filters.time) &&
      inRange(nutrition.calories, query.filters.calories) &&
      inRange(nutrition.proteinGrams, query.filters.protein) &&
      inRange(nutrition.carbohydrateGrams, query.filters.carbohydrates) &&
      inRange(nutrition.fatGrams, query.filters.fat) &&
      matchesTerms(entry.tags, query.filters.includeTags, query.filters.tagMode) &&
      excludesTerms(entry.tags, query.filters.excludeTags) &&
      matchesTerms(
        entry.ingredientNames,
        query.filters.includeIngredients,
        query.filters.ingredientMode,
      ) &&
      excludesTerms(entry.ingredientNames, query.filters.excludeIngredients) &&
      (query.filters.ratingMin == null || (entry.rating ?? 0) >= query.filters.ratingMin) &&
      matchesMakeAgain(entry.makeAgain, query.filters.makeAgain) &&
      matchesCooked(entry.lastCookedAt, query.filters.cooked) &&
      (!query.filters.source ||
        normalize(entry.sourceName ?? '').includes(normalize(query.filters.source)))
    );
  });
  return filtered
    .sort((first, second) => compareEntries(first, second, query.sort, query.filters))
    .map(({ searchText: _searchText, ...entry }) => entry);
}

function buildCatalogEntries(fastify: FastifyInstance, query: CatalogQuery): CatalogEntry[] {
  const recipeRows = fastify.database.sqlite
    .prepare(
      `SELECT r.id, r.title, r.description, r.yield_label AS yieldLabel, r.servings,
       r.total_minutes AS totalMinutes, r.calories_per_serving AS caloriesPerServing,
       r.protein_per_serving AS proteinPerServing,
       r.carbohydrate_per_serving AS carbohydratePerServing,
       r.fat_per_serving AS fatPerServing, r.favorite, r.make_again AS makeAgain, r.rating,
       r.ready, r.archived, r.cover_media_id AS coverMediaId, r.source_name AS sourceName,
       r.current_revision_id AS currentRevisionId, r.created_at AS createdAt,
       r.updated_at AS updatedAt, rr.snapshot_json AS snapshotJson
       FROM recipes r JOIN recipe_revisions rr ON rr.id = r.current_revision_id`,
    )
    .all() as RecipeRow[];
  const variants = fastify.database.sqlite
    .prepare(
      `SELECT id, recipe_id AS recipeId, name, favorite, archived, is_default AS isDefault,
       cover_media_id AS coverMediaId, created_at AS createdAt, updated_at AS updatedAt
       FROM variants ORDER BY name COLLATE NOCASE`,
    )
    .all() as VariantRow[];
  const variantsByRecipe = groupBy(variants, (variant) => variant.recipeId);
  const baseTags = tagsByOwner(fastify, 'recipe');
  const variantTags = tagsByOwner(fastify, 'variant');
  const overrides = overrideMap(fastify);
  const completionStats = completionStatsByRecipe(fastify);
  const nutritionContext = loadNutritionContext(fastify);
  const revisions = revisionSnapshots(fastify);
  const entries: CatalogEntry[] = [];

  for (const row of recipeRows) {
    const baseDraft = recipeDraftSchema.parse(JSON.parse(row.snapshotJson));
    const rowVariants = variantsByRecipe.get(row.id) ?? [];
    const resolvedVariants = rowVariants.map((variant) => ({
      row: variant,
      draft: applyVariantOverrides(baseDraft, overrides.get(variant.id) ?? []),
      tags: uniqueSorted([...(baseTags.get(row.id) ?? []), ...(variantTags.get(variant.id) ?? [])]),
    }));
    const matchingVariants = query.search
      ? resolvedVariants.filter((variant) =>
          searchText(variant.draft, variant.tags, variant.row.name).includes(
            normalize(query.search),
          ),
        )
      : [];
    const defaultVariant = resolvedVariants.find(
      (variant) => variant.row.isDefault === 1 && variant.row.archived !== 1,
    );

    if (query.view === 'favorites') {
      if (row.archived !== 1 && row.favorite === 1)
        entries.push(
          projectEntry(
            fastify,
            row,
            baseDraft,
            baseTags.get(row.id) ?? [],
            null,
            completionStats,
            nutritionContext,
            revisions,
            [],
          ),
        );
      for (const variant of resolvedVariants)
        if (row.archived !== 1 && variant.row.archived !== 1 && variant.row.favorite === 1)
          entries.push(
            projectEntry(
              fastify,
              row,
              variant.draft,
              variant.tags,
              variant.row,
              completionStats,
              nutritionContext,
              revisions,
              [],
            ),
          );
      continue;
    }

    if (query.view === 'archive') {
      if (row.archived === 1)
        entries.push(
          projectEntry(
            fastify,
            row,
            baseDraft,
            baseTags.get(row.id) ?? [],
            null,
            completionStats,
            nutritionContext,
            revisions,
            [],
          ),
        );
      if (row.archived !== 1)
        for (const variant of resolvedVariants)
          if (variant.row.archived === 1)
            entries.push(
              projectEntry(
                fastify,
                row,
                variant.draft,
                variant.tags,
                variant.row,
                completionStats,
                nutritionContext,
                revisions,
                [],
              ),
            );
      continue;
    }

    if (row.archived === 1) continue;
    if (query.view === 'catalog' && row.ready !== 1) continue;
    if (query.view === 'drafts' && row.ready === 1) continue;
    const selected = matchingVariants[0] ?? defaultVariant;
    entries.push(
      projectEntry(
        fastify,
        row,
        selected?.draft ?? baseDraft,
        selected?.tags ?? baseTags.get(row.id) ?? [],
        selected?.row ?? null,
        completionStats,
        nutritionContext,
        revisions,
        matchingVariants.map((variant) => variant.row.name),
      ),
    );
  }
  return entries;
}

function projectEntry(
  fastify: FastifyInstance,
  row: RecipeRow,
  draft: RecipeDraft,
  tags: string[],
  variant: VariantRow | null,
  stats: Map<string, { count: number; lastCookedAt: string | null }>,
  nutritionContext: ReturnType<typeof loadNutritionContext>,
  revisions: Map<string, RecipeDraft>,
  matchingVariantNames: string[],
): CatalogEntry {
  const componentDrafts = draft.components.flatMap((reference) => {
    const snapshot = revisions.get(reference.componentRevisionId);
    return snapshot ? [{ reference, snapshot }] : [];
  });
  const combined = scaleAndCombineIngredients(draft, componentDrafts);
  const projectedDraft = { ...draft, sections: combined.sections };
  const lookup = nutritionLookup(projectedDraft, nutritionContext);
  const nutrition = estimateDraftNutrition(projectedDraft, lookup);
  const ingredientNames = uniqueSorted(
    projectedDraft.sections.flatMap((section) => section.ingredients.map((line) => line.name)),
  );
  const calculatedMinutes = Math.ceil(calculateRecipeTiming(draft.steps).totalSeconds / 60);
  const totalMinutes = draft.steps.length ? calculatedMinutes : row.totalMinutes;
  const perServing = nullableMacros(nutrition.perServing);
  const whole = nullableMacros(nutrition.batch);
  const completion = stats.get(row.id) ?? { count: 0, lastCookedAt: null };
  const favorite = variant ? Boolean(variant.favorite) : Boolean(row.favorite);
  const archived = variant ? Boolean(variant.archived) : Boolean(row.archived);
  const title = draft.title;
  const selectedVariantName = variant?.name ?? null;
  return {
    id: row.id,
    entityType: variant ? 'variant' : 'recipe',
    entityId: variant?.id ?? row.id,
    title,
    description: draft.description,
    yieldLabel: draft.yieldLabel,
    servings: draft.servings,
    totalMinutes,
    favorite,
    makeAgain: row.makeAgain == null ? null : Boolean(row.makeAgain),
    rating: row.rating,
    ready: Boolean(row.ready),
    archived,
    coverThumbnailUrl:
      (variant?.coverMediaId ?? row.coverMediaId)
        ? withBasePath(
            fastify.appConfig.basePath,
            `/api/media/${variant?.coverMediaId ?? row.coverMediaId}/thumbnail`,
          )
        : null,
    tags,
    nutritionPerServing: perServing,
    nutritionWholeRecipe: whole,
    selectedVariantId: variant?.id ?? null,
    selectedVariantName,
    matchingVariantNames,
    sourceName: draft.sourceName,
    ingredientNames,
    completionCount: completion.count,
    lastCookedAt: completion.lastCookedAt,
    createdAt: variant?.createdAt ?? row.createdAt,
    updatedAt: variant?.updatedAt ?? row.updatedAt,
    searchText: `${searchText(draft, tags, selectedVariantName ?? '')} ${normalize(
      `${row.title} ${row.description}`,
    )}`.trim(),
  };
}

function loadNutritionContext(fastify: FastifyInstance) {
  const ingredients = new Map(
    (
      fastify.database.sqlite
        .prepare(
          `SELECT id, calories_per_100g AS calories, protein_per_100g AS proteinGrams,
           carbohydrate_per_100g AS carbohydrateGrams, fat_per_100g AS fatGrams FROM ingredients`,
        )
        .all() as Array<{
        id: string;
        calories: number | null;
        proteinGrams: number | null;
        carbohydrateGrams: number | null;
        fatGrams: number | null;
      }>
    ).map((row) => [row.id, row]),
  );
  const products = new Map(
    (
      fastify.database.sqlite
        .prepare(
          `SELECT id, serving_value AS servingValue, serving_unit AS servingUnit,
           calories_per_serving AS calories, protein_per_serving AS proteinGrams,
           carbohydrate_per_serving AS carbohydrateGrams, fat_per_serving AS fatGrams FROM products`,
        )
        .all() as Array<{
        id: string;
        servingValue: number | null;
        servingUnit: string | null;
        calories: number | null;
        proteinGrams: number | null;
        carbohydrateGrams: number | null;
        fatGrams: number | null;
      }>
    ).map((row) => [row.id, row]),
  );
  const defaults = new Map(
    (
      fastify.database.sqlite
        .prepare(
          'SELECT ingredient_id AS ingredientId, product_id AS productId FROM ingredient_product_preferences WHERE is_default = 1',
        )
        .all() as Array<{ ingredientId: string; productId: string }>
    ).map((row) => [row.ingredientId, row.productId]),
  );
  const conversions = fastify.database.sqlite
    .prepare(
      'SELECT ingredient_id AS ingredientId, lower(from_unit) AS fromUnit, lower(to_unit) AS toUnit, factor FROM ingredient_conversions',
    )
    .all() as Array<{ ingredientId: string; fromUnit: string; toUnit: string; factor: number }>;
  return { ingredients, products, defaults, conversions };
}

function nutritionLookup(
  draft: RecipeDraft,
  context: ReturnType<typeof loadNutritionContext>,
): NutritionLookup {
  const lookup: NutritionLookup = new Map();
  for (const section of draft.sections)
    for (const line of section.ingredients) {
      if (!line.ingredientId) continue;
      const generic = context.ingredients.get(line.ingredientId);
      const productId = line.defaultProductId ?? context.defaults.get(line.ingredientId);
      const product = productId ? context.products.get(productId) : undefined;
      const servingUnit = product?.servingUnit ?? 'g';
      const conversion = line.unit
        ? context.conversions.find(
            (item) =>
              item.ingredientId === line.ingredientId &&
              item.fromUnit === line.unit?.toLocaleLowerCase() &&
              item.toUnit === servingUnit.toLocaleLowerCase(),
          )
        : undefined;
      lookup.set(line.id, {
        genericPer100g:
          generic &&
          Object.values(generic)
            .slice(1)
            .every((value) => value != null)
            ? {
                calories: generic.calories!,
                proteinGrams: generic.proteinGrams!,
                carbohydrateGrams: generic.carbohydrateGrams!,
                fatGrams: generic.fatGrams!,
              }
            : null,
        product:
          product &&
          product.servingValue != null &&
          product.servingUnit != null &&
          product.calories != null &&
          product.proteinGrams != null &&
          product.carbohydrateGrams != null &&
          product.fatGrams != null
            ? {
                servingAmount: product.servingValue,
                servingUnit: product.servingUnit,
                macrosPerServing: {
                  calories: product.calories,
                  proteinGrams: product.proteinGrams,
                  carbohydrateGrams: product.carbohydrateGrams,
                  fatGrams: product.fatGrams,
                },
              }
            : null,
        conversionFactor: conversion?.factor ?? null,
      });
    }
  return lookup;
}

function tagsByOwner(fastify: FastifyInstance, owner: 'recipe' | 'variant') {
  const table = owner === 'recipe' ? 'recipe_tags' : 'variant_tags';
  const column = owner === 'recipe' ? 'recipe_id' : 'variant_id';
  const rows = fastify.database.sqlite
    .prepare(
      `SELECT links.${column} AS ownerId, t.name FROM ${table} links JOIN tags t ON t.id = links.tag_id`,
    )
    .all() as Array<{ ownerId: string; name: string }>;
  return groupBy(
    rows,
    (row) => row.ownerId,
    (row) => row.name,
  );
}

function overrideMap(fastify: FastifyInstance) {
  const rows = fastify.database.sqlite
    .prepare(
      'SELECT variant_id AS variantId, field_path AS fieldPath, value_json AS valueJson, base_value_hash AS baseValueHash FROM variant_overrides',
    )
    .all() as Array<{
    variantId: string;
    fieldPath: string;
    valueJson: string;
    baseValueHash: string;
  }>;
  return groupBy(
    rows,
    (row) => row.variantId,
    (row) => ({
      fieldPath: row.fieldPath,
      value: JSON.parse(row.valueJson) as unknown,
      baseValueHash: row.baseValueHash,
    }),
  );
}

function completionStatsByRecipe(fastify: FastifyInstance) {
  const rows = fastify.database.sqlite
    .prepare(
      'SELECT recipe_id AS recipeId, COUNT(*) AS count, MAX(completed_at) AS lastCookedAt FROM completions GROUP BY recipe_id',
    )
    .all() as Array<{ recipeId: string; count: number; lastCookedAt: string | null }>;
  return new Map(
    rows.map((row) => [row.recipeId, { count: row.count, lastCookedAt: row.lastCookedAt }]),
  );
}

function revisionSnapshots(fastify: FastifyInstance) {
  const rows = fastify.database.sqlite
    .prepare('SELECT id, snapshot_json AS snapshotJson FROM recipe_revisions')
    .all() as Array<{ id: string; snapshotJson: string }>;
  return new Map(
    rows.map((row) => [row.id, recipeDraftSchema.parse(JSON.parse(row.snapshotJson))]),
  );
}

function presetRows(fastify: FastifyInstance) {
  const rows = fastify.database.sqlite
    .prepare(
      'SELECT id, name, query_json AS queryJson, created_at AS createdAt, updated_at AS updatedAt FROM filter_presets ORDER BY name COLLATE NOCASE',
    )
    .all() as Array<{
    id: string;
    name: string;
    queryJson: string;
    createdAt: string;
    updatedAt: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    query: catalogQuerySchema.parse(JSON.parse(row.queryJson)),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

function compareEntries(
  first: CatalogEntry,
  second: CatalogEntry,
  sort: CatalogQuery['sort'],
  filters: CatalogFilters,
) {
  const nutrition = (entry: CatalogEntry) =>
    filters.nutritionBasis === 'whole_recipe'
      ? entry.nutritionWholeRecipe
      : entry.nutritionPerServing;
  const numeric = (left: number | null, right: number | null, descending = false) => {
    const result = (left ?? Number.POSITIVE_INFINITY) - (right ?? Number.POSITIVE_INFINITY);
    return descending ? -result : result;
  };
  const result =
    sort === 'newest'
      ? second.createdAt.localeCompare(first.createdAt)
      : sort === 'total_time'
        ? numeric(first.totalMinutes, second.totalMinutes)
        : sort === 'calories'
          ? numeric(nutrition(first).calories, nutrition(second).calories)
          : sort === 'protein'
            ? numeric(nutrition(first).proteinGrams, nutrition(second).proteinGrams)
            : sort === 'carbohydrates'
              ? numeric(nutrition(first).carbohydrateGrams, nutrition(second).carbohydrateGrams)
              : sort === 'fat'
                ? numeric(nutrition(first).fatGrams, nutrition(second).fatGrams)
                : sort === 'rating'
                  ? numeric(first.rating, second.rating, true)
                  : sort === 'recently_cooked'
                    ? (second.lastCookedAt ?? '').localeCompare(first.lastCookedAt ?? '')
                    : first.title.localeCompare(second.title, undefined, { sensitivity: 'base' });
  return result || first.title.localeCompare(second.title, undefined, { sensitivity: 'base' });
}

function inRange(value: number | null, range: { min: number | null; max: number | null }) {
  if (range.min == null && range.max == null) return true;
  if (value == null) return false;
  return (range.min == null || value >= range.min) && (range.max == null || value <= range.max);
}

function matchesTerms(values: string[], terms: string[], mode: 'all' | 'any') {
  if (!terms.length) return true;
  const normalizedValues = values.map(normalize);
  const predicate = (term: string) =>
    normalizedValues.some((value) => value.includes(normalize(term)));
  return mode === 'all' ? terms.every(predicate) : terms.some(predicate);
}

function excludesTerms(values: string[], terms: string[]) {
  return !terms.some((term) => values.some((value) => normalize(value).includes(normalize(term))));
}

function matchesMakeAgain(value: boolean | null, filter: CatalogFilters['makeAgain']) {
  return (
    filter === 'any' ||
    (filter === 'yes' && value === true) ||
    (filter === 'no' && value === false) ||
    (filter === 'unset' && value == null)
  );
}

function matchesCooked(lastCookedAt: string | null, filter: CatalogFilters['cooked']) {
  if (filter === 'any') return true;
  if (filter === 'never') return lastCookedAt == null;
  if (!lastCookedAt) return false;
  return Date.parse(lastCookedAt) >= Date.now() - 90 * 24 * 60 * 60 * 1000;
}

function nullableMacros(
  value: {
    calories: number;
    proteinGrams: number;
    carbohydrateGrams: number;
    fatGrams: number;
  } | null,
) {
  return value ?? { calories: null, proteinGrams: null, carbohydrateGrams: null, fatGrams: null };
}

function searchText(draft: RecipeDraft, tags: string[], variantName: string) {
  return normalize(
    [
      draft.title,
      variantName,
      draft.description,
      draft.sourceName ?? '',
      ...tags,
      ...draft.sections.flatMap((section) =>
        section.ingredients.flatMap((line) => [line.name, line.preparation]),
      ),
      ...draft.steps.map((step) => step.body),
    ].join(' '),
  );
}

function normalize(value: string) {
  return value
    .toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function uniqueSorted(values: string[]) {
  return [
    ...new Map(values.filter(Boolean).map((value) => [normalize(value), value])).values(),
  ].sort((first, second) => first.localeCompare(second, undefined, { sensitivity: 'base' }));
}

function groupBy<T, K, V = T>(values: T[], key: (value: T) => K, select?: (value: T) => V) {
  const result = new Map<K, V[]>();
  for (const value of values)
    result.set(key(value), [
      ...(result.get(key(value)) ?? []),
      select ? select(value) : (value as unknown as V),
    ]);
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
