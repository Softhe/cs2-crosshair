import { openPreviewOptions, playAt } from './preview-options-helper';
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/entrance.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
});
import { defaults } from '../src/model';
for (const dpr of [1, 1.25, 1.5, 2])
  test(`rectangular raster coverage at DPR ${dpr}`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1001, height: 900 },
      deviceScaleFactor: dpr,
    });
    const page = await context.newPage();
    try {
      for (const thickness of [1, 2, 3]) {
        await load(page, {
          cl_crosshairstyle: 6,
          cl_crosshair_thickness: thickness,
          cl_crosshair_drawoutline: 0,
        });
        for (const zoom of [1, 2, 4, 8]) {
          await page.getByRole('button', { name: `${zoom}x preview zoom` }).click();
          await expect
            .poll(async () => Number(await page.locator('.map-preview > canvas').getAttribute('data-scale')))
            .toBeCloseTo(zoom / dpr, 9);
          // One unit is one game pixel whatever the display scaling, and zoom repeats whole pixels.
          const pixels = await stats(page),
            side = thickness * zoom;
          expect(pixels.count).toBe(side * side);
          expect(pixels.max).toBe(255);
        }
      }
    } finally {
      await context.close();
    }
  });
test('starting motion begins at rest regardless of the document timestamp', async ({ page }) => {
  await page.addInitScript(() => {
    const raf = requestAnimationFrame.bind(window);
    (window as any).__time = 100000;
    window.requestAnimationFrame = (callback) => raf(() => callback((window as any).__time));
  });
  await load(page, {});
  const rest = (await stats(page)).span;
  await openPreviewOptions(page);
  await page.getByRole('button', { name: 'Start Dynamic Preview' }).click();
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
  // Motion is fitted to its capped peak, so the first frame is at rest and no wider than before.
  expect((await stats(page)).span).toBeLessThanOrEqual(rest);
  // Width of the drawn crosshair: small at rest, wider at the animation's capped peak, and never clipped.
  const canvas = page.locator('.map-preview > canvas');
  const extent = () =>
    canvas.evaluate((element) => {
      const c = element as HTMLCanvasElement,
        d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let left = c.width,
        right = -1;
      for (let y = 0; y < c.height; y++)
        for (let x = 0; x < c.width; x++)
          if (d[(y * c.width + x) * 4 + 3]) {
            left = Math.min(left, x);
            right = Math.max(right, x);
          }
      return right - left + 1;
    });
  const restExtent = await extent();
  await expect(canvas).toHaveAttribute('data-clipped', 'false');
  await page.evaluate(() => {
    (window as any).__time += 550 * Math.PI;
  });
  await expect.poll(extent).toBeGreaterThanOrEqual(restExtent + 60);
  await expect(canvas).toHaveAttribute('data-clipped', 'false');
  await page.getByRole('button', { name: 'Stop Dynamic Preview' }).click();
  await expect.poll(extent).toBe(restExtent);
});
test('playing at another resolution scales by the reference height without changing exports', async ({
  page,
}) => {
  await playAt(page, 2560, 1440);
  for (const reference of [1080, 2160]) {
    await load(page, {
      cl_crosshairstyle: 6,
      cl_crosshair_thickness: 3,
      cl_crosshair_drawoutline: 0,
      cl_crosshair_screen_height: reference,
    });
    const code = await page
      .getByLabel('Crosshair code or config')
      .getAttribute('data-current-code')
      .then((value) => value!);
    await expect
      .poll(async () => Number(await page.locator('.map-preview > canvas').getAttribute('data-scale')))
      .toBe(1440 / reference);
    expect((await stats(page)).count).toBe(reference === 1080 ? 16 : 4);
    await expect(page.getByLabel('Crosshair code or config')).toHaveAttribute('data-current-code', code);
  }
});
async function load(page: import('@playwright/test').Page, settings: Record<string, number>) {
  await page.goto('/?settings=' + encodeURIComponent(JSON.stringify({ ...defaults, ...settings })));
  if (await page.getByRole('button', { name: 'Expand preview', exact: true }).isVisible())
    await page.getByRole('button', { name: 'Expand preview', exact: true }).click();
  await expect(page.locator('.map-preview > canvas')).toHaveAttribute('data-scale', /./);
}
async function stats(page: import('@playwright/test').Page) {
  return page.locator('.map-preview > canvas').evaluate((element) => {
    const c = element as HTMLCanvasElement,
      data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let count = 0,
      max = 0,
      left = c.width,
      right = -1;
    const alphas: number[] = [];
    for (let i = 3; i < data.length; i += 4) {
      const alpha = data[i]!;
      if (alpha) {
        count++;
        max = Math.max(max, alpha);
        alphas.push(alpha);
        const x = (i >> 2) % c.width;
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
    return {
      count,
      max,
      alphas,
      span: right - left + 1,
      width: c.width,
      height: c.height,
      dpr: devicePixelRatio,
      cssWidth: c.clientWidth,
    };
  });
}
test('opaque one-pixel dots are sharp and overlapping arms retain opacity', async ({ page }) => {
  await load(page, { cl_crosshairstyle: 6, cl_crosshair_thickness: 1, cl_crosshair_drawoutline: 0 });
  expect(await stats(page)).toMatchObject({ count: 1, max: 255 });
  for (const gap of [0, -4]) {
    await load(page, {
      cl_crosshairstyle: 4,
      cl_crosshair_thickness: 2,
      cl_crosshair_length: 8,
      cl_crosshair_gap: gap,
      cl_crosshair_drawoutline: 0,
      cl_crosshaircolor_a: 128,
    });
    expect((await stats(page)).max).toBe(128);
  }
});
test('opaque outline preserves transparent foreground interiors', async ({ page }) => {
  await load(page, {
    cl_crosshairstyle: 6,
    cl_crosshair_thickness: 4,
    cl_crosshair_drawoutline: 1,
    cl_crosshaircolor_a: 128,
  });
  const result = await stats(page);
  expect(result.max).toBe(255);
  expect(result.alphas.filter((a) => a === 128)).toHaveLength(16);
});
test('static backing canvas follows DPR without a settings edit', async ({ page, context }) => {
  // Keep every resolution query the app registers, so the test can deliver the change event
  // itself: the headless shell does not fire it, or repaint, for a DPR-only metrics override.
  await page.addInitScript(() => {
    const queries: MediaQueryList[] = [];
    (window as unknown as { resolutionQueries: MediaQueryList[] }).resolutionQueries = queries;
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      const list = original(query);
      if (query.includes('resolution')) queries.push(list);
      return list;
    };
  });
  await load(page, { cl_crosshairstyle: 6 });
  const before = await stats(page);
  expect(before.dpr).toBe(1);
  const cdp = await context.newCDPSession(page);
  // Same size, new DPR: the canvas does not resize, so the repaint must come from the scaling change.
  const { width, height } = page.viewportSize()!;
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(2);
  // Snapshot first: each listener registers a fresh query for the new DPR.
  await page.evaluate(() => {
    for (const list of [...(window as unknown as { resolutionQueries: MediaQueryList[] }).resolutionQueries])
      list.dispatchEvent(new Event('change'));
  });
  await expect
    .poll(async () => {
      const s = await stats(page);
      return s.width === Math.round(s.cssWidth * 2) && s.dpr === 2;
    })
    .toBe(true);
  expect((await stats(page)).cssWidth).toBe(before.cssWidth);
});
test('a spread too wide for the preview is drawn smaller, never cut off', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await load(page, {});
  const code = await page
    .getByLabel('Crosshair code or config')
    .getAttribute('data-current-code')
    .then((value) => value!);
  await expect(page.locator('.fit-note')).toHaveCount(0);
  // With reduced motion the dynamic preview holds the widest spread, which does not fit at 1×.
  await openPreviewOptions(page);
  await page.getByRole('button', { name: 'Start Dynamic Preview' }).click();
  await expect(page.locator('.fit-note')).toContainText('Too large for 1×');
  await expect(page.locator('.map-preview > canvas')).toHaveAttribute('data-clipped', 'false');
  await expect(page.locator('.clipping-warning')).toHaveCount(0);
  await expect(page.getByLabel('Crosshair code or config')).toHaveAttribute('data-current-code', code);
});
test('static dynamic mode stops drawing and reduced motion holds the widest spread', async ({ page }) => {
  await load(page, { cl_crosshairstyle: 4 });
  await page.evaluate(() => {
    const original = CanvasRenderingContext2D.prototype.clearRect;
    (window as any).__clears = 0;
    CanvasRenderingContext2D.prototype.clearRect = function (
      this: CanvasRenderingContext2D,
      ...args: [number, number, number, number]
    ) {
      if (this.canvas.closest('.map-preview')) (window as any).__clears++;
      return original.apply(this, args);
    };
  });
  await openPreviewOptions(page);
  await page.getByRole('button', { name: 'Start Dynamic Preview' }).click();
  const clears = () => page.evaluate(() => (window as any).__clears as number);
  await expect.poll(clears).toBeGreaterThan(0);
  // Prop changes and queued ResizeObserver notifications can each invalidate a
  // static frame. Require bounded settling, then observe a full quiet interval.
  const drawing = await page.evaluate(async () => {
    const clears = () => (window as any).__clears as number;
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const deadline = performance.now() + 2000;
    let last = clears(),
      quietSince = performance.now();
    while (performance.now() - quietSince < 200) {
      if (performance.now() >= deadline) return { settled: false, additionalDraws: 0 };
      await frame();
      if (clears() !== last) {
        last = clears();
        quietSince = performance.now();
      }
    }
    const before = clears(),
      start = performance.now();
    while (performance.now() - start < 500) await frame();
    return { settled: true, additionalDraws: clears() - before };
  });
  expect(drawing, 'Static mode must settle, then draw no frames for 500 ms').toEqual({
    settled: true,
    additionalDraws: 0,
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await load(page, {});
  const rest = (await stats(page)).span;
  await openPreviewOptions(page);
  await page.getByRole('button', { name: 'Start Dynamic Preview' }).click();
  await expect.poll(async () => (await stats(page)).span).toBeGreaterThan(rest);
  await expect(page.locator('.map-preview > canvas')).toHaveAttribute('data-clipped', 'false');
});
// Runs animation frames by hand on a fake clock, so the counts do not depend on the machine's speed.
for (const [name, settings] of [
  ['Dynamic Cross', { cl_crosshairstyle: 0 }],
  ['Dynamic Quadrant', { cl_crosshairstyle: 7 }],
  ['Follow Recoil', { cl_crosshairstyle: 4, cl_crosshair_recoil: 1 }],
] as const)
  test(`motion draws each new picture once and skips repeats: ${name}`, async ({ page }) => {
    await page.addInitScript(() => {
      const callbacks = new Map<number, FrameRequestCallback>();
      let id = 0;
      window.requestAnimationFrame = (callback) => (callbacks.set(++id, callback), id);
      window.cancelAnimationFrame = (handle) => void callbacks.delete(handle);
      (window as any).__tick = (time: number) => {
        const due = [...callbacks.values()];
        callbacks.clear();
        for (const callback of due) callback(time);
        return due.length;
      };
    });
    await page.goto('/?settings=' + encodeURIComponent(JSON.stringify({ ...defaults, ...settings })));
    await openPreviewOptions(page);
    await page.getByRole('button', { name: 'Start Dynamic Preview' }).click();
    await expect(page.getByRole('button', { name: 'Stop Dynamic Preview' })).toBeVisible();
    // From rest to the peak, half of the 3.46 s cycle, at 240 Hz.
    const result = await page.evaluate(async () => {
      const canvas = document.querySelector<HTMLCanvasElement>('.map-preview > canvas')!;
      const tick = (window as any).__tick as (time: number) => number;
      const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
      let now = 1000;
      // Start motion and let the notices and size observers it triggers finish first.
      for (let i = 0; i < 20; i++) {
        tick(now);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      let ticks = 0,
        draws = 0,
        pictures = 0,
        frame = canvas.dataset.frame,
        picture = canvas.toDataURL();
      for (let i = 0; i < 415; i++) {
        ticks += Math.min(1, tick((now += 1000 / 240)));
        await settle();
        const next = canvas.toDataURL();
        if (canvas.dataset.frame !== frame) draws++;
        if (next !== picture) pictures++;
        frame = canvas.dataset.frame;
        picture = next;
      }
      return { ticks, draws, pictures };
    });
    // The loop itself keeps running; only the drawing is skipped.
    expect(result.ticks).toBe(415);
    expect(result.pictures).toBeGreaterThan(10);
    // A few extra draws are allowed for a notice or resize that arrives during motion.
    expect(result.draws).toBeGreaterThanOrEqual(result.pictures);
    expect(result.draws).toBeLessThanOrEqual(result.pictures + 8);
  });
test('a color change during motion is drawn on the next frame', async ({ page }) => {
  await page.addInitScript(() => {
    // Freeze the animation clock: from the second frame on, the geometry never changes.
    const raf = requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => raf(() => callback(100000));
  });
  await load(page, { cl_crosshairstyle: 0, cl_crosshaircolor_a: 255, cl_crosshair_drawoutline: 0 });
  await openPreviewOptions(page);
  await page.getByRole('button', { name: 'Start Dynamic Preview' }).click();
  await expect.poll(async () => (await stats(page)).max).toBe(255);
  await page.getByRole('button', { name: 'Edit Color and Transparency' }).click();
  await page.getByRole('slider', { name: 'Crosshair opacity' }).fill('100');
  await expect.poll(async () => (await stats(page)).max).toBe(100);
});
test('canvas context failure provides an export-safe fallback', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: any[]) {
      if (args[0] === '2d') return null;
      return (original as any).apply(this, args);
    } as any;
  });
  await page.goto('/');
  if (await page.getByRole('button', { name: 'Expand preview', exact: true }).isVisible())
    await page.getByRole('button', { name: 'Expand preview', exact: true }).click();
  await expect(
    page.getByText('Canvas rendering is unavailable. Settings can still be exported.').first(),
  ).toBeVisible();
  await expect(page.getByLabel('Crosshair code or config')).toHaveAttribute('data-current-code', /^CS/);
});

