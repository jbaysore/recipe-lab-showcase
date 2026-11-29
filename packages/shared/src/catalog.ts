import { z } from 'zod';

const nullableRangeValue = z.number().nonnegative().nullable().default(null);

export const catalogRangeSchema = z.object({
  min: nullableRangeValue,
  max: nullableRangeValue,
});

export const catalogFiltersSchema = z.object({
  time: catalogRangeSchema.default({ min: null, max: null }),
  calories: catalogRangeSchema.default({ min: null, max: null }),
  protein: catalogRangeSchema.default({ min: null, max: null }),
  carbohydrates: catalogRangeSchema.default({ min: null, max: null }),
  fat: catalogRangeSchema.default({ min: null, max: null }),
  nutritionBasis: z.enum(['per_serving', 'whole_recipe']).default('per_serving'),
  includeTags: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  excludeTags: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  tagMode: z.enum(['all', 'any']).default('all'),
  includeIngredients: z.array(z.string().trim().min(1).max(160)).max(100).default([]),
  excludeIngredients: z.array(z.string().trim().min(1).max(160)).max(100).default([]),
  ingredientMode: z.enum(['all', 'any']).default('all'),
  ratingMin: z.number().int().min(1).max(5).nullable().default(null),
  makeAgain: z.enum(['any', 'yes', 'no', 'unset']).default('any'),
  cooked: z.enum(['any', 'recent', 'never']).default('any'),
  source: z.string().trim().max(180).default(''),
});

export type CatalogFilters = z.infer<typeof catalogFiltersSchema>;

const defaultCatalogFilters: CatalogFilters = {
  time: { min: null, max: null },
  calories: { min: null, max: null },
  protein: { min: null, max: null },
  carbohydrates: { min: null, max: null },
  fat: { min: null, max: null },
  nutritionBasis: 'per_serving',
  includeTags: [],
  excludeTags: [],
  tagMode: 'all',
  includeIngredients: [],
  excludeIngredients: [],
  ingredientMode: 'all',
  ratingMin: null,
  makeAgain: 'any',
  cooked: 'any',
  source: '',
};

export const catalogQuerySchema = z.object({
  search: z.string().trim().max(240).default(''),
  view: z.enum(['catalog', 'favorites', 'archive', 'drafts']).default('catalog'),
  sort: z
    .enum([
      'alphabetical',
      'newest',
      'total_time',
      'calories',
      'protein',
      'carbohydrates',
      'fat',
      'rating',
      'recently_cooked',
    ])
    .default('alphabetical'),
  filters: catalogFiltersSchema.default(defaultCatalogFilters),
});

export type CatalogQuery = z.infer<typeof catalogQuerySchema>;

export const filterPresetInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  query: catalogQuerySchema,
});

export const filterPresetSchema = filterPresetInputSchema.extend({
  id: z.string().uuid(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type FilterPresetInput = z.infer<typeof filterPresetInputSchema>;
export type FilterPreset = z.infer<typeof filterPresetSchema>;

export const historyEntrySchema = z.object({
  id: z.string().uuid(),
  recipeId: z.string().uuid(),
  recipeTitle: z.string(),
  variantId: z.string().uuid().nullable(),
  variantName: z.string().nullable(),
  completedAt: z.string().datetime(),
  rating: z.number().int().min(1).max(5).nullable(),
  makeAgain: z.boolean().nullable(),
  snapshot: z.unknown(),
});

export const historyListSchema = z.object({
  entries: z.array(historyEntrySchema),
  total: z.number().int().nonnegative(),
});

export type HistoryEntry = z.infer<typeof historyEntrySchema>;
export type HistoryList = z.infer<typeof historyListSchema>;

export const emptyCatalogFilters = (): CatalogFilters =>
  catalogFiltersSchema.parse({
    ...defaultCatalogFilters,
  });

export const emptyCatalogQuery = (view: CatalogQuery['view'] = 'catalog'): CatalogQuery =>
  catalogQuerySchema.parse({ view });
