import { expect, test, type Locator, type Page } from '@playwright/test';

import { pick } from './helpers';

/**
 * Drag with real pointer moves so dnd-kit's PointerSensor activates. Drops on the
 * target's center, or at `at` (relative to its top left).
 */
async function drag(
  page: Page,
  source: Locator,
  target: Locator,
  at?: { x: number; y: number },
  beforeDrop?: () => Promise<void>,
) {
  // Hover first: it waits until the source is stable and receives the pointer (the board
  // reveals itself with a clip-path), so the press below cannot land on nothing.
  await source.hover();
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error('drag: element not visible');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 5 });
  await page.mouse.move(to.x + (at?.x ?? to.width / 2), to.y + (at?.y ?? to.height / 2), { steps: 20 });
  // dnd-kit resolves the drop target on the next frame; hover briefly like a person would.
  await page.waitForTimeout(150);
  await beforeDrop?.();
  await page.mouse.up();
  // dnd-kit swallows clicks for 50 ms after a drop (so the drop is not also a click),
  // and the lifted card covers its new place until the drop animation (200 ms) ends.
  await page.waitForTimeout(250);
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
  await column(page, 'To do').getByRole('button', { name: 'Add task' }).click();
  await page.getByLabel('Add a task to To do').fill('Drag me');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  const card = column(page, 'To do').getByRole('button', { name: /Drag me/ });
  await expect(card).toBeVisible();

  // Drag into Doing.
  await drag(page, card, column(page, 'Doing'));
  await expect(column(page, 'Doing').getByRole('button', { name: /Drag me/ })).toBeVisible();

  // Drag into Done (a "marks complete" column) → the task is completed.
  await drag(page, column(page, 'Doing').getByRole('button', { name: /Drag me/ }), column(page, 'Done'));
  const done = column(page, 'Done').getByRole('button', { name: /Drag me/ });
  await expect(done).toBeVisible();
  await done.click();
  const drawer = page.getByRole('complementary', { name: 'Task details' });
  const check = drawer.getByRole('checkbox', { name: 'Mark Drag me as not complete' });
  await expect(check).toBeChecked();

  // Re-opening from the check moves it out of Done, to the top of the first
  // normal column (docs/SPEC.md, Completion).
  await check.click();
  await expect(drawer.getByRole('checkbox', { name: 'Mark Drag me complete' })).not.toBeChecked();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(column(page, 'Done').getByRole('button', { name: /Drag me/ })).toHaveCount(0);
  await expect(column(page, 'To do').getByRole('button', { name: /Drag me/ })).toBeVisible();
});

test('dropping a card on another board tab adds it there and leaves it in place', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  const tabs = page.getByRole('tablist', { name: 'Boards' }).getByRole('tab');
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  const target = tabs.nth(1);
  const before = Number((await target.locator('span.tabular-nums').textContent()) ?? '0');
  const firstColumn = page.getByRole('tabpanel').getByRole('region').first();
  const card = firstColumn.locator('article').first().getByRole('button');
  const title = ((await card.textContent()) ?? '').trim();
  await drag(page, card, target);
  await expect(page.getByText(/^Also on /)).toBeVisible();
  await expect(target.locator('span.tabular-nums')).toHaveText(String(before + 1));
  await expect(firstColumn.getByRole('button', { name: title, exact: true })).toBeVisible();
});

test('a card drops into an empty column between full ones', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  const lanes = page.getByRole('tabpanel').locator('section[data-col]');
  await expect(lanes.first()).toBeVisible();
  const count = await lanes.count();
  // A new column right of Backlog, so its neighbours both have cards.
  await column(page, 'Backlog').getByRole('button', { name: 'Column options for Backlog' }).click();
  await page.getByRole('button', { name: 'Add column to the right' }).click();
  await expect(lanes).toHaveCount(count + 1);
  await page.keyboard.press('Escape');
  const empty = lanes.nth(1);
  const name = (await empty.getAttribute('aria-label')) ?? '';
  const card = column(page, 'Backlog').locator('article').first().getByRole('button');
  const title = ((await card.textContent()) ?? '').trim();
  // Near the top of the empty column, where the neighbours' cards are closest.
  await drag(page, card, empty, { x: 100, y: 70 });
  await expect(column(page, name).getByRole('button', { name: title, exact: true })).toBeVisible();
});

