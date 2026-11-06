import { expect, test, type Page } from '@playwright/test';

type MockWindow = { __cluelessMock: { handlers: Record<string, (a: unknown) => unknown> } };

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

const RETRO = 'Plan the launch retro';
const TRASHED = 'Old landing page experiment';

const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const drawer = (page: Page) => page.getByRole('complementary', { name: 'Task details' });
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });

/** The ids of a task and of its first board, read from the mock's command layer. */
const idsOf = (page: Page, title: string, from: 'tasks_list' | 'trash_list') =>
  page.evaluate(
    async ([name, command]) => {
      const h = (window as unknown as MockWindow).__cluelessMock.handlers;
      const args = command === 'tasks_list' ? { filter: {} } : {};
      const all = (await h[command](args)) as { task: { id: string; title: string }; memberships: { boardId: string }[] }[];
      const s = all.find((x) => x.task.title === name)!;
      return { task: s.task.id, board: s.memberships[0].boardId };
    },
    [title, from] as const,
  );

async function deleteFromDrawer(page: Page) {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
}

test('delete from the drawer and undo', async ({ page }) => {
  const { board } = await idsOf(page, RETRO, 'tasks_list');
  await page.goto(`/board?id=${board}`);
  const backlog = column(page, 'Backlog');
  await backlog.getByRole('button', { name: RETRO, exact: true }).click();
  await expect(drawer(page)).toBeVisible();

  await deleteFromDrawer(page);
  await expect(drawer(page)).toHaveCount(0);
  await expect(backlog.getByRole('button', { name: RETRO, exact: true })).toHaveCount(0);
  await expect(toast(page, 'Moved to the trash')).toBeVisible();

  await toast(page, 'Moved to the trash').getByRole('button', { name: 'Undo' }).click();
  await expect(backlog.getByRole('button', { name: RETRO, exact: true })).toBeVisible();
});

test('a trashed task opened by URL shows the note', async ({ page }) => {
  const { task, board } = await idsOf(page, RETRO, 'tasks_list');
  await page.goto(`/board?id=${board}`);
  await column(page, 'Backlog').getByRole('button', { name: RETRO, exact: true }).click();
  await deleteFromDrawer(page);
  await expect(drawer(page)).toHaveCount(0);

  await page.goto(`/board?id=${board}&task=${task}`);
  await expect(drawer(page).getByText('This task is in the trash')).toBeVisible();
  await expect(column(page, 'Backlog').getByRole('button', { name: RETRO, exact: true })).toHaveCount(0);

  await drawer(page).getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(drawer(page).getByText('This task is in the trash')).toHaveCount(0);
  await expect(column(page, 'Backlog').getByRole('button', { name: RETRO, exact: true })).toBeVisible();
});

