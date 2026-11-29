import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  completionRecordSchema,
  cookingSessionSchema,
  emptyRecipeDraft,
  historyListSchema,
  type RecipeDraft,
} from '@recipe-lab/shared';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/database.js';

let app: FastifyInstance;
let testDirectory: string;
let cookie: string;

beforeEach(async () => {
  testDirectory = await mkdtemp(path.join(os.tmpdir(), 'recipe-lab-sessions-'));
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

describe('cooking sessions', () => {
  it('enforces one active session and persists prepare/cook/complete history', async () => {
    const ingredientId = await createIngredient('Rice', 130);
    const recipe = await createReadyRecipe('Rice bowl', ingredientId);

    const created = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      headers: { cookie },
      payload: { recipeId: recipe.id, scale: 2 },
    });
    expect(created.statusCode).toBe(201);
    const session = cookingSessionSchema.parse(created.json());
    expect(session.status).toBe('preparing');
    expect(session.scale).toBe(2);
    expect(session.ingredients[0]?.quantity).toBe(200);

    const conflict = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      headers: { cookie },
      payload: { recipeId: recipe.id, scale: 1 },
    });
    expect(conflict.statusCode).toBe(409);

    const optionalLine = session.ingredients.find((line) => line.optional);
    const patched = cookingSessionSchema.parse(
      (
        await app.inject({
          method: 'PATCH',
          url: `/api/sessions/${session.id}`,
          headers: { cookie },
          payload: {
            state: {
              optionalIncluded: optionalLine ? { [optionalLine.id]: true } : {},
              practicalAccepted: {
                [session.ingredients[0]!.id]: { quantity: 180, unit: 'g' },
              },
            },
          },
        })
      ).json(),
    );
    expect(patched.ingredients[0]?.quantity).toBe(180);

    const started = cookingSessionSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/sessions/${session.id}/start`,
          headers: { cookie },
        })
      ).json(),
    );
    expect(started.status).toBe('cooking');

    const withTimer = cookingSessionSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/sessions/${session.id}/timers`,
          headers: { cookie },
          payload: {
            label: 'Simmer',
            durationSeconds: 30,
            stepId: started.steps[0]?.id ?? null,
            start: true,
          },
        })
      ).json(),
    );
    expect(withTimer.timers[0]?.state).toBe('running');
    expect(withTimer.timers[0]?.endsAt).toBeTruthy();

    const checked = cookingSessionSchema.parse(
      (
        await app.inject({
          method: 'PUT',
          url: `/api/sessions/${session.id}/checkoffs`,
          headers: { cookie },
          payload: {
            itemType: 'step',
            itemId: started.steps[0]!.id,
            checked: true,
          },
        })
      ).json(),
    );
    expect(checked.checkoffs[0]?.checked).toBe(true);

    await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/notes`,
      headers: { cookie },
      payload: { body: 'Used a wider pan' },
    });

    const completed = completionRecordSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/sessions/${session.id}/complete`,
          headers: { cookie },
          payload: {
            rating: 5,
            makeAgain: true,
            notes: 'Great leftover lunch',
            proposeVariantName: 'Wider pan',
          },
        })
      ).json(),
    );
    expect(completed.snapshot.scale).toBe(2);
    expect(completed.snapshot.notes).toContain('Used a wider pan');
    expect(completed.rating).toBe(5);

    const active = await app.inject({
      method: 'GET',
      url: '/api/sessions/active',
      headers: { cookie },
    });
    expect(active.json().session).toBeNull();

    const history = historyListSchema.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/history?recipeId=${recipe.id}`,
          headers: { cookie },
        })
      ).json(),
    );
    expect(history.total).toBe(1);
    expect(history.entries[0]?.rating).toBe(5);

    const variants = await app.inject({
      method: 'GET',
      url: `/api/recipes/${recipe.id}`,
      headers: { cookie },
    });
    expect(
      variants.json().variants.some((variant: { name: string }) => variant.name === 'Wider pan'),
    ).toBe(true);
  });

  it('discards without history and supports quick completion', async () => {
    const ingredientId = await createIngredient('Eggs', 140);
    const recipe = await createReadyRecipe('Scramble', ingredientId);
    const session = cookingSessionSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/sessions',
          headers: { cookie },
          payload: { recipeId: recipe.id },
        })
      ).json(),
    );
    const discarded = await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/discard`,
      headers: { cookie },
    });
    expect(discarded.statusCode).toBe(204);

    const historyBefore = historyListSchema.parse(
      (await app.inject({ method: 'GET', url: '/api/history', headers: { cookie } })).json(),
    );
    expect(historyBefore.total).toBe(0);

    const quick = completionRecordSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/sessions/quick-complete',
          headers: { cookie },
          payload: { recipeId: recipe.id, scale: 1, rating: 4 },
        })
      ).json(),
    );
    expect(quick.snapshot.sessionId).toBeTruthy();
    expect(quick.rating).toBe(4);

    const historyAfter = historyListSchema.parse(
      (await app.inject({ method: 'GET', url: '/api/history', headers: { cookie } })).json(),
    );
    expect(historyAfter.total).toBe(1);
  });

  it('reconciles expired running timers from persisted end timestamps', async () => {
    const ingredientId = await createIngredient('Pasta', 350);
    const recipe = await createReadyRecipe('Pasta', ingredientId);
    const session = cookingSessionSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/sessions',
          headers: { cookie },
          payload: { recipeId: recipe.id },
        })
      ).json(),
    );
    await app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/start`,
      headers: { cookie },
    });
    const withTimer = cookingSessionSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: `/api/sessions/${session.id}/timers`,
          headers: { cookie },
          payload: { label: 'Boil', durationSeconds: 5, start: true },
        })
      ).json(),
    );
    const timerId = withTimer.timers[0]!.id;
    app.database.sqlite
      .prepare(`UPDATE session_timers SET ends_at = ? WHERE id = ?`)
      .run(new Date(Date.now() - 1000).toISOString(), timerId);

    const active = cookingSessionSchema.parse(
      (await app.inject({ method: 'GET', url: '/api/sessions/active', headers: { cookie } })).json()
        .session,
    );
    expect(active.timers[0]?.state).toBe('completed');
  });
});

async function createIngredient(name: string, calories: number) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/ingredients',
    headers: { cookie },
    payload: {
      name,
      nutritionPer100g: {
        calories,
        proteinGrams: 2,
        carbohydrateGrams: 20,
        fatGrams: 1,
      },
      dataSource: 'manual',
      sourceId: null,
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json().id as string;
}

async function createReadyRecipe(title: string, ingredientId: string) {
  const created = await app.inject({
    method: 'POST',
    url: '/api/recipes',
    headers: { cookie },
    payload: {
      title,
      description: '',
      yieldLabel: '2 servings',
      servings: 2,
      totalMinutes: 20,
      ready: false,
    },
  });
  const recipe = created.json() as { id: string };
  const draft = readyDraft(title, ingredientId);
  const saved = await app.inject({
    method: 'POST',
    url: `/api/recipes/${recipe.id}/revisions`,
    headers: { cookie },
    payload: draft,
  });
  expect(saved.statusCode).toBe(200);
  return { id: recipe.id };
}

function readyDraft(title: string, ingredientId: string): RecipeDraft {
  const lineId = randomUUID();
  const optionalId = randomUUID();
  const stepId = randomUUID();
  return {
    ...emptyRecipeDraft({
      title,
      description: 'Ready for the kitchen',
      yieldLabel: '2 servings',
      servings: 2,
      ready: true,
    }),
    tags: ['weeknight'],
    sections: [
      {
        id: randomUUID(),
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
          {
            id: optionalId,
            rawText: 'optional garnish',
            name: 'Garnish',
            ingredientId,
            quantity: 10,
            unit: 'g',
            preparation: null,
            optional: true,
            toTaste: false,
            defaultProductId: null,
          },
        ],
      },
    ],
    equipment: [{ id: randomUUID(), name: 'Pan', sizeOrCapacity: '12 inch', alternatives: null }],
    steps: [
      {
        id: stepId,
        body: 'Cook until done.',
        durationSeconds: 600,
        activityType: 'active',
        temperatureValue: null,
        temperatureUnit: null,
        dependsOnStepIds: [],
        ingredientAllocations: [{ ingredientLineId: lineId, quantity: 100, unit: 'g' }],
      },
    ],
  };
}