test('a dropped card stays where it was dropped while the move saves', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  const card = column(page, 'Backlog').locator('article').first().getByRole('button');
  const title = ((await card.textContent()) ?? '').trim();
  await drag(page, card, column(page, 'Review'), undefined, () =>
    // From the drop on, note every frame where the card is back in Backlog.
    page.evaluate((t) => {
      const w = window as unknown as { __backInBacklog: number; __cluelessMockLatency: number };
      w.__backInBacklog = 0;
      // Saving takes a moment in the app; the card must not jump back meanwhile.
      w.__cluelessMockLatency = 120;
      const end = performance.now() + 800;
      const check = () => {
        const backlog = document.querySelector('section[aria-label="Backlog"]');
        const back = [...(backlog?.querySelectorAll('[data-card-title]') ?? [])].some((el) => el.textContent?.trim() === t);
        if (back) w.__backInBacklog++;
        if (performance.now() < end) requestAnimationFrame(check);
      };
      setTimeout(() => requestAnimationFrame(check), 0);
    }, title),
  );
  await expect(column(page, 'Review').getByRole('button', { name: title, exact: true })).toBeVisible();
  await page.waitForTimeout(900);
  expect(await page.evaluate(() => (window as unknown as { __backInBacklog: number }).__backInBacklog)).toBe(0);
});

test('columns reorder by dragging their header', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  const lanes = page.getByRole('tabpanel').locator('section[data-col]');
  await expect(lanes.first()).toBeVisible();
  const names = async () => lanes.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  const before = await names();
  const first = before[0] as string;
  await drag(page, column(page, first).locator('header'), lanes.nth(2));
  await expect.poll(names).toEqual([before[1], before[2], first, ...before.slice(3)]);
  // The order is saved, not only shown.
  await page.reload();
  await expect.poll(names).toEqual([before[1], before[2], first, ...before.slice(3)]);
});

test('keyboard moves, the column menu and the card check', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  const backlog = column(page, 'Backlog');
  const card = backlog.locator('article').first().getByRole('button');
  const title = ((await card.textContent()) ?? '').trim();

  // Space lifts, arrow right moves to the next column, Space drops.
  // dnd-kit handles each key on the next frame, so pause between keys.
  await card.focus();
  for (const key of ['Space', 'ArrowRight', 'Space']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(150);
  }
  await expect(column(page, 'To do').getByRole('button', { name: title, exact: true })).toBeVisible();

  // The round check completes the task, which moves it to Done (SPEC, completion).
  await column(page, 'To do').getByRole('checkbox', { name: `Mark ${title} complete` }).click();
  await expect(column(page, 'Done').getByRole('checkbox', { name: `Mark ${title} as not complete` })).toBeChecked();

  // Rename a column and add one to its right from the column menu.
  await page.getByRole('button', { name: 'Column options for Review' }).click();
  const name = page.getByLabel('Column name');
  await name.fill('Needs review');
  await name.press('Enter');
  await expect(column(page, 'Needs review')).toBeVisible();
  await page.getByRole('button', { name: 'Column options for Needs review' }).click();
  await page.getByRole('button', { name: 'Add column to the right' }).click();
  await expect(column(page, 'New column')).toBeVisible();
});

test('the list view and the task panel', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await expect(page.getByRole('tab', { selected: true })).toBeVisible();
  await page.getByRole('button', { name: 'List' }).click();
  const table = page.getByRole('table', { name: 'Tasks' });
  await expect(table).toBeVisible();
  await table.getByRole('row').nth(2).getByRole('cell').nth(2).getByRole('button').click();
  await expect(page.getByRole('complementary', { name: 'Task details' })).toBeVisible();
  await page.getByRole('button', { name: /^Add item/ }).click();
  await page.getByPlaceholder('Add an item').fill('Checklist step');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('checkbox', { name: 'Checklist step' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('complementary', { name: 'Task details' })).toHaveCount(0);
});

