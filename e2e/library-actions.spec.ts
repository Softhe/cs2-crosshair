import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/entrance.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: null, available: true } }));
  await page.addInitScript(() =>
    localStorage.setItem(
      'delli.v3.library',
      JSON.stringify([
        {
          id: 'one',
          name: 'Team green',
          alias: '',
          favorite: true,
          date: '2026-11-01T00:00:00.000Z',
          settings: { cl_crosshairstyle: 4, cl_crosshair_length: 9 },
        },
      ]),
    ),
  );
});

test('signed out, the library offers Steam sign-in that returns to the library', async ({ page }) => {
  await page.goto('/?view=library');
  const sync = page.getByRole('region', { name: 'Steam library sync', exact: true });
  const link = sync.getByRole('link', { name: 'Sign in with Steam to sync your library', exact: true });
  await expect(link).toBeVisible();
  expect(new URL((await link.getAttribute('href'))!, page.url()).searchParams.get('returnTo')).toBe(
    '/?view=library',
  );
});

test('library actions use one name each: Edit opens the editor, Copy code copies', async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/?view=library');
  await expect(page.getByRole('button', { name: 'Load', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Preview Team green', exact: true }).click();
  const selected = page.getByRole('region', { name: 'Selected crosshair', exact: true });
  if (info.project.name === 'mobile')
    await expect(selected.getByRole('heading', { name: 'Team green' })).toBeFocused();
  await expect(selected.getByText('CS2 share code', { exact: true })).toBeVisible();
  await selected.getByRole('button', { name: 'Copy code', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    await selected.getByLabel('Selected crosshair code').inputValue(),
  );
  await page.getByRole('button', { name: 'Edit Team green', exact: true }).click();
  await expect(page.getByRole('main', { name: 'Crosshair editor', exact: true })).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Length', exact: true })).toHaveValue('9');
});

// Runs animation frames by hand, so what each frame draws does not depend on the machine's speed.
test('a full library first draws the rows in view, then the rest, all alike', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'delli.v3.library',
      JSON.stringify(
        Array.from({ length: 50 }, (_, i) => ({
          id: `row-${i}`,
          name: `Row ${i}`,
          alias: '',
          favorite: true,
          date: '2026-11-01T00:00:00.000Z',
          settings: { cl_crosshairstyle: 4, cl_crosshair_length: 9 },
        })),
      ),
    );
    const callbacks = new Map<number, FrameRequestCallback>();
    let id = 0;
    window.requestAnimationFrame = (callback) => (callbacks.set(++id, callback), id);
    window.cancelAnimationFrame = (handle) => void callbacks.delete(handle);
    (window as any).__tick = () => {
      const due = [...callbacks.values()];
      callbacks.clear();
      for (const callback of due) callback(performance.now());
    };
    // Rows in view that are still blank, and all rows drawn so far.
    (window as any).__rows = () => {
      const rows = [...document.querySelectorAll<HTMLCanvasElement>('.library-item canvas')];
      const drawn = rows.filter((row) => row.dataset.scale !== undefined);
      const blank = rows.filter((row) => {
        const { top, bottom } = row.getBoundingClientRect();
        return bottom > 0 && top < innerHeight && !drawn.includes(row);
      });
      return { drawn: drawn.length, blank: blank.length };
    };
  });
  const tick = () =>
    page.evaluate(() => {
      (window as any).__tick();
      return (window as any).__rows() as { drawn: number; blank: number };
    });
  await page.goto('/?view=library');
  await expect(page.locator('.library-item')).toHaveCount(50);

  const first = await tick();
  expect(first.blank).toBe(0);
  // On a phone the list starts below the screen, so this can be none at all.
  expect(first.drawn).toBeLessThan(25);

  // Rows scrolled into view are drawn at once, ahead of the rows still waiting.
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(200);
  const scrolled = await tick();
  expect(scrolled.blank).toBe(0);
  expect(scrolled.drawn).toBeLessThan(50);

  // Rows nobody scrolls to are drawn too, without any further event.
  let last = scrolled;
  for (let i = 0; i < 20 && last.drawn < 50; i++) last = await tick();
  expect(last.drawn).toBe(50);
  const pictures = await page
    .locator('.library-item canvas')
    .evaluateAll((rows) => rows.map((row) => (row as HTMLCanvasElement).toDataURL()));
  expect(new Set(pictures).size).toBe(1);
  expect(pictures[0]!.length).toBeGreaterThan(100);
});
