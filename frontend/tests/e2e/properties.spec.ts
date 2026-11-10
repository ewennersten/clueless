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

/** Priority's id, how many tasks outside the trash have a value for it, and a board that groups by it. */
const prepare = (page: Page) =>
  page.evaluate(async () => {
    const h = (window as unknown as MockWindow).__cluelessMock.handlers;
    const props = (await h.properties_list({ includeArchived: true })) as { id: string; name: string }[];
    const id = props.find((p) => p.name === 'Priority')!.id;
    const tasks = (await h.tasks_list({ filter: {} })) as { values: Record<string, unknown> }[];
    const boards = (await h.boards_list({ includeArchived: false })) as { id: string }[];
    await h.board_list_settings_set({ id: boards[0].id, settings: { sort: [], filters: [], groupBy: `property:${id}`, hidden: [] } });
    return { id, board: boards[0].id, count: tasks.filter((t) => t.values[id] !== undefined).length };
  });

test('delete a property for good after a confirmation', async ({ page }) => {
  const { id, board, count } = await prepare(page);
  expect(count).toBeGreaterThan(1);
  await page.goto('/properties');
  const list = page.getByRole('listbox', { name: 'Property library' });
  await list.getByRole('option', { name: /^Priority/ }).click();

  // Cancel keeps it.
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete Priority for good?' });
  await expect(dialog).toContainText(`${count} tasks lose their value.`);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(list.getByRole('option', { name: /^Priority/ })).toBeVisible();

  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(list.getByRole('option', { name: /^Priority/ })).toHaveCount(0);
  // The first property left is selected.
  await expect(list.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');

  const after = await page.evaluate(
    async ([propertyId, boardId]) => {
      const h = (window as unknown as MockWindow).__cluelessMock.handlers;
      const tasks = (await h.tasks_list({ filter: {} })) as { values: Record<string, unknown> }[];
      const view = (await h.board_view({ id: boardId })) as { properties: { property: { id: string } }[]; listSettings: { groupBy: string | null } };
      return {
        values: tasks.filter((t) => t.values[propertyId] !== undefined).length,
        onBoard: view.properties.some((p) => p.property.id === propertyId),
        groupBy: view.listSettings.groupBy,
      };
    },
    [id, board] as const,
  );
  expect(after).toEqual({ values: 0, onBoard: false, groupBy: 'column' });
});
