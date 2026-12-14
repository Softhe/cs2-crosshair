import type { Page } from '@playwright/test';

/**
 * Sets an editor setting by value, whatever control shows it: a switch, a segmented control or a
 * dropdown (components/Choice.tsx). Each control carries its current value in data-value.
 */
export async function choose(page: Page, label: string, value: string | number) {
  const control = page.getByLabel(label, { exact: true });
  const wanted = String(value);
  const role = await control.getAttribute('role');
  if (role === 'switch') {
    if ((await control.getAttribute('data-value')) !== wanted) await control.click();
  } else if (role === 'radiogroup') {
    await control.locator(`[role="radio"][data-value="${wanted}"]`).click();
  } else if (role === 'combobox') {
    if ((await control.getAttribute('aria-expanded')) !== 'true') await control.click();
    await page
      .getByRole('listbox', { name: `${label} options`, exact: true })
      .locator(`[role="option"][data-value="${wanted}"]`)
      .click();
  } else {
    await control.selectOption(wanted);
  }
}
