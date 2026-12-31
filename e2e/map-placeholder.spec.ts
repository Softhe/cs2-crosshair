import { test, expect, type Page } from '@playwright/test';
import sharp from 'sharp';

test.beforeEach(async ({ page }) => {
  await page.route('**/entrance.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/api/session', (route) => route.fulfill({ json: { user: null, available: false } }));
});

const width = 48,
  height = 27;
/** The preview as the visitor sees it, reduced until the blurred and the sharp map look alike. */
async function picture(page: Page) {
  const shot = await page.locator('.map-preview').screenshot({ animations: 'disabled' });
  return sharp(shot).resize(width, height, { fit: 'fill' }).removeAlpha().raw().toBuffer();
}
/** Mean difference per channel, with the second picture moved by whole reduced pixels. */
function difference(a: Buffer, b: Buffer, dx = 0, dy = 0) {
  let sum = 0,
    count = 0;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++)
      for (let c = 0; c < 3; c++, count++)
        sum += Math.abs(a[(y * width + x) * 3 + c]! - b[((y + dy) * width + x + dx) * 3 + c]!);
  return sum / count;
}
/** The same view of the same map: alike, and more alike in place than moved in any direction. */
function expectAligned(blurred: Buffer, sharpMap: Buffer) {
  const inPlace = difference(blurred, sharpMap);
  expect(inPlace).toBeLessThan(12);
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const)
    expect(difference(blurred, sharpMap, dx, dy)).toBeGreaterThan(inPlace);
}

test('a blurred map fills the preview until the real one arrives, without moving', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/maps/**/nuke.webp', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/');
  await page.waitForLoadState('load');
  const crosshair = () =>
    page.locator('.map-preview > canvas').evaluate((canvas) => (canvas as HTMLCanvasElement).toDataURL());
  const expand = page.getByRole('button', { name: 'Expand preview' });
  if (await expand.isVisible()) await expand.click();
  const requested = page.waitForRequest('**/maps/**/nuke.webp');
  await page.getByRole('button', { name: 'Next map' }).click();
  await requested;
  const inline = await picture(page),
    drawn = await crosshair();
  await page.getByRole('button', { name: 'Fullscreen game-size preview' }).click();
  await expect(page.getByRole('button', { name: 'Exit fullscreen preview' })).toBeVisible();
  const fullscreen = await picture(page);

  // Fullscreen needs more pixels than the small copy has, so the full file is the last to arrive.
  const arrived = page.waitForResponse('**/maps/nuke.webp');
  release();
  await (await arrived).finished();
  // The blurred copy is never pixel-identical to the real map, so a change means the real one is on screen.
  await expect.poll(async () => difference(fullscreen, await picture(page))).toBeGreaterThan(0.5);
  expectAligned(fullscreen, await picture(page));
  await page.getByRole('button', { name: 'Exit fullscreen preview' }).click();
  await expect(page.getByRole('button', { name: 'Exit fullscreen preview' })).toBeHidden();
  expectAligned(inline, await picture(page));
  expect(await crosshair()).toBe(drawn);
});

test('the blurred map stays when the real one cannot be downloaded', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('load');
  // The real map, for comparison, then the same view with every map download cut off.
  await expect
    .poll(() =>
      page.evaluate(() => performance.getEntriesByName(location.origin + '/maps/1440/dust2.webp').length),
    )
    .toBe(1);
  const real = await picture(page);
  await page.route('**/maps/**', (route) => route.abort('connectionreset'));
  const failed = page.waitForEvent('requestfailed', (request) => request.url().includes('/maps/'));
  await page.reload();
  await failed;
  expectAligned(await picture(page), real);
});
