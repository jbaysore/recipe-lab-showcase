import { z } from 'zod';
import {
  estimateNutrition,
  roundMacros,
  type MacroValues,
  type NutritionLine,
} from './nutrition.js';
import {
  applyVariantOverrides,
  recipeDraftSchema,
  type RecipeDraft,
  type RecipeIngredientDraft,
} from './recipe-authoring.js';
import { formatQuantity, practicalQuantity } from './units.js';

const idSchema = z.string().min(1).max(100);
const nutritionSchema = z.object({
  calories: z.number().nonnegative().nullable(),
  proteinGrams: z.number().nonnegative().nullable(),
  carbohydrateGrams: z.number().nonnegative().nullable(),
  fatGrams: z.number().nonnegative().nullable(),
});

export const cookingSessionStatusSchema = z.enum([
  'preparing',
  'cooking',
  'completed',
  'discarded',
]);
export type CookingSessionStatus = z.infer<typeof cookingSessionStatusSchema>;

export const sessionTimerStateSchema = z.enum([
  'idle',
  'running',
  'paused',
  'completed',
  'cancelled',
]);
export type SessionTimerState = z.infer<typeof sessionTimerStateSchema>;

export const sessionCheckoffItemTypeSchema = z.enum(['ingredient', 'step', 'equipment']);
export type SessionCheckoffItemType = z.infer<typeof sessionCheckoffItemTypeSchema>;

const quantityOverrideSchema = z.object({
  quantity: z.number().nonnegative(),
  unit: z.string().trim().min(1).max(40),
});

const productReplacementSchema = z.object({
  productId: z.string().uuid().nullable(),
  productName: z.string().trim().max(180).nullable().default(null),
  brand: z.string().trim().max(120).nullable().default(null),
  makeRecipeDefault: z.boolean().default(false),
});

const ingredientReplacementSchema = z.object({
  name: z.string().trim().min(1).max(180),
  ingredientId: z.string().uuid().nullable().default(null),
  productId: z.string().uuid().nullable().default(null),
  quantity: z.number().nonnegative().nullable().default(null),
  unit: z.string().trim().max(40).nullable().default(null),
  preparation: z.string().trim().max(240).nullable().default(null),
});

export const sessionStateSchema = z.object({
  optionalIncluded: z.record(z.string(), z.boolean()).default({}),
  practicalAccepted: z.record(z.string(), quantityOverrideSchema).default({}),
  productReplacements: z.record(z.string(), productReplacementSchema).default({}),
  ingredientReplacements: z.record(z.string(), ingredientReplacementSchema).default({}),
  wakeLockEnabled: z.boolean().default(true),
  temperatureUnit: z.enum(['F', 'C']).default('F'),
  proposeVariantName: z.string().trim().max(120).nullable().default(null),
  promotePhotoMediaIds: z.array(z.string().uuid()).default([]),
});
export type SessionState = z.infer<typeof sessionStateSchema>;

export const emptySessionState = (): SessionState => sessionStateSchema.parse({});

export const sessionCreateSchema = z.object({
  recipeId: z.string().uuid(),
  variantId: z.string().uuid().nullable().default(null),
  scale: z.number().positive().max(100).default(1),
});
export type SessionCreate = z.infer<typeof sessionCreateSchema>;

export const sessionPatchSchema = z
  .object({
    scale: z.number().positive().max(100).optional(),
    state: sessionStateSchema.partial().optional(),
  })
  .refine((value) => value.scale != null || value.state != null, 'No session changes supplied.');
export type SessionPatch = z.infer<typeof sessionPatchSchema>;

export const sessionCheckoffInputSchema = z.object({
  itemType: sessionCheckoffItemTypeSchema,
  itemId: idSchema,
  checked: z.boolean(),
});
export type SessionCheckoffInput = z.infer<typeof sessionCheckoffInputSchema>;

export const sessionNoteInputSchema = z.object({
  body: z.string().trim().min(1).max(4000),
});
export type SessionNoteInput = z.infer<typeof sessionNoteInputSchema>;

