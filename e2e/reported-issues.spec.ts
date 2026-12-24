import { test, expect } from '@playwright/test';
import { defaults } from '../src/model';
import { encode } from '../src/codec';
import { closeTransfer, openTransfer } from './transfer-helper';
test.beforeEach(async ({ page }) => {
  await page.route('**/api/session', (r) => r.fulfill({ json: { user: null } }));
  await page.route('**/entrance.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
});
test('import accepts copied links and preserves complete settings', async ({ page }) => {
  await page.goto('/');
  const settings = {
    ...defaults,
    cl_crosshairstyle: 4,
    cl_crosshair_length: 17,
    cl_crosshair_friendly_warning: 1,
  };
  const url = new URL('https://delli.cc/');
  url.searchParams.set('code', encode(settings));
  url.searchParams.set('settings', JSON.stringify(settings));
  await openTransfer(page);
  await page.getByLabel('Crosshair code or config').fill(url.toString());
  await page.getByRole('button', { name: 'Import crosshair', exact: true }).click();
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('17');
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem('delli.v3.draft')!).cl_crosshair_friendly_warning),
    )
    .toBe(1);
  url.searchParams.set('settings', JSON.stringify({ ...settings, cl_crosshair_length: 18 }));
  await openTransfer(page);
  await page.getByLabel('Crosshair code or config').fill(url.toString());
  await page.getByRole('button', { name: 'Import crosshair', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('conflicting');
  await expect(page.getByLabel('Length', { exact: true })).toHaveValue('17');
});
test('immediate writes, mobile toast clearance, and cropped T detail remain correct', async ({ page }) => {
  const settings = {
    ...defaults,
    cl_crosshairstyle: 4,
    cl_crosshair_t: 1,
    cl_crosshair_length: 50,
    cl_crosshair_gap: 4,
    cl_crosshair_thickness: 2,
    cl_crosshair_drawoutline: 1,
  };
  await page.goto('/?settings=' + encodeURIComponent(JSON.stringify(settings)));
  if (await page.getByRole('button', { name: 'Expand preview', exact: true }).isVisible())
    await page.getByRole('button', { name: 'Expand preview', exact: true }).click();
  await expect(page.locator('.detail-preview canvas')).toHaveAttribute('data-clipped', 'true');
  await expect(page.locator('.detail-preview > span')).toContainText('cropped');
  await expect(page.locator('.detail-preview canvas')).toHaveAttribute('data-magnification', '4');
  await page.getByLabel('Length', { exact: true }).fill('49');
  await page.getByLabel('Length', { exact: true }).press('Enter');
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('delli.v3.draft')!).cl_crosshair_length),
  ).toBe(49);
  await openTransfer(page);
  await page.getByText('Advanced export', { exact: true }).click();
  await page.getByLabel('ALIAS NAME', { exact: false }).fill('quick_save');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('delli.v3.alias')!))).toBe('quick_save');
  await closeTransfer(page);
  if (await page.locator('.mobile-actions').isVisible()) {
    await page.getByRole('button', { name: 'Reset crosshair', exact: true }).click();
    const toast = await page.locator('.toast').boundingBox(),
      bar = await page.locator('.mobile-actions').boundingBox();
    expect(toast!.y + toast!.height).toBeLessThanOrEqual(bar!.y);
  }
});
