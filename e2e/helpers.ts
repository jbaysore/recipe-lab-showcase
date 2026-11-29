import { expect, type Page } from '@playwright/test';
import { appBase } from '../playwright.config';

export const OWNER_PASSWORD = 'correct horse battery staple';

export function appPath(path: string) {
  if (!appBase) return path;
  if (path === '/') return `${appBase}/`;
  return `${appBase}${path.startsWith('/') ? path : `/${path}`}`;
}

export async function ensureOwnerSession(page: Page) {
  await page.goto(appPath('/'));
  await page.waitForLoadState('domcontentloaded');

  const setupHeading = page.getByRole('heading', { name: 'Create your owner password' });
  const loginHeading = page.getByRole('heading', { name: 'Open your recipe box' });
  const catalogHeading = page.getByRole('heading', { name: 'What sounds good?' });

  await expect(setupHeading.or(loginHeading).or(catalogHeading)).toBeVisible({ timeout: 30_000 });

  if (await setupHeading.isVisible()) {
    await page.locator('#password').fill(OWNER_PASSWORD);
    await page.getByRole('button', { name: 'Create Recipe Lab' }).click();
  } else if (await loginHeading.isVisible()) {
    await page.locator('#password').fill(OWNER_PASSWORD);
    await page.getByRole('button', { name: 'Continue' }).click();
  }

  await expect(catalogHeading).toBeVisible({ timeout: 20_000 });
}