test('list view: inline edits, sort, filter and grouping are saved per board', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await page.getByRole('button', { name: 'List' }).click();
  const table = page.getByRole('table', { name: 'Tasks' });
  await expect(table.getByRole('button', { name: 'Load test the API', exact: true })).toBeVisible();

  // Inline edit: the priority picker takes a digit (3 = High).
  await table.getByRole('button', { name: 'Priority for Load test the API' }).click();
  await page.keyboard.press('3');
  await expect(table.getByRole('button', { name: 'Priority for Load test the API' })).toHaveText('High');

  // Sort by priority, highest first.
  await page.getByRole('button', { name: 'Sort', exact: true }).click();
  await page.getByRole('button', { name: 'Add sort' }).click();
  await pick(page, page.getByLabel('Sort by'), 'Priority');
  await pick(page, page.getByLabel('Direction'), 'highest first');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Sort: Priority, highest first' })).toBeVisible();

  // Filter: priority is not Low.
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await pick(page, page.getByLabel('Field'), 'Priority');
  await pick(page, page.getByLabel('Condition'), 'is not');
  await page.getByRole('group', { name: 'Value' }).getByLabel('Low').check();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('button', { name: 'Remove filter: Priority is not Low' })).toBeVisible();
  await expect(table.getByRole('button', { name: 'Set up a public status page', exact: true })).toHaveCount(0);

  // No grouping, then reload: the settings come back from the board.
  await page.getByRole('button', { name: 'Group: Column' }).click();
  await page.getByRole('radio', { name: 'No grouping' }).click();
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Remove filter: Priority is not Low' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sort: Priority, highest first' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Group', exact: true })).toBeVisible();
});

test('task drawer: checklist cascade, add to board with B, comments', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await column(page, 'In progress').getByRole('button', { name: 'Fix signup email that never arrives', exact: true }).click();
  const drawer = page.getByRole('complementary', { name: 'Task details' });
  await expect(drawer).toBeVisible();

  // Checking a parent checks its children, one after another.
  const parent = drawer.getByRole('checkbox', { name: 'Find the root cause' });
  await parent.click();
  await expect(parent).toBeChecked();
  await expect(drawer.getByRole('checkbox', { name: 'Check the provider bounce list' })).toBeChecked();

  // B opens "Add to board"; Enter adds the first match.
  await drawer.getByRole('heading', { name: 'Comments' }).click();
  await page.keyboard.press('b');
  await page.getByRole('textbox', { name: 'Add to board' }).fill('Home');
  await page.keyboard.press('Enter');
  await expect(drawer.getByRole('button', { name: 'Remove from Home' })).toBeVisible();

  // Enter sends a comment.
  await drawer.getByPlaceholder('Write a comment').fill('Drawer comment');
  await page.keyboard.press('Enter');
  await expect(drawer.getByText('Drawer comment')).toBeVisible();
});

test('board settings and the property library', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await page.getByRole('button', { name: 'Board settings' }).click();
  const settings = page.getByRole('region', { name: 'Board settings' });

  // Show "Blocked" on cards: it appears on the board's cards once there is a value.
  const onCards = settings.getByRole('checkbox', { name: 'Show Blocked on cards' });
  await onCards.click();
  await expect(onCards).toBeChecked();

  // Rename the board; the tab and band follow.
  const name = settings.getByLabel('Board name');
  await name.fill('Launch');
  await name.press('Enter');
  await expect(page.getByRole('tab', { name: /^Launch/ })).toBeVisible();

  // A new select property with an option, from the library.
  const library = page.getByRole('region', { name: 'Property library' });
  await library.getByRole('button', { name: 'New property' }).click();
  await library.getByLabel('Name').fill('Phase');
  await library.getByRole('radio', { name: /^Select/ }).click();
  await library.getByRole('button', { name: 'Create property' }).click();
  await library.getByPlaceholder('New option').fill('Discovery');
  await library.getByRole('button', { name: 'Add option' }).click();
  await expect(library.getByRole('textbox', { name: 'Option', exact: true })).toHaveValue('Discovery');

  // A default value for new tasks.
  await library.getByRole('button', { name: 'Default for new tasks' }).click();
  await page.getByRole('option', { name: 'Discovery' }).click();
  await expect(library.getByRole('button', { name: 'Default for new tasks' })).toContainText('Discovery');

  // Done (or Esc) returns to the board.
  await page.getByRole('button', { name: /^Done/ }).click();
  await expect(page.getByRole('button', { name: 'Board settings' })).toBeVisible();

  // The drawer lists the board's properties; one the board doesn't show is added by hand.
  await column(page, 'Backlog').locator('article').first().getByRole('button').click();
  const drawer = page.getByRole('complementary', { name: 'Task details' });
  await expect(drawer.getByText('Blocked', { exact: true })).toBeVisible();
  await expect(drawer.getByText('Phase', { exact: true })).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Add property' }).click();
  await page.getByRole('option', { name: /^Phase/ }).click();
  await expect(drawer.getByText('Phase', { exact: true })).toBeVisible();
});

