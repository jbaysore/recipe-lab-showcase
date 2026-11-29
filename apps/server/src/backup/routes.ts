import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type Database from 'better-sqlite3';
import JSZip from 'jszip';
import type { AppConfig } from '../config.js';
import { openDatabase } from '../db/database.js';

const BACKUP_VERSION = 1;

const SECRET_TABLES = new Set([
  'owner_credentials',
  'auth_sessions',
  'share_tokens',
  'session_guests',
  'push_subscriptions',
  'app_secrets',
]);

export function registerBackupRoutes(fastify: FastifyInstance, config: AppConfig) {
  fastify.get('/api/backup', { preHandler: fastify.requireOwner }, async (_request, reply) => {
    const zip = await createBackupZip(fastify, config);
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    return reply
      .header('content-type', 'application/zip')
      .header(
        'content-disposition',
        `attachment; filename="recipe-lab-backup-${new Date().toISOString().slice(0, 10)}.zip"`,
      )
      .send(bytes);
  });

  fastify.post(
    '/api/backup/restore',
    { preHandler: fastify.requireOwner },
    async (request, reply) => {
      if (config.demoMode) {
        return reply.code(403).send({
          error: 'DEMO_MODE',
          message: 'Restore is disabled in the sandbox demo. Prefer reset-from-seed.',
        });
      }
      const file = await request.file();
      if (!file) {
        return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Upload a backup ZIP.' });
      }
      const buffer = await file.toBuffer();
      try {
        const summary = await restoreBackupZip(fastify, config, buffer);
        return summary;
      } catch (error) {
        const status =
          typeof error === 'object' &&
          error &&
          'statusCode' in error &&
          typeof (error as { statusCode: unknown }).statusCode === 'number'
            ? (error as { statusCode: number }).statusCode
            : 400;
        return reply.code(status).send({
          error: 'REQUEST_ERROR',
          message: error instanceof Error ? error.message : 'Restore failed.',
        });
      }
    },
  );
}

export async function createBackupZip(fastify: FastifyInstance, config: AppConfig) {
  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify(
      {
        version: BACKUP_VERSION,
        createdAt: new Date().toISOString(),
        application: 'Recipe Lab',
        excludes: [...SECRET_TABLES],
      },
      null,
      2,
    ),
  );
  zip.file(
    'data/application.json',
    JSON.stringify(dumpApplicationData(fastify.database.sqlite), null, 2),
  );

  const originals = path.join(config.mediaDirectory, 'originals');
  try {
    const files = await readdir(originals);
    for (const filename of files) {
      zip.file(`media/originals/${filename}`, await readFile(path.join(originals, filename)));
    }
  } catch {
    // Empty media store is valid.
  }
  return zip;
}

