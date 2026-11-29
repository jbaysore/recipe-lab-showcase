import { z } from 'zod';

export const aisleInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  position: z.number().int().nonnegative(),
  preciseLocation: z.string().trim().max(160).nullable().default(null),
});
export type AisleInput = z.infer<typeof aisleInputSchema>;

export const aisleRecordSchema = aisleInputSchema.extend({
  id: z.string().uuid(),
});
export type AisleRecord = z.infer<typeof aisleRecordSchema>;

export const shoppingItemInputSchema = z.object({
  name: z.string().trim().min(1).max(180),
  quantityText: z.string().trim().max(80).nullable().default(null),
  aisleId: z.string().uuid().nullable().default(null),
});
export type ShoppingItemInput = z.infer<typeof shoppingItemInputSchema>;

export const shoppingItemSchema = shoppingItemInputSchema.extend({
  id: z.string().uuid(),
  normalizedKey: z.string(),
  checked: z.boolean(),
  displayOrder: z.number().int(),
  aisleName: z.string().nullable().default(null),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type ShoppingItem = z.infer<typeof shoppingItemSchema>;

export const shoppingListSchema = z.object({
  aisles: z.array(aisleRecordSchema),
  active: z.array(shoppingItemSchema),
  completed: z.array(shoppingItemSchema),
  suggestions: z.array(
    z.object({
      displayName: z.string(),
      aisleId: z.string().uuid().nullable(),
      aisleName: z.string().nullable(),
    }),
  ),
});
export type ShoppingList = z.infer<typeof shoppingListSchema>;

export const publicShoppingResponseSchema = z.object({
  kind: z.literal('shopping'),
  shareId: z.string().uuid(),
  guestToken: z.string().min(1),
  list: shoppingListSchema,
});
export type PublicShoppingResponse = z.infer<typeof publicShoppingResponseSchema>;

export function normalizeShoppingKey(name: string) {
  return name
    .trim()
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