test('cards show the board fields; a task can show or hide its own', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  const card = page.locator('article').filter({ hasText: 'Finalize pricing page copy' });
  const description = 'Rewrite the three plan descriptions so they are easy to compare. Check tone with marketing.';
  await expect(card.getByText(description)).toHaveCount(0);

  // The board shows descriptions; a card without one keeps an empty place.
  await page.getByRole('button', { name: 'Board settings' }).click();
  const settings = page.getByRole('region', { name: 'Board settings' });
  await settings.getByRole('checkbox', { name: 'Show Description on cards' }).click();
  await page.getByRole('button', { name: /^Done/ }).click();
  await expect(card.getByText(description)).toBeVisible();
  await column(page, 'Backlog').getByRole('button', { name: 'Add task' }).click();
  await page.getByLabel('Add a task to Backlog').fill('Bare task');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  const bare = page.locator('article').filter({ hasText: 'Bare task' });
  await expect(bare.getByText('No description')).toBeVisible();
  await expect(bare.getByLabel('No date')).toBeVisible();
  await expect(bare.getByLabel('No assignee')).toBeVisible();
  await expect(bare.getByLabel('Priority: empty')).toBeVisible();

  // This task hides its due date on every board, then follows the boards again.
  const dueChip = card.locator('svg.lucide-calendar');
  await expect(dueChip).toHaveCount(1);
  await card.getByRole('button', { name: 'Finalize pricing page copy', exact: true }).click();
  const drawer = page.getByRole('complementary', { name: 'Task details' });
  await drawer.getByRole('button', { name: 'Hide Due on the card' }).click();
  await expect(drawer.getByRole('button', { name: 'Show Due on the card' })).toBeVisible();
  await expect(dueChip).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Let the boards decide for Due' }).click();
  await expect(drawer.getByRole('button', { name: 'Hide Due on the card' })).toBeVisible();
  await expect(dueChip).toHaveCount(1);

  // A property the board doesn't show on cards can be shown on this task's cards.
  await drawer.getByRole('button', { name: 'Add property' }).click();
  await page.getByRole('option', { name: /^Estimate/ }).click();
  await drawer.getByRole('button', { name: 'Show Estimate on the card' }).click();
  await expect(card.getByLabel('Estimate: empty')).toBeVisible();
});

test('a card shows its checklist and checks items from the card', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  const card = page.locator('article').filter({ hasText: 'Accessibility audit of onboarding' });
  const reader = card.getByRole('checkbox', { name: 'Screen reader', exact: true });
  await expect(card.getByRole('checkbox', { name: 'Keyboard navigation' })).toBeVisible();
  await expect(card.getByRole('checkbox', { name: 'NVDA' })).toBeVisible();

  // Checking a parent on the card checks its children; the drawer stays closed.
  await reader.click();
  await expect(reader).toBeChecked();
  await expect(card.getByRole('checkbox', { name: 'VoiceOver' })).toBeChecked();
  await expect(card.getByRole('checkbox', { name: 'NVDA' })).toBeChecked();
  await expect(page.getByRole('complementary', { name: 'Task details' })).toHaveCount(0);
  await expect(column(page, 'To do').locator('article').filter({ hasText: 'Accessibility audit of onboarding' })).toHaveCount(1);

  // The drawer agrees, and hiding the checklist on this card hides the items.
  await card.getByRole('button', { name: 'Accessibility audit of onboarding', exact: true }).click();
  const drawer = page.getByRole('complementary', { name: 'Task details' });
  await expect(drawer.getByRole('checkbox', { name: 'NVDA' })).toBeChecked();
  await drawer.getByRole('button', { name: 'Hide Checklist on the card' }).click();
  await expect(card.getByRole('checkbox', { name: 'Keyboard navigation' })).toHaveCount(0);
});