test('delete for good from the drawer asks first', async ({ page }) => {
  const { task, board } = await idsOf(page, TRASHED, 'trash_list');
  await page.goto(`/board?id=${board}&task=${task}`);
  await expect(drawer(page).getByText('This task is in the trash')).toBeVisible();

  const dialog = page.getByRole('dialog', { name: 'Delete the task for good?' });
  await drawer(page).getByRole('button', { name: 'Delete for good' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(drawer(page).getByText('This task is in the trash')).toBeVisible();

  // Esc cancels the dialog only; the drawer stays.
  await drawer(page).getByRole('button', { name: 'Delete for good' }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(drawer(page).getByText('This task is in the trash')).toBeVisible();

  await drawer(page).getByRole('button', { name: 'Delete for good' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(drawer(page)).toHaveCount(0);

  await page.getByRole('link', { name: 'All tasks' }).click();
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible();
  await expect(page.getByText(TRASHED)).toHaveCount(0);
  const left = await page.evaluate(
    async (name) => {
      const h = (window as unknown as MockWindow).__cluelessMock.handlers;
      return ((await h.trash_list({})) as { task: { title: string } }[]).some((s) => s.task.title === name);
    },
    TRASHED,
  );
  expect(left).toBe(false);
});

const STATUS = 'Set up a public status page';
const LOAD = 'Load test the API';
const DEMO = 'Prepare the demo script'; // in Review, while STATUS is in Backlog
const bar = (page: Page) => page.getByRole('toolbar', { name: /selected$/ });

test('select rows in the list view and delete them', async ({ page }) => {
  const { board } = await idsOf(page, STATUS, 'tasks_list');
  await page.goto(`/board?id=${board}&view=list`);
  await expect(bar(page)).toHaveCount(0);

  // Esc clears the selection even while a checkbox has focus.
  await page.getByRole('checkbox', { name: `Select ${STATUS}` }).check();
  await expect(bar(page).getByText('1 selected')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: `Select ${STATUS}` })).not.toBeChecked();

  await page.getByRole('checkbox', { name: `Select ${STATUS}` }).check();
  await page.getByRole('checkbox', { name: `Select ${DEMO}` }).check();
  await expect(bar(page).getByText('2 selected')).toBeVisible();

  await bar(page).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: STATUS })).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: DEMO })).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
  await expect(toast(page, '2 tasks moved to the trash')).toHaveCount(1);

  await toast(page, '2 tasks moved to the trash').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('row').filter({ hasText: STATUS })).toHaveCount(1);
  await expect(page.getByRole('row').filter({ hasText: DEMO })).toHaveCount(1);

  // Each is back in its own old column (Backlog and Review), not in one shared default.
  await page.getByRole('button', { name: 'Kanban' }).click();
  const backlog = column(page, 'Backlog');
  const review = column(page, 'Review');
  await expect(backlog.getByRole('button', { name: STATUS, exact: true })).toBeVisible();
  await expect(review.getByRole('button', { name: DEMO, exact: true })).toBeVisible();
  await expect(backlog.getByRole('button', { name: DEMO, exact: true })).toHaveCount(0);
  await expect(review.getByRole('button', { name: STATUS, exact: true })).toHaveCount(0);
});

test('select all selects only what the filter shows', async ({ page }) => {
  await page.getByRole('link', { name: 'All tasks' }).click();
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible();
  const rows = page.locator('tbody tr');
  const showCompleted = page.getByRole('button', { name: 'Show completed' });

  await showCompleted.click();
  await expect(showCompleted).toHaveAttribute('aria-pressed', 'false');
  const visible = await rows.count();
  expect(visible).toBeGreaterThan(1);
  await page.getByRole('checkbox', { name: 'Select all' }).check();
  await expect(bar(page).getByText(`${visible} selected`)).toBeVisible();
  await bar(page).getByRole('button', { name: 'Clear selection' }).click();
  await expect(bar(page)).toHaveCount(0);

  // A selected row that a filter hides is no longer part of the selection.
  await showCompleted.click();
  await expect(showCompleted).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('checkbox', { name: 'Select Press kit screenshots' }).check();
  await page.getByRole('checkbox', { name: `Select ${STATUS}` }).check();
  await expect(bar(page).getByText('2 selected')).toBeVisible();
  await showCompleted.click();
  await expect(bar(page).getByText('1 selected')).toBeVisible();
});

test('cmd-click selects cards on the board', async ({ page }) => {
  const { board } = await idsOf(page, STATUS, 'tasks_list');
  await page.goto(`/board?id=${board}`);
  const backlog = column(page, 'Backlog');
  const card = (title: string) => backlog.getByRole('button', { name: title, exact: true });
  const marked = page.locator('article[data-marked]');

  await card(STATUS).click({ modifiers: ['Meta'] });
  await card(LOAD).click({ modifiers: ['Meta'] });
  await expect(marked).toHaveCount(2);
  await expect(bar(page).getByText('2 selected')).toBeVisible();
  await expect(drawer(page)).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(marked).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);

  await card(STATUS).click({ modifiers: ['Meta'] });
  await expect(marked).toHaveCount(1);
  await card(LOAD).click();
  await expect(drawer(page)).toBeVisible();
  await expect(marked).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);

  // The selection's Escape does not touch the drawer; the drawer's own Esc still closes it.
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toHaveCount(0);
});

const trashRow = (page: Page, title: string) => page.getByRole('row').filter({ hasText: title });
const trashCount = (page: Page) =>
  page.evaluate(async () => ((await (window as unknown as MockWindow).__cluelessMock.handlers.trash_list({})) as unknown[]).length);

