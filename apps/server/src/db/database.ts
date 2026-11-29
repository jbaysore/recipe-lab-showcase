import { createHash } from 'node:crypto';
import { access, mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';

export interface RecipeLabDatabase {
  sqlite: Database.Database;
  orm: BetterSQLite3Database<typeof schema>;
  close(): void;
}

export async function openDatabase(
  filename: string,
  migrationsDirectory?: URL,
): Promise<RecipeLabDatabase> {
  if (filename !== ':memory:') await mkdir(path.dirname(filename), { recursive: true });

  const sqlite = new Database(filename);
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  if (filename !== ':memory:') sqlite.pragma('journal_mode = WAL');

  try {
    await runMigrations(sqlite, migrationsDirectory ?? (await findMigrationsDirectory()));
  } catch (error) {
    sqlite.close();
    throw error;
  }

  return {
    sqlite,
    orm: drizzle(sqlite, { schema }),
    close: () => sqlite.close(),
  };
}

async function findMigrationsDirectory() {
  const candidates = [
    new URL('../migrations/', import.meta.url),
    new URL('../../migrations/', import.meta.url),
  ];
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try the source-tree location when running through tsx.
    }
  }
  throw new Error('Database migrations directory was not found.');
}

async function runMigrations(sqlite: Database.Database, directory: URL) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      filename TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    ) STRICT;
  `);

  const filenames = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
  const applied = sqlite.prepare('SELECT filename, checksum FROM _migrations').all() as Array<{
    filename: string;
    checksum: string;
  }>;
  const checksums = new Map(applied.map((migration) => [migration.filename, migration.checksum]));

  for (const filename of filenames) {
    const sql = await readFile(new URL(filename, directory), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const previousChecksum = checksums.get(filename);
    if (previousChecksum && previousChecksum !== checksum) {
      throw new Error(`Applied migration ${filename} has been modified.`);
    }
    if (previousChecksum) continue;

    sqlite.transaction(() => {
      sqlite.exec(sql);
      sqlite
        .prepare('INSERT INTO _migrations (filename, checksum, applied_at) VALUES (?, ?, ?)')
        .run(filename, checksum, new Date().toISOString());
    })();
  }
}
