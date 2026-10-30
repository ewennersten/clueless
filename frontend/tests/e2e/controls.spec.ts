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
  await expect(box).toBeChecked({ checked: !before });
  await box.focus();
  await page.keyboard.press('Space');
  await expect(box).toBeChecked({ checked: before });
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

/** Freeze "now" (timers keep running) and start again from the seed, which is built around today. */
async function at(page: Page, iso: string) {
  await page.clock.setFixedTime(new Date(iso));
  await page.goto('/?mock=reset');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
}

/** The stored date values (property id → value) of a task, straight from the mock. */
async function storedDates(page: Page, title: string) {
  return page.evaluate(async (title) => {
    type Mock = { handlers: { tasks_list: (a: unknown) => Promise<{ task: { title: string }; values: Record<string, unknown> }[]> } };
    const tasks = await (window as unknown as { __cluelessMock: Mock }).__cluelessMock.handlers.tasks_list({ filter: {} });
    const task = tasks.find((s) => s.task.title === title);
    return Object.values(task?.values ?? {}).filter((v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v));
  }, title);
}

/** A day in the open calendar, by the end of its full name ("Thursday 15 October 2026"). */
const day = (page: Page, date: string) => page.getByRole('grid').getByRole('button', { name: new RegExp(` ${date}$`) });

/** Opens "Demo day agenda" (no review date yet) in the drawer; returns the drawer and its date field. */
async function reviewDate(page: Page) {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await page.getByRole('tab', { name: /^Team rituals/ }).click();
  await page.locator('article').filter({ hasText: 'Demo day agenda' }).getByRole('button', { name: 'Demo day agenda', exact: true }).click();
  const drawer = page.getByRole('complementary', { name: 'Task details' });
  await expect(drawer).toBeVisible();
  return { drawer, field: drawer.getByRole('button', { name: 'Review date for Demo day agenda' }) };
}

test.describe('date picker', () => {
  test.use({ timezoneId: 'Europe/Stockholm' });

  test('picks a date in the task drawer', async ({ page }) => {
    await at(page, '2026-10-14T10:00:00+02:00');
    const { drawer, field } = await reviewDate(page);
    await field.click();
    const grid = page.getByRole('grid', { name: 'October 2026' });
    await expect(grid).toBeVisible();
    await day(page, '15 October 2026').click();
    await expect(grid).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await expect(field).toHaveText('15 Oct 2026');
    expect(await storedDates(page, 'Demo day agenda')).toEqual(['2026-10-15']);
    await page.reload();
    await expect((await reviewDate(page)).field).toHaveText('15 Oct 2026');
  });

  test('keyboard moves and picks a day', async ({ page }) => {
    await at(page, '2026-10-14T10:00:00+02:00');
    const { field } = await reviewDate(page);
    await field.click();
    // No value yet: today has the focus.
    await expect(day(page, '14 October 2026')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('PageDown');
    await expect(day(page, '20 November 2026')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(field).toHaveText('20 Nov 2026');
    expect(await storedDates(page, 'Demo day agenda')).toEqual(['2026-11-20']);

    // Escape closes without changing the value.
    await field.click();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('grid')).toHaveCount(0);
    await expect(field).toHaveText('20 Nov 2026');
  });

  test('clear removes the date', async ({ page }) => {
    await at(page, '2026-10-14T10:00:00+02:00');
    const { field } = await reviewDate(page);
    await field.click();
    await day(page, '3 October 2026').click();
    await expect(field).toHaveText('3 Oct 2026');
    await field.click();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(field).toHaveText('–');
    expect(await storedDates(page, 'Demo day agenda')).toEqual([]);
  });

  test('no day shift around midnight', async ({ page }) => {
    // 00:30 on 1 March in Stockholm is still 28 February in UTC.
    await at(page, '2026-03-01T00:30:00+01:00');
    const { field } = await reviewDate(page);
    await field.click();
    await expect(page.getByRole('grid', { name: 'March 2026' })).toBeVisible();
    await expect(day(page, '1 March 2026')).toBeFocused();
    await day(page, '1 March 2026').click();
    await expect(field).toHaveText('1 Mar 2026');
    expect(await storedDates(page, 'Demo day agenda')).toEqual(['2026-03-01']);
  });

  test('the list filter picks its date in the calendar', async ({ page }) => {
    await at(page, '2026-10-14T10:00:00+02:00');
    await listView(page);
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await pick(page, page.getByLabel('Field'), 'Due');
    const value = page.getByRole('button', { name: 'Value', exact: true });
    await expect(value).toHaveText('Pick a date');
    await value.click();
    await expect(page.getByRole('grid', { name: 'October 2026' })).toBeVisible();
    await day(page, '15 October 2026').click();
    await expect(page.getByRole('grid')).toHaveCount(0);
    await expect(value).toHaveText('15 Oct 2026');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByRole('button', { name: /^Remove filter: Due .*2026-10-15$/ })).toBeVisible();
  });

  test('an open calendar swallows single-key shortcuts', async ({ page }) => {
    await at(page, '2026-10-14T10:00:00+02:00');
    await page.getByRole('link', { name: 'Boards', exact: true }).click();
    await page.getByRole('tab', { name: /^Team rituals/ }).click();
    await page.getByRole('button', { name: 'List' }).click();
    const table = page.getByRole('table', { name: 'Tasks' });
    await table.getByRole('button', { name: 'Review date for Demo day agenda' }).click();
    await expect(day(page, '14 October 2026')).toBeFocused();
    // V then K would switch to the kanban view.
    await page.keyboard.press('v');
    await page.keyboard.press('k');
    await page.waitForTimeout(300);
    await expect(table).toBeVisible();
    await expect(page.getByRole('grid')).toBeVisible();
  });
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
  // The spin buttons and the search fields' clear button are hidden by global rules (a
  // pseudo-element's style is not reliably readable).
  const rule = (pseudo: string) =>
    page.evaluate(
      (pseudo) =>
        [...document.styleSheets].some((s) => [...s.cssRules].some((r) => r.cssText.includes(pseudo) && /appearance:\s*none/.test(r.cssText))),
      pseudo,
    );
  expect(await rule('::-webkit-inner-spin-button')).toBe(true);
  expect(await rule('::-webkit-search-cancel-button')).toBe(true);
});
