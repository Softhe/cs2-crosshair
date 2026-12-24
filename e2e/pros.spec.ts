import { test, expect } from '@playwright/test';
import { choose } from './choice-helper';
import { readFileSync } from 'node:fs';

test.beforeEach(async ({ page }) => {
  await page.route('**/entrance.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: null, available: true } }));
});

test('the Pros tab lists pro crosshairs as CS2 codes and keeps its place in the URL', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByRole('button', { name: 'Pro crosshairs', exact: true }).click();
  await expect(page).toHaveURL(/\?view=pros$/);
  const pros = page.getByRole('main', { name: 'Pro crosshairs', exact: true });
  await expect(pros.getByRole('heading', { name: 'Pro crosshairs', level: 1 })).toBeVisible();
  // Paged, so ~1000 canvases are not drawn at once.
  await expect(pros.locator('.collection-list .library-item')).toHaveCount(40);

  const selected = page.getByRole('region', { name: 'Selected pro crosshair', exact: true });
  const code = await selected.getByLabel('Selected pro crosshair code').inputValue();
  expect(code).toMatch(/^CS[A-Za-z0-9]{44}$/);
  await selected.getByRole('button', { name: 'Copy code', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(code);

  await page.reload();
  await expect(page.getByRole('main', { name: 'Pro crosshairs', exact: true })).toBeVisible();
});

test('search and role filter narrow the list; Show more pages through it', async ({ page }) => {
  await page.goto('/?view=pros');
  const list = page.locator('.collection-list .library-item');
  await expect(list).toHaveCount(40);
  await page.getByRole('button', { name: /^Show 40 more/ }).click();
  await expect(list).toHaveCount(80);

  await page.getByLabel('Search pro players').fill('zywoo');
  await expect(list).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Preview ZywOo', exact: true })).toBeVisible();

  await page.getByLabel('Search pro players').fill('');
  await choose(page, 'Role filter', 3);
  await expect(page.getByRole('combobox', { name: 'Role filter' })).toContainText('Entry');
  await expect(list.first()).toContainText('Entry');

  await page.getByLabel('Search pro players').fill('no player has this name');
  await expect(page.getByRole('heading', { name: 'No matching players.' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(list).toHaveCount(40);
});

test('Edit opens the pro crosshair in the editor; Save adds it to the library once', async ({ page }) => {
  await page.goto('/?view=pros');
  await page.getByLabel('Search pro players').fill('donk');
  await page.getByRole('button', { name: 'Preview donk', exact: true }).click();
  const selected = page.getByRole('region', { name: 'Selected pro crosshair', exact: true });
  const code = await selected.getByLabel('Selected pro crosshair code').inputValue();

  await selected.getByRole('button', { name: 'Save to library', exact: true }).click();
  await expect(selected.getByRole('button', { name: 'In your library', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Library', exact: true })).toContainText('1');

  await selected.getByRole('button', { name: 'Edit crosshair', exact: true }).click();
  await expect(page.getByRole('main', { name: 'Crosshair editor', exact: true })).toBeVisible();
  await expect(page).not.toHaveURL(/view=/);
  await expect(page.getByText("donk's crosshair loaded.")).toBeVisible();
  await expect(page.locator('#saved-name')).toHaveValue('donk');

  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.getByRole('button', { name: 'Preview donk', exact: true }).click();
  await expect(page.getByLabel('Selected crosshair code')).toHaveValue(code);
});

test('Steam sign-in from the Pros tab returns to it', async ({ page }) => {
  await page.goto('/?view=pros');
  const link = page.locator('header a.steam-sign-in');
  await expect(link).toBeVisible();
  expect(new URL((await link.getAttribute('href'))!, page.url()).searchParams.get('returnTo')).toBe(
    '/?view=pros',
  );
});

test('in one column, picking a player brings its details into view', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'The details sit beside the list on wide screens.');
  await page.goto('/?view=pros');
  await page.getByRole('button', { name: 'Preview ropz', exact: true }).click();
  const heading = page.getByRole('heading', { name: 'ropz', level: 2 });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Save to library', exact: true })).toBeInViewport();
});

test('editing a pro whose crosshair is already saved shows the saved name', async ({ page }) => {
  // Two players with the same code, whose names each find only themselves.
  const { players } = JSON.parse(readFileSync('src/pro-crosshairs.json', 'utf8')) as {
    players: { player: string; code: string }[];
  };
  const unique = (name: string) =>
    players.filter((p) => p.player.toLowerCase().includes(name.toLowerCase())).length === 1;
  const byCode = new Map<string, { player: string }[]>();
  for (const p of players.filter((p) => unique(p.player)))
    byCode.set(p.code, [...(byCode.get(p.code) ?? []), p]);
  const [first, second] = [...byCode.values()].find((group) => group.length > 1)!;
  await page.goto('/?view=pros');
  const search = page.getByLabel('Search pro players');
  await search.fill(first!.player);
  await page.getByRole('button', { name: `Save to library`, exact: true }).click();
  // The editor then already holds these settings, so the name sync in useFavorites does not run again.
  await page.getByRole('button', { name: 'Edit crosshair', exact: true }).click();
  await expect(page.locator('#saved-name')).toHaveValue(first!.player);

  await page.getByRole('button', { name: 'Pro crosshairs', exact: true }).click();
  await page.getByLabel('Search pro players').fill(second!.player);
  await page.getByRole('button', { name: 'Edit crosshair', exact: true }).click();
  await expect(page.getByText(`${second!.player}'s crosshair loaded.`)).toBeVisible();
  await expect(page.locator('#saved-name')).toHaveValue(first!.player);
});
