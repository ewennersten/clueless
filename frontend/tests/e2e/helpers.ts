import type { Locator, Page } from '@playwright/test';

/** Choose an option in the house Select: open it, click the option by its label. */
export async function pick(page: Page, trigger: Locator, label: string | RegExp) {
  await trigger.click();
  await page.getByRole('listbox').getByRole('option', { name: label, exact: typeof label === 'string' }).click();
}
