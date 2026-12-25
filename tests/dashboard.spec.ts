import { test, expect } from '@playwright/test';

// Keep fixture interception independent of the offline worker.
test.use({ serviceWorkers: 'block' });

test('search, empty state, reset, sorting and details', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Game library' })).toBeVisible();
  const cards = page.locator('.game-card');
  await expect(cards.first()).toBeVisible();
  const title = await cards.first().locator('.card-title').innerText();
  await page.getByRole('searchbox', { name: 'Search games' }).fill(title);
  await expect(cards.first()).toBeVisible();
  await cards.first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('heading', { name: title, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close game details' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByRole('searchbox', { name: 'Search games' }).fill('zzzz-no-such-game-zzzz');
  await expect(page.getByText('No matching games')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.getByLabel('Sort games').selectOption('title-desc');
  await expect(cards.first()).toBeVisible();
  await page.getByRole('button', { name: /Show more games/ }).click();
  await expect(cards).toHaveCount(96);
});

test('store filters work on desktop and mobile', async ({ page, isMobile }) => {
  await page.goto('/');
  if (isMobile) await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByLabel('GOG', { exact: true }).check();
  if (isMobile) await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.game-card').first()).toBeVisible();
  const badges = await page.locator('.game-card .badges').allTextContents();
  expect(badges.every(text => text.includes('GOG'))).toBeTruthy();
  await page.getByRole('button', { name: 'Remove GOG filter' }).click();
  await expect(page.getByRole('button', { name: 'Remove GOG filter' })).toHaveCount(0);
});

test('Steam ownership filters and links work without duplicate store links', async ({ page, isMobile }) => {
  const games = [
    { id: 'epic:demo', title: 'Shared Game', stores: [
      { key: 'epic:demo', store: 'epic', id: 'demo', title: 'Shared Game' },
      { key: 'steam:123', store: 'steam', id: '123', title: 'Shared Game', url: 'https://store.steampowered.com/app/123/' },
    ], steamUrl: 'https://store.steampowered.com/app/123/' },
    { id: 'gog:demo', title: 'GOG Only', stores: [
      { key: 'gog:demo', store: 'gog', id: 'demo', title: 'GOG Only' },
    ] },
  ];
  await page.route('**/assets/game-data-*.js', route => route.fulfill({
    contentType: 'text/javascript', body: 'window.gameShelfData = ' + JSON.stringify(games) + ';',
  }));
  await page.goto('/');
  await expect(page.locator('.game-card')).toHaveCount(2);
  if (isMobile) await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByLabel('Steam', { exact: true }).check();
  if (isMobile) await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.game-card')).toHaveCount(1);
  await expect(page.locator('.game-card .badges')).toContainText('Steam');
  await page.getByRole('button', { name: /View details for Shared Game/ }).click();
  const steamLink = page.getByRole('dialog').getByRole('link', { name: 'Steam', exact: true });
  await expect(steamLink).toHaveCount(1);
  await expect(steamLink).toHaveAttribute('href', 'https://store.steampowered.com/app/123/');
  await expect(page.getByRole('link', { name: 'Steam store', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close game details' }).click();
  await page.getByRole('button', { name: 'Remove Steam filter' }).click();
  await expect(page.locator('.game-card')).toHaveCount(2);
});

test('age limit excludes conflicting adult and banned ratings', async ({ page, isMobile }) => {
  const games = [
    { id: '1', title: 'Banned 18+', stores: [], ratings: [
      { system: 'DEJUS', value: '18', minimumAge: 18 },
      { system: 'STEAM_GERMANY', value: 'BANNED', minimumAge: 0 },
    ] },
    { id: '2', title: 'Mixed ratings', stores: [], ratings: [
      { system: 'USK', value: '6', minimumAge: 6 },
      { system: 'ESRB', value: 'M', minimumAge: 17 },
    ] },
    { id: '3', title: 'Family game', stores: [], ratings: [{ system: 'PEGI', value: '3', minimumAge: 3 }] },
  ];
  await page.route('**/assets/game-data-*.js', route => route.fulfill({
    contentType: 'text/javascript', body: 'window.gameShelfData = ' + JSON.stringify(games) + ';',
  }));
  await page.goto('/');
  await expect(page.locator('.game-card')).toHaveCount(3);
  if (isMobile) await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByLabel('Maximum age rating').selectOption('6');
  if (isMobile) await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.game-card')).toHaveCount(1);
  await expect(page.locator('.card-title')).toHaveText('Family game');
});