test('Cmd+K finds a task and opens it; quick add reads tokens', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  await page.keyboard.press('Meta+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette.getByText(/^In /)).toBeVisible();
  await page.getByRole('combobox', { name: 'Search' }).fill('signup');
  await expect(palette.getByRole('option', { name: /Fix signup email/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('complementary', { name: 'Task details' })).toBeVisible();
  await page.keyboard.press('Escape');

  // New task from the palette opens quick add; tokens become chips and leave the title.
  await page.keyboard.press('Meta+k');
  await page.getByRole('combobox', { name: 'Search' }).fill('Book venue !high #home tomorrow');
  await page.getByRole('option', { name: /^New task/ }).click();
  const input = page.getByRole('combobox', { name: 'New task' });
  await expect(input).toHaveValue('Book venue !high #home tomorrow');
  await expect(page.getByText(/^Recognized:/)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/^Added to Home/)).toBeVisible();
  await page.getByRole('tab', { name: /^Home/ }).click();
  await expect(page.getByRole('button', { name: 'Book venue', exact: true })).toBeVisible();

  // "#" suggests boards; Enter completes the name, then adds. A whole name may hold spaces.
  await page.keyboard.press('Meta+k');
  await page.getByRole('combobox', { name: 'Search' }).fill('Plan party');
  await page.getByRole('option', { name: /^New task/ }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' #pro');
  const suggestions = page.getByRole('listbox', { name: 'Matching boards' });
  await expect(suggestions.getByRole('option', { name: 'Product launch' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('Plan party #Product launch ');
  await expect(suggestions).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.getByText(/^Added to Product launch/)).toBeVisible();
});

test('arrow keys move between cards, Cmd+Enter completes, ? lists shortcuts', async ({ page }) => {
  await page.getByRole('link', { name: 'Boards', exact: true }).click();
  const first = column(page, 'Backlog').locator('[data-card-title]').first();
  await first.focus();
  await page.keyboard.press('ArrowDown');
  await expect(column(page, 'Backlog').locator('[data-card-title]').nth(1)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(column(page, 'To do').locator('[data-card-title]').nth(1)).toBeFocused();
  const title = (await column(page, 'To do').locator('[data-card-title]').nth(1).textContent()) ?? '';
  await page.keyboard.press('Meta+Enter');
  await expect(column(page, 'Done').getByRole('button', { name: title, exact: true })).toBeVisible();

  await page.locator('body').click({ position: { x: 5, y: 600 } });
  await page.keyboard.press('Shift+?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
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
  // Back and forth leaves one band and one workspace, never stale copies.
  for (const n of [1, 0, 1, 0]) await tabs.nth(n).click();
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByRole('heading', { level: 1 })).toHaveCount(1);
  // Polled: the band may still show the previous board for a moment after the click.
  await expect
    .poll(async () => {
      const band = (await panel.locator('header').first().getByText(/ columns?$/).textContent()) ?? '';
      return Number(/(\d+) columns?$/.exec(band)?.[1]) === (await panel.locator('section[data-col]').count());
    })
    .toBe(true);
  // The view chord V then L switches to the list.
  await page.keyboard.press('v');
  await page.keyboard.press('l');
  await expect(page.getByRole('table', { name: 'Tasks' })).toBeVisible();
});

test('switching the language to Swedish', async ({ page }) => {
  await page.getByRole('link', { name: 'Settings' }).click();
  await pick(page, page.getByRole('combobox', { name: 'Language', exact: true }), 'Svenska');
  await expect(page.getByRole('link', { name: 'Alla uppgifter' })).toBeVisible();
  await page.getByRole('link', { name: 'Alla uppgifter' }).click();
  await expect(page.getByRole('heading', { name: 'Alla uppgifter' })).toBeVisible();
});

test('people and the Me person', async ({ page }) => {
  await page.getByRole('link', { name: 'Open your profile' }).click();
  await expect(page.getByRole('heading', { name: 'Me', level: 2 })).toBeVisible();
  await page.getByRole('button', { name: 'Add person' }).click();
  const name = page.getByLabel('Name', { exact: true });
  await expect(name).toHaveValue('New person');
  await name.fill('Testa Testsson');
  await name.press('Enter');
  await expect(page.getByRole('option', { name: /Testa Testsson/ })).toBeVisible();
  await page.getByLabel('Add an alias').fill('TT');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Remove alias TT' })).toBeVisible();
});

test('the browser mock passes its self-test', async ({ page }) => {
  const result = await page.evaluate(() => window.__cluelessMock?.selfTest());
  expect(result?.checks).toContain('corrections');
});
