import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createBackupZip, restoreBackupZip } from './routes.js';
import { loadConfig } from '../config.js';
import { openDatabase } from '../db/database.js';

let app: FastifyInstance;
let testDirectory: string;
let cookie: string;
let config: ReturnType<typeof loadConfig>;

beforeEach(async () => {
  testDirectory = await mkdtemp(path.join(os.tmpdir(), 'recipe-lab-backup-'));
  const database = await openDatabase(':memory:', new URL('../../migrations/', import.meta.url));
  config = loadConfig({
    NODE_ENV: 'test',
    RECIPE_LAB_DATA_DIR: testDirectory,
    RECIPE_LAB_COOKIE_SECURE: 'false',
  });
  app = await createApp({
    database,
    config,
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

describe('backup and restore', () => {
  it('exports human-readable JSON without auth or share secrets', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/ingredients',
      headers: { cookie },
      payload: {
        name: 'Salt',
        nutritionPer100g: {
          calories: 0,
          proteinGrams: 0,
          carbohydrateGrams: 0,
          fatGrams: 0,
        },
        dataSource: 'manual',
        sourceId: null,
      },
    });
    const response = await app.inject({
      method: 'GET',
      url: '/api/backup',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    const zip = await JSZip.loadAsync(response.rawPayload);
    const manifest = JSON.parse(await zip.file('manifest.json')!.async('string')) as {
      excludes: string[];
    };
    expect(manifest.excludes).toEqual(
      expect.arrayContaining(['auth_sessions', 'share_tokens', 'owner_credentials']),
    );
    const data = JSON.parse(await zip.file('data/application.json')!.async('string')) as Record<
      string,
      unknown
    >;
    expect((data.ingredients as unknown[]).length).toBe(1);
    expect(data).not.toHaveProperty('auth_sessions');
    expect(data).not.toHaveProperty('share_tokens');
  });

  it('rejects incomplete backups and restores a valid export in memory mode', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/ingredients',
      headers: { cookie },
      payload: {
        name: 'Pepper',
        nutritionPer100g: {
          calories: 0,
          proteinGrams: 0,
          carbohydrateGrams: 0,
          fatGrams: 0,
        },
        dataSource: 'manual',
        sourceId: null,
      },
    });
    const zip = await createBackupZip(app, config);
    const incomplete = new JSZip();
    incomplete.file('manifest.json', await zip.file('manifest.json')!.async('string'));
    await expect(
      restoreBackupZip(app, config, await incomplete.generateAsync({ type: 'nodebuffer' })),
    ).rejects.toThrow(/missing manifest or data|incomplete/i);

    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    const summary = await restoreBackupZip(app, config, bytes);
    expect(summary.ingredients).toBe(1);
    expect(summary.mode).toBe('memory');
  });
});
