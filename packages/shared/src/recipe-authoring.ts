import { z } from 'zod';
import { estimateNutrition, type NutritionLine } from './nutrition.js';
import { normalizeUnit, parseQuantity } from './units.js';

const idSchema = z.string().min(1).max(100);
const nullableText = (maximum: number) => z.string().trim().max(maximum).nullable();

export const recipeIngredientDraftSchema = z.object({
  id: idSchema,
  rawText: z.string().trim().min(1).max(500),
  name: z.string().trim().min(1).max(180),
  ingredientId: z.string().uuid().nullable().default(null),
  quantity: z.number().nonnegative().nullable().default(null),
  unit: nullableText(40).default(null),
  preparation: nullableText(240).default(null),
  optional: z.boolean().default(false),
  toTaste: z.boolean().default(false),
  defaultProductId: z.string().uuid().nullable().default(null),
});

export const ingredientSectionDraftSchema = z.object({
  id: idSchema,
  name: z.string().trim().max(120).default(''),
  ingredients: z.array(recipeIngredientDraftSchema).max(300),
});

export const equipmentDraftSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(160),
  sizeOrCapacity: nullableText(120).default(null),
  alternatives: nullableText(240).default(null),
});

export const ingredientAllocationDraftSchema = z.object({
  ingredientLineId: idSchema,
  quantity: z.number().nonnegative().nullable().default(null),
  unit: nullableText(40).default(null),
});

export const instructionStepDraftSchema = z.object({
  id: idSchema,
  body: z.string().trim().min(1).max(4000),
  durationSeconds: z.number().int().nonnegative().max(604800).nullable().default(null),
  activityType: z.enum(['active', 'hands_off']).nullable().default(null),
  temperatureValue: z.number().nullable().default(null),
  temperatureUnit: z.enum(['F', 'C']).nullable().default(null),
  dependsOnStepIds: z.array(idSchema).default([]),
  ingredientAllocations: z.array(ingredientAllocationDraftSchema).default([]),
});

export const recipeComponentDraftSchema = z.object({
  id: idSchema,
  componentRecipeId: z.string().uuid(),
  componentRevisionId: z.string().uuid(),
  recipeTitle: z.string().min(1).max(180),
  revisionNumber: z.number().int().positive(),
  requiredYield: z.number().positive(),
  requiredYieldUnit: z.string().trim().min(1).max(40),
});

export const overlapCommentDraftSchema = z.object({
  id: idSchema,
  afterStepId: idSchema.nullable().default(null),
  comment: z.string().trim().min(1).max(1000),
  generated: z.boolean().default(true),
});

export const recipeDraftSchema = z.object({
  title: z.string().trim().min(1, 'Give the recipe a title.').max(180),
  description: z.string().trim().max(4000).default(''),
  yieldLabel: z.string().trim().min(1).max(80).default('1 batch'),
  yieldAmount: z.number().positive().nullable().default(null),
  yieldUnit: nullableText(40).default(null),
  servings: z.number().positive().max(10000).nullable().default(null),
  sourceName: nullableText(240).default(null),
  sourceUrl: z.string().url().max(2000).nullable().default(null),
  tags: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  ready: z.boolean().default(false),
  sections: z.array(ingredientSectionDraftSchema).max(50).default([]),
  equipment: z.array(equipmentDraftSchema).max(100).default([]),
  steps: z.array(instructionStepDraftSchema).max(300).default([]),
  components: z.array(recipeComponentDraftSchema).max(50).default([]),
  photoMediaIds: z.array(z.string().uuid()).max(100).default([]),
  photoProvenance: z
    .record(z.string().uuid(), z.enum(['authoring', 'import', 'cooking']))
    .default({}),
  coverMediaId: z.string().uuid().nullable().default(null),
  overlapComments: z.array(overlapCommentDraftSchema).max(300).default([]),
});

