import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { shoppingItemSchema, shoppingListSchema } from '@recipe-lab/shared';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/database.js';

let app: FastifyInstance;
let testDirectory: string;
let cookie: string;

beforeEach(async () => {
  testDirectory = await mkdtemp(path.join(os.tmpdir(), 'recipe-lab-shopping-'));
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

describe('shopping list', () => {
  it('orders by aisle route, remembers aisles, and completes trips without clearing unchecked items', async () => {
    const produce = await app.inject({
      method: 'POST',
      url: '/api/shopping/aisles',
      headers: { cookie },
      payload: { name: 'Produce', position: 0, preciseLocation: 'Left' },
    });
    const produceId = produce.json().id as string;
    const dairy = await app.inject({
      method: 'POST',
      url: '/api/shopping/aisles',
      headers: { cookie },
      payload: { name: 'Dairy', position: 1, preciseLocation: null },
    });
    const dairyId = dairy.json().id as string;

    const milk = shoppingItemSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/shopping/items',
          headers: { cookie },
          payload: { name: 'Milk', quantityText: '1 gallon', aisleId: dairyId },
        })
      ).json(),
    );
    await app.inject({
      method: 'POST',
      url: '/api/shopping/items',
      headers: { cookie },
      payload: { name: 'Apples', quantityText: '4', aisleId: produceId },
    });
    await app.inject({
      method: 'POST',
      url: '/api/shopping/items',
      headers: { cookie },
      payload: { name: 'Milk', quantityText: null, aisleId: null },
    });

    const list = shoppingListSchema.parse(
      (await app.inject({ method: 'GET', url: '/api/shopping', headers: { cookie } })).json(),
    );
    expect(list.active.map((item) => item.name)).toEqual(['Apples', 'Milk', 'Milk']);
    expect(list.active[0]?.aisleName).toBe('Produce');
    expect(list.active[1]?.aisleName).toBe('Dairy');
    expect(list.active[2]?.aisleId).toBe(dairyId);

    await app.inject({
      method: 'PATCH',
      url: `/api/shopping/items/${milk.id}`,
      headers: { cookie },
      payload: { checked: true },
    });
    const completed = shoppingListSchema.parse(
      (
        await app.inject({
          method: 'POST',
          url: '/api/shopping/complete-trip',
          headers: { cookie },
        })
      ).json(),
    );
    expect(completed.completed).toHaveLength(0);
    expect(completed.active.map((item) => item.name).sort()).toEqual(['Apples', 'Milk']);
  });

  it('shares a trip for guests to check items off', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/shopping/items',
      headers: { cookie },
      payload: { name: 'Bread', quantityText: '1 loaf', aisleId: null },
    });
    const share = await app.inject({
      method: 'POST',
      url: '/api/shopping/share',
      headers: { cookie },
    });
    expect(share.statusCode).toBe(201);
    const token = share.json().token as string;
    expect(share.json().urlPath).toMatch(/\/shop\//);
    expect(share.json().scopeId).toBe('current-trip');

    const publicList = (
      await app.inject({ method: 'GET', url: `/api/public/shopping/${token}` })
    ).json();
    expect(publicList.kind).toBe('shopping');
    expect(publicList.list.active[0]?.name).toBe('Bread');
    const itemId = publicList.list.active[0].id as string;

    const patched = shoppingListSchema.parse(
      (
        await app.inject({
          method: 'PATCH',
          url: `/api/public/shopping/${token}/items/${itemId}`,
          payload: { checked: true },
        })
      ).json(),
    );
    expect(patched.active).toHaveLength(0);
    expect(patched.completed[0]?.name).toBe('Bread');

    await app.inject({
      method: 'POST',
      url: '/api/shopping/complete-trip',
      headers: { cookie },
    });
    const revoked = await app.inject({ method: 'GET', url: `/api/public/shopping/${token}` });
    expect(revoked.statusCode).toBe(410);
  });
});