export async function restoreBackupZip(
  fastify: FastifyInstance,
  config: AppConfig,
  buffer: Buffer,
) {
  const zip = await JSZip.loadAsync(buffer);
  const manifestFile = zip.file('manifest.json');
  const dataFile = zip.file('data/application.json');
  if (!manifestFile || !dataFile) {
    throw Object.assign(new Error('Backup is missing manifest or data.'), { statusCode: 400 });
  }
  const manifest = JSON.parse(await manifestFile.async('string')) as {
    version?: number;
    excludes?: string[];
  };
  if (manifest.version !== BACKUP_VERSION) {
    throw Object.assign(new Error('Unsupported backup version.'), { statusCode: 400 });
  }
  const payload = JSON.parse(await dataFile.async('string')) as Record<string, unknown>;
  if (!payload.recipes || !payload.ingredients) {
    throw Object.assign(new Error('Backup data is incomplete.'), { statusCode: 400 });
  }
  for (const secret of SECRET_TABLES) {
    if (secret in payload) {
      throw Object.assign(new Error('Backup unexpectedly contains secret tables.'), {
        statusCode: 400,
      });
    }
  }

  const staging = await mkdtemp(path.join(tmpdir(), 'recipe-lab-restore-'));
  try {
    const stagingDb = path.join(staging, 'recipe-lab.sqlite');
    const stagingMedia = path.join(staging, 'media', 'originals');
    await mkdir(stagingMedia, { recursive: true });
    const database = await openDatabase(stagingDb);
    try {
      applyBackupPayload(database.sqlite, payload);
    } finally {
      database.close();
    }

    const mediaFolder = zip.folder('media/originals');
    if (mediaFolder) {
      for (const [relative, entry] of Object.entries(zip.files)) {
        if (!relative.startsWith('media/originals/') || entry.dir) continue;
        const name = path.basename(relative);
        await writeFile(path.join(stagingMedia, name), await entry.async('nodebuffer'));
      }
    }

    if (fastify.database.sqlite.name === ':memory:') {
      applyBackupPayload(fastify.database.sqlite, payload);
      return {
        recipes: Array.isArray(payload.recipes) ? payload.recipes.length : 0,
        ingredients: Array.isArray(payload.ingredients) ? payload.ingredients.length : 0,
        mediaFiles: 0,
        restoredAt: new Date().toISOString(),
        mode: 'memory',
      };
    }

    if (config.databasePath === ':memory:') {
      applyBackupPayload(fastify.database.sqlite, payload);
      return {
        recipes: Array.isArray(payload.recipes) ? payload.recipes.length : 0,
        ingredients: Array.isArray(payload.ingredients) ? payload.ingredients.length : 0,
        mediaFiles: 0,
        restoredAt: new Date().toISOString(),
        mode: 'memory',
      };
    }

    fastify.database.close();
    await mkdir(path.join(config.mediaDirectory, 'originals'), { recursive: true });
    await rm(path.join(config.mediaDirectory, 'originals'), { recursive: true, force: true });
    await mkdir(path.join(config.mediaDirectory, 'originals'), { recursive: true });
    const stagedFiles = await readdir(stagingMedia);
    for (const filename of stagedFiles) {
      await rename(
        path.join(stagingMedia, filename),
        path.join(config.mediaDirectory, 'originals', filename),
      );
    }
    await rename(stagingDb, config.databasePath);
    const reopened = await openDatabase(config.databasePath);
    Object.assign(fastify.database, reopened);

    return {
      recipes: Array.isArray(payload.recipes) ? payload.recipes.length : 0,
      ingredients: Array.isArray(payload.ingredients) ? payload.ingredients.length : 0,
      mediaFiles: stagedFiles.length,
      restoredAt: new Date().toISOString(),
      mode: 'replace',
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export function dumpApplicationData(sqlite: Database.Database) {
  return {
    recipes: sqlite.prepare('SELECT * FROM recipes').all(),
    recipeRevisions: sqlite.prepare('SELECT * FROM recipe_revisions').all(),
    ingredients: sqlite.prepare('SELECT * FROM ingredients').all(),
    ingredientAliases: sqlite.prepare('SELECT * FROM ingredient_aliases').all(),
    ingredientConversions: sqlite.prepare('SELECT * FROM ingredient_conversions').all(),
    products: sqlite.prepare('SELECT * FROM products').all(),
    ingredientProductPreferences: sqlite
      .prepare('SELECT * FROM ingredient_product_preferences')
      .all(),
    variants: sqlite.prepare('SELECT * FROM variants').all(),
    variantOverrides: sqlite.prepare('SELECT * FROM variant_overrides').all(),
    completions: sqlite.prepare('SELECT * FROM completions').all(),
    aisles: sqlite.prepare('SELECT * FROM aisles').all(),
    shoppingItems: sqlite.prepare('SELECT * FROM shopping_items').all(),
    shoppingMemory: sqlite.prepare('SELECT * FROM shopping_item_memory').all(),
    media: sqlite.prepare('SELECT * FROM media').all(),
    recipePhotos: sqlite.prepare('SELECT * FROM recipe_photos').all(),
    tags: sqlite.prepare('SELECT * FROM tags').all(),
    recipeTags: sqlite.prepare('SELECT * FROM recipe_tags').all(),
    settings: sqlite.prepare('SELECT * FROM settings').all(),
  };
}

function applyBackupPayload(sqlite: Database.Database, payload: Record<string, unknown>) {
  const tables: Array<[string, unknown]> = [
    ['ingredients', payload.ingredients],
    ['ingredient_aliases', payload.ingredientAliases],
    ['ingredient_conversions', payload.ingredientConversions],
    ['products', payload.products],
    ['ingredient_product_preferences', payload.ingredientProductPreferences],
    ['media', payload.media],
    ['tags', payload.tags],
    ['recipes', payload.recipes],
    ['recipe_revisions', payload.recipeRevisions],
    ['variants', payload.variants],
    ['variant_overrides', payload.variantOverrides],
    ['recipe_tags', payload.recipeTags],
    ['recipe_photos', payload.recipePhotos],
    ['completions', payload.completions],
    ['aisles', payload.aisles],
    ['shopping_items', payload.shoppingItems],
    ['shopping_item_memory', payload.shoppingMemory],
    ['settings', payload.settings],
  ];
  sqlite.exec('PRAGMA foreign_keys = OFF');
  sqlite.transaction(() => {
    for (const [table] of tables) sqlite.prepare(`DELETE FROM ${table}`).run();
    for (const [table, rows] of tables) {
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        const columns = Object.keys(row as Record<string, unknown>);
        if (!columns.length) continue;
        sqlite
          .prepare(
            `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
          )
          .run(...columns.map((column) => (row as Record<string, unknown>)[column]));
      }
    }
  })();
  sqlite.exec('PRAGMA foreign_keys = ON');
}