export type RecipeIngredientDraft = z.infer<typeof recipeIngredientDraftSchema>;
export type IngredientSectionDraft = z.infer<typeof ingredientSectionDraftSchema>;
export type EquipmentDraft = z.infer<typeof equipmentDraftSchema>;
export type InstructionStepDraft = z.infer<typeof instructionStepDraftSchema>;
export type RecipeComponentDraft = z.infer<typeof recipeComponentDraftSchema>;
export type OverlapCommentDraft = z.infer<typeof overlapCommentDraftSchema>;
export type RecipeDraft = z.infer<typeof recipeDraftSchema>;

export const recipeRevisionSchema = z.object({
  id: z.string().uuid(),
  recipeId: z.string().uuid(),
  revisionNumber: z.number().int().positive(),
  snapshot: recipeDraftSchema,
  createdAt: z.string().datetime(),
});

export const recipeRevisionSummarySchema = recipeRevisionSchema.omit({ snapshot: true });
export type RecipeRevision = z.infer<typeof recipeRevisionSchema>;
export type RecipeRevisionSummary = z.infer<typeof recipeRevisionSummarySchema>;

export const validationIssueSchema = z.object({
  path: z.string(),
  message: z.string(),
  severity: z.enum(['error', 'warning']),
});
export type ValidationIssue = z.infer<typeof validationIssueSchema>;

export const variantOverrideInputSchema = z.discriminatedUnion('fieldPath', [
  z.object({ fieldPath: z.literal('title'), value: z.string().trim().min(1).max(180) }),
  z.object({ fieldPath: z.literal('description'), value: z.string().trim().max(4000) }),
  z.object({ fieldPath: z.literal('yieldLabel'), value: z.string().trim().min(1).max(80) }),
  z.object({ fieldPath: z.literal('yieldAmount'), value: z.number().positive().nullable() }),
  z.object({ fieldPath: z.literal('yieldUnit'), value: nullableText(40) }),
  z.object({
    fieldPath: z.literal('servings'),
    value: z.number().positive().max(10000).nullable(),
  }),
  z.object({
    fieldPath: z.literal('sections'),
    value: z.array(ingredientSectionDraftSchema).max(50),
  }),
  z.object({ fieldPath: z.literal('equipment'), value: z.array(equipmentDraftSchema).max(100) }),
  z.object({ fieldPath: z.literal('steps'), value: z.array(instructionStepDraftSchema).max(300) }),
  z.object({
    fieldPath: z.literal('components'),
    value: z.array(recipeComponentDraftSchema).max(50),
  }),
]);

export const variantInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  favorite: z.boolean().default(false),
  archived: z.boolean().default(false),
  isDefault: z.boolean().default(false),
  coverMediaId: z.string().uuid().nullable().default(null),
  tags: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  overrides: z.array(variantOverrideInputSchema).max(20).default([]),
});
export type VariantInput = z.infer<typeof variantInputSchema>;

