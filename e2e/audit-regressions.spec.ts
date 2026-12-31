import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { defaults } from '../src/model';
import { encode } from '../src/codec';

// Regressions found by the 2026-12-23 audit (docs/analysis/AUDIT-2026-12-23.md).
const signedIn = { user: { steamId: '76561198000000001' }, csrfToken: 'csrf' };
const gameView = { enabled: true, width: 1280, height: 1024, stretched: true };
const withLength = (n: number) => ({ ...defaults, cl_crosshair_length: n });
const favorite = (n: number, extra: object = {}) => ({
  id: 'i' + n,
  name: 'Item ' + n,
  favorite: true,
  date: '',
  alias: '',
  settings: withLength(n),
  ...extra,
});

test.beforeEach(async ({ page }) => {
  await page.route('**/entrance.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/api/**', (r) => r.fulfill({ json: { user: null } }));
});
const seed = (page: Page, values: Record<string, unknown>) =>
  page.addInitScript((values) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    for (const [key, value] of Object.entries(values))
      localStorage.setItem('delli.v3.' + key, JSON.stringify(value));
  }, values);
const lengthField = (page: Page) => page.getByLabel('Length', { exact: true });
async function setLength(page: Page, n: number) {
  await lengthField(page).fill(String(n));
  await lengthField(page).press('Enter');
}
const undoButton = (page: Page) => page.getByRole('button', { name: 'Undo changes', exact: true });
const draftLength = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage['delli.v3.draft']).cl_crosshair_length);

test('leaving a number field or picking the current choice is not an edit', async ({ page }) => {
  await seed(page, { draft: withLength(27) });
  await page.goto('/?code=' + encode(withLength(17)));
  await lengthField(page).focus();
  await lengthField(page).blur();
  await page
    .getByRole('radiogroup', { name: 'Outline', exact: true })
    .getByRole('radio', { checked: true })
    .click();
  await expect(undoButton(page)).toBeDisabled();
  expect(await draftLength(page)).toBe(27);
});

test('leaving an unchanged field keeps redo', async ({ page }) => {
  await page.goto('/');
  await setLength(page, 17);
  await undoButton(page).click();
  await lengthField(page).focus();
  await lengthField(page).blur();
  await expect(page.getByRole('button', { name: 'Redo changes', exact: true })).toBeEnabled();
});

test('leaving a field right after undo does not bring the undone value back', async ({ page }) => {
  await page.goto('/');
  const before = await lengthField(page).inputValue();
  await setLength(page, 17);
  await expect(undoButton(page)).toBeEnabled();
  // All in one task, so the field is left before any work React delays until after painting.
  await undoButton(page).evaluate((undo) => {
    const field = document.querySelector<HTMLInputElement>('#cl_crosshair_length')!;
    (undo as HTMLElement).click();
    return Promise.resolve().then(() => {
      field.focus();
      field.blur();
    });
  });
  await expect(page.getByRole('button', { name: 'Redo changes', exact: true })).toBeEnabled();
  await expect(lengthField(page)).toHaveValue(before);
});

test('each use of the color picker is one undo step, whatever its pauses', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: 'Edit Color and Transparency', exact: true }).click();
  const picker = page.getByLabel('Crosshair color', { exact: true });
  const before = await picker.inputValue();
  // The native picker sends input while dragging and change once when it closes.
  const drag = (color: string) =>
    picker.evaluate((element, color) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, color);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    }, color);
  const close = () => picker.dispatchEvent('change');
  await drag('#101010');
  await page.clock.runFor(5000);
  await drag('#202020');
  await close();
  await drag('#303030');
  await drag('#404040');
  await close();
  await expect(picker).toHaveValue('#404040');
  await undoButton(page).click();
  await expect(picker).toHaveValue('#202020');
  await undoButton(page).click();
  await expect(picker).toHaveValue(before);
});

