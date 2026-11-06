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