export const variantRecordSchema = variantInputSchema.extend({
  id: z.string().uuid(),
  recipeId: z.string().uuid(),
  baseRevisionId: z.string().uuid(),
  baseRevisionNumber: z.number().int().positive(),
  hasConflicts: z.boolean(),
  resolvedDraft: recipeDraftSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type VariantRecord = z.infer<typeof variantRecordSchema>;

export const componentOptionSchema = z.object({
  recipeId: z.string().uuid(),
  recipeTitle: z.string(),
  revisionId: z.string().uuid(),
  revisionNumber: z.number().int().positive(),
  yieldAmount: z.number().positive().nullable(),
  yieldUnit: z.string().nullable(),
});
export type ComponentOption = z.infer<typeof componentOptionSchema>;

export const componentUpdateSchema = z.object({
  componentId: idSchema,
  recipeTitle: z.string(),
  pinnedRevisionNumber: z.number().int().positive(),
  currentRevisionId: z.string().uuid(),
  currentRevisionNumber: z.number().int().positive(),
});

export const recipeDetailSchema = z.object({
  recipe: z.lazy(() => recipeSummarySchemaForDetail),
  draft: recipeDraftSchema,
  draftUpdatedAt: z.string().datetime().nullable(),
  currentRevision: recipeRevisionSchema,
  revisions: z.array(recipeRevisionSummarySchema),
  variants: z.array(variantRecordSchema),
  componentOptions: z.array(componentOptionSchema),
  componentUpdates: z.array(componentUpdateSchema),
  validation: z.array(validationIssueSchema),
});

// Kept local to avoid a circular import with the catalog schema in index.ts.
const recipeSummarySchemaForDetail = z.object({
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
  nutritionPerServing: z.object({
    calories: z.number().nonnegative().nullable(),
    proteinGrams: z.number().nonnegative().nullable(),
    carbohydrateGrams: z.number().nonnegative().nullable(),
    fatGrams: z.number().nonnegative().nullable(),
  }),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type RecipeDetail = z.infer<typeof recipeDetailSchema>;

export const importPreviewSchema = z.object({
  draft: recipeDraftSchema,
  imageUrl: z.string().url().nullable(),
  unmatchedIngredientLineIds: z.array(idSchema),
  duplicateCandidates: z.array(
    z.object({
      recipeId: z.string().uuid(),
      title: z.string(),
      confidence: z.number().min(0).max(1),
    }),
  ),
  warnings: z.array(z.string()),
});
export type ImportPreview = z.infer<typeof importPreviewSchema>;

export function emptyRecipeDraft(input: {
  title: string;
  description?: string;
  yieldLabel?: string;
  servings?: number | null;
  totalMinutes?: number | null;
  ready?: boolean;
}): RecipeDraft {
  return recipeDraftSchema.parse({
    title: input.title,
    description: input.description ?? '',
    yieldLabel: input.yieldLabel ?? '1 batch',
    servings: input.servings ?? null,
    ready: input.ready ?? false,
    sections: [],
    equipment: [],
    steps: [],
    components: [],
    photoMediaIds: [],
    photoProvenance: {},
    coverMediaId: null,
    overlapComments: [],
  });
}

export function parseIngredientList(text: string, idFactory = defaultId): IngredientSectionDraft[] {
  const sections: IngredientSectionDraft[] = [];
  let current: IngredientSectionDraft = { id: idFactory(), name: '', ingredients: [] };
  sections.push(current);
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[-\u2022]\s*/, '');
    if (!line) continue;
    const heading =
      /^\[([^\]]+)]$/.exec(line) ?? (/^[^\d]+:$/.test(line) ? [line, line.slice(0, -1)] : null);
    if (heading?.[1]) {
      if (current.ingredients.length === 0 && !current.name) current.name = heading[1].trim();
      else {
        current = { id: idFactory(), name: heading[1].trim(), ingredients: [] };
        sections.push(current);
      }
      continue;
    }
    current.ingredients.push(parseIngredientLine(line, idFactory));
  }
  return sections.filter((section) => section.ingredients.length > 0 || section.name);
}

export function parseIngredientLine(line: string, idFactory = defaultId): RecipeIngredientDraft {
  const optional = /\boptional\b/i.test(line);
  const toTaste = /\bto taste\b/i.test(line);
  const quantityMatch =
    /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?|[\u00bc\u00bd\u00be\u2150-\u215e])\s*/u.exec(line);
  const quantity = quantityMatch ? parseQuantity(quantityMatch[1]!) : null;
  let remainder = quantityMatch ? line.slice(quantityMatch[0].length).trim() : line;
  const firstWord = remainder.split(/\s+/, 1)[0] ?? '';
  const unit = normalizeUnit(firstWord);
  if (unit) remainder = remainder.slice(firstWord.length).trim();
  const [namePart = remainder, ...preparationParts] = remainder.split(',');
  const name = namePart
    .replace(/\((?:optional|to taste)\)/gi, '')
    .replace(/\b(?:optional|to taste)\b/gi, '')
    .trim();
  return {
    id: idFactory(),
    rawText: line,
    name: name || remainder,
    ingredientId: null,
    quantity,
    unit,
    preparation: preparationParts.join(',').trim() || null,
    optional,
    toTaste,
    defaultProductId: null,
  };
}