export const sessionTimerCreateSchema = z.object({
  label: z.string().trim().min(1).max(120),
  durationSeconds: z.number().int().positive().max(604_800),
  stepId: idSchema.nullable().default(null),
  start: z.boolean().default(true),
});
export type SessionTimerCreate = z.infer<typeof sessionTimerCreateSchema>;

export const sessionTimerPatchSchema = z
  .object({
    label: z.string().trim().min(1).max(120).optional(),
    durationSeconds: z.number().int().positive().max(604_800).optional(),
    action: z.enum(['start', 'pause', 'resume', 'complete', 'cancel']).optional(),
  })
  .refine(
    (value) => value.label != null || value.durationSeconds != null || value.action != null,
    'No timer changes supplied.',
  );
export type SessionTimerPatch = z.infer<typeof sessionTimerPatchSchema>;

export const sessionCompleteSchema = z.object({
  completedAt: z.string().datetime().optional(),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  makeAgain: z.boolean().nullable().optional(),
  notes: z.string().trim().max(4000).optional(),
  photoMediaIds: z.array(z.string().uuid()).max(40).default([]),
  promotePhotoMediaIds: z.array(z.string().uuid()).max(40).default([]),
  proposeVariantName: z.string().trim().max(120).nullable().optional(),
});
export type SessionComplete = z.infer<typeof sessionCompleteSchema>;

export const quickCompleteSchema = z.object({
  recipeId: z.string().uuid(),
  variantId: z.string().uuid().nullable().default(null),
  scale: z.number().positive().max(100).default(1),
  completedAt: z.string().datetime().optional(),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  makeAgain: z.boolean().nullable().optional(),
  notes: z.string().trim().max(4000).optional(),
  photoMediaIds: z.array(z.string().uuid()).max(40).default([]),
  promotePhotoMediaIds: z.array(z.string().uuid()).max(40).default([]),
});
export type QuickComplete = z.infer<typeof quickCompleteSchema>;

