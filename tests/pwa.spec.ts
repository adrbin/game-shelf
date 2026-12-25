import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

test('app shell and game data work offline after installation', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Playwright exposes service worker inspection in Chromium');
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>(resolve => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
    }
  });
  const count = await page.locator('.game-card').count();
  expect(count).toBeGreaterThan(0);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.game-card')).toHaveCount(count);
  await context.setOffline(false);
  await page.reload();
  await expect(page.locator('.game-card')).toHaveCount(count);
});

test('dashboard opens directly from disk', async ({ page }) => {
  await page.goto(pathToFileURL(resolve('dist/index.html')).href);
  await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
  await expect(page.locator('.game-card').first()).toBeVisible();
});
