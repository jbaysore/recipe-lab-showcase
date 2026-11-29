import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';

describe('base path mounting', () => {
  let app: FastifyInstance;
  let testDirectory: string;

  afterEach(async () => {
    await app.close();
    await rm(testDirectory, { recursive: true, force: true });
  });

  it('serves health and auth under /recipe when RECIPE_LAB_BASE_PATH is set', async () => {
    testDirectory = await mkdtemp(path.join(os.tmpdir(), 'recipe-lab-base-'));
    app = await createApp({
      database: await openDatabase(':memory:', new URL('../migrations/', import.meta.url)),
      config: loadConfig({
        NODE_ENV: 'test',
        RECIPE_LAB_DATA_DIR: testDirectory,
        RECIPE_LAB_COOKIE_SECURE: 'false',
        RECIPE_LAB_BASE_PATH: '/recipe',
      }),
      logger: false,
    });
    await app.ready();

    const health = await app.inject({ method: 'GET', url: '/recipe/api/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok', version: '0.1.0' });

    const rootHealth = await app.inject({ method: 'GET', url: '/api/health' });
    expect(rootHealth.statusCode).toBe(404);

    const status = await app.inject({ method: 'GET', url: '/recipe/api/auth/status' });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({ authenticated: false, setupRequired: true });

    const setup = await app.inject({
      method: 'POST',
      url: '/recipe/api/auth/setup',
      payload: { password: 'tenchars!!' },
    });
    expect(setup.statusCode).toBe(201);
    const cookie = setup.cookies[0];
    expect(cookie?.path).toBe('/recipe');
  });

  it('keeps root /api/health when base path is empty', async () => {
    testDirectory = await mkdtemp(path.join(os.tmpdir(), 'recipe-lab-root-'));
    app = await createApp({
      database: await openDatabase(':memory:', new URL('../migrations/', import.meta.url)),
      config: loadConfig({
        NODE_ENV: 'test',
        RECIPE_LAB_DATA_DIR: testDirectory,
        RECIPE_LAB_COOKIE_SECURE: 'false',
        RECIPE_LAB_BASE_PATH: '',
      }),
      logger: false,
    });
    await app.ready();
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok', version: '0.1.0' });
  });
});