test('undoing an edit on a shared link keeps the previous draft restorable', async ({ page }) => {
  await seed(page, { draft: withLength(27) });
  await page.goto('/?code=' + encode(withLength(17)));
  await setLength(page, 23);
  await undoButton(page).click();
  await expect(lengthField(page)).toHaveValue('17');
  await page.getByRole('button', { name: 'Restore previous draft' }).click();
  await expect(lengthField(page)).toHaveValue('27');
});

test('resetting after opening a shared link keeps the previous draft restorable', async ({ page }) => {
  await seed(page, { draft: withLength(27) });
  await page.goto('/?code=' + encode(withLength(17)));
  await page.getByRole('button', { name: 'Reset crosshair', exact: true }).click();
  await page.getByRole('button', { name: 'Restore previous draft' }).click();
  await expect(lengthField(page)).toHaveValue('27');
  await expect(page.getByRole('button', { name: 'Restore previous draft' })).toHaveCount(0);
});

test('a shared link on a first visit offers no draft to restore', async ({ page }) => {
  await page.goto('/?code=' + encode(withLength(17)));
  await expect(lengthField(page)).toHaveValue('17');
  await expect(page.getByRole('button', { name: 'Restore previous draft' })).toHaveCount(0);
});

test('one unreadable library entry does not discard the others', async ({ page }) => {
  await seed(page, {
    library: [favorite(1), favorite(2, { settings: { quit: 1 } }), favorite(3, { alias: 'sv_old' })],
  });
  await page.goto('/?view=library');
  await expect(page.getByRole('button', { name: 'Library', exact: true })).toContainText('2');
  await page.getByRole('button', { name: 'Remove Item 1', exact: true }).click();
  const stored = await page.evaluate(() => ({
    library: JSON.parse(localStorage['delli.v3.library']).map((item: { name: string }) => item.name),
    kept: JSON.parse(localStorage['delli.v3.library-unreadable'] ?? '[]').length,
  }));
  expect(stored).toEqual({ library: ['Item 3'], kept: 3 });
});

