import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { mediaRecordSchema } from '@recipe-lab/shared';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';

let app: FastifyInstance;
let testDirectory: string;

beforeEach(async () => {
  testDirectory = await mkdtemp(path.join(os.tmpdir(), 'recipe-lab-test-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    RECIPE_LAB_DATA_DIR: testDirectory,
    RECIPE_LAB_COOKIE_SECURE: 'false',
  });
  const database = await openDatabase(':memory:', new URL('../migrations/', import.meta.url));
  app = await createApp({ config, database, logger: false });
  await app.ready();
});

afterEach(async () => {
  await app.close();
  await rm(testDirectory, { recursive: true, force: true });
});

describe('authenticated media', () => {
  it('validates, preserves, thumbnails, and privately serves an uploaded image', async () => {
    const setup = await setupOwner();
    const cookie = setup.cookies[0]!.name + '=' + setup.cookies[0]!.value;
    const image = await sharp({
      create: { width: 120, height: 80, channels: 3, background: '#d8ff63' },
    })
      .png()
      .toBuffer();
    const multipart = multipartImage(image, '../../summer.png', 'application/octet-stream');

    const uploaded = await app.inject({
      method: 'POST',
      url: '/api/media',
      headers: { cookie, 'content-type': multipart.contentType },
      payload: multipart.body,
    });
    expect(uploaded.statusCode).toBe(202);
    const record = mediaRecordSchema.parse(uploaded.json());
    expect(record).toMatchObject({
      originalFilename: 'summer.png',
      mimeType: 'image/png',
      width: 120,
      height: 80,
      thumbnailStatus: 'pending',
    });

    const original = await app.inject({
      method: 'GET',
      url: record.originalUrl,
      headers: { cookie },
    });
    expect(original.statusCode).toBe(200);
    expect(original.headers['content-type']).toContain('image/png');
    expect(original.rawPayload.equals(image)).toBe(true);

    const ready = await waitForThumbnail(record.id, cookie);
    expect(ready.thumbnailStatus).toBe('ready');
    expect(ready.thumbnailUrl).toBe(`/api/media/${record.id}/thumbnail`);
    const thumbnail = await app.inject({
      method: 'GET',
      url: ready.thumbnailUrl!,
      headers: { cookie },
    });
    expect(thumbnail.statusCode).toBe(200);
    expect(thumbnail.headers['content-type']).toContain('image/jpeg');
    const thumbnailMetadata = await sharp(thumbnail.rawPayload).metadata();
    expect(thumbnailMetadata.width).toBe(120);
    expect(thumbnailMetadata.height).toBe(80);
    expect(
      app.database.sqlite
        .prepare('SELECT status, attempts FROM background_jobs WHERE type = ?')
        .get('generate_thumbnail'),
    ).toEqual({ status: 'completed', attempts: 1 });
    const stored = app.database.sqlite
      .prepare('SELECT storage_filename AS storageFilename FROM media WHERE id = ?')
      .get(record.id) as { storageFilename: string };
    expect(stored.storageFilename).toMatch(new RegExp(`^${record.id}\\.png$`));
  });

  it('rejects non-images and never exposes media without authentication', async () => {
    const setup = await setupOwner();
    const cookie = setup.cookies[0]!.name + '=' + setup.cookies[0]!.value;
    const multipart = multipartImage(Buffer.from('not an image'), 'notes.txt', 'image/png');
    const rejected = await app.inject({
      method: 'POST',
      url: '/api/media',
      headers: { cookie, 'content-type': multipart.contentType },
      payload: multipart.body,
    });
    expect(rejected.statusCode).toBe(415);
    expect(app.database.sqlite.prepare('SELECT COUNT(*) AS count FROM media').get()).toEqual({
      count: 0,
    });

    const protectedResponse = await app.inject({
      method: 'GET',
      url: '/api/media/00000000-0000-4000-8000-000000000000',
    });
    expect(protectedResponse.statusCode).toBe(401);
  });
});

describe('owner authentication', () => {
  it('starts in setup mode and creates an authenticated HTTP-only session', async () => {
    const initial = await app.inject({ method: 'GET', url: '/api/auth/status' });
    expect(initial.json()).toEqual({ authenticated: false, setupRequired: true, expiresAt: null });

    const setup = await setupOwner();
    expect(setup.statusCode).toBe(201);
    expect(setup.headers['set-cookie']).toContain('HttpOnly');
    expect(setup.headers['set-cookie']).toContain('SameSite=Strict');

    const cookie = setup.cookies[0]!.name + '=' + setup.cookies[0]!.value;
    const authenticated = await app.inject({
      method: 'GET',
      url: '/api/auth/status',
      headers: { cookie },
    });
    expect(authenticated.json()).toMatchObject({ authenticated: true, setupRequired: false });
  });

  it('does not expose the catalog without a valid session', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/recipes' });
    expect(response.statusCode).toBe(401);
  });

  it('allows setup only once', async () => {
    await setupOwner();
    const duplicate = await setupOwner();
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().error).toBe('ALREADY_CONFIGURED');
  });
});

describe('recipe catalog', () => {
  it('creates a revision-backed draft and archives it without deleting history', async () => {
    const setup = await setupOwner();
    const cookie = setup.cookies[0]!.name + '=' + setup.cookies[0]!.value;
    const created = await app.inject({
      method: 'POST',
      url: '/api/recipes',
      headers: { cookie },
      payload: {
        title: 'Late Summer Pasta',
        description: 'Tomatoes, basil, and a little patience.',
        yieldLabel: '4 bowls',
        servings: 4,
        totalMinutes: 35,
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      title: 'Late Summer Pasta',
      archived: false,
      ready: false,
    });

    const recipeId = created.json().id as string;
    const revision = app.database.sqlite
      .prepare('SELECT revision_number AS revisionNumber FROM recipe_revisions WHERE recipe_id = ?')
      .get(recipeId) as { revisionNumber: number };
    expect(revision.revisionNumber).toBe(1);

    const archived = await app.inject({
      method: 'PATCH',
      url: `/api/recipes/${recipeId}`,
      headers: { cookie },
      payload: { archived: true },
    });
    expect(archived.json().archived).toBe(true);

    const activeList = await app.inject({
      method: 'GET',
      url: '/api/recipes',
      headers: { cookie },
    });
    expect(activeList.json()).toMatchObject({ recipes: [], total: 0 });
    const archiveList = await app.inject({
      method: 'GET',
      url: '/api/recipes?archived=true',
      headers: { cookie },
    });
    expect(archiveList.json().recipes).toHaveLength(1);
    expect(
      app.database.sqlite.prepare('SELECT COUNT(*) AS count FROM recipe_revisions').get(),
    ).toEqual({ count: 1 });
  });
});

function setupOwner() {
  return app.inject({
    method: 'POST',
    url: '/api/auth/setup',
    payload: { password: 'correct horse battery staple' },
  });
}

function multipartImage(bytes: Buffer, filename: string, mimeType: string) {
  const boundary = `recipe-lab-${Date.now()}`;
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="image"; filename="${filename}"\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    body: Buffer.concat([head, bytes, tail]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function waitForThumbnail(id: string, cookie: string) {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const response = await app.inject({
      method: 'GET',
      url: `/api/media/${id}`,
      headers: { cookie },
    });
    const record = mediaRecordSchema.parse(response.json());
    if (record.thumbnailStatus !== 'pending') return record;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Thumbnail job did not finish in time.');
}