export function parseInstructions(text: string, idFactory = defaultId): InstructionStepDraft[] {
  return text
    .split(/\r?\n+/)
    .map((line) => line.trim().replace(/^\s*(?:\d+[.)]|[-\u2022])\s*/, ''))
    .filter(Boolean)
    .map((body) => {
      const durationMatch = /\b(\d+(?:\.\d+)?)\s*(hours?|hrs?|minutes?|mins?)\b/i.exec(body);
      const durationSeconds = durationMatch
        ? Math.round(Number(durationMatch[1]!) * (/^h/i.test(durationMatch[2]!) ? 3600 : 60))
        : null;
      const temperatureMatch = /\b(\d{2,3})\s*\u00b0?\s*([FC])\b/i.exec(body);
      return {
        id: idFactory(),
        body,
        durationSeconds,
        activityType: null,
        temperatureValue: temperatureMatch ? Number(temperatureMatch[1]) : null,
        temperatureUnit: temperatureMatch
          ? (temperatureMatch[2]!.toUpperCase() as 'F' | 'C')
          : null,
        dependsOnStepIds: [],
        ingredientAllocations: [],
      };
    });
}

export function validateRecipeDraft(draft: RecipeDraft): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!draft.sections.some((section) => section.ingredients.length > 0))
    issues.push({ path: 'sections', message: 'Add at least one ingredient.', severity: 'error' });
  if (draft.steps.length === 0)
    issues.push({ path: 'steps', message: 'Add at least one instruction.', severity: 'error' });
  for (const [sectionIndex, section] of draft.sections.entries()) {
    for (const [lineIndex, line] of section.ingredients.entries()) {
      const path = `sections.${sectionIndex}.ingredients.${lineIndex}`;
      if (!line.ingredientId)
        issues.push({
          path,
          message: `${line.name} is not linked to the ingredient library.`,
          severity: 'warning',
        });
      if (!line.toTaste && (line.quantity == null || !line.unit))
        issues.push({
          path,
          message: `${line.name} needs a measurable quantity and unit.`,
          severity: 'warning',
        });
    }
  }
  const stepIds = new Set(draft.steps.map((step) => step.id));
  for (const [index, step] of draft.steps.entries()) {
    if (step.dependsOnStepIds.some((id) => !stepIds.has(id)))
      issues.push({
        path: `steps.${index}.dependsOnStepIds`,
        message: 'A step dependency no longer exists.',
        severity: 'error',
      });
    if (step.activityType == null)
      issues.push({
        path: `steps.${index}.activityType`,
        message: `Classify step ${index + 1} as active or hands-off.`,
        severity: 'warning',
      });
  }
  if (hasDependencyCycle(draft.steps))
    issues.push({
      path: 'steps',
      message: 'Step dependencies contain a cycle.',
      severity: 'error',
    });
  if (draft.coverMediaId && !draft.photoMediaIds.includes(draft.coverMediaId))
    issues.push({
      path: 'coverMediaId',
      message: 'The cover must be part of the recipe gallery.',
      severity: 'error',
    });
  return issues;
}

