import { test, expect, type Page } from '@playwright/test';
import { defaults } from '../src/model';
import { encode } from '../src/codec';

test.beforeEach(async ({ page }) => {
  await page.route('**/entrance.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/api/**', (r) => r.fulfill({ json: { user: null } }));
});
async function length(page: Page, n: number) {
  const field = page.getByLabel('Length', { exact: true });
  await field.fill(String(n));
  await field.press('Enter');
}
const linked = { ...defaults, cl_crosshair_length: 17 };
for (const url of [
  '/?code=' + encode(linked),
  '/?settings=' + encodeURIComponent(JSON.stringify(linked)),
  '/' + encode(linked),
])
  test('protect the previous draft and reload edits ' + url.slice(0, 12), async ({ page }) => {
    await page.goto('/');
    await length(page, 27);
    await page.goto(url + (url.includes('?') ? '&' : '?') + 'keep=yes#anchor');
    expect(await page.evaluate(() => JSON.parse(localStorage['delli.v3.draft']).cl_crosshair_length)).toBe(
      27,
    );
    await expect(page.getByLabel('Length', { exact: true })).toHaveValue('17');
    await length(page, 23);
    expect(new URL(page.url()).search).toBe('?keep=yes');
    expect(new URL(page.url()).hash).toBe('#anchor');
    await page.reload();
    await expect(page.getByLabel('Length', { exact: true })).toHaveValue('23');
  });