async function openTrash(page: Page) {
  await page.getByRole('link', { name: 'Trash', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Trash', exact: true })).toBeVisible();
}

test('the seeded trashed task is in the trash', async ({ page }) => {
  await openTrash(page);
  await expect(page).toHaveURL(/\/trash/);
  await expect(trashRow(page, TRASHED)).toHaveCount(1);
  await expect(trashRow(page, TRASHED).getByText(/^Deleted /)).toBeVisible();

  await page.getByRole('link', { name: 'All tasks' }).click();
  await expect(page.getByRole('heading', { name: 'All tasks' })).toBeVisible();
  await expect(page.getByText(TRASHED)).toHaveCount(0);
});

test('restore from the trash', async ({ page }) => {
  await openTrash(page);
  await page.getByRole('checkbox', { name: `Select ${TRASHED}` }).check();
  await bar(page).getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(trashRow(page, TRASHED)).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByText('The trash is empty.')).toBeVisible();

  await page.getByRole('link', { name: 'All tasks' }).click();
  await expect(page.getByRole('button', { name: TRASHED, exact: true })).toBeVisible();
});

test('delete for good from the trash', async ({ page }) => {
  const a = await idsOf(page, STATUS, 'tasks_list');
  const b = await idsOf(page, LOAD, 'tasks_list');
  await page.evaluate(async (ids) => {
    await (window as unknown as MockWindow).__cluelessMock.handlers.tasks_trash({ ids });
  }, [a.task, b.task]);
  await openTrash(page);
  const before = await trashCount(page);
  expect(before).toBe(3);

  await page.getByRole('checkbox', { name: `Select ${STATUS}` }).check();
  await page.getByRole('checkbox', { name: `Select ${LOAD}` }).check();
  await bar(page).getByRole('button', { name: 'Delete for good' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete 2 tasks for good?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(trashRow(page, STATUS)).toHaveCount(1);
  await expect(trashRow(page, LOAD)).toHaveCount(1);

  // Wrap the mock's handler (read at call time) to count calls; latency keeps the first one in flight.
  await page.evaluate(() => {
    const w = window as unknown as MockWindow & { __deleteCalls: number; __cluelessMockLatency: number };
    const original = w.__cluelessMock.handlers.tasks_delete_forever;
    w.__deleteCalls = 0;
    w.__cluelessMockLatency = 300;
    w.__cluelessMock.handlers.tasks_delete_forever = (args) => {
      w.__deleteCalls += 1;
      return original(args);
    };
  });
  await bar(page).getByRole('button', { name: 'Delete for good' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).dblclick();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __deleteCalls: number }).__deleteCalls)).toBe(1);
  await expect(trashRow(page, STATUS)).toHaveCount(0);
  await expect(trashRow(page, LOAD)).toHaveCount(0);
  await expect(trashRow(page, TRASHED)).toHaveCount(1);
  expect(await trashCount(page)).toBe(before - 2);
});

test('empty the trash', async ({ page }) => {
  await openTrash(page);
  const empty = page.getByRole('button', { name: 'Empty trash' });
  await expect(empty).toBeEnabled();
  await empty.click();
  const dialog = page.getByRole('dialog', { name: 'Delete the task for good?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('The trash is empty.')).toBeVisible();
  await expect(empty).toBeDisabled();
  expect(await trashCount(page)).toBe(0);
});

test('clicking a trash row opens the drawer, and emptying the trash closes it', async ({ page }) => {
  await openTrash(page);
  await page.getByRole('button', { name: TRASHED, exact: true }).click();
  await expect(drawer(page)).toBeVisible();
  await expect(drawer(page).getByText('This task is in the trash')).toBeVisible();

  // The drawer covers the header button, so click it without the hit test.
  await page.getByRole('button', { name: 'Empty trash' }).dispatchEvent('click');
  await page.getByRole('dialog', { name: 'Delete the task for good?' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('The trash is empty.')).toBeVisible();
  await expect(drawer(page)).toHaveCount(0);
});
