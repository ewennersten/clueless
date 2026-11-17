import type { Locator, Page } from '@playwright/test';

/** Choose an option in the house Select: open it, click the option by its label. */
export async function pick(page: Page, trigger: Locator, label: string | RegExp) {
  await trigger.click();
  await page.getByRole('listbox').getByRole('option', { name: label, exact: typeof label === 'string' }).click();
}

/** Emit a Tauri event to the page's `listen` handlers (the browser mock; see mocks/tauri/event.ts). */
export async function emitMock(page: Page, event: string, payload: unknown) {
  // Listeners register after mount; retry until the page has one.
  await page.waitForFunction(({ event, payload }) => (window as unknown as { __mockEmit?: (e: string, p: unknown) => boolean }).__mockEmit?.(event, payload), { event, payload });
}
