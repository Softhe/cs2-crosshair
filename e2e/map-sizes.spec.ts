import { test, expect, type Browser, type Page } from '@playwright/test';
import sharp from 'sharp';

const small = (map: string) => `/maps/1440/${map}.webp`,
  full = (map: string) => `/maps/${map}.webp`;

async function prepare(page: Page) {
  await page.route('**/entrance.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: null, available: false } }));
  const requests: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/maps/')) requests.push(pathname);
  });
  return requests;
}
async function open(browser: Browser, width: number, height: number, deviceScaleFactor: number) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor });
  const page = await context.newPage();
  return { context, page, requests: await prepare(page) };
}
const layers = (page: Page, selector = '.map-preview') =>
  page
    .locator(selector)
    .evaluate((element) =>
      [...getComputedStyle(element).backgroundImage.matchAll(/url\("([^"]+)"\)/g)].map(([, source]) =>
        source!.startsWith('data:') ? 'blurred' : new URL(source!).pathname,
      ),
    );
/** How much fine detail the map shows: high for a real map, low for the blurred copy. Avoids all controls. */
async function detail(page: Page, selector = '.map-preview') {
  const image = sharp(await page.locator(selector).screenshot({ animations: 'disabled' }));
  const { width, height } = await image.metadata();
  const area = { left: width >> 3, top: height >> 2, width: width >> 2, height: height >> 2 };
  const { data, info } = await image.extract(area).greyscale().raw().toBuffer({ resolveWithObject: true });
  let sum = 0;
  for (let i = info.channels; i < data.length; i += info.channels)
    sum += Math.abs(data[i]! - data[i - info.channels]!);
  return (sum * info.channels) / data.length;
}
/** Holds back a file until the returned function is called. */
async function hold(page: Page, path: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**' + path, async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

for (const [name, width, height, density, file] of [
  ['a desktop monitor', 1440, 900, 1, small],
  ['a 1440p monitor', 2560, 1440, 1, small],
  ['a phone', 390, 844, 3, small],
  ['a 4K monitor at 200%', 1920, 1080, 2, full],
  ['a tablet', 820, 1180, 2, full],
] as const)
  test(`${name} downloads one map file, large enough for its pixels`, async ({ browser }) => {
    const { context, page, requests } = await open(browser, width, height, density);
    await page.goto('/');
    await page.waitForLoadState('load');
    await expect.poll(() => requests).toEqual([file('dust2')]);
    await page.getByRole('button', { name: 'Next map' }).click();
    await expect.poll(() => requests.slice(1)).toEqual([file('nuke')]);
    await page.waitForTimeout(300);
    expect(requests).toHaveLength(2);
    const drawn = await page
      .locator('.map-preview')
      .evaluate((e) => Math.max(e.clientWidth, (e.clientHeight * 16) / 9) * devicePixelRatio);
    expect(drawn > 1440).toBe(file === full);
    await context.close();
  });

test('fullscreen keeps the small map on screen until the full one arrives, then keeps the full one', async ({
  page,
}) => {
  const requests = await prepare(page);
  await page.goto('/');
  await page.waitForLoadState('load');
  await expect.poll(() => layers(page)).toEqual([small('dust2'), 'blurred']);
  const release = await hold(page, full('dust2'));
  await page.getByRole('button', { name: 'Fullscreen game-size preview' }).click();
  await expect(page.getByRole('button', { name: 'Exit fullscreen preview' })).toBeVisible();
  await expect.poll(() => layers(page)).toEqual([full('dust2'), small('dust2'), 'blurred']);
  const waiting = await detail(page);
  const arrived = page.waitForResponse('**' + full('dust2'));
  release();
  await (await arrived).finished();
  await expect.poll(async () => (await detail(page)) !== waiting).toBe(true);
  expect(waiting).toBeGreaterThan((await detail(page)) * 0.6);

  await page.getByRole('button', { name: 'Exit fullscreen preview' }).click();
  await expect(page.getByRole('button', { name: 'Exit fullscreen preview' })).toBeHidden();
  await page.getByRole('button', { name: 'Next map' }).click();
  await page.getByRole('button', { name: 'Previous map' }).click();
  await expect.poll(async () => (await layers(page))[0]).toBe(full('dust2'));
  expect(requests.filter((path) => path.endsWith('/dust2.webp'))).toEqual([small('dust2'), full('dust2')]);
});

test('expanding, pinch zoom and a sharper monitor fetch the full map', async ({ browser }) => {
  const phone = await open(browser, 390, 844, 3);
  await phone.page.goto('/');
  await expect.poll(() => phone.requests).toEqual([small('dust2')]);
  await phone.page.getByRole('button', { name: 'Expand preview' }).click();
  await expect.poll(() => phone.requests).toEqual([small('dust2'), full('dust2')]);
  await phone.context.close();

  const zoomed = await open(browser, 390, 844, 3);
  await zoomed.page.goto('/');
  await expect.poll(() => zoomed.requests).toEqual([small('dust2')]);
  const touch = await zoomed.context.newCDPSession(zoomed.page);
  await touch.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  await expect.poll(() => zoomed.requests).toEqual([small('dust2'), full('dust2')]);
  await zoomed.context.close();

  const moved = await open(browser, 1440, 900, 1);
  // The headless shell does not announce a density change, so the test delivers the event (as in rendering.spec.ts).
  await moved.page.addInitScript(() => {
    const queries: MediaQueryList[] = [];
    (window as unknown as { resolutionQueries: MediaQueryList[] }).resolutionQueries = queries;
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      const list = original(query);
      if (query.includes('resolution')) queries.push(list);
      return list;
    };
  });
  await moved.page.goto('/');
  await expect.poll(() => moved.requests).toEqual([small('dust2')]);
  const screen = await moved.context.newCDPSession(moved.page);
  await screen.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await expect.poll(() => moved.page.evaluate(() => devicePixelRatio)).toBe(2);
  await moved.page.evaluate(() => {
    for (const list of [...(window as unknown as { resolutionQueries: MediaQueryList[] }).resolutionQueries])
      list.dispatchEvent(new Event('change'));
  });
  await expect.poll(() => moved.requests).toEqual([small('dust2'), full('dust2')]);
  await moved.context.close();
});

