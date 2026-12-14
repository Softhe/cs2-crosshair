import { test, expect, type Page } from '@playwright/test';
import { closeTransfer, openTransfer } from './transfer-helper';

test.beforeEach(async ({ page }) => {
  await page.route('**/entrance.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
});
import { styles, styleFields, defaults } from '../src/model';
import { choose } from './choice-helper';

// On a phone the settings sit under the import sheet and the transfer actions inside it; the helpers open or close it as needed.
async function number(page: Page, label: string, value: number) {
  await closeTransfer(page);
  const input = page.getByRole('spinbutton', { name: label, exact: true });
  await input.fill(String(value));
  await input.press('Enter');
  await expect(input).toHaveValue(value % 1 ? value.toFixed(2) : String(value));
}
async function consoleText(page: Page) {
  await openTransfer(page);
  if ((await page.locator('.export-advanced').getAttribute('open')) === null)
    await page.locator('.export-advanced > summary').click();
  await page.locator('.console-details').evaluate((element) => {
    (element as HTMLDetailsElement).open = true;
  });
  return page.getByLabel('Generated console commands').inputValue();
}
async function importText(page: Page, text: string) {
  await openTransfer(page);
  await page.getByLabel('Crosshair code or config').focus();
  await page.getByLabel('Crosshair code or config').fill(text);
  await page.getByRole('button', { name: 'Import crosshair', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
}
async function clipboard(page: Page) {
  return page.evaluate(() => navigator.clipboard.readText());
}

for (const [style, name] of styles) {
  test(`matrix: ${name} edits, clipboard code, config file and full link round trips`, async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await choose(page, 'Style', String(style));
    for (const field of styleFields({ ...defaults, cl_crosshairstyle: style }).slice(1)) {
      if (field.options) {
        await choose(page, field.label, String(field.options[field.options.length - 1]![0]));
      } else {
        const value =
          field.label === 'Gap' && style === 2 ? -7 : (field.step ?? 1) < 1 ? 0.73 : Math.min(field.max!, 11);
        await number(page, field.label, value);
      }
    }
    await page.getByRole('button', { name: 'Edit Color and Transparency', exact: true }).click();
    for (const [channel, value] of [
      ['red', 39],
      ['green', 121],
      ['blue', 207],
      ['opacity', 164],
    ] as const)
      await number(page, `Crosshair ${channel}`, value);
    // Full outline reveals its independently editable RGBA channels.
    await choose(page, 'Outline', '2');
    await page.getByRole('button', { name: 'Edit Outline Color and Transparency', exact: true }).click();
    for (const [channel, value] of [
      ['red', 199],
      ['green', 18],
      ['blue', 77],
      ['opacity', 212],
    ] as const)
      await number(page, `Outline ${channel}`, value);
    const commands = await consoleText(page);
    const displayed = await page
      .getByLabel('Crosshair code or config')
      .getAttribute('data-current-code')
      .then((value) => value!);
    await page.getByRole('button', { name: 'Copy crosshair code', exact: true }).click();
    expect(await clipboard(page)).toBe(displayed);

    await importText(page, displayed);
    await expect(page.getByLabel('Crosshair code or config')).toHaveAttribute('data-current-code', displayed);
    expect(await consoleText(page)).toBe(commands);
    await page.getByRole('button', { name: /^Copy console commands/ }).click();
    expect((await clipboard(page)).split('; ').join('\n')).toBe(commands);
    await page.getByRole('textbox', { name: 'Alias name' }).fill(`matrix_${style}`);
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download .cfg', exact: true }).click();
    const file = await pending;
    expect(file.suggestedFilename()).toBe(`crosshair_matrix_${style}.cfg`);
    const stream = await file.createReadStream();
    let content = '';
    for await (const chunk of stream!) content += chunk;
    expect(
      content
        .split('\n')
        .filter((line) => line.startsWith('cl_'))
        .join('\n'),
    ).toBe(commands);
    await closeTransfer(page);
    await page.getByRole('button', { name: 'Reset crosshair', exact: true }).click();
    await page.getByLabel('Crosshair code or config').focus();
    await page.getByLabel('Crosshair config file').setInputFiles((await file.path())!);
    await expect(page.getByLabel('Crosshair code or config')).toHaveValue(displayed);
    await expect(page.locator('.code-state')).toHaveText('Applied crosshair');
    expect(await consoleText(page)).toBe(commands);
    await page.getByRole('button', { name: 'Copy link', exact: true }).click();
    const link = await clipboard(page);
    await page.goto(link);
    expect(await consoleText(page)).toBe(commands);
    await expect(page.getByLabel('Style', { exact: true })).toHaveAttribute('data-value', String(style));
    expect(errors).toEqual([]);
  });
}

test('matrix: undo, reset, settings visibility without starting presets', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const initial = await consoleText(page);
  await expect(page.getByRole('button', { name: 'Undo changes', exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Reset crosshair', exact: true })).toHaveCount(1);
  await expect(page.locator('.starting-presets')).toHaveCount(0);
  await number(page, 'Length', 12);
  await closeTransfer(page);
  await page.getByRole('button', { name: 'Undo changes', exact: true }).click();
  expect(await consoleText(page)).toBe(initial);
  await expect(page.locator('html')).not.toHaveAttribute('data-theme');
  await expect(page.getByRole('group', { name: 'Appearance', exact: true })).toHaveCount(0);
  await number(page, 'Thickness', 6);
  const changed = await consoleText(page);
  await page.getByRole('button', { name: 'Copy link', exact: true }).click();
  await page.goto(await clipboard(page));
  expect(await consoleText(page)).toBe(changed);
  await closeTransfer(page);
  await page.getByRole('button', { name: 'Reset crosshair', exact: true }).click();
  expect(await consoleText(page)).toBe(initial);
  await closeTransfer(page);
  await page.getByRole('button', { name: 'Undo changes', exact: true }).click();
  expect(await consoleText(page)).toBe(changed);
});

test('matrix: numeric bounds, slider synchronization, clipboard paste, code rejects', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await choose(page, 'Style', '2');
  const gap = page.getByRole('spinbutton', { name: 'Gap', exact: true });
  await gap.fill('-999');
  await gap.press('Enter');
  await expect(gap).toHaveValue('-10');
  await expect(page.getByLabel('Gap slider', { exact: true })).toHaveValue('-10');
  await gap.fill('999');
  await gap.press('Enter');
  await expect(gap).toHaveValue('128');
  await expect(page.getByLabel('Gap slider', { exact: true })).toHaveValue('128');
  await gap.fill('');
  await gap.press('Enter');
  await expect(gap).toHaveValue('128');
  await page.getByLabel('Gap slider', { exact: true }).fill('31');
  await expect(gap).toHaveValue('31');
  await openTransfer(page);
  const code = await page
    .getByLabel('Crosshair code or config')
    .getAttribute('data-current-code')
    .then((value) => value!);
  await page.getByRole('button', { name: 'Copy crosshair code', exact: true }).click();
  await page.getByLabel('Crosshair code or config').focus();
  if ((await page.locator('.import-options').getAttribute('open')) === null)
    await page.locator('.import-options > summary').click();
  await page.getByRole('button', { name: 'Paste clipboard', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('Crosshair imported');
  await expect(page.getByLabel('Crosshair code or config')).toHaveValue(code);
  await expect(page.getByRole('button', { name: 'Discard import', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Crosshair code or config')).toHaveAttribute('data-current-code', code);
  for (const invalid of ['CSINVALID', 'quit']) {
    await openTransfer(page);
    await page.getByLabel('Crosshair code or config').fill(invalid);
    await page.getByRole('button', { name: 'Import crosshair', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByLabel('Crosshair code or config')).toHaveAttribute('data-current-code', code);
  }
  // Values the game accepts but a share code cannot carry are fitted and reported, not rejected.
  for (const [text, label, value] of [
    ['cl_crosshair_length 999', 'Length', '255'],
    ['cl_crosshair_thickness 1.5', 'Thickness', '2'],
  ] as const) {
    await openTransfer(page);
    await page.getByLabel('Crosshair code or config').fill(text);
    await page.getByRole('button', { name: 'Import crosshair', exact: true }).click();
    await expect(page.locator('.toast')).toContainText('Adjusted to supported values');
    await expect(page.getByRole('spinbutton', { name: label, exact: true })).toHaveValue(value);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await importText(page, 'cl_crosshair_thickness 1; quit');
  await expect(page.getByRole('spinbutton', { name: 'Thickness', exact: true })).toHaveValue('1');
});