test('a pro list that cannot be downloaded leaves the studio usable', async ({ page }) => {
  await page.route('**/assets/ProsView-*.js', (r) => r.abort());
  await page.goto('/');
  await page.getByRole('button', { name: 'Pro crosshairs', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('could not be loaded');
  await page.getByRole('button', { name: 'Crosshair / Scopes', exact: true }).click();
  await expect(lengthField(page)).toBeVisible();
  await page.getByRole('button', { name: 'Pro crosshairs', exact: true }).click();
  // Opening the tab again fetches again; let that fail too before the connection returns.
  await expect(page.getByRole('alert')).toContainText('could not be loaded');
  await page.unroute('**/assets/ProsView-*.js');
  await page.getByRole('button', { name: 'Reload page', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pro crosshairs', level: 1 })).toBeVisible();
});

test('editing from the library starts at the top of the editor', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await seed(page, { library: Array.from({ length: 12 }, (_, i) => favorite(i + 1)) });
  await page.goto('/?view=library');
  await page.getByRole('button', { name: 'Edit Item 12', exact: true }).click();
  await expect(lengthField(page)).toHaveValue('12');
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('a repeated notification stays up for its full time', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  const reset = page.getByRole('button', { name: 'Reset crosshair', exact: true });
  await reset.click();
  await page.clock.runFor(5000);
  await reset.click();
  await page.clock.runFor(4000);
  await expect(page.locator('.toast')).toContainText('reset');
  await page.clock.runFor(4000);
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('signing out after the session already ended signs out here', async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/session') return route.fulfill({ json: signedIn });
    if (path === '/api/library') return route.fulfill({ json: { revision: 0, entries: [] } });
    if (path === '/api/auth/logout') return route.fulfill({ status: 401, json: {} });
    return route.fulfill({ json: { preferences: { gameView }, revision: 1 } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Steam account', exact: true }).click();
  await page.getByRole('button', { name: 'Sign out of Steam', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Sign in with Steam', exact: true })).toBeVisible();
});

test('saving an unchanged favorite does not claim to be syncing', async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/session') return route.fulfill({ json: signedIn });
    if (path === '/api/library')
      return route.fulfill({
        json: { revision: 1, entries: [{ id: 'i1', name: 'Item 1', settings: withLength(1) }] },
      });
    return route.fulfill({ json: { preferences: { gameView }, revision: 1 } });
  });
  await page.goto('/?view=library');
  await page.getByRole('button', { name: 'Edit Item 1', exact: true }).click();
  await page.locator('.save-disclosure summary').click();
  await page.getByRole('button', { name: 'Update saved crosshair' }).click();
  await expect(page.locator('.toast')).toContainText('Saved crosshair updated.');
  await expect(page.locator('.toast')).not.toContainText('Syncing');
});

test('preview preferences sync in browsers without AbortSignal.any', async ({ page }) => {
  await page.addInitScript(() => {
    delete (AbortSignal as { any?: unknown }).any;
  });
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/session') return route.fulfill({ json: signedIn });
    if (path === '/api/library') return route.fulfill({ json: { revision: 0, entries: [] } });
    return route.fulfill({ json: { preferences: { gameView }, revision: 1 } });
  });
  await page.goto('/');
  await page.getByLabel('Preview options', { exact: true }).click();
  await expect(page.getByText('Synced to your Steam account.')).toBeVisible();
});

test('a lower-case shared path skips the intro like the upper-case one', async ({ page }) => {
  await page.unroute('**/entrance.js*');
  await page.goto('/cs' + encode(withLength(17)).slice(2));
  await expect(lengthField(page)).toHaveValue('17');
  expect(await page.evaluate(() => localStorage.getItem('delli.v3.intro-seen'))).toBeNull();
});

test('the draft under an edited shared link survives a reload until restored or discarded', async ({
  page,
}) => {
  await seed(page, { draft: withLength(27) });
  const restore = page.getByRole('button', { name: 'Restore previous draft' });
  await page.goto('/?code=' + encode(withLength(17)));
  await setLength(page, 23);
  await page.reload();
  await expect(lengthField(page)).toHaveValue('23');
  // A second link covers the newer draft too; both come back, newest first.
  await page.goto('/?code=' + encode(withLength(18)));
  await setLength(page, 19);
  await page.goto('/');
  await restore.click();
  await expect(lengthField(page)).toHaveValue('23');
  await restore.click();
  await expect(lengthField(page)).toHaveValue('27');
  await expect(restore).toHaveCount(0);
  await page.reload();
  await expect(lengthField(page)).toHaveValue('27');
  await expect(restore).toHaveCount(0);

  await page.goto('/?code=' + encode(withLength(17)));
  await setLength(page, 23);
  await page.getByRole('button', { name: 'Discard previous draft' }).click();
  await page.reload();
  await expect(lengthField(page)).toHaveValue('23');
  await expect(restore).toHaveCount(0);
});

test('a draft that cannot be copied is not overwritten until it is discarded', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'delli.v3.previous-drafts' && !sessionStorage.getItem('room')) throw Error('Quota');
      original.call(this, key, value);
    };
  });
  await seed(page, { draft: withLength(27) });
  const link = '/?code=' + encode(withLength(17));
  const warning = page.getByRole('alert').filter({ hasText: 'no room to copy your previous draft' });
  const downloadButton = page.getByRole('button', { name: 'Download previous draft' });
  await page.goto(link);
  await setLength(page, 23);
  await expect(warning).toBeVisible();
  expect(await draftLength(page)).toBe(27);
  await page.reload();
  await expect(lengthField(page)).toHaveValue('27');

  // Discarding is the consent to save over it, and needs no further edit.
  await page.goto(link);
  await setLength(page, 23);
  const saved = page.waitForEvent('download');
  await downloadButton.click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe('previous-crosshair.cfg');
  expect(await readFile(await file.path(), 'utf8')).toMatch(/cl_crosshair_length "?27/);
  expect(await draftLength(page)).toBe(27);
  await page.getByRole('button', { name: 'Discard previous draft' }).click();
  await expect(warning).toHaveCount(0);
  await expect.poll(() => draftLength(page)).toBe(23);

  // Once there is room again, the next edit copies the draft and saving resumes.
  await page.goto(link);
  await setLength(page, 24);
  await expect(warning).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem('room', '1'));
  await setLength(page, 25);
  await expect(warning).toHaveCount(0);
  await page.reload();
  await expect(lengthField(page)).toHaveValue('25');
  await page.getByRole('button', { name: 'Restore previous draft' }).click();
  await expect(lengthField(page)).toHaveValue('23');
});

