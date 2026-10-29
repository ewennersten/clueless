import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as unknown as { __errors: string[] }).__errors = errors;
  // Start every test from the seed data.
  await page.goto('/?mock=reset');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await page.getByRole('link', { name: /^Inbox/ }).click();
  await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect((page as unknown as { __errors: string[] }).__errors, 'uncaught page errors').toEqual([]);
});

const row = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title });
const OFFER = 'Skicka offerten till Region Skåne';
const EXPORT_PICTURE = 'Ta fram en första bild av var tiden går i exporten';

type MockWindow = { __cluelessMock: { handlers: Record<string, (a: unknown) => unknown> } };

/** The id of the seeded weekly meeting, read from the mock's command layer. */
const weeklyId = (page: Page) =>
  page.evaluate(async () => {
    const meetings = (await (window as unknown as MockWindow).__cluelessMock.handlers.meetings_list({})) as { id: string; title: string | null }[];
    return meetings.find((m) => m.title === 'Veckomöte produkt')!.id;
  });

/** Focus a row the way a click does (on its title). */
async function focusRow(page: Page, title: string) {
  await row(page, title).getByText(title, { exact: true }).click();
  await expect(row(page, title)).toBeFocused();
}

test('shows suggestions grouped per meeting with empty fields dashed', async ({ page }) => {
  const list = page.getByRole('list', { name: 'Veckomöte produkt' });
  await expect(list.getByRole('listitem')).toHaveCount(5);
  await expect(page.getByRole('region', { name: 'Veckomöte produkt' })).toContainText('48 min');
  await expect(row(page, OFFER)).toContainText('Anna');
  await expect(row(page, OFFER)).toContainText('Product launch');
  await expect(row(page, OFFER).getByRole('link', { name: /12:04/ })).toHaveAttribute('href', /\/meeting\?id=.*&t=724000/);
  // Only a speaker is known, and no date.
  await expect(row(page, 'Lägg in de svenska texterna i onboardingen')).toContainText('Speaker 2');
  await expect(row(page, 'Lägg in de svenska texterna i onboardingen').getByLabel('no date')).toBeVisible();
  // A quote from the notes and no assignee.
  const notes = row(page, 'Undersöka varför exporten är seg');
  await expect(notes).toContainText('from your notes');
  await expect(notes.getByLabel('no assignee')).toBeVisible();
  // The first row has focus.
  await expect(page.getByRole('list', { name: 'Veckomöte produkt' }).getByRole('listitem').first()).toBeFocused();
  // The rail shows how many are waiting.
  await expect(page.getByRole('link', { name: /^Inbox/ })).toContainText('5');
});

test('accepts with Enter onto the suggested board', async ({ page }) => {
  await focusRow(page, OFFER);
  await page.keyboard.press('Enter');
  await expect(row(page, OFFER)).toHaveCount(0);
  await expect(page.getByText('Added to Product launch')).toBeVisible();
  await page.getByRole('button', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/board\?id=.*&task=/);
  const drawer = page.getByRole('complementary', { name: 'Task details' });
  await expect(drawer).toContainText(OFFER);
  await expect(drawer).toContainText('Jag skickar offerten senast fredag.');
});

test('changes board with B then accepts', async ({ page }) => {
  await focusRow(page, OFFER);
  await page.keyboard.press('b');
  await page.getByRole('option', { name: 'Team rituals' }).click();
  await expect(row(page, OFFER)).toContainText('Team rituals');
  await expect(row(page, OFFER)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row(page, OFFER)).toHaveCount(0);
  await expect(page.getByText('Added to Team rituals')).toBeVisible();
});

test('dismisses with Backspace and it stays gone after re-analysis', async ({ page }) => {
  await focusRow(page, OFFER);
  await page.keyboard.press('Backspace');
  await expect(row(page, OFFER)).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Veckomöte produkt' }).getByRole('listitem')).toHaveCount(4);

  const id = await weeklyId(page);
  await page.evaluate(
    (meetingId) => (window as unknown as MockWindow).__cluelessMock.handlers.meeting_reanalyze({ id: meetingId }),
    id,
  );
  await page.reload();
  await expect(page.getByRole('list', { name: 'Veckomöte produkt' }).getByRole('listitem')).toHaveCount(4);
  await expect(row(page, OFFER)).toHaveCount(0);
});