test('a tab opened in the background downloads its map', async ({ page }) => {
  const requests = await prepare(page);
  // A hidden tab draws no frames, so its observers stay silent.
  await page.addInitScript(() => {
    Object.defineProperty(document, 'hidden', { get: () => true });
    ResizeObserver.prototype.observe = () => {};
  });
  await page.goto('/');
  await expect.poll(() => requests).toEqual([small('dust2')]);
});

for (const [name, answer] of [
  ['answers 404', { status: 404, body: '' }],
  ['is answered with the page itself', { status: 200, contentType: 'text/html', body: '<!doctype html>' }],
] as const)
  test(`the full map is shown when the small one ${name}`, async ({ page }) => {
    const requests = await prepare(page);
    await page.route('**/maps/1440/*', (route) => route.fulfill(answer));
    await page.goto('/');
    await expect.poll(() => requests).toEqual([small('dust2'), full('dust2')]);
    await expect.poll(() => layers(page)).toEqual([full('dust2'), 'blurred']);
    await expect.poll(() => detail(page)).toBeGreaterThan(3);
    // A later visit to the map tries the small copy again, unless the full one is already here.
    await page.unroute('**/maps/1440/*');
    await page.getByRole('button', { name: 'Next map' }).click();
    await expect.poll(() => requests.at(-1)).toBe(small('nuke'));
  });

test('the Library and Pros panels use the small map, or the full one if it is missing', async ({ page }) => {
  const requests = await prepare(page);
  await page.goto('/?view=pros');
  await expect.poll(() => layers(page, '.collection-map')).toEqual([small('dust2'), 'blurred']);
  await expect.poll(() => requests).toEqual([small('dust2')]);
  await page.route('**/maps/1440/*', (route) => route.fulfill({ status: 404, body: '' }));
  await page.reload();
  await expect.poll(() => requests).toEqual([small('dust2'), small('dust2'), full('dust2')]);
  await expect.poll(() => layers(page, '.collection-map')).toEqual([full('dust2'), 'blurred']);
});
