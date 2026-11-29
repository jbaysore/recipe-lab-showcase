import { cp, mkdir } from 'node:fs/promises';

const outDir = process.argv.includes('--out')
  ? process.argv[process.argv.indexOf('--out') + 1]
  : 'dist';

if (!outDir) {
  throw new Error('copy-migrations: missing value after --out');
}

const target = new URL(`../${outDir}/migrations/`, import.meta.url);
await mkdir(target, { recursive: true });
await cp(new URL('../migrations/', import.meta.url), target, { recursive: true });
console.log(`Copied migrations → ${outDir}/migrations`);