test('dismiss can be undone from the toast', async ({ page }) => {
  const rows = page.getByRole('list', { name: 'Veckomöte produkt' }).getByRole('listitem');
  await focusRow(page, OFFER);
  await page.keyboard.press('Backspace');
  await expect(row(page, OFFER)).toHaveCount(0);
  await expect(page.getByText('Dismissed', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText(OFFER);
  await expect(page.getByRole('link', { name: /^Inbox/ })).toContainText('5');
});

test('several dismissed at once are restored together', async ({ page }) => {
  const rows = page.getByRole('list', { name: 'Veckomöte produkt' }).getByRole('listitem');
  await page.keyboard.press('x');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('x');
  await page.keyboard.press('Backspace');
  await expect(rows).toHaveCount(3);
  await expect(page.getByText('2 dismissed')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(rows).toHaveCount(5);
});

test('holding Backspace dismisses only one', async ({ page }) => {
  const rows = page.getByRole('list', { name: 'Veckomöte produkt' }).getByRole('listitem');
  await expect(rows.first()).toBeFocused();
  for (let i = 0; i < 5; i++) await page.keyboard.down('Backspace');
  await page.keyboard.up('Backspace');
  await expect(rows).toHaveCount(4);
  await page.waitForTimeout(300);
  await expect(rows).toHaveCount(4);
});

test('backspace on the accept-all button does nothing', async ({ page }) => {
  const rows = page.getByRole('list', { name: 'Veckomöte produkt' }).getByRole('listitem');
  const acceptAll = page.getByRole('button', { name: 'Accept all' });
  await acceptAll.focus();
  await page.keyboard.press('Backspace');
  await page.keyboard.press('x');
  await page.keyboard.press('e');
  await expect(rows).toHaveCount(5);
  await expect(page.getByRole('textbox', { name: 'Title' })).toHaveCount(0);
  await expect(page.getByText(/marked/)).toHaveCount(0);
});

test('accept all skips suggestions without a board', async ({ page }) => {
  // Recording and stopping makes a newer meeting with two suggestions, one without a board.
  await page.getByRole('link', { name: 'Meetings', exact: true }).click();
  await page.getByRole('button', { name: /Record/ }).click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByText('Ready', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /^Inbox/ }).click();

  const group = page.getByRole('main').getByRole('region').first();
  await expect(group.getByRole('listitem')).toHaveCount(2);
  await group.getByRole('button', { name: 'Accept all' }).click();
  await expect(page.getByText('Added 1, skipped 1 without a board')).toBeVisible();
  await expect(group.getByRole('listitem')).toHaveCount(1);
  await expect(group.getByLabel('no board')).toBeVisible();
});

test('without a board Enter opens the board picker and then accepts', async ({ page }) => {
  await page.getByRole('link', { name: 'Meetings', exact: true }).click();
  await page.getByRole('button', { name: /Record/ }).click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByText('Ready', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /^Inbox/ }).click();

  const group = page.getByRole('main').getByRole('region').first();
  await focusRow(page, 'Höra av sig efter lunch');
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: 'Team rituals' }).click();
  await expect(page.getByText('Added to Team rituals')).toBeVisible();
  await expect(group.getByRole('listitem')).toHaveCount(1);
});

test('edits the title with E', async ({ page }) => {
  await focusRow(page, OFFER);
  await page.keyboard.press('e');
  const title = page.getByRole('textbox', { name: 'Title' });
  await expect(title).toHaveValue(OFFER);
  // Esc cancels, Enter saves.
  await title.fill('Nope');
  await page.keyboard.press('Escape');
  await expect(row(page, OFFER)).toBeFocused();
  await expect(row(page, 'Nope')).toHaveCount(0);
  await page.keyboard.press('e');
  await page.getByRole('textbox', { name: 'Title' }).fill('Skicka offerten i morgon');
  await page.getByRole('textbox', { name: 'Description' }).fill('Med två prisalternativ');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Skicka offerten i morgon')).toContainText('Med två prisalternativ');
  await expect(row(page, 'Skicka offerten i morgon')).toBeFocused();
});

test('keyboard focus moves to the next row after dismiss', async ({ page }) => {
  const rows = page.getByRole('list', { name: 'Veckomöte produkt' }).getByRole('listitem');
  await expect(rows.first()).toBeFocused();
  await expect(rows.first()).toContainText(OFFER);
  await page.keyboard.press('Backspace');
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toBeFocused();
  await expect(rows.first()).toContainText('Lägg in de svenska texterna i onboardingen');
  // On the last row, focus goes back to the previous one.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press('Backspace');
  await expect(rows).toHaveCount(3);
  await expect(rows.last()).toBeFocused();
});

test('marks several and accepts them with Enter', async ({ page }) => {
  const rows = page.getByRole('list', { name: 'Veckomöte produkt' }).getByRole('listitem');
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press('x');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('x');
  await expect(page.getByText('2 marked')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(3);
  await expect(page.getByText('2 marked')).toHaveCount(0);
  await expect(page.getByText(/^Added 2/)).toBeVisible();
});

test('changes the assignee and the date of a suggestion', async ({ page }) => {
  // A known "today" (and a fresh seed around it), so the calendar opens on October 2026.
  await page.clock.setFixedTime(new Date('2026-10-14T10:00:00'));
  await page.goto('/inbox?mock=reset');
  const r = row(page, EXPORT_PICTURE);
  await r.getByRole('button', { name: /^Assignee/ }).click();
  await page.getByRole('option', { name: 'Erik Johansson' }).click();
  await expect(r).toContainText('Erik');
  await r.getByRole('button', { name: /^Due date/ }).click();
  await page.getByRole('button', { name: 'Next month' }).click();
  await page.getByRole('grid', { name: 'November 2026' }).getByRole('button', { name: / 5 November 2026$/ }).click();
  await expect(r.getByRole('button', { name: /^Due date/ })).toContainText('5 Nov');
});

test('shows one meeting with ?meeting= and the empty state', async ({ page }) => {
  await page.goto(`/inbox?meeting=${await weeklyId(page)}`);
  const rows = page.getByRole('list', { name: 'Veckomöte produkt' }).getByRole('listitem');
  await expect(rows).toHaveCount(5);
  for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
  await expect(rows).toHaveCount(0);
  await expect(page.getByText('No suggestions to review')).toBeVisible();
});