export function calculateRecipeTiming(steps: InstructionStepDraft[], idFactory = defaultId) {
  const byId = new Map(steps.map((step, index) => [step.id, { step, index }]));
  const endTimes = new Map<string, number>();
  const visiting = new Set<string>();
  const endTime = (step: InstructionStepDraft): number => {
    if (endTimes.has(step.id)) return endTimes.get(step.id)!;
    if (visiting.has(step.id)) return 0;
    visiting.add(step.id);
    const entry = byId.get(step.id)!;
    const dependencies = step.dependsOnStepIds.length
      ? step.dependsOnStepIds
      : entry.index > 0
        ? [steps[entry.index - 1]!.id]
        : [];
    const start = Math.max(
      0,
      ...dependencies.map((id) => (byId.has(id) ? endTime(byId.get(id)!.step) : 0)),
    );
    const end = start + (step.durationSeconds ?? 0);
    visiting.delete(step.id);
    endTimes.set(step.id, end);
    return end;
  };
  for (const step of steps) endTime(step);

  const comments: OverlapCommentDraft[] = [];
  for (let index = 0; index < steps.length - 1; index += 1) {
    const current = steps[index]!;
    const next = steps[index + 1]!;
    if (
      current.activityType === 'hands_off' &&
      (current.durationSeconds ?? 0) > 0 &&
      next.activityType === 'active' &&
      !next.dependsOnStepIds.includes(current.id)
    ) {
      comments.push({
        id: idFactory(),
        afterStepId: current.id,
        comment: `While step ${index + 1} is hands-off, begin step ${index + 2}.`,
        generated: true,
      });
    }
  }
  return {
    totalSeconds: Math.max(0, ...endTimes.values()),
    activeSeconds: steps.reduce(
      (total, step) => total + (step.activityType === 'active' ? (step.durationSeconds ?? 0) : 0),
      0,
    ),
    comments,
  };
}

