import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  catalogQuerySchema,
  emptyRecipeDraft,
  filterPresetSchema,
  historyListSchema,
  recipeDetailSchema,
  recipeListSchema,
  recipeSummarySchema,
  variantRecordSchema,
  type RecipeDraft,
} from '@recipe-lab/shared';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/database.js';

let app: FastifyInstance;
let testDirectory: string;
let cookie: string;

beforeEach(async () => {
  testDirectory = await mkdtemp(path.join(os.tmpdir(), 'recipe-lab-authoring-'));
  const database = await openDatabase(':memory:', new URL('../../migrations/', import.meta.url));
  app = await createApp({
    database,
    config: loadConfig({
      NODE_ENV: 'test',
      RECIPE_LAB_DATA_DIR: testDirectory,
      RECIPE_LAB_COOKIE_SECURE: 'false',
    }),
    logger: false,
  });
  await app.ready();
  const setup = await app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { password: 'correct horse battery staple' },
  });
  cookie = `${setup.cookies[0]!.name}=${setup.cookies[0]!.value}`;
});

afterEach(async () => {
  await app.close();
  await rm(testDirectory, { recursive: true, force: true });
});

describe('structured recipe authoring', () => {
  it('autosaves separately, creates queryable immutable revisions, and restores as new history', async () => {
    const ingredientId = await createIngredient('Tomatoes', 20);
    const recipe = await createRecipe('Tomato soup');
    const draft = completeDraft('Tomato soup', ingredientId);

    const autosave = await app.inject({
      method: 'PUT',
      url: `/api/recipes/${recipe.id}/draft`,
      headers: { cookie },
      payload: { ...draft, description: 'Unsaved working note' },
    });
    expect(autosave.statusCode).toBe(200);
    expect(revisionCount(recipe.id)).toBe(1);

    const save = await app.inject({
      method: 'POST',
      url: `/api/recipes/${recipe.id}/revisions`,
      headers: { cookie },
      payload: draft,
    });
    const detail = recipeDetailSchema.parse(save.json());
    expect(detail.currentRevision.revisionNumber).toBe(2);
    expect(detail.recipe.nutritionPerServing.calories).toBe(10);
    expect(detail.recipe.totalMinutes).toBe(25);
    expect(detail.recipe.tags).toEqual(['vegetarian']);
    expect(tableCount('recipe_ingredients', detail.currentRevision.id)).toBe(1);
    expect(tableCount('instruction_steps', detail.currentRevision.id)).toBe(2);
    expect(tableCount('equipment_entries', detail.currentRevision.id)).toBe(1);

    const restore = await app.inject({
      method: 'POST',
      url: `/api/recipes/${recipe.id}/revisions/${detail.revisions.at(-1)!.id}/restore`,
      headers: { cookie },
    });
    expect(recipeDetailSchema.parse(restore.json()).currentRevision.revisionNumber).toBe(3);
    expect(revisionCount(recipe.id)).toBe(3);
  });

  it('rebases compatible variants and flags only changed overridden base values', async () => {
    const ingredientId = await createIngredient('Flour', 360);
    const recipe = await createRecipe('Bread');
    const draft = completeDraft('Bread', ingredientId);
    const firstSave = recipeDetailSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/recipes/${recipe.id}/revisions`,
          headers: { cookie },
          payload: draft,
        })
      ).json(),
    );
    const variantResponse = await app.inject({
      method: 'POST',
      url: `/api/recipes/${recipe.id}/variants`,
      headers: { cookie },
      payload: {
        name: 'Seeded loaf',
        favorite: true,
        archived: false,
        isDefault: false,
        coverMediaId: null,
        tags: ['seeds'],
        overrides: [{ fieldPath: 'title', value: 'Seeded bread' }],
      },
    });
    expect(variantRecordSchema.parse(variantResponse.json())).toMatchObject({
      isDefault: true,
      hasConflicts: false,
      resolvedDraft: { title: 'Seeded bread' },
    });

    const compatible = recipeDetailSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/recipes/${recipe.id}/revisions`,
          headers: { cookie },
          payload: { ...firstSave.draft, description: 'A compatible base note.' },
        })
      ).json(),
    );
    expect(compatible.variants[0]).toMatchObject({
      hasConflicts: false,
      resolvedDraft: { title: 'Seeded bread', description: 'A compatible base note.' },
    });

    const conflicting = recipeDetailSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/recipes/${recipe.id}/revisions`,
          headers: { cookie },
          payload: { ...compatible.draft, title: 'Changed bread' },
        })
      ).json(),
    );
    expect(conflicting.variants[0]?.hasConflicts).toBe(true);
    expect(conflicting.variants[0]?.resolvedDraft.title).toBe('Seeded bread');
  });

  it('pins components and reports explicit upgrade opportunities', async () => {
    const ingredientId = await createIngredient('Stock', 5);
    const component = await createRecipe('Vegetable stock');
    const componentSaved = recipeDetailSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/recipes/${component.id}/revisions`,
          headers: { cookie },
          payload: {
            ...completeDraft('Vegetable stock', ingredientId),
            yieldAmount: 4,
            yieldUnit: 'cup',
          },
        })
      ).json(),
    );
    const parent = await createRecipe('Soup dinner');
    const parentDraft = completeDraft('Soup dinner', ingredientId);
    parentDraft.components = [
      {
        id: randomUUID(),
        componentRecipeId: component.id,
        componentRevisionId: componentSaved.currentRevision.id,
        recipeTitle: component.title,
        revisionNumber: componentSaved.currentRevision.revisionNumber,
        requiredYield: 2,
        requiredYieldUnit: 'cup',
      },
    ];
    await app.inject({
      method: 'POST',
      url: `/api/recipes/${parent.id}/revisions`,
      headers: { cookie },
      payload: parentDraft,
    });

    await app.inject({
      method: 'POST',
      url: `/api/recipes/${component.id}/revisions`,
      headers: { cookie },
      payload: { ...componentSaved.draft, description: 'Improved stock.' },
    });
    const parentDetail = recipeDetailSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/recipes/${parent.id}`,
          headers: { cookie },
        })
      ).json(),
    );
    expect(parentDetail.componentUpdates).toEqual([
      expect.objectContaining({ recipeTitle: 'Vegetable stock', currentRevisionNumber: 3 }),
    ]);
  });
});

describe('catalog discovery', () => {
  it('projects default variants, searches every field, filters, saves presets, and exposes history', async () => {
    const ingredientId = await createIngredient('Garlic', 20);
    const recipe = await createRecipe('Pasta base');
    const draft = completeDraft('Pasta base', ingredientId);
    draft.description = 'A bright weeknight dinner.';
    draft.sourceName = 'Test Kitchen';
    draft.tags = ['Italian', 'Weeknight'];
    draft.sections[0]!.ingredients[0]!.name = 'Garlic';
    await app.inject({
      method: 'POST',
      url: `/api/recipes/${recipe.id}/revisions`,
      headers: { cookie },
      payload: draft,
    });
    const variantResponse = await app.inject({
      method: 'POST',
      url: `/api/recipes/${recipe.id}/variants`,
      headers: { cookie },
      payload: {
        name: 'Spicy version',
        favorite: true,
        archived: false,
        isDefault: true,
        coverMediaId: null,
        tags: ['Hot'],
        overrides: [{ fieldPath: 'title', value: 'Spicy garlic pasta' }],
      },
    });
    const variant = variantRecordSchema.parse(variantResponse.json());

    const projected = await catalog({ view: 'catalog' });
    expect(projected.recipes).toHaveLength(1);
    expect(projected.recipes[0]).toMatchObject({
      id: recipe.id,
      title: 'Spicy garlic pasta',
      selectedVariantId: variant.id,
      selectedVariantName: 'Spicy version',
      tags: ['Hot', 'Italian', 'Weeknight'],
      nutritionPerServing: { calories: 10 },
      nutritionWholeRecipe: { calories: 20 },
    });

    const searched = await catalog({ view: 'catalog', search: 'spicy' });
    expect(searched.recipes[0]?.matchingVariantNames).toEqual(['Spicy version']);
    const filtered = await catalog({
      view: 'catalog',
      filters: {
        includeTags: ['hot', 'weeknight'],
        tagMode: 'all',
        includeIngredients: ['garlic'],
        ingredientMode: 'all',
        calories: { min: 9, max: 11 },
        source: 'test',
      },
    });
    expect(filtered.total).toBe(1);
    const excluded = await catalog({
      view: 'catalog',
      filters: { excludeIngredients: ['garlic'] },
    });
    expect(excluded.total).toBe(0);

    const favorites = await catalog({ view: 'favorites' });
    expect(favorites.recipes).toEqual([
      expect.objectContaining({ entityType: 'variant', entityId: variant.id }),
    ]);

    const presetQuery = catalogQuerySchema.parse({
      view: 'catalog',
      filters: { includeTags: ['Weeknight'] },
    });
    const presetResponse = await app.inject({
      method: 'POST',
      url: '/api/filter-presets',
      headers: { cookie },
      payload: { name: 'Weeknight keepers', query: presetQuery },
    });
    const preset = filterPresetSchema.parse(presetResponse.json());
    const presets = await app.inject({
      method: 'GET',
      url: '/api/filter-presets',
      headers: { cookie },
    });
    expect(presets.json().presets).toEqual([expect.objectContaining({ id: preset.id })]);

    const completionId = randomUUID();
    const now = new Date().toISOString();
    app.database.sqlite
      .prepare(
        'INSERT INTO completions (id, recipe_id, completed_at, snapshot_json, rating, make_again, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        completionId,
        recipe.id,
        now,
        JSON.stringify({ variantId: variant.id, variantName: variant.name }),
        5,
        1,
        now,
      );
    const history = historyListSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/history?recipeId=${recipe.id}`,
          headers: { cookie },
        })
      ).json(),
    );
    expect(history.entries[0]).toMatchObject({
      id: completionId,
      recipeTitle: 'Pasta base',
      variantId: variant.id,
      variantName: 'Spicy version',
      rating: 5,
      makeAgain: true,
    });
    const recentlyCooked = await catalog({
      view: 'catalog',
      filters: { cooked: 'recent' },
      sort: 'recently_cooked',
    });
    expect(recentlyCooked.recipes[0]).toMatchObject({ completionCount: 1, lastCookedAt: now });
  });
});

