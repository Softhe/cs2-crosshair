import { test, expect } from '@playwright/test';
import { openTransfer, transferPanel } from './transfer-helper';
const original = 'CSxkMfFVRUG6fRehdb2CvLNuajHopsuAQ5O38aVLPTTPHj';
test.beforeEach(async ({ page }) => {
  await page.route('**/entrance.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/api/session', (r) => r.fulfill({ json: { user: null, available: false } }));
});

test('default editor has one field and all transfer actions in one panel', async ({ page }) => {
  await page.goto('/');
  await openTransfer(page);
  const panel = transferPanel(page);
  await expect(panel).toBeVisible();
  await expect(page.locator('.export-card')).toHaveCount(0);
  await expect(panel.getByRole('textbox')).toHaveCount(1);
  for (const name of ['Import crosshair', 'Copy crosshair code', 'Copy link', 'Download .cfg'])
    await expect(panel.getByRole('button', { name, exact: true })).toBeVisible();
  await page.goto('/?layout=combined');
  await openTransfer(page);
  await expect(panel).toBeVisible();
  await expect(page.locator('.export-card')).toHaveCount(0);
});

test('pending input never changes copied or downloaded settings until applied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await openTransfer(page);
  const panel = transferPanel(page),
    field = panel.getByLabel('Crosshair code or config', { exact: true }),
    applied = await field.inputValue();
  await field.fill('CSinvalid');
  await expect(panel.getByText('Unapplied import', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Copy crosshair code', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(applied);
  await panel.getByRole('button', { name: 'Copy link', exact: true }).click();
  expect(new URL(await page.evaluate(() => navigator.clipboard.readText())).searchParams.get('code')).toBe(
    applied,
  );
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download .cfg', exact: true }).click();
  const stream = await (await download).createReadStream();
  let content = '';
  for await (const chunk of stream!) content += chunk;
  expect(content).toContain(applied);
  await panel.getByRole('button', { name: 'Import crosshair', exact: true }).click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(field).toHaveAttribute('data-current-code', applied);
  await panel.getByRole('button', { name: 'Discard import', exact: true }).click();
  await expect(field).toHaveValue(applied);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await field.fill(original);
  await panel.getByRole('button', { name: 'Import crosshair', exact: true }).click();
  await expect(field).toHaveAttribute('data-current-code', original);
});

test('combined advanced actions and responsive layout remain usable', async ({ page }) => {
  await page.goto('/');
  await openTransfer(page);
  const panel = transferPanel(page);
  await panel.locator('.export-advanced>summary').click();
  await panel.getByRole('textbox', { name: /Alias name/i }).fill('team_green');
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download .cfg', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('crosshair_team_green.cfg');
  await panel.locator('.export-advanced>summary').click();
  await panel.locator('.import-options>summary').click();
  await expect(panel.getByRole('button', { name: 'Paste clipboard', exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Choose file', exact: true })).toBeVisible();
  await panel.locator('.import-options>summary').click();
  for (const width of [320, 390, 820, 1462, 2464]) {
    await page.setViewportSize({ width, height: 1184 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `overflow ${width}`,
    ).toBe(true);
  }
});

test('transfer helper text appears only while an import is pending and clears the actions', async ({
  page,
}) => {
  await page.goto('/');
  await openTransfer(page);
  const panel = transferPanel(page);
  for (const width of [320, 390, 820, 1440, 2560]) {
    await page.setViewportSize({ width, height: 1392 });
    await openTransfer(page);
    // Applied state stays compact: the selection hint is for assistive technology only and the export note sits in Advanced export.
    await expect(panel.locator(':scope > .code-hint')).toHaveCount(0);
    await expect(panel.locator('#code-selection-hint')).toHaveClass('sr-only');
    await panel.getByLabel('Crosshair code or config', { exact: true }).fill('CSinvalid');
    // The draft hint and Discard sit with the import feedback, directly under the box and above the actions.
    await expect(panel.locator('.import-feedback > .code-hint')).toBeVisible();
    const hint = await panel.locator('.import-feedback').boundingBox(),
      actions = await panel.locator(':scope > .split-actions').boundingBox();
    const apart = hint!.y + hint!.height <= actions!.y || actions!.y + actions!.height <= hint!.y;
    expect(apart, 'helper overlaps the actions at ' + width).toBe(true);
    await panel.getByRole('button', { name: 'Discard import', exact: true }).click();
  }
});
