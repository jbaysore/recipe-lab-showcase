import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = process.env.RECIPE_LAB_E2E_PORT || '3211';
const dataDir = await mkdtemp(path.join(os.tmpdir(), 'recipe-lab-e2e-'));

const indexHtml = await readFile(path.join(root, 'apps/web/dist/index.html'), 'utf8');
const basePath = indexHtml.includes('/recipe/') ? '/recipe' : '';

process.env.NODE_ENV = 'production';
process.env.RECIPE_LAB_DATA_DIR = dataDir;
process.env.RECIPE_LAB_HOST = '127.0.0.1';
process.env.RECIPE_LAB_PORT = port;
process.env.RECIPE_LAB_BASE_PATH = basePath;
process.env.RECIPE_LAB_PUBLIC_URL = `http://127.0.0.1:${port}${basePath}`;
process.env.RECIPE_LAB_COOKIE_SECURE = 'false';
process.env.RECIPE_LAB_TRUST_PROXY = 'false';

const child = spawn(process.execPath, [path.join(root, 'apps/server/dist/main.js')], {
  cwd: root,
  env: process.env,
  stdio: 'inherit',
});

const cleanup = async () => {
  if (!child.killed) child.kill('SIGTERM');
  await rm(dataDir, { recursive: true, force: true });
};

process.on('SIGINT', () => void cleanup().then(() => process.exit(130)));
process.on('SIGTERM', () => void cleanup().then(() => process.exit(143)));
child.on('exit', (code) => {
  void rm(dataDir, { recursive: true, force: true }).finally(() => {
    process.exit(code ?? 1);
  });
});