test('small scope dots remain visible independently of hip-fire thickness', async ({ page }) => {
  for (const thickness of [1, 2]) {
    await load(page, { cl_crosshair_thickness: thickness, cl_ironsight_dot_scale: 0.1 });
    await openPreviewOptions(page);
    await page.getByLabel('Preview mode').selectOption('scope');
    await expect(page.locator('.map-label small')).toHaveText('Scope dot preview');
    // A disc of radius .15 covers about 7% of its center pixel.
    await expect.poll(() => stats(page)).toMatchObject({ count: 1, max: 18 });
  }
});

test('an invisible crosshair explains which setting hides it', async ({ page }) => {
  await load(page, { cl_crosshairstyle: 4, cl_crosshaircolor_a: 0, cl_crosshair_drawoutline: 0 });
  await expect(page.locator('.empty-note')).toContainText('Opacity is 0');
  await load(page, { cl_crosshairstyle: 4, cl_crosshaircolor_a: 0, cl_crosshair_drawoutline: 1 });
  // The outline alone still draws, so nothing needs explaining.
  await expect(page.locator('.empty-note')).toHaveCount(0);
});

test('the motion control explains static styles and is absent for the scope dot', async ({ page }) => {
  await load(page, { cl_crosshairstyle: 4, cl_crosshair_recoil: 0 });
  await openPreviewOptions(page);
  const start = page.getByRole('button', { name: 'Start Dynamic Preview' });
  await expect(start).toHaveAccessibleDescription(/Static Cross stays still in game/);
  await page.getByLabel('Preview mode').selectOption('scope');
  await expect(start).toHaveCount(0);
  await load(page, { cl_crosshairstyle: 2 });
  await openPreviewOptions(page);
  await expect(page.getByRole('button', { name: 'Start Dynamic Preview' })).not.toHaveAccessibleDescription(
    /./,
  );
});

