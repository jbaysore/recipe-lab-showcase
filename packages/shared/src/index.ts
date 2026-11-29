import { z } from 'zod';

export * from './nutrition.js';
export * from './catalog.js';
export * from './recipe-authoring.js';
export * from './sessions.js';
export * from './shares.js';
export * from './shopping.js';
export * from './units.js';
export * from './base-path.js';

export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters.')
  .max(200, 'Password is too long.');

export const credentialsSchema = z.object({ password: passwordSchema });

export const authStatusSchema = z.object({
  authenticated: z.boolean(),
  setupRequired: z.boolean(),
  expiresAt: z.string().datetime().nullable(),
});

export type AuthStatus = z.infer<typeof authStatusSchema>;

export const nutritionSchema = z.object({
  calories: z.number().nonnegative().nullable(),
  proteinGrams: z.number().nonnegative().nullable(),
  carbohydrateGrams: z.number().nonnegative().nullable(),
  fatGrams: z.number().nonnegative().nullable(),
});

export const recipeSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1),
  description: z.string(),
  yieldLabel: z.string(),
  servings: z.number().positive().nullable(),
  totalMinutes: z.number().int().nonnegative().nullable(),
  favorite: z.boolean(),
  makeAgain: z.boolean().nullable(),
  rating: z.number().int().min(1).max(5).nullable(),
  ready: z.boolean(),
  archived: z.boolean(),
  coverThumbnailUrl: z.string().nullable(),
  tags: z.array(z.string()),
  nutritionPerServing: nutritionSchema,
  nutritionWholeRecipe: nutritionSchema.default({
    calories: null,
    proteinGrams: null,
    carbohydrateGrams: null,
    fatGrams: null,
  }),
  entityType: z.enum(['recipe', 'variant']).default('recipe'),
  entityId: z.string().uuid().optional(),
  selectedVariantId: z.string().uuid().nullable().default(null),
  selectedVariantName: z.string().nullable().default(null),
  matchingVariantNames: z.array(z.string()).default([]),
  sourceName: z.string().nullable().default(null),
  ingredientNames: z.array(z.string()).default([]),
  completionCount: z.number().int().nonnegative().default(0),
  lastCookedAt: z.string().datetime().nullable().default(null),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type RecipeSummary = z.infer<typeof recipeSummarySchema>;

export const recipeListSchema = z.object({
  recipes: z.array(recipeSummarySchema),
  total: z.number().int().nonnegative(),
  facets: z
    .object({
      tags: z.array(z.string()),
      ingredients: z.array(z.string()),
      sources: z.array(z.string()),
    })
    .default({ tags: [], ingredients: [], sources: [] }),
});

export type RecipeList = z.infer<typeof recipeListSchema>;

export const recipeCreateSchema = z.object({
  title: z.string().trim().min(1, 'Give the recipe a title.').max(180),
  description: z.string().trim().max(1200).default(''),
  yieldLabel: z.string().trim().min(1).max(80).default('1 batch'),
  servings: z.number().positive().max(10000).nullable().default(null),
  totalMinutes: z.number().int().nonnegative().max(10080).nullable().default(null),
  ready: z.boolean().default(false),
});

export type RecipeCreate = z.infer<typeof recipeCreateSchema>;

export const recipePatchSchema = z
  .object({
    favorite: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'No changes supplied.');

export type RecipePatch = z.infer<typeof recipePatchSchema>;

export const mediaRecordSchema = z.object({
  id: z.string().uuid(),
  originalFilename: z.string(),
  mimeType: z.string(),
  byteSize: z.number().int().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  originalUrl: z.string(),
  thumbnailUrl: z.string().nullable(),
  thumbnailStatus: z.enum(['pending', 'ready', 'failed']),
  createdAt: z.string().datetime(),
});

export type MediaRecord = z.infer<typeof mediaRecordSchema>;

export const macroValuesSchema = z.object({
  calories: z.number().nonnegative(),
  proteinGrams: z.number().nonnegative(),
  carbohydrateGrams: z.number().nonnegative(),
  fatGrams: z.number().nonnegative(),
});

export const nullableMacroValuesSchema = z.object({
  calories: z.number().nonnegative().nullable(),
  proteinGrams: z.number().nonnegative().nullable(),
  carbohydrateGrams: z.number().nonnegative().nullable(),
  fatGrams: z.number().nonnegative().nullable(),
});

export const ingredientInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  nutritionPer100g: nullableMacroValuesSchema.default({
    calories: null,
    proteinGrams: null,
    carbohydrateGrams: null,
    fatGrams: null,
  }),
  dataSource: z.enum(['manual', 'usda']).default('manual'),
  sourceId: z.string().max(100).nullable().default(null),
});

export const ingredientRecordSchema = ingredientInputSchema.extend({
  id: z.string().uuid(),
  normalizedName: z.string(),
  aliases: z.array(z.object({ id: z.string().uuid(), alias: z.string() })),
  conversions: z.array(
    z.object({
      id: z.string().uuid(),
      fromUnit: z.string(),
      toUnit: z.string(),
      factor: z.number().positive(),
      provenance: z.string(),
      manualOverride: z.boolean(),
    }),
  ),
  productCount: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type IngredientInput = z.infer<typeof ingredientInputSchema>;
export type IngredientRecord = z.infer<typeof ingredientRecordSchema>;

export const productInputSchema = z.object({
  brand: z.string().trim().max(120).nullable().default(null),
  name: z.string().trim().min(1).max(180),
  barcode: z
    .string()
    .trim()
    .regex(/^\d{8,14}$/)
    .nullable()
    .default(null),
  packageSizeValue: z.number().positive().nullable().default(null),
  packageSizeUnit: z.string().trim().max(40).nullable().default(null),
  servingValue: z.number().positive(),
  servingUnit: z.string().trim().min(1).max(40),
  nutritionPerServing: macroValuesSchema,
  dataSource: z.enum(['manual', 'open_food_facts']),
  sourceId: z.string().max(100).nullable().default(null),
  manualOverride: z.boolean().default(false),
  aisle: z.string().trim().max(120).nullable().default(null),
  makeDefault: z.boolean().default(false),
});

export const productRecordSchema = productInputSchema.omit({ makeDefault: true }).extend({
  id: z.string().uuid(),
  ingredientId: z.string().uuid(),
  isDefault: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type ProductInput = z.infer<typeof productInputSchema>;
export type ProductRecord = z.infer<typeof productRecordSchema>;

export const providerFoodSchema = z.object({
  source: z.enum(['open_food_facts', 'usda']),
  sourceId: z.string(),
  name: z.string(),
  brand: z.string().nullable(),
  barcode: z.string().nullable(),
  servingValue: z.number().positive(),
  servingUnit: z.string(),
  nutrition: macroValuesSchema,
  missingNutritionFields: z.array(
    z.enum(['calories', 'proteinGrams', 'carbohydrateGrams', 'fatGrams']),
  ),
});

export type ProviderFood = z.infer<typeof providerFoodSchema>;

export const apiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});

export type ApiError = z.infer<typeof apiErrorSchema>;
