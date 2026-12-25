import { test, expect } from '@playwright/test';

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
