import { test, expect, type Page } from '@playwright/test';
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

const chunk = '**/assets/ProsView-*.js';
const prosTab = (page: Page) => page.getByRole('button', { name: 'Pro crosshairs', exact: true });
const prosList = (page: Page) => page.locator('.collection-list .library-item');
/** Every request for the Pros code, in order. */
function chunkRequests(page: Page) {
  const urls: string[] = [];
  page.on('request', (request) => {
    if (/\/assets\/ProsView-.*\.js$/.test(request.url())) urls.push(request.url());
  });
  return urls;
}

test('the Pros code is fetched ahead of the click, but only after the map image', async ({ page }) => {
  const requests = chunkRequests(page);
  let sendMap = () => {};
  const mapHeld = new Promise<void>((resolve) => (sendMap = resolve));
  await page.route('**/maps/*.webp', async (route) => {
    await mapHeld;
    await route.continue();
  });
  await page.goto('/');
  await expect(page.locator('.map-preview')).toBeVisible();
  await page.waitForTimeout(1000);
  expect(requests).toHaveLength(0);
  const fetched = page.waitForResponse(chunk);
  sendMap();
  await (await fetched).finished();

  // With the page's timers stopped, a list held back by one (as a Suspense fallback is) would never appear.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  await prosTab(page).click();
  await expect(prosList(page)).toHaveCount(40);
  expect(requests).toHaveLength(1);
});

for (const connection of [{ saveData: true }, { effectiveType: '2g' }])
  test(`with ${JSON.stringify(connection)} the Pros code waits until the visitor reaches for the tab`, async ({
    page,
  }) => {
    const requests = chunkRequests(page);
    await page.addInitScript(
      (value) => Object.defineProperty(navigator, 'connection', { value }),
      connection,
    );
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);
    expect(requests).toHaveLength(0);
    await prosTab(page).focus();
    await expect.poll(() => requests.length).toBe(1);
    await prosTab(page).click();
    await expect(prosList(page)).toHaveCount(40);
    expect(requests).toHaveLength(1);
  });

for (const failure of ['dropped', 'missing'])
  test(`a ${failure} prefetch is silent and the click fetches again`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let attempts = 0;
    await page.route(chunk, (route) => {
      if (++attempts > 1) return route.continue();
      return failure === 'dropped'
        ? route.abort()
        : route.fulfill({ status: 404, contentType: 'text/html', body: 'Not found' });
    });
    await page.goto('/');
    await expect.poll(() => attempts).toBe(1);
    await page.waitForTimeout(200);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(errors).toEqual([]);
    await prosTab(page).click();
    await expect(prosList(page)).toHaveCount(40);
    expect(attempts).toBe(2);
  });

test('a prefetch lost while the visitor waits for it is replaced by a new request', async ({ page }) => {
  let attempts = 0,
    drop = () => {};
  const dropped = new Promise<void>((resolve) => (drop = resolve));
  await page.route(chunk, async (route) => {
    if (++attempts > 1) return route.continue();
    await dropped;
    await route.abort();
  });
  await page.goto('/');
  await expect.poll(() => attempts).toBe(1);
  await prosTab(page).click();
  await expect(page.getByText('Loading pro crosshairs…')).toBeVisible();
  drop();
  await expect(prosList(page)).toHaveCount(40);
  expect(attempts).toBe(2);
});

test('after a failed click, opening the tab again with the connection back shows the list', async ({
  page,
}) => {
  await page.route(chunk, (route) => route.abort());
  await page.goto('/');
  await prosTab(page).click();
  await expect(page.getByRole('alert')).toContainText('could not be loaded');
  await page.unroute(chunk);
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await prosTab(page).click();
  await expect(prosList(page)).toHaveCount(40);
});

test('an open Pros tab keeps its state when the idle prefetch runs', async ({ page }) => {
  // Hold idle time back, so the prefetch comes after the visitor has started using a directly opened tab.
  await page.addInitScript(() => {
    const idle: IdleRequestCallback[] = [];
    window.requestIdleCallback = (callback) => idle.push(callback);
    Object.assign(window, { runIdle: () => idle.splice(0).map((callback) => callback({} as IdleDeadline)) });
  });
  await page.goto('/?view=pros');
  await expect(prosList(page)).toHaveCount(40);
  await choose(page, 'Role filter', 1);
  const role = await page.getByRole('combobox', { name: 'Role filter' }).innerText();
  expect(role).not.toContain('All roles');
  const search = page.getByLabel('Search pro players');
  await search.fill('a');
  await expect(page.getByText(/ players match\.$/)).toBeVisible();
  await prosList(page).nth(5).locator('.library-preview').click();
  const name = await prosList(page).nth(5).locator('strong').innerText();
  const rows = await prosList(page).count();
  await page.evaluate(() => window.scrollTo(0, 700));
  await search.evaluate((element) => Object.assign(element, { original: true }));
  const scroll = await page.evaluate(() => window.scrollY);
  expect(scroll).toBeGreaterThan(0);

  const ran = await page.evaluate(() => (window as unknown as { runIdle: () => unknown[] }).runIdle().length);
  expect(ran).toBeGreaterThan(0);
  await prosTab(page).dispatchEvent('pointerover');
  await page.waitForTimeout(300);
  expect(await search.evaluate((element) => 'original' in element)).toBe(true);
  await expect(search).toHaveValue('a');
  await expect(page.getByRole('combobox', { name: 'Role filter' })).toHaveText(role);
  await expect(prosList(page)).toHaveCount(rows);
  await expect(page.locator('.selected-crosshair h2')).toHaveText(name);
  expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
});

test('Back to the Pros tab restores the scroll position', async ({ page }) => {
  await page.goto('/');
  await prosTab(page).click();
  await expect(prosList(page)).toHaveCount(40);
  await page.evaluate(() => window.scrollTo(0, 1200));
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Library', exact: true }).evaluate((b: HTMLElement) => b.click());
  await expect(page).toHaveURL(/view=library/);
  await page.goBack();
  await expect(prosList(page)).toHaveCount(40);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(1200);
});
