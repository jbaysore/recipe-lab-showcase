import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)));
const port = process.env.RECIPE_LAB_E2E_PORT || '3211';
const baseURL = `http://127.0.0.1:${port}`;

let appBase = '';
try {
  const indexHtml = readFileSync(path.join(root, 'apps/web/dist/index.html'), 'utf8');
  if (indexHtml.includes('/recipe/')) appBase = '/recipe';
} catch {
  appBase = process.env.RECIPE_LAB_BASE_PATH === '/recipe' ? '/recipe' : '';
}

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node e2e/serve.mjs',
    url: `${baseURL}${appBase}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  metadata: { appBase },
});

export { appBase };
