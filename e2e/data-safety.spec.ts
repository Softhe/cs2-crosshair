import { test, expect, type Page } from '@playwright/test';
import { defaults } from '../src/model';
import { encode } from '../src/codec';

// Regressions for saved work that a second tab, a broken link, a refresh or the sync budget could lose.
test.beforeEach(async ({ page }) => {
  await page.route('**/entrance.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
});

const signedIn = { user: { steamId: '76561198000000001' }, csrfToken: 'csrf' };
const storedFavorites = (page: Page) =>
  page.evaluate(() =>
    (JSON.parse(localStorage.getItem('delli.v3.library') ?? '[]') as { name: string; favorite: boolean }[])
      .filter((item) => item.favorite)
      .map((item) => item.name)
      .sort(),
  );

async function savePro(page: Page, name: string) {
  await page.getByLabel('Search pro players').fill(name);
  await page.getByRole('button', { name: `Preview ${name}`, exact: true }).click();
  const selected = page.getByRole('region', { name: 'Selected pro crosshair', exact: true });
  await selected.getByRole('button', { name: 'Save to library', exact: true }).click();
  await expect(selected.getByRole('button', { name: 'In your library', exact: true })).toBeDisabled();
}

test('guest saves in two tabs keep both favorites', async ({ context }) => {
  await context.route('**/entrance.js*', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' }),
  );
  await context.route('**/api/session', (route) => route.fulfill({ json: { user: null } }));
  const first = await context.newPage(),
    second = await context.newPage();
  await first.goto('/?view=pros');
  await second.goto('/?view=pros');
  await savePro(first, 'donk');
  await savePro(second, 'ZywOo');
  expect(await storedFavorites(second)).toEqual(['ZywOo', 'donk']);
  // The first tab shows the other tab's save without a reload.
  await expect(first.getByRole('button', { name: 'Library', exact: true })).toContainText('2');
});

test('a broken share link keeps the saved draft', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: null } }));
  await page.addInitScript(
    (draft) => {
      if (!sessionStorage.getItem('seeded')) localStorage.setItem('delli.v3.draft', draft);
      sessionStorage.setItem('seeded', '1');
    },
    JSON.stringify({ ...defaults, cl_crosshair_length: 27 }),
  );
  await page.goto('/?code=broken');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('27');
  await page.goto('/');
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('27');
});

test('opening a link with a lower-case cs prefix loads it like pasting does', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: null } }));
  const code = 'cs' + encode({ ...defaults, cl_crosshair_length: 17 }).slice(2);
  for (const link of ['/?code=' + code, '/' + code]) {
    await page.goto(link);
    await expect(page.getByLabel('Length', { exact: true })).toHaveValue('17');
  }
});

test('a refresh during the preference save delay keeps the edit and saves it', async ({ page }) => {
  const puts: unknown[] = [];
  await page.route('**/api/**', (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === '/api/session') return route.fulfill({ json: signedIn });
    if (path === '/api/library') return route.fulfill({ json: { revision: 0, entries: [] } });
    if (path === '/api/preferences' && request.method() === 'PUT') {
      puts.push(request.postDataJSON().preferences);
      return route.fulfill({ json: { preferences: request.postDataJSON().preferences } });
    }
    return route.fulfill({
      json: { preferences: { gameView: { enabled: true, width: 1280, height: 1024, stretched: true } } },
    });
  });
  await page.goto('/');
  await page.getByLabel('Preview options', { exact: true }).click();
  await expect(page.getByText('Synced to your Steam account.')).toBeVisible();
  const stretched = page.getByLabel('Stretched to fill the monitor');
  await stretched.uncheck();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => puts.length).toBe(1);
  await expect(stretched).not.toBeChecked();
  expect(puts[0]).toEqual({ gameView: { enabled: true, width: 1280, height: 1024, stretched: false } });
});

test('library sync waits out Retry-After even when the window regains focus', async ({ page }) => {
  const puts: number[] = [];
  await page.route('**/api/**', (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === '/api/library' && request.method() === 'PUT') {
      puts.push(Date.now());
      return route.fulfill({ status: 429, headers: { 'Retry-After': '60' }, json: {} });
    }
    if (path === '/api/session') return route.fulfill({ json: signedIn });
    if (path === '/api/preferences') return route.fulfill({ json: { preferences: null } });
    return route.fulfill({ json: { revision: 0, entries: [] } });
  });
  await page.goto('/?view=pros');
  await savePro(page, 'donk');
  await expect.poll(() => puts.length).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(1000);
  expect(puts).toHaveLength(1); // A reload must not forget the server's wait either.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Library', exact: true })).toContainText('1');
  await page.waitForTimeout(1000);
  expect(puts).toHaveLength(1);
});

for (const stage of ['session', 'preferences'])
  test(`a preference edit made while the ${stage} request loads is kept and saved`, async ({ page }) => {
    const puts: unknown[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/**', async (route) => {
      const request = route.request(),
        path = new URL(request.url()).pathname;
      if (path === '/api/session') {
        if (stage === 'session') await gate;
        return route.fulfill({ json: signedIn });
      }
      if (path === '/api/library') return route.fulfill({ json: { revision: 0, entries: [] } });
      if (path === '/api/preferences' && request.method() === 'PUT') {
        puts.push(request.postDataJSON().preferences);
        return route.fulfill({ json: { preferences: request.postDataJSON().preferences } });
      }
      await gate;
      return route.fulfill({
        json: { preferences: { gameView: { enabled: true, width: 1280, height: 1024, stretched: true } } },
      });
    });
    await page.addInitScript(() =>
      localStorage.setItem(
        'delli.v3.game-view',
        JSON.stringify({ enabled: true, width: 1280, height: 1024, stretched: true }),
      ),
    );
    await page.goto('/');
    await page.getByLabel('Preview options', { exact: true }).click();
    const stretched = page.getByLabel('Stretched to fill the monitor');
    await stretched.uncheck();
    release();
    await expect.poll(() => puts.length).toBe(1);
    await expect(stretched).not.toBeChecked();
    expect(puts[0]).toEqual({ gameView: { enabled: true, width: 1280, height: 1024, stretched: false } });
  });