test('comparison leaves the draft unchanged and redo restores an edit', async ({ page }) => {
  await page.goto('/');
  await length(page, 17);
  await page.getByText('Set as reference', { exact: true }).click();
  await length(page, 23);
  await page.getByRole('button', { name: /View reference B/ }).click();
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('23');
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('17');
  await page.keyboard.press('Control+Shift+z');
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('23');
  await page.getByText('Swap A/B', { exact: true }).click();
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('17');
});
for (const mode of ['delayed', 'rate limit', 'offline', 'conflict', 'reload'])
  test('preference recovery ' + mode, async ({ page }) => {
    let stored = { enabled: true, width: 1280, height: 1024, stretched: true };
    let revision = 10,
      sessions = 0;
    const puts: boolean[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/**', async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      if (path === '/api/session') {
        sessions++;
        return route.fulfill({ json: { user: { steamId: '76561198000000001' }, csrfToken: 'csrf' } });
      }
      if (path === '/api/library') return route.fulfill({ json: { revision: 0, entries: [] } });
      if (req.method() === 'PUT') {
        const data = req.postDataJSON();
        expect(data.revision).toBe(revision);
        puts.push(data.preferences.gameView.stretched);
        if (puts.length === 1) {
          if (mode === 'delayed' || mode === 'rate limit') await gate;
          if (mode === 'rate limit')
            return route.fulfill({ status: 429, headers: { 'Retry-After': '1' }, json: {} });
          if (mode === 'offline' || mode === 'reload') return route.fulfill({ status: 503, json: {} });
          if (mode === 'conflict')
            return route.fulfill({
              status: 409,
              json: { preferences: { gameView: stored }, revision: ++revision },
            });
        }
        stored = data.preferences.gameView;
        revision++;
      }
      return route.fulfill({ json: { preferences: { gameView: stored }, revision } });
    });
    await page.goto('/');
    const open = () => page.getByLabel('Preview options', { exact: true }).click();
    await open();
    const synced = page.getByText('Synced to your Steam account.');
    await expect(synced).toBeVisible();
    expect(sessions).toBe(1);
    const box = page.getByLabel('Stretched to fill the monitor');
    await box.uncheck();
    await expect.poll(() => puts.length).toBe(1);
    if (mode === 'delayed' || mode === 'rate limit') {
      await box.check();
      await expect(synced).toHaveCount(0);
      release();
    } else if (mode === 'conflict') await page.getByText('Keep my setting').click();
    else {
      await expect(page.getByText('Retry sync', { exact: true })).toBeVisible();
      if (mode === 'reload') {
        await page.reload();
        await open();
      } else await page.evaluate(() => window.dispatchEvent(new Event('online')));
    }
    await expect(synced).toBeVisible();
    expect(stored.stretched).toBe(await box.isChecked());
    expect(puts).toEqual(
      mode === 'delayed' ? [false, true] : mode === 'rate limit' ? [false] : [false, false],
    );
  });
for (const mode of ['duplicate', 'deleted'])
  test('favorite update rejects ' + mode, async ({ page }) => {
    await page.addInitScript(
      (settings) =>
        localStorage.setItem(
          'delli.v3.library',
          JSON.stringify(
            [17, 23].map((n) => ({
              id: 'i' + n,
              name: 'Item ' + n,
              favorite: true,
              date: '',
              alias: '',
              settings: { ...settings, cl_crosshair_length: n },
            })),
          ),
        ),
      linked,
    );
    await page.goto('/?view=library');
    await page.getByRole('button', { name: 'Edit Item 17' }).click();
    await length(page, mode === 'duplicate' ? 23 : 24);
    await page.locator('.save-disclosure summary').click();
    if (mode === 'deleted') await page.evaluate(() => localStorage.setItem('delli.v3.library', '[]'));
    await page.getByRole('button', { name: 'Update saved crosshair' }).click();
    await expect(page.locator('.toast')).toContainText(
      mode === 'duplicate' ? 'already saved as Item 23' : 'removed',
    );
    expect(
      await page.evaluate(() =>
        JSON.parse(localStorage['delli.v3.library']).map(
          (item: { settings: { cl_crosshair_length: number } }) => item.settings.cl_crosshair_length,
        ),
      ),
    ).toEqual(mode === 'duplicate' ? [17, 23] : []);
  });
test('failed draft writes provide a persistent download action', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'delli.v3.draft') throw Error('Quota');
      original.call(this, key, value);
    };
  });
  await page.goto('/');
  await length(page, 23);
  await expect(page.locator('.draft-state').getByRole('button', { name: 'Download config' })).toBeVisible();
});
test('a local history change does not refresh the account library', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/session')
      return route.fulfill({ json: { user: { steamId: '76561198000000001' }, csrfToken: 'csrf' } });
    if (path === '/api/library') {
      calls++;
      return route.fulfill({ json: { revision: 1, entries: [] } });
    }
    return route.fulfill({
      json: {
        preferences: { gameView: { enabled: true, width: 1280, height: 960, stretched: true } },
        revision: 1,
      },
    });
  });
  await page.goto('/?view=pros');
  await page.getByLabel('Search pro players').fill('donk');
  await page.getByRole('button', { name: 'Preview donk', exact: true }).click();
  await expect.poll(() => calls).toBe(1);
  await page.getByRole('region', { name: 'Selected pro crosshair' }).getByText('Edit crosshair').click();
  await expect(page.getByLabel('Length', { exact: true })).toBeVisible();
  await page.waitForTimeout(300);
  expect(calls).toBe(1);
});

test('slider edits coalesce and pagehide flushes the latest value', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'delli.v3.draft')
        original.call(sessionStorage, 'draftWrites', String(Number(sessionStorage.draftWrites ?? 0) + 1));
      original.call(this, key, value);
    };
  });
  await page.goto('/');
  const slider = page.getByLabel('Length slider', { exact: true });
  await slider.focus();
  await slider.evaluate((element) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    for (let i = 11; i <= 20; i++) {
      set.call(element, String(i));
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('20');
  const result = await page.evaluate(() => {
    window.dispatchEvent(new Event('pagehide'));
    return {
      writes: Number(sessionStorage.draftWrites),
      length: JSON.parse(localStorage['delli.v3.draft']).cl_crosshair_length,
    };
  });
  expect(result).toEqual({ writes: 1, length: 20 });
});
test('switching views after editing a link keeps the new draft on return', async ({ page }) => {
  await page.goto('/?code=' + encode(linked));
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.goBack();
  await length(page, 21);
  await page.goForward();
  await page.reload();
  await page.getByRole('button', { name: 'Crosshair / Scopes', exact: true }).click();
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('21');
});
