import { expect, test, type Page } from '@playwright/test';

import { pick } from './helpers';

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as unknown as { __errors: string[] }).__errors = errors;
  await page.goto('/?mock=reset');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect((page as unknown as { __errors: string[] }).__errors, 'uncaught page errors').toEqual([]);
});

async function settings(page: Page) {
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
}

test('select opens with the keyboard and type-ahead picks', async ({ page }) => {
  await settings(page);
  const language = page.getByRole('combobox', { name: 'Language', exact: true });
  await expect(language).toHaveText('English');
  await language.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('option', { name: 'English' })).toBeFocused();
  await page.keyboard.type('Sv');
  // Radix moves the focus on a timer; Enter right away (faster than a person types) would still pick English.
  await expect(page.getByRole('option', { name: 'Svenska' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Språk', exact: true })).toHaveText('Svenska');
  await expect(page.getByRole('link', { name: 'Alla uppgifter' })).toBeVisible();
});

test('escape closes without changing the value', async ({ page }) => {
  await settings(page);
  const language = page.getByRole('combobox', { name: 'Language', exact: true });
  await language.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(language).toHaveText('English');
  await expect(language).toBeFocused();
  await expect(page.getByRole('link', { name: 'All tasks' })).toBeVisible();
});

test('a focused or open select swallows single-key shortcuts', async ({ page }) => {
  await settings(page);
  const language = page.getByRole('combobox', { name: 'Language', exact: true });
  // N starts a new task, which leaves Settings for All tasks; the navigation is async, so
  // give it time to (not) happen. No option starts with "n".
  await language.focus();
  await page.keyboard.press('n');
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/settings/);

  await page.keyboard.press('Enter');
  await expect(page.getByRole('option', { name: 'English' })).toBeFocused();
  await page.keyboard.press('n');
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/settings/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(language).toHaveText('English');
});

test('an empty-value option is chosen and saved', async ({ page }) => {
  await settings(page);
  const mic = page.getByRole('region', { name: 'Recording', exact: true }).getByRole('combobox', { name: 'Microphone' });
  await pick(page, mic, 'Jabra Evolve2 65');
  await expect(mic).toHaveText('Jabra Evolve2 65');
  await pick(page, mic, 'System default');
  await expect(mic).toHaveText('System default');
  await page.reload();
  await expect(mic).toHaveText('System default');
});

test('select inside a dialog chooses without closing it', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await page.getByRole('button', { name: 'Board settings' }).click();
  await page.getByRole('region', { name: 'Board settings' }).getByRole('button', { name: 'Delete Backlog' }).click();
  const popover = page.getByRole('dialog');
  const moveTo = popover.getByRole('combobox', { name: /^Move its \d+ tasks? to$/ });
  await pick(page, moveTo, 'Done');
  await expect(moveTo).toHaveText('Done');
  await expect(popover).toBeVisible();
  await expect(page.getByRole('region', { name: 'Board settings' })).toBeVisible();
});

test('the mic picker reloads the devices when it opens', async ({ page }) => {
  await page.getByRole('link', { name: 'Meetings', exact: true }).click();
  const mic = page.getByRole('combobox', { name: 'Microphone' });
  await expect(mic).toHaveText('System default');
  // A headset plugged in after the page loaded.
  await page.evaluate(() => {
    (window as unknown as { __cluelessMockPlugged: unknown }).__cluelessMockPlugged = [{ name: 'AirPods Pro', device_type: 'Input' }];
  });
  await pick(page, mic, 'AirPods Pro');
  await expect(mic).toHaveText('AirPods Pro');
});

async function listView(page: Page) {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await page.getByRole('button', { name: 'List' }).click();
  await expect(page.getByRole('table', { name: 'Tasks' })).toBeVisible();
}

test('checkbox toggles with click and Space', async ({ page }) => {
  await listView(page);
  await page.getByRole('button', { name: 'Properties' }).click();
  const box = page.getByRole('checkbox', { name: 'Effort', exact: true });
  const before = await box.isChecked();
  await box.click();
  expect(await box.isChecked()).toBe(!before);
  await box.focus();
  await page.keyboard.press('Space');
  expect(await box.isChecked()).toBe(before);
});

test('slider changes with the arrow keys', async ({ page }) => {
  await listView(page);
  const table = page.getByRole('table', { name: 'Tasks' });
  const cell = table.getByRole('button', { name: 'Effort for Load test the API' });
  await expect(cell).toContainText('5');
  await cell.click();
  const slider = page.getByRole('slider', { name: 'Effort for Load test the API' });
  await expect(slider).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(cell).toContainText('6');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(cell).toContainText('4');
});

test('checkbox, slider and number field have no native look', async ({ page }) => {
  await listView(page);
  await page.getByRole('button', { name: 'Properties' }).click();
  const box = page.getByRole('checkbox', { name: 'Effort', exact: true });
  expect(await box.evaluate((el) => getComputedStyle(el).appearance)).toBe('none');
  await page.keyboard.press('Escape');
  await page.getByRole('table', { name: 'Tasks' }).getByRole('button', { name: 'Effort for Load test the API' }).click();
  const slider = page.getByRole('slider', { name: 'Effort for Load test the API' });
  expect(await slider.evaluate((el) => getComputedStyle(el).appearance)).toBe('none');
  // The spin buttons are hidden by a global rule (a pseudo-element's style is not reliably readable).
  const rule = await page.evaluate(() =>
    [...document.styleSheets].some((s) =>
      [...s.cssRules].some((r) => r.cssText.includes('::-webkit-inner-spin-button') && /appearance:\s*none/.test(r.cssText)),
    ),
  );
  expect(rule).toBe(true);
});