export function valueHash(value: unknown) {
  const text = stableStringify(value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function readDraftPath(draft: RecipeDraft, fieldPath: string) {
  return (draft as unknown as Record<string, unknown>)[fieldPath];
}

export function applyVariantOverrides(
  draft: RecipeDraft,
  overrides: Array<{ fieldPath: string; value: unknown }>,
) {
  const result = structuredClone(draft) as unknown as Record<string, unknown>;
  for (const override of overrides) result[override.fieldPath] = structuredClone(override.value);
  return recipeDraftSchema.parse(result);
}

export function recipeSimilarity(first: RecipeDraft, second: RecipeDraft) {
  const firstIngredients = normalizedIngredientNames(first);
  const secondIngredients = normalizedIngredientNames(second);
  const ingredientScore = jaccard(firstIngredients, secondIngredients);
  const firstSteps = new Set(first.steps.map((step) => normalizeText(step.body)));
  const secondSteps = new Set(second.steps.map((step) => normalizeText(step.body)));
  const stepScore = jaccard(firstSteps, secondSteps);
  const titleScore = normalizeText(first.title) === normalizeText(second.title) ? 1 : 0;
  return ingredientScore * 0.55 + stepScore * 0.35 + titleScore * 0.1;
}

export function scaleAndCombineIngredients(
  parent: RecipeDraft,
  components: Array<{ reference: RecipeComponentDraft; snapshot: RecipeDraft }>,
) {
  const sections = structuredClone(parent.sections);
  const warnings: string[] = [];
  for (const { reference, snapshot } of components) {
    let scale = 1;
    if (
      snapshot.yieldAmount &&
      snapshot.yieldUnit &&
      normalizeText(snapshot.yieldUnit) === normalizeText(reference.requiredYieldUnit)
    ) {
      scale = reference.requiredYield / snapshot.yieldAmount;
    } else {
      warnings.push(
        `${reference.recipeTitle} has no compatible structured yield; using one full batch.`,
      );
    }
    for (const section of snapshot.sections) {
      sections.push({
        ...structuredClone(section),
        id: `${reference.id}:${section.id}`,
        name: `${reference.recipeTitle}${section.name ? ` - ${section.name}` : ''}`,
        ingredients: section.ingredients.map((line) => ({
          ...structuredClone(line),
          id: `${reference.id}:${line.id}`,
          quantity: line.quantity == null ? null : line.quantity * scale,
        })),
      });
    }
  }
  return { sections, warnings };
}

export function estimateDraftNutrition(draft: RecipeDraft, nutritionByLineId: NutritionLookup) {
  const lines = draft.sections.flatMap((section) =>
    section.ingredients.map((line) => ({
      id: line.id,
      name: line.name,
      quantity: line.quantity,
      unit: line.unit,
      optional: line.optional,
      included: !line.optional,
      toTaste: line.toTaste,
      ...nutritionByLineId.get(line.id),
    })),
  );
  return estimateNutrition(lines, draft.servings);
}

export function parseRecipeJsonLd(value: unknown, sourceUrl: string, idFactory = defaultId) {
  const nodes = flattenJsonLd(value);
  const recipe = nodes.find((node) => {
    const type = node['@type'];
    return type === 'Recipe' || (Array.isArray(type) && type.includes('Recipe'));
  });
  if (!recipe) return null;
  const ingredients = stringArray(recipe.recipeIngredient ?? recipe.ingredients);
  const instructions = instructionStrings(recipe.recipeInstructions);
  const yieldText = stringArray(recipe.recipeYield)[0] ?? '1 batch';
  const servingsMatch = /\d+(?:\.\d+)?/.exec(yieldText);
  return recipeDraftSchema.parse({
    title: stringValue(recipe.name) ?? 'Imported recipe',
    description: stringValue(recipe.description) ?? '',
    yieldLabel: yieldText,
    yieldAmount: servingsMatch ? Number(servingsMatch[0]) : null,
    yieldUnit: servingsMatch ? yieldText.slice(servingsMatch[0].length).trim() || null : null,
    servings: servingsMatch ? Number(servingsMatch[0]) : null,
    sourceName: stringValue(recipe.author) ?? hostname(sourceUrl),
    sourceUrl,
    tags: stringArray(recipe.keywords)
      .flatMap((item) => item.split(',').map((tag) => tag.trim()))
      .filter(Boolean),
    ready: false,
    sections: parseIngredientList(ingredients.join('\n'), idFactory),
    equipment: [],
    steps: parseInstructions(instructions.join('\n'), idFactory),
    components: [],
    photoMediaIds: [],
    photoProvenance: {},
    coverMediaId: null,
    overlapComments: [],
  });
}

export function extractRecipeImageUrl(value: unknown): string | null {
  const nodes = flattenJsonLd(value);
  const recipe = nodes.find((node) => {
    const type = node['@type'];
    return type === 'Recipe' || (Array.isArray(type) && type.includes('Recipe'));
  });
  if (!recipe) return null;
  const image = recipe.image;
  if (typeof image === 'string') return image;
  if (Array.isArray(image)) return image.find((item) => typeof item === 'string') ?? null;
  if (isRecord(image)) return stringValue(image.url ?? image.contentUrl);
  return null;
}

function hasDependencyCycle(steps: InstructionStepDraft[]) {
  const dependencies = new Map(steps.map((step) => [step.id, step.dependsOnStepIds]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const dependency of dependencies.get(id) ?? []) if (visit(dependency)) return true;
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  return steps.some((step) => visit(step.id));
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (isRecord(value))
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

function normalizedIngredientNames(draft: RecipeDraft) {
  return new Set(
    draft.sections.flatMap((section) =>
      section.ingredients.map((line) => normalizeText(line.name)),
    ),
  );
}

function normalizeText(value: string) {
  return value
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function jaccard(first: Set<string>, second: Set<string>) {
  if (first.size === 0 && second.size === 0) return 1;
  const intersection = [...first].filter((value) => second.has(value)).length;
  return intersection / new Set([...first, ...second]).size;
}

function flattenJsonLd(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(flattenJsonLd);
  if (!isRecord(value)) return [];
  const graph = value['@graph'];
  return [value, ...(Array.isArray(graph) ? graph.flatMap(flattenJsonLd) : [])];
}

function instructionStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(instructionStrings);
  if (!isRecord(value)) return [];
  if (typeof value.text === 'string') return [value.text];
  if (Array.isArray(value.itemListElement))
    return value.itemListElement.flatMap(instructionStrings);
  return [];
}

function stringArray(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  return [];
}

function stringValue(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (isRecord(value)) return stringValue(value.name);
  return null;
}

function hostname(value: string) {
  try {
    return new URL(value).hostname;
  } catch {
    return 'Imported recipe';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function defaultId(): string {
  return globalThis.crypto.randomUUID();
}

export type NutritionLookup = Map<string, Omit<NutritionLine, 'id' | 'name' | 'quantity' | 'unit'>>;