test('an invisible crosshair that is also too large shows both notices', async ({ page }) => {
  await load(page, {
    cl_crosshairstyle: 4,
    cl_crosshair_length: 255,
    cl_crosshair_gap: 30,
    cl_crosshaircolor_a: 0,
    cl_crosshair_drawoutline: 0,
  });
  await page.getByRole('button', { name: '8x preview zoom' }).click();
  await expect(page.locator('.fit-note:not(.empty-note), .clipping-warning')).toHaveCount(1);
  await expect(page.locator('.empty-note')).toContainText('Opacity is 0');
  await page.getByRole('button', { name: 'Fullscreen game-size preview' }).click();
  const notices = page.locator('.map-preview:fullscreen .preview-notices');
  await expect(notices.locator('.empty-note')).toBeInViewport();
  await expect(notices.locator('.fit-note:not(.empty-note), .clipping-warning')).toHaveCount(1);
});

test('an empty crosshair caused by zero thickness names Thickness', async ({ page }) => {
  await load(page, { cl_crosshairstyle: 4, cl_crosshair_thickness: 0, cl_crosshairdot: 1 });
  await expect(page.locator('.empty-note')).toContainText('Thickness is 0');
  await load(page, { cl_crosshairstyle: 4, cl_crosshair_thickness: 1, cl_crosshairdot: 1 });
  await expect(page.locator('.empty-note')).toHaveCount(0);
});