test('repaired entries can be renamed and removed, and stay so after a reload', async ({ page }) => {
  await seed(page, { library: [favorite(1), favorite(2, { id: 'i1' }), null] });
  await page.goto('/?view=library');
  await page.getByRole('button', { name: 'Rename Item 1', exact: true }).click();
  await page.getByLabel('Rename crosshair').fill('Renamed');
  await page.getByLabel('Rename crosshair').press('Enter');
  await page.getByRole('button', { name: 'Remove Item 2', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Edit Renamed', exact: true })).toBeVisible();
  await expect(page.locator('.collection-list .library-item')).toHaveCount(1);
  // The original stays until it has been downloaded and deleted.
  const original = page.getByRole('region', { name: 'Original saved on this device' });
  const remove = original.getByRole('button', { name: 'Delete original' });
  await expect(remove).toBeDisabled();
  const download = page.waitForEvent('download');
  await original.getByRole('button', { name: 'Download original' }).click();
  expect((await download).suggestedFilename()).toBe('delli-library-original.json');
  await remove.click();
  await expect(original).toHaveCount(0);
});

test('an unreadable library with no room for a copy is not replaced without consent', async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.includes('unreadable')) throw Error('Quota');
      original.call(this, key, value);
    };
  });
  await seed(page, { library: [favorite(1), null] });
  await page.goto('/?view=library');
  await expect(page.getByRole('alert')).toContainText('could not be read');
  const stored = () => page.evaluate(() => JSON.parse(localStorage['delli.v3.library']).length);
  await page.getByRole('button', { name: 'Remove Item 1', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit Item 1', exact: true })).toBeVisible();
  expect(await stored()).toBe(2);
  const panel = page.getByRole('region', { name: 'Unreadable saved crosshairs' });
  const proceed = panel.getByRole('button', { name: 'Continue with readable crosshairs' });
  await expect(proceed).toBeDisabled();
  await panel.getByRole('button', { name: 'Download original' }).click();
  await proceed.click();
  await expect(panel).toHaveCount(0);
  expect(await stored()).toBe(1);
  await page.getByRole('button', { name: 'Remove Item 1', exact: true }).click();
  expect(await stored()).toBe(0);
});

for (const recover of [true, false])
  test(`unreadable unsynced changes pause sync until the user chooses, recover=${recover}`, async ({
    page,
  }) => {
    const cloud = (n: number) => ({ id: 'i' + n, name: 'Item ' + n, settings: withLength(n) });
    let server = { revision: 5, entries: [cloud(1), cloud(2)] };
    let puts = 0;
    await page.route('**/api/**', (route) => {
      const request = route.request(),
        path = new URL(request.url()).pathname;
      if (path === '/api/session') return route.fulfill({ json: signedIn });
      if (path === '/api/library') {
        if (request.method() === 'PUT') {
          puts++;
          server = { revision: server.revision + 1, entries: request.postDataJSON().entries };
        }
        return route.fulfill({ json: server });
      }
      return route.fulfill({ json: { preferences: { gameView }, revision: 1 } });
    });
    await seed(page, {
      'steam-library.76561198000000001': {
        base: { revision: 4, entries: [cloud(1), cloud(2)] },
        entries: [cloud(1), cloud(3), { id: 'bad' }],
        history: [],
      },
    });
    await page.goto('/?view=library');
    const panel = page.getByRole('region', { name: 'Unreadable unsynced changes' });
    await expect(panel).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(300);
    expect(puts).toBe(0);
    await panel
      .getByRole('button', { name: recover ? 'Add 1 readable change' : 'Use my Steam library only' })
      .click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByLabel('Library sync status')).toHaveText('Synced');
    await expect(page.locator('.collection-list .library-item')).toHaveCount(recover ? 3 : 2);
    expect(server.entries.map((e) => e.name).sort()).toEqual(
      recover ? ['Item 1', 'Item 2', 'Item 3'] : ['Item 1', 'Item 2'],
    );
    await expect(page.getByRole('region', { name: 'Original waiting to sync' })).toBeVisible();
  });

