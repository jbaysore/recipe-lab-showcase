import { expect, test } from '@playwright/test';
import { appPath, ensureOwnerSession } from './helpers';

test.describe.configure({ mode: 'serial' });

test('owner setup lands on the catalog', async ({ page }) => {
  await ensureOwnerSession(page);
  await expect(page.getByRole('button', { name: /New recipe/i }).first()).toBeVisible();
});

test('owner can create a recipe draft', async ({ page }) => {
  await ensureOwnerSession(page);
  await page.getByRole('button', { name: /New recipe/i }).first().click();
  await expect(page.getByRole('heading', { name: 'New recipe' })).toBeVisible();
  await page.getByLabel('Recipe title').fill('Playwright Pasta');
  await page.getByRole('button', { name: /Create draft/i }).click();
  await expect(page.getByText('Playwright Pasta').first()).toBeVisible({ timeout: 20_000 });
});

test('shopping share guest page can check items', async ({ page, context }) => {
  await ensureOwnerSession(page);
  await page.getByRole('link', { name: 'Shopping' }).first().click();
  await expect(page.getByRole('heading', { name: 'Shopping' })).toBeVisible();
  await page.getByLabel('Item').fill('Oat milk');
  await page.getByRole('button', { name: /Add item/i }).click();
  await expect(page.getByText('Oat milk')).toBeVisible();

  const shareResponsePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/api/shopping/share') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Share trip' }).click();
  const shareResponse = await shareResponsePromise;
  expect(shareResponse.ok(), `share status ${shareResponse.status()}`).toBeTruthy();
  const shareBody = (await shareResponse.json()) as { urlPath?: string };
  expect(shareBody.urlPath?.includes('/shop/')).toBeTruthy();

  const link = page.locator('p.muted', { hasText: 'Guest link:' });
  const error = page.locator('p.form-error');
  await expect(link.or(error)).toBeVisible({ timeout: 20_000 });
  if (await error.isVisible()) {
    throw new Error(`Share trip failed: ${await error.innerText()}`);
  }
  const path = shareBody.urlPath!;

  const guest = await context.newPage();
  await guest.goto(path);
  await expect(guest.getByRole('heading', { name: 'Shopping list' })).toBeVisible();
  await expect(guest.locator('section.cooking-card').filter({ hasText: 'Active' })).toContainText(
    'Oat milk',
  );
  await guest.locator('label.check-row', { hasText: 'Oat milk' }).locator('input').click();
  await expect(guest.getByRole('heading', { name: 'Active (0)' })).toBeVisible();
  await expect(
    guest.locator('section.cooking-card').filter({ hasText: /completed/i }),
  ).toContainText('Oat milk');
  await page.reload();
  await expect(
    page.locator('label.check-row', { hasText: 'Oat milk' }).locator('input'),
  ).toBeChecked();
});

test('settings exposes backup controls', async ({ page }) => {
  await ensureOwnerSession(page);
  await page.goto(appPath('/settings'));
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download backup' })).toBeVisible();
  await expect(page.getByText('Restore backup')).toBeVisible();
});
