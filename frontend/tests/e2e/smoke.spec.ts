import { expect, test, type Locator, type Page } from '@playwright/test';

/** Drag with real pointer moves so dnd-kit's PointerSensor activates. */
async function drag(page: Page, source: Locator, target: Locator) {
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('drag: element not visible');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
  await page.mouse.up();
}

const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as unknown as { __errors: string[] }).__errors = errors;
  // Start every test from the seed data.
  await page.goto('/?mock=reset');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect((page as unknown as { __errors: string[] }).__errors, 'uncaught page errors').toEqual([]);
});

test('All tasks shows the seeded tasks and quick add works', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible();
  const rows = page.locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  const before = await rows.count();
  await page.getByPlaceholder('Add a task and press Enter').fill('Smoke test task');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Smoke test task' })).toBeVisible();
  await expect(rows).toHaveCount(before + 1);
});

test('create a board, add a task, drag it across columns and complete it', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await page.getByRole('button', { name: 'New board' }).click();
  await page.getByLabel('Name').fill('E2E board');
  await page.getByRole('button', { name: 'Create board' }).click();
  // Creating a board opens it in its own folder tab.
  await expect(page.getByRole('tab', { name: /E2E board/, selected: true })).toBeVisible();

  await expect(column(page, 'To do')).toBeVisible();
  await page.getByLabel('Add a task to To do').fill('Drag me');
  await page.keyboard.press('Enter');
  const card = column(page, 'To do').getByRole('button', { name: /Drag me/ });
  await expect(card).toBeVisible();

  // Drag into Doing.
  await drag(page, card, column(page, 'Doing'));
  await expect(column(page, 'Doing').getByRole('button', { name: /Drag me/ })).toBeVisible();

  // Drag into Done (a "marks complete" column) → the task is completed.
  await drag(page, column(page, 'Doing').getByRole('button', { name: /Drag me/ }), column(page, 'Done'));
  const done = column(page, 'Done').getByRole('button', { name: /Drag me/ });
  await expect(done).toBeVisible();
  // A click right after a drop can be swallowed by dnd-kit's drop handling; retry it.
  // TODO(1B Kanban rebuild): find the cause and drop the retry.
  await expect(async () => {
    await done.click();
    await expect(page.getByRole('checkbox', { name: 'Completed' })).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(page.getByRole('checkbox', { name: 'Completed' })).toBeChecked();

  // Re-opening from the checkbox moves it out of Done, to the top of the first
  // normal column (docs/SPEC.md, Completion).
  await page.getByRole('checkbox', { name: 'Completed' }).uncheck();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(column(page, 'Done').getByRole('button', { name: /Drag me/ })).toHaveCount(0);
  await expect(column(page, 'To do').getByRole('button', { name: /Drag me/ })).toBeVisible();
});

test('the list view and the task panel', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await expect(page.getByRole('tab', { selected: true })).toBeVisible();
  await page.getByRole('button', { name: 'List' }).click();
  await expect(page.locator('table')).toBeVisible();
  await page.locator('tbody tr button').first().click();
  await expect(page.getByRole('complementary', { name: 'Task details' })).toBeVisible();
  await page.getByPlaceholder('Add an item').fill('Checklist step');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('checkbox', { name: 'Checklist step' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('complementary', { name: 'Task details' })).toHaveCount(0);
});

test('folder tabs switch boards, by click and with the keyboard', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  const tabs = page.getByRole('tablist', { name: 'Boards' }).getByRole('tab');
  await expect(tabs).toHaveCount(3);
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  const name = (await tabs.nth(1).locator('span.truncate').textContent()) ?? '';
  await expect(page.getByRole('tabpanel').getByRole('heading', { name })).toBeVisible();
  await page.keyboard.press('Meta+3');
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Meta+]');
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  // The view chord V then L switches to the list.
  await page.keyboard.press('v');
  await page.keyboard.press('l');
  await expect(page.locator('table')).toBeVisible();
});

test('switching the language to Swedish', async ({ page }) => {
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('combobox', { name: 'Language' }).selectOption('sv');
  await expect(page.getByRole('link', { name: 'Alla uppgifter' })).toBeVisible();
  await page.getByRole('link', { name: 'Alla uppgifter' }).click();
  await expect(page.getByRole('heading', { name: 'Alla uppgifter' })).toBeVisible();
});

test('people and the Me person', async ({ page }) => {
  await page.getByRole('link', { name: 'People' }).click();
  await expect(page.getByRole('button', { name: /^Me/ })).toBeVisible();
  await page.getByRole('button', { name: 'Add person' }).click();
  await page.getByLabel('Name').fill('Testa Testsson');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /Testa Testsson/ })).toBeVisible();
});