test('a draft with an old oversized height keeps its other settings', async ({ page }) => {
  await seed(page, { draft: { ...withLength(27), cl_crosshair_screen_height: 24000 } });
  await page.goto('/');
  await expect(lengthField(page)).toHaveValue('27');
});

test('library search ignores surrounding spaces', async ({ page }) => {
  await seed(page, { library: [favorite(1), favorite(2)] });
  await page.goto('/?view=library');
  await page.getByLabel('Search crosshairs').fill('  item 2 ');
  await expect(page.locator('.collection-list .library-item')).toHaveCount(1);
});

test('the preview follows the latest of several visibility changes', async ({ page }) => {
  await page.addInitScript(() => {
    const Original = IntersectionObserver;
    window.IntersectionObserver = class extends Original {
      constructor(callback: IntersectionObserverCallback) {
        super((entries, observer) => {
          const stale = { isIntersecting: false } as IntersectionObserverEntry;
          callback([stale, ...entries], observer);
        });
      }
    };
  });
  await seed(page, { draft: { ...defaults, cl_crosshairstyle: 0 } });
  await page.goto('/');
  await page.getByLabel('Preview options', { exact: true }).click();
  await page.getByRole('button', { name: 'Start dynamic preview' }).click();
  const frame = async () =>
    Number(await page.locator('.map-preview > canvas').first().getAttribute('data-frame'));
  await page.waitForTimeout(300);
  const before = await frame();
  await expect.poll(frame).toBeGreaterThan(before + 5);
});

test('a pro list that fails while drawing is not blamed on the connection', async ({ page }) => {
  await page.route('**/assets/ProsView-*.js', (r) =>
    r.fulfill({
      contentType: 'text/javascript',
      body: 'export default function Broken() { throw Error("Broken view"); }',
    }),
  );
  await page.goto('/?view=pros');
  await expect(page.getByRole('alert')).toContainText('error in the page');
});

test('saving a favorite beside existing ones uploads once and settles', async ({ page }) => {
  let server = {
    revision: 5,
    entries: [1, 2].map((n) => ({ id: 'i' + n, name: 'Item ' + n, settings: withLength(n) })),
  };
  const puts: string[][] = [];
  await page.route('**/api/**', (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === '/api/session') return route.fulfill({ json: signedIn });
    if (path === '/api/library') {
      if (request.method() === 'PUT') {
        server = { revision: server.revision + 1, entries: request.postDataJSON().entries };
        puts.push(server.entries.map((e) => e.name));
      }
      return route.fulfill({ json: server });
    }
    return route.fulfill({ json: { preferences: { gameView }, revision: 1 } });
  });
  await page.goto('/?view=library');
  await expect(page.getByLabel('Library sync status')).toHaveText('Synced');
  await page.getByRole('button', { name: 'Crosshair / Scopes', exact: true }).click();
  await setLength(page, 33);
  await page.locator('.save-disclosure summary').click();
  await page.getByRole('button', { name: 'Save to favorites' }).click();
  await expect(page.locator('.toast')).toContainText('saved and synced to Steam');
  expect(puts).toEqual([['My crosshair', 'Item 1', 'Item 2']]);
});
