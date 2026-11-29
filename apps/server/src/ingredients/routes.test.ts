import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ingredientRecordSchema, productRecordSchema } from '@recipe-lab/shared';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/database.js';

let app: FastifyInstance;
let testDirectory: string;
let cookie: string;

beforeEach(async () => {
  testDirectory = await mkdtemp(path.join(os.tmpdir(), 'recipe-lab-ingredients-'));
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
  cookie = setup.cookies[0]!.name + '=' + setup.cookies[0]!.value;
});

afterEach(async () => {
  await app.close();
  await rm(testDirectory, { recursive: true, force: true });
});

describe('ingredient library', () => {
  it('creates generic nutrition, aliases, conversions, and alias search', async () => {
    const created = await createIngredient('All-purpose Flour');
    const ingredient = ingredientRecordSchema.parse(created.json());
    expect(ingredient.nutritionPer100g.calories).toBe(364);

    const alias = await app.inject({
      method: 'POST',
      url: `/api/ingredients/${ingredient.id}/aliases`,
      headers: { cookie },
      payload: { alias: 'AP flour' },
    });
    expect(alias.statusCode).toBe(201);
    expect(ingredientRecordSchema.parse(alias.json()).aliases[0]?.alias).toBe('AP flour');

    const conversion = await app.inject({
      method: 'POST',
      url: `/api/ingredients/${ingredient.id}/conversions`,
      headers: { cookie },
      payload: {
        fromUnit: 'cup',
        toUnit: 'g',
        factor: 120,
        provenance: 'Owner measured',
      },
    });
    expect(conversion.statusCode).toBe(201);
    expect(ingredientRecordSchema.parse(conversion.json()).conversions[0]).toMatchObject({
      fromUnit: 'cup',
      toUnit: 'g',
      factor: 120,
      manualOverride: true,
    });

    const search = await app.inject({
      method: 'GET',
      url: '/api/ingredients?q=ap%20flour',
      headers: { cookie },
    });
    expect(search.json().ingredients).toHaveLength(1);

    const duplicate = await createIngredient('A.P. Flour');
    expect(duplicate.statusCode).toBe(409);
  });

  it('nests products and enforces one selected default', async () => {
    const ingredient = ingredientRecordSchema.parse(
      (await createIngredient('Greek Yogurt')).json(),
    );
    const first = productPayload('Dairy One', '0012345678901', false);
    const firstResponse = await app.inject({
      method: 'POST',
      url: `/api/ingredients/${ingredient.id}/products`,
      headers: { cookie },
      payload: first,
    });
    expect(firstResponse.statusCode).toBe(201);
    expect(productRecordSchema.parse(firstResponse.json()).isDefault).toBe(true);

    const secondResponse = await app.inject({
      method: 'POST',
      url: `/api/ingredients/${ingredient.id}/products`,
      headers: { cookie },
      payload: productPayload('Dairy Two', '0012345678902', true),
    });
    const second = productRecordSchema.parse(secondResponse.json());
    expect(second.isDefault).toBe(true);

    const list = await app.inject({
      method: 'GET',
      url: `/api/ingredients/${ingredient.id}/products`,
      headers: { cookie },
    });
    const products = list.json().products as Array<{ id: string; isDefault: boolean }>;
    expect(products.filter((product) => product.isDefault)).toEqual([
      expect.objectContaining({ id: second.id }),
    ]);

    const updateResponse = await app.inject({
      method: 'PUT',
      url: `/api/products/${second.id}`,
      headers: { cookie },
      payload: {
        ...productPayload('Dairy Two, corrected', '0012345678902', false),
        nutritionPerServing: {
          calories: 110,
          proteinGrams: 18,
          carbohydrateGrams: 7,
          fatGrams: 0,
        },
      },
    });
    expect(updateResponse.statusCode).toBe(200);
    expect(productRecordSchema.parse(updateResponse.json())).toMatchObject({
      name: 'Dairy Two, corrected',
      isDefault: true,
      manualOverride: true,
      nutritionPerServing: { calories: 110 },
    });
  });

  it('fails visibly when generic lookup has no configured USDA key', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/lookups/generic?q=carrot',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error).toBe('PROVIDER_NOT_CONFIGURED');
  });
});

function createIngredient(name: string) {
  return app.inject({
    method: 'POST',
    url: '/api/ingredients',
    headers: { cookie },
    payload: {
      name,
      nutritionPer100g: {
        calories: 364,
        proteinGrams: 10,
        carbohydrateGrams: 76,
        fatGrams: 1,
      },
      dataSource: 'manual',
      sourceId: null,
    },
  });
}

function productPayload(name: string, barcode: string, makeDefault: boolean) {
  return {
    brand: 'Test Kitchen',
    name,
    barcode,
    packageSizeValue: 32,
    packageSizeUnit: 'oz',
    servingValue: 170,
    servingUnit: 'g',
    nutritionPerServing: {
      calories: 100,
      proteinGrams: 17,
      carbohydrateGrams: 6,
      fatGrams: 0,
    },
    dataSource: 'manual',
    sourceId: null,
    manualOverride: true,
    aisle: 'Dairy',
    makeDefault,
  };
}
