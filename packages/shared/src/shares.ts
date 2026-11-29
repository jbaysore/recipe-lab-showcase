import { z } from 'zod';
import { cookingSessionSchema } from './sessions.js';
import { applyVariantOverrides, recipeDraftSchema } from './recipe-authoring.js';

const nutritionSchema = z.object({
  calories: z.number().nonnegative().nullable(),
  proteinGrams: z.number().nonnegative().nullable(),
  carbohydrateGrams: z.number().nonnegative().nullable(),
  fatGrams: z.number().nonnegative().nullable(),
});

export const shareKindSchema = z.enum(['cooking', 'recipe_snapshot', 'shopping']);
export type ShareKind = z.infer<typeof shareKindSchema>;

export const shareCreateSchema = z.object({
  kind: shareKindSchema,
  scopeId: z.string().uuid(),
  expiresAt: z.string().datetime().nullable().optional(),
  variantId: z.string().uuid().nullable().optional(),
});
export type ShareCreate = z.infer<typeof shareCreateSchema>;

export const shareRecordSchema = z.object({
  id: z.string().uuid(),
  kind: shareKindSchema,
  // Cooking/recipe scopes are UUIDs; shopping trips use the synthetic "current-trip" id.
  scopeId: z.string().min(1),
  token: z.string().nullable(),
  urlPath: z.string(),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime().nullable(),
  revokedAt: z.string().datetime().nullable(),
  label: z.string().nullable().default(null),
});
export type ShareRecord = z.infer<typeof shareRecordSchema>;

export const shareListSchema = z.object({
  shares: z.array(shareRecordSchema),
});

export const guestCookingSessionSchema = cookingSessionSchema;
export type GuestCookingSession = z.infer<typeof guestCookingSessionSchema>;

export const recipeSnapshotSchema = z.object({
  title: z.string(),
  variantName: z.string().nullable(),
  yieldLabel: z.string(),
  servings: z.number().positive().nullable(),
  sourceName: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  tags: z.array(z.string()),
  draft: recipeDraftSchema,
  nutritionBatch: nutritionSchema,
  nutritionPerServing: nutritionSchema,
  photoMediaIds: z.array(z.string().uuid()),
  createdAt: z.string().datetime(),
});
export type RecipeSnapshot = z.infer<typeof recipeSnapshotSchema>;

export const publicShareResponseSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('cooking'),
    shareId: z.string().uuid(),
    guestToken: z.string(),
    session: guestCookingSessionSchema,
  }),
  z.object({
    kind: z.literal('recipe_snapshot'),
    shareId: z.string().uuid(),
    snapshot: recipeSnapshotSchema,
  }),
  z.object({
    kind: z.literal('shopping'),
    shareId: z.string().uuid(),
    guestToken: z.string(),
    tripId: z.string(),
  }),
]);
export type PublicShareResponse = z.infer<typeof publicShareResponseSchema>;

export { applyVariantOverrides };