async function createRecipe(title: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/recipes',
    headers: { cookie },
    payload: { title },
  });
  return recipeSummarySchema.parse(response.json());
}

async function createIngredient(name: string, calories: number) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/ingredients',
    headers: { cookie },
    payload: {
      name,
      nutritionPer100g: {
        calories,
        proteinGrams: 1,
        carbohydrateGrams: 2,
        fatGrams: 0,
      },
      dataSource: 'manual',
      sourceId: null,
    },
  });
  return response.json().id as string;
}

function completeDraft(title: string, ingredientId: string): RecipeDraft {
  const sectionId = randomUUID();
  const lineId = randomUUID();
  const firstStepId = randomUUID();
  const secondStepId = randomUUID();
  return {
    ...emptyRecipeDraft({ title }),
    servings: 2,
    tags: ['vegetarian'],
    ready: true,
    sections: [
      {
        id: sectionId,
        name: 'Main',
        ingredients: [
          {
            id: lineId,
            rawText: '100 g ingredient',
            name: 'Ingredient',
            ingredientId,
            quantity: 100,
            unit: 'g',
            preparation: null,
            optional: false,
            toTaste: false,
            defaultProductId: null,
          },
        ],
      },
    ],
    equipment: [{ id: randomUUID(), name: 'Pot', sizeOrCapacity: '4 quart', alternatives: null }],
    steps: [
      {
        id: firstStepId,
        body: 'Prepare.',
        durationSeconds: 300,
        activityType: 'active',
        temperatureValue: null,
        temperatureUnit: null,
        dependsOnStepIds: [],
        ingredientAllocations: [{ ingredientLineId: lineId, quantity: 100, unit: 'g' }],
      },
      {
        id: secondStepId,
        body: 'Simmer.',
        durationSeconds: 1200,
        activityType: 'hands_off',
        temperatureValue: null,
        temperatureUnit: null,
        dependsOnStepIds: [firstStepId],
        ingredientAllocations: [],
      },
    ],
  };
}

function revisionCount(recipeId: string) {
  return (
    app.database.sqlite
      .prepare('SELECT COUNT(*) AS count FROM recipe_revisions WHERE recipe_id = ?')
      .get(recipeId) as { count: number }
  ).count;
}

function tableCount(table: string, revisionId: string) {
  const allowed = new Set(['recipe_ingredients', 'instruction_steps', 'equipment_entries']);
  if (!allowed.has(table)) throw new Error('Unsupported test table.');
  return (
    app.database.sqlite
      .prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE revision_id = ?`)
      .get(revisionId) as { count: number }
  ).count;
}

async function catalog(input: unknown) {
  const query = catalogQuerySchema.parse(input);
  const response = await app.inject({
    method: 'GET',
    url: `/api/recipes?query=${encodeURIComponent(JSON.stringify(query))}`,
    headers: { cookie },
  });
  expect(response.statusCode).toBe(200);
  return recipeListSchema.parse(response.json());
}