export const pushSubscriptionInputSchema = z.object({
  endpoint: z.string().url().max(2000),
  expirationTime: z.number().nullable().default(null),
  keys: z.object({
    p256dh: z.string().min(1).max(500),
    auth: z.string().min(1).max(500),
  }),
  deviceLabel: z.string().trim().max(160).default('Unknown device'),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInputSchema>;

export const sessionCheckoffSchema = z.object({
  itemType: sessionCheckoffItemTypeSchema,
  itemId: idSchema,
  checked: z.boolean(),
  updatedAt: z.string().datetime(),
});

export const sessionNoteSchema = z.object({
  id: z.string().uuid(),
  body: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const sessionTimerSchema = z.object({
  id: z.string().uuid(),
  stepId: idSchema.nullable(),
  label: z.string(),
  durationSeconds: z.number().int().positive(),
  startedAt: z.string().datetime().nullable(),
  endsAt: z.string().datetime().nullable(),
  state: sessionTimerStateSchema,
  remainingSeconds: z.number().int().nonnegative().nullable(),
  updatedAt: z.string().datetime(),
});
export type SessionTimer = z.infer<typeof sessionTimerSchema>;

export const preparationIngredientSchema = z.object({
  id: idSchema,
  sectionId: idSchema,
  sectionName: z.string(),
  name: z.string(),
  rawText: z.string(),
  ingredientId: z.string().uuid().nullable(),
  quantity: z.number().nonnegative().nullable(),
  unit: z.string().nullable(),
  displayQuantity: z.string().nullable(),
  practicalSuggestion: z
    .object({
      quantity: z.number().nonnegative(),
      unit: z.string(),
      display: z.string(),
    })
    .nullable(),
  preparation: z.string().nullable(),
  optional: z.boolean(),
  included: z.boolean(),
  toTaste: z.boolean(),
  productId: z.string().uuid().nullable(),
  productLabel: z.string().nullable(),
  conversionWarning: z.string().nullable(),
  replaced: z.boolean(),
});
export type PreparationIngredient = z.infer<typeof preparationIngredientSchema>;

export const preparationStepSchema = z.object({
  id: idSchema,
  body: z.string(),
  durationSeconds: z.number().int().nonnegative().nullable(),
  activityType: z.enum(['active', 'hands_off']).nullable(),
  temperatureValue: z.number().nullable(),
  temperatureUnit: z.enum(['F', 'C']).nullable(),
  displayTemperature: z.string().nullable(),
  dependsOnStepIds: z.array(idSchema),
  allocations: z.array(
    z.object({
      ingredientLineId: idSchema,
      name: z.string(),
      quantity: z.number().nonnegative().nullable(),
      unit: z.string().nullable(),
      displayQuantity: z.string().nullable(),
    }),
  ),
  overlapComments: z.array(z.string()),
});

export const preparationEquipmentSchema = z.object({
  id: idSchema,
  name: z.string(),
  sizeOrCapacity: z.string().nullable(),
  alternatives: z.string().nullable(),
});

export const completionSnapshotSchema = z.object({
  sessionId: z.string().uuid().nullable(),
  recipeId: z.string().uuid(),
  recipeTitle: z.string(),
  revisionId: z.string().uuid(),
  revisionNumber: z.number().int().positive(),
  variantId: z.string().uuid().nullable(),
  variantName: z.string().nullable(),
  scale: z.number().positive(),
  servings: z.number().positive().nullable(),
  yieldLabel: z.string(),
  notes: z.string(),
  photoMediaIds: z.array(z.string().uuid()),
  promotedPhotoMediaIds: z.array(z.string().uuid()),
  proposedVariantName: z.string().nullable(),
  optionalIncluded: z.record(z.string(), z.boolean()),
  practicalAccepted: z.record(z.string(), quantityOverrideSchema),
  productReplacements: z.record(z.string(), productReplacementSchema),
  ingredientReplacements: z.record(z.string(), ingredientReplacementSchema),
  ingredients: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      quantity: z.number().nonnegative().nullable(),
      unit: z.string().nullable(),
      optional: z.boolean(),
      included: z.boolean(),
      productId: z.string().uuid().nullable(),
      productLabel: z.string().nullable(),
    }),
  ),
  nutritionBatch: nutritionSchema,
  nutritionPerServing: nutritionSchema,
  recipeSnapshot: recipeDraftSchema,
});
export type CompletionSnapshot = z.infer<typeof completionSnapshotSchema>;

export const cookingSessionSchema = z.object({
  id: z.string().uuid(),
  recipeId: z.string().uuid(),
  recipeTitle: z.string(),
  revisionId: z.string().uuid(),
  revisionNumber: z.number().int().positive(),
  variantId: z.string().uuid().nullable(),
  variantName: z.string().nullable(),
  scale: z.number().positive(),
  status: cookingSessionStatusSchema,
  state: sessionStateSchema,
  baseServings: z.number().positive().nullable(),
  scaledServings: z.number().positive().nullable(),
  yieldLabel: z.string(),
  ingredients: z.array(preparationIngredientSchema),
  combinedIngredients: z.array(preparationIngredientSchema),
  equipment: z.array(preparationEquipmentSchema),
  steps: z.array(preparationStepSchema),
  checkoffs: z.array(sessionCheckoffSchema),
  notes: z.array(sessionNoteSchema),
  timers: z.array(sessionTimerSchema),
  nutritionBatch: nutritionSchema,
  nutritionPerServing: nutritionSchema,
  nutritionWarnings: z.array(z.string()),
  createdAt: z.string().datetime(),
  startedAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  updatedAt: z.string().datetime(),
});
export type CookingSession = z.infer<typeof cookingSessionSchema>;

export const cookingSessionEnvelopeSchema = z.object({
  session: cookingSessionSchema.nullable(),
});

export const completionRecordSchema = z.object({
  id: z.string().uuid(),
  recipeId: z.string().uuid(),
  completedAt: z.string().datetime(),
  rating: z.number().int().min(1).max(5).nullable(),
  makeAgain: z.boolean().nullable(),
  snapshot: completionSnapshotSchema,
  createdAt: z.string().datetime(),
});
export type CompletionRecord = z.infer<typeof completionRecordSchema>;

export interface SessionNutritionLookupEntry {
  genericPer100g?: MacroValues | null;
  product?: NutritionLine['product'];
  conversionFactor?: number | null;
  densityGramsPerMl?: number | null;
  conversionWarning?: string | null;
  productId?: string | null;
  productLabel?: string | null;
}

export type SessionNutritionLookup = Map<string, SessionNutritionLookupEntry>;

export function resolveSessionDraft(
  baseDraft: RecipeDraft,
  overrides: Array<{ fieldPath: string; value: unknown }> = [],
): RecipeDraft {
  if (!overrides.length) return recipeDraftSchema.parse(baseDraft);
  return applyVariantOverrides(baseDraft, overrides);
}

export function scaleFactorForTarget(
  baseServings: number | null,
  scale: number,
  targetServings: number | null,
): number {
  if (targetServings != null && baseServings != null && baseServings > 0) {
    return targetServings / baseServings;
  }
  return scale;
}

export function scaleDraftQuantities(draft: RecipeDraft, scale: number): RecipeDraft {
  return recipeDraftSchema.parse({
    ...draft,
    servings: draft.servings == null ? null : draft.servings * scale,
    yieldAmount: draft.yieldAmount == null ? null : draft.yieldAmount * scale,
    sections: draft.sections.map((section) => ({
      ...section,
      ingredients: section.ingredients.map((line) => scaleIngredientLine(line, scale)),
    })),
    steps: draft.steps.map((step) => ({
      ...step,
      ingredientAllocations: step.ingredientAllocations.map((allocation) => ({
        ...allocation,
        quantity: allocation.quantity == null ? null : allocation.quantity * scale,
      })),
    })),
  });
}

function scaleIngredientLine(line: RecipeIngredientDraft, scale: number): RecipeIngredientDraft {
  return {
    ...line,
    quantity: line.quantity == null ? null : line.quantity * scale,
  };
}

export function applySessionStateToDraft(draft: RecipeDraft, state: SessionState): RecipeDraft {
  return recipeDraftSchema.parse({
    ...draft,
    sections: draft.sections.map((section) => ({
      ...section,
      ingredients: section.ingredients.map((line) => {
        const replacement = state.ingredientReplacements[line.id];
        const practical = state.practicalAccepted[line.id];
        const product = state.productReplacements[line.id];
        const next = replacement
          ? {
              ...line,
              name: replacement.name,
              ingredientId: replacement.ingredientId,
              quantity: replacement.quantity,
              unit: replacement.unit,
              preparation: replacement.preparation,
              defaultProductId: replacement.productId,
              rawText: replacement.quantity
                ? `${replacement.quantity}${replacement.unit ? ` ${replacement.unit}` : ''} ${replacement.name}`
                : replacement.name,
            }
          : line;
        return {
          ...next,
          quantity: practical?.quantity ?? next.quantity,
          unit: practical?.unit ?? next.unit,
          defaultProductId: product?.productId ?? next.defaultProductId,
        };
      }),
    })),
  });
}

export function projectPreparationView(input: {
  draft: RecipeDraft;
  scale: number;
  state: SessionState;
  nutritionLookup: SessionNutritionLookup;
  now?: Date;
}): {
  ingredients: PreparationIngredient[];
  combinedIngredients: PreparationIngredient[];
  equipment: Array<z.infer<typeof preparationEquipmentSchema>>;
  steps: Array<z.infer<typeof preparationStepSchema>>;
  nutritionBatch: MacroValues;
  nutritionPerServing: MacroValues | null;
  nutritionWarnings: string[];
  scaledServings: number | null;
} {
  const state = sessionStateSchema.parse(input.state);
  const scaled = scaleDraftQuantities(input.draft, input.scale);
  const applied = applySessionStateToDraft(scaled, state);
  const ingredients: PreparationIngredient[] = [];

  for (const section of applied.sections) {
    for (const line of section.ingredients) {
      const included = state.optionalIncluded[line.id] ?? (line.optional ? false : true);
      const lookup = input.nutritionLookup.get(line.id) ?? {};
      const productReplacement = state.productReplacements[line.id];
      const exactQuantity = scaled.sections
        .flatMap((entry) => entry.ingredients)
        .find((entry) => entry.id === line.id);
      const baseQuantity = exactQuantity?.quantity ?? line.quantity;
      const baseUnit = exactQuantity?.unit ?? line.unit;
      const practical =
        !state.practicalAccepted[line.id] && baseQuantity != null && baseUnit
          ? practicalQuantity(baseQuantity, baseUnit)
          : null;
      ingredients.push({
        id: line.id,
        sectionId: section.id,
        sectionName: section.name,
        name: line.name,
        rawText: line.rawText,
        ingredientId: line.ingredientId,
        quantity: line.quantity,
        unit: line.unit,
        displayQuantity:
          line.quantity == null || !line.unit
            ? line.toTaste
              ? 'to taste'
              : null
            : `${formatQuantity(line.quantity)} ${line.unit}`,
        practicalSuggestion: practical
          ? {
              quantity: practical.amount,
              unit: line.unit ?? baseUnit ?? 'count',
              display: practical.display,
            }
          : null,
        preparation: line.preparation,
        optional: line.optional,
        included,
        toTaste: line.toTaste,
        productId: productReplacement?.productId ?? lookup.productId ?? line.defaultProductId,
        productLabel: productReplacement
          ? [productReplacement.brand, productReplacement.productName].filter(Boolean).join(' ') ||
            null
          : (lookup.productLabel ?? null),
        conversionWarning: lookup.conversionWarning ?? null,
        replaced: Boolean(state.ingredientReplacements[line.id] || productReplacement),
      });
    }
  }

  const combinedMap = new Map<string, PreparationIngredient>();
  for (const line of ingredients) {
    if (line.optional && !line.included) continue;
    const key = `${line.name.toLocaleLowerCase()}|${line.unit ?? ''}|${line.preparation ?? ''}`;
    const existing = combinedMap.get(key);
    if (!existing) {
      combinedMap.set(key, { ...line });
      continue;
    }
    if (existing.quantity != null && line.quantity != null) {
      existing.quantity += line.quantity;
      existing.displayQuantity =
        existing.unit == null
          ? formatQuantity(existing.quantity)
          : `${formatQuantity(existing.quantity)} ${existing.unit}`;
    }
  }

  const nutritionLines: NutritionLine[] = ingredients.map((line) => {
    const lookup = input.nutritionLookup.get(line.id) ?? {};
    const nutritionLine: NutritionLine = {
      id: line.id,
      name: line.name,
      quantity: line.quantity,
      unit: line.unit,
      optional: line.optional,
      included: line.included,
      toTaste: line.toTaste,
    };
    if (lookup.densityGramsPerMl !== undefined) {
      nutritionLine.densityGramsPerMl = lookup.densityGramsPerMl;
    }
    if (lookup.conversionFactor !== undefined) {
      nutritionLine.conversionFactor = lookup.conversionFactor;
    }
    if (lookup.genericPer100g !== undefined) {
      nutritionLine.genericPer100g = lookup.genericPer100g;
    }
    if (lookup.product !== undefined) {
      nutritionLine.product = lookup.product;
    }
    return nutritionLine;
  });
  const estimate = estimateNutrition(nutritionLines, applied.servings);
  const displayUnit = state.temperatureUnit;
  const steps = applied.steps.map((step) => {
    const authoredUnit = step.temperatureUnit;
    let displayTemperature: string | null = null;
    if (step.temperatureValue != null && authoredUnit) {
      const converted =
        authoredUnit === displayUnit
          ? step.temperatureValue
          : authoredUnit === 'F'
            ? ((step.temperatureValue - 32) * 5) / 9
            : (step.temperatureValue * 9) / 5 + 32;
      displayTemperature = `${Math.round(converted)}°${displayUnit}`;
    }
    return {
      id: step.id,
      body: step.body,
      durationSeconds: step.durationSeconds,
      activityType: step.activityType,
      temperatureValue: step.temperatureValue,
      temperatureUnit: step.temperatureUnit,
      displayTemperature,
      dependsOnStepIds: step.dependsOnStepIds,
      allocations: step.ingredientAllocations.map((allocation) => {
        const ingredient = ingredients.find((line) => line.id === allocation.ingredientLineId);
        return {
          ingredientLineId: allocation.ingredientLineId,
          name: ingredient?.name ?? 'Ingredient',
          quantity: allocation.quantity,
          unit: allocation.unit,
          displayQuantity:
            allocation.quantity == null || !allocation.unit
              ? null
              : `${formatQuantity(allocation.quantity)} ${allocation.unit}`,
        };
      }),
      overlapComments: applied.overlapComments
        .filter((comment) => comment.afterStepId === step.id)
        .map((comment) => comment.comment),
    };
  });

  return {
    ingredients,
    combinedIngredients: [...combinedMap.values()],
    equipment: applied.equipment.map((item) => ({
      id: item.id,
      name: item.name,
      sizeOrCapacity: item.sizeOrCapacity,
      alternatives: item.alternatives,
    })),
    steps,
    nutritionBatch: roundMacros(estimate.batch),
    nutritionPerServing: estimate.perServing ? roundMacros(estimate.perServing) : null,
    nutritionWarnings: estimate.warnings,
    scaledServings: applied.servings,
  };
}

export function timerRemainingSeconds(
  timer: {
    state: SessionTimerState;
    endsAt: string | null;
    durationSeconds: number;
    startedAt: string | null;
  },
  now = new Date(),
): number | null {
  if (timer.state === 'running' && timer.endsAt) {
    return Math.max(0, Math.ceil((Date.parse(timer.endsAt) - now.getTime()) / 1000));
  }
  if (timer.state === 'paused' || timer.state === 'idle') return timer.durationSeconds;
  return 0;
}

export function buildCompletionSnapshot(input: {
  sessionId: string | null;
  recipeId: string;
  recipeTitle: string;
  revisionId: string;
  revisionNumber: number;
  variantId: string | null;
  variantName: string | null;
  scale: number;
  state: SessionState;
  draft: RecipeDraft;
  projection: ReturnType<typeof projectPreparationView>;
  notes: string;
  photoMediaIds: string[];
  promotePhotoMediaIds: string[];
}): CompletionSnapshot {
  const state = sessionStateSchema.parse(input.state);
  return completionSnapshotSchema.parse({
    sessionId: input.sessionId,
    recipeId: input.recipeId,
    recipeTitle: input.recipeTitle,
    revisionId: input.revisionId,
    revisionNumber: input.revisionNumber,
    variantId: input.variantId,
    variantName: input.variantName,
    scale: input.scale,
    servings: input.projection.scaledServings,
    yieldLabel: input.draft.yieldLabel,
    notes: input.notes,
    photoMediaIds: input.photoMediaIds,
    promotedPhotoMediaIds: input.promotePhotoMediaIds,
    proposedVariantName: state.proposeVariantName,
    optionalIncluded: state.optionalIncluded,
    practicalAccepted: state.practicalAccepted,
    productReplacements: state.productReplacements,
    ingredientReplacements: state.ingredientReplacements,
    ingredients: input.projection.ingredients.map((line) => ({
      id: line.id,
      name: line.name,
      quantity: line.quantity,
      unit: line.unit,
      optional: line.optional,
      included: line.included,
      productId: line.productId,
      productLabel: line.productLabel,
    })),
    nutritionBatch: {
      calories: input.projection.nutritionBatch.calories,
      proteinGrams: input.projection.nutritionBatch.proteinGrams,
      carbohydrateGrams: input.projection.nutritionBatch.carbohydrateGrams,
      fatGrams: input.projection.nutritionBatch.fatGrams,
    },
    nutritionPerServing: input.projection.nutritionPerServing
      ? {
          calories: input.projection.nutritionPerServing.calories,
          proteinGrams: input.projection.nutritionPerServing.proteinGrams,
          carbohydrateGrams: input.projection.nutritionPerServing.carbohydrateGrams,
          fatGrams: input.projection.nutritionPerServing.fatGrams,
        }
      : {
          calories: null,
          proteinGrams: null,
          carbohydrateGrams: null,
          fatGrams: null,
        },
    recipeSnapshot: input.draft,
  });
}
