import { test, expect, type Page } from '@playwright/test';
import { encode } from '../src/codec';
import { defaults } from '../src/model';
import { openTransfer } from './transfer-helper';

// Regressions found by the 2026-12-25 audit (docs/analysis/AUDIT-2026-12-25.md).
const steamId = '76561198000000001';
const withLength = (n: number) => ({ ...defaults, cl_crosshair_length: n });
const saved = (n: number, favorite = true) => ({
  id: 'i' + n,
  name: 'Item ' + n,
  favorite,
  date: '',
  alias: '',
  settings: withLength(n),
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
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
async function setLength(page: Page, n: number) {
  const field = page.getByLabel('Length', { exact: true });
  await field.fill(String(n));
  await field.press('Enter');
}
const lengths = (page: Page) =>
  page.evaluate(() =>
    JSON.parse(localStorage['delli.v3.library']).map(
      (e: { settings: Record<string, number>; favorite: boolean }) => [
        e.settings.cl_crosshair_length,
        e.favorite,
      ],
    ),
  );
async function editItem(page: Page) {
  await button(page, 'Library').click();
  await button(page, 'Edit Item 20').click();
  await expect(page.locator('.saved-state')).toContainText('Item 20');
}

test('reset, undo and conversion release the favorite being edited', async ({ page }) => {
  await seed(page, { library: [saved(20)], draft: withLength(33) });
  await page.goto('/');
  const state = page.locator('.saved-state');
  await editItem(page);
  await button(page, 'Undo changes').click();
  await expect(state).toHaveText('Keep a separate copy');
  await button(page, 'Redo changes').click();
  await setLength(page, 21);
  await expect(state).toHaveText('Editing Item 20');
  // Undoing an edit of the favorite keeps it as the target.
  await button(page, 'Undo changes').click();
  await setLength(page, 22);
  await expect(state).toHaveText('Editing Item 20');

  await button(page, 'Reset crosshair').click();
  await expect(state).toHaveText('Keep a separate copy');
  await page.locator('.save-disclosure > summary').click();
  await expect(button(page, 'Update saved crosshair')).toHaveCount(0);
  await button(page, 'Undo changes').click();
  await expect(state).toHaveText('Editing Item 20');

  await openTransfer(page);
  await page.locator('#import-text').fill('cl_crosshairsize 3; cl_crosshairthickness 1; cl_crosshairstyle 4');
  await page.getByText('Import options', { exact: true }).click();
  await page.getByText('Convert old settings to a new CS code').click();
  await button(page, 'Convert old settings').click();
  await button(page, 'Use converted crosshair').click();
  await expect(state).not.toContainText('Item 20');
  expect((await lengths(page)).filter((e: unknown[]) => e[1])).toEqual([[20, true]]);
});

test('a session check that fails at page load is retried without the user', async ({ page }) => {
  let checks = 0;
  await page.route('**/api/session', (r) =>
    ++checks === 1
      ? r.fulfill({ status: 503, headers: { 'Retry-After': '1' }, json: { error: 'x' } })
      : r.fulfill({ json: { user: { steamId }, csrfToken: 'csrf' } }),
  );
  await page.route('**/api/library', (r) => r.fulfill({ json: { revision: 0, entries: [] } }));
  await page.goto('/');
  await expect(button(page, 'Steam unavailable')).toBeVisible();
  await expect(button(page, 'Steam account')).toBeVisible({ timeout: 10_000 });
});

test('a host without the account service is asked only once', async ({ page }) => {
  let checks = 0;
  await page.route('**/api/session', (r) => {
    checks++;
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto('/');
  await expect(button(page, 'Steam unavailable')).toBeVisible();
  await page.waitForTimeout(6000);
  expect(checks).toBe(1);
});

test('a shared link keeps the draft as another tab left it', async ({ page, context }) => {
  await context.route('**/api/**', (r) => r.fulfill({ json: { user: null } }));
  await page.goto('/');
  await setLength(page, 21);
  const link = await context.newPage();
  await link.goto('/?code=' + encode(withLength(17)));
  await expect(link.getByLabel('Length', { exact: true })).toHaveValue('17');
  await setLength(page, 50);
  await setLength(link, 30);
  await button(link, 'Restore previous draft').click();
  await expect(link.getByLabel('Length', { exact: true })).toHaveValue('50');
});

test('unfavoriting says where the crosshair went and can be undone', async ({ page }) => {
  await seed(page, {
    library: [saved(1), saved(2), saved(3), ...Array.from({ length: 20 }, (_, i) => saved(100 + i, false))],
  });
  await page.goto('/?view=library');
  await button(page, 'Unfavorite Item 2').click();
  await expect(page.locator('.toast')).toContainText('Item 2 moved to Recent imports.');
  expect(await lengths(page)).not.toContainEqual([119, false]);
  await page.locator('.toast').getByRole('button', { name: 'Undo', exact: true }).click();
  const after = await lengths(page);
  expect(after.slice(0, 3)).toEqual([
    [1, true],
    [2, true],
    [3, true],
  ]);
  expect(after).toHaveLength(23);
  expect(after).toContainEqual([119, false]);
});

test('Ctrl+Enter in the import box imports what was typed', async ({ page }) => {
  await page.goto('/');
  await openTransfer(page);
  await page.locator('#import-text').fill('cl_crosshair_length 19');
  await page.locator('#import-text').press('Control+Enter');
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('19');
});

test('a favorite changed on two devices is announced in the library', async ({ page }) => {
  const entry = ({ id, name }: { id: string; name: string }, n: number) => ({
    id,
    name,
    settings: withLength(n),
  });
  let revision = 2,
    entries = [entry(saved(5), 7)];
  await seed(page, {
    ['steam-library.' + steamId]: {
      base: { revision: 1, entries: [entry(saved(5), 5)] },
      entries: [entry(saved(5), 6)],
      history: [],
    },
  });
  await page.route('**/api/session', (r) => r.fulfill({ json: { user: { steamId }, csrfToken: 'csrf' } }));
  await page.route('**/api/library', (r) => {
    if (r.request().method() === 'PUT') {
      entries = r.request().postDataJSON().entries;
      revision++;
    }
    return r.fulfill({ json: { revision, entries } });
  });
  await page.goto('/?view=library');
  const panel = page.getByRole('region', { name: 'Changed on two devices' });
  await expect(panel).toContainText('Item 5');
  await expect(page.locator('.library-item')).toHaveCount(2);
  await panel.getByRole('button', { name: 'Dismiss' }).click();
  await expect(panel).toHaveCount(0);
});

test('an error while drawing the page offers the saved draft instead of a blank page', async ({ page }) => {
  await seed(page, { draft: withLength(27), library: [saved(1)] });
  await page.goto('/');
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('27');
  await page.evaluate(() => {
    window.matchMedia = () => {
      throw Error('broken');
    };
  });
  await button(page, 'Library').click();
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  const download = page.waitForEvent('download');
  await button(page, 'Download saved draft').click();
  expect((await download).suggestedFilename()).toBe('crosshair.cfg');
});
