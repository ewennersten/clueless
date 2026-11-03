import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as unknown as { __errors: string[] }).__errors = errors;
  await page.goto('/?mock=reset');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await page.getByRole('link', { name: 'Meetings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Meetings' })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect((page as unknown as { __errors: string[] }).__errors, 'uncaught page errors').toEqual([]);
});

const meetings = (page: Page) => page.getByRole('list', { name: 'Meetings' }).getByRole('listitem');
const lines = (page: Page) => page.getByRole('list', { name: 'Transcript' }).getByRole('listitem');
const banner = (page: Page) => page.getByText('The transcript has changed — run the analysis again to update the summary and suggestions.');
const prompt = (page: Page) => page.getByRole('group', { name: 'Correction' });

async function openWeekly(page: Page) {
  await meetings(page).first().getByRole('link').click();
  await expect(page).toHaveURL(/\/meeting\?id=/);
  await expect(lines(page)).toHaveCount(21);
}

/** Edit the 29:00 line "Exporten är fortfarande seg." to start with `word` and save with Enter. */
async function correctExport(page: Page, word = 'Exportjobbet') {
  await page.getByRole('button', { name: 'Edit line at 29:00' }).click();
  const editor = page.getByRole('textbox', { name: 'Line at 29:00' });
  await expect(editor).toBeFocused();
  await editor.fill(`${word} är fortfarande seg.`);
  await editor.press('Enter');
  await expect(editor).toHaveCount(0);
}

test('corrects a word in one line', async ({ page }) => {
  await openWeekly(page);
  await expect(banner(page)).toHaveCount(0);
  await correctExport(page);
  await expect(lines(page).filter({ hasText: /Exportjobbet är fortfarande seg\./ })).toHaveCount(1);
  await expect(page.getByText('Line corrected')).toBeVisible();
  await expect(banner(page)).toBeVisible();
  // The banner carries the re-run; the analysis didn't start by itself.
  await expect(page.getByRole('button', { name: 'Run analysis again' })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible();

  // Search finds the corrected word.
  await page.getByRole('link', { name: 'Meetings', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search meetings' }).fill('exportjobbet');
  await expect(meetings(page)).toHaveCount(1);
  await expect(meetings(page).first()).toContainText('Veckomöte produkt');
});

test('the banner re-runs the analysis', async ({ page }) => {
  await openWeekly(page);
  await correctExport(page);
  await page.getByRole('status').filter({ hasText: 'The transcript has changed' }).getByRole('button', { name: 'Run analysis again' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run analysis again' }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run analysis again' })).toHaveCount(1);
  // The corrected transcript stays.
  await expect(lines(page).filter({ hasText: /Exportjobbet är fortfarande seg\./ })).toHaveCount(1);
});

test('replaces everywhere with the count shown', async ({ page }) => {
  await openWeekly(page);
  await correctExport(page);
  // Enter carries the keyboard into the prompt.
  const replace = prompt(page).getByRole('button', { name: 'Replace «Exporten» with «Exportjobbet» in 2 more places' });
  await expect(replace).toBeFocused();
  await replace.click();
  await expect(prompt(page)).toHaveCount(0);
  await expect(page.getByText('Replaced in 2 lines')).toBeVisible();
  await expect(lines(page).filter({ hasText: /exportjobbet/i })).toHaveCount(3);
  await expect(lines(page).filter({ hasText: /den långsamma exportjobbet\./ })).toHaveCount(1);
  await expect(lines(page).filter({ hasText: /Sist ut är exportjobbet\./ })).toHaveCount(1);
  // The question's quote follows the transcript.
  await expect(page.getByText(/“Sist ut är exportjobbet\. Det är flera som har klagat\.”/)).toBeVisible();
});

test('a double click on Replace runs it once', async ({ page }) => {
  await openWeekly(page);
  await correctExport(page);
  // Slow IPC: the first call is still in flight when the second click lands.
  await page.evaluate(() => ((window as unknown as { __cluelessMockLatency: number }).__cluelessMockLatency = 300));
  await prompt(page).getByRole('button', { name: /^Replace/ }).dblclick();
  await expect(page.getByText('Replaced in 2 lines')).toHaveCount(1);
  await expect(page.getByText('Replaced in 0 lines')).toHaveCount(0);
  // Give a (wrongly) second call time to answer.
  await page.waitForTimeout(600);
  await expect(page.getByText('Replaced in 0 lines')).toHaveCount(0);
});

test('a quote follows an edit that drops a word', async ({ page }) => {
  await openWeekly(page);
  await page.getByRole('button', { name: 'Edit line at 27:10' }).click();
  const editor = page.getByRole('textbox', { name: 'Line at 27:10' });
  await editor.fill('Sist ut är exporten. Det är flera som klagat.');
  await editor.press('Enter');
  await expect(editor).toHaveCount(0);
  await expect(page.getByText(/“Sist ut är exporten\. Det är flera som klagat\.”/)).toBeVisible();
});

test('adds the word to the word list from the prompt', async ({ page }) => {
  await openWeekly(page);
  await correctExport(page);
  const box = prompt(page).getByRole('checkbox', { name: 'Add «Exportjobbet» to the word list' });
  await expect(box).not.toBeChecked();
  await box.check();
  await prompt(page).getByRole('button', { name: 'Done' }).click();
  await expect(prompt(page)).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => (JSON.parse(localStorage.getItem('clueless.mock.v1') ?? '{}').vocabulary ?? []).map((v: { text: string }) => v.text)),
    )
    .toEqual(['Exportjobbet']);
});

test('undo restores the lines', async ({ page }) => {
  const toastUndo = (text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text }).getByRole('button', { name: 'Undo' });
  await openWeekly(page);
  // A single correction's undo puts the line back and the banner goes away.
  await correctExport(page);
  await expect(banner(page)).toBeVisible();
  await toastUndo('Line corrected').click();
  await expect(lines(page).filter({ hasText: /Exporten är fortfarande seg\./ })).toHaveCount(1);
  await expect(lines(page).filter({ hasText: /exportjobbet/i })).toHaveCount(0);
  await expect(banner(page)).toHaveCount(0);

  // The replace-all toast's undo puts the two other lines back; the first correction stays.
  await correctExport(page);
  await prompt(page).getByRole('button', { name: /^Replace/ }).click();
  await expect(lines(page).filter({ hasText: /exportjobbet/i })).toHaveCount(3);
  await toastUndo('Replaced in 2 lines').click();
  await expect(lines(page).filter({ hasText: /exportjobbet/i })).toHaveCount(1);
  await expect(banner(page)).toBeVisible();
});

test('replaces what the filter finds, with undo', async ({ page }) => {
  await openWeekly(page);
  await page.getByRole('searchbox', { name: 'Filter transcript' }).fill('Skåne');
  await expect(lines(page)).toHaveCount(3);
  const toggle = page.getByRole('button', { name: 'Replace…' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const field = page.getByRole('textbox', { name: 'Replace with' });
  await expect(field).toBeFocused();
  const go = page.getByRole('button', { name: 'Replace all' });
  await expect(go).toBeDisabled();
  await field.fill('Blekinge');
  await expect(go).toBeEnabled();
  await go.click();
  await expect(page.getByText('Replaced in 3 lines')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Replace with' })).toHaveCount(0);
  await expect(page.getByRole('searchbox', { name: 'Filter transcript' })).toHaveValue('');
  await expect(lines(page)).toHaveCount(21);
  await expect(lines(page).filter({ hasText: 'Blekinge' })).toHaveCount(3);
  await expect(lines(page).filter({ hasText: 'Skåne' })).toHaveCount(0);

  await page.locator('[data-sonner-toast]').filter({ hasText: 'Replaced in 3 lines' }).getByRole('button', { name: 'Undo' }).click();
  await expect(lines(page).filter({ hasText: 'Skåne' })).toHaveCount(3);
  await expect(lines(page).filter({ hasText: 'Blekinge' })).toHaveCount(0);
});

test('the replace bar needs a different replacement, and Escape closes it', async ({ page }) => {
  await openWeekly(page);
  await page.getByRole('searchbox', { name: 'Filter transcript' }).fill('Skåne');
  const toggle = page.getByRole('button', { name: 'Replace…' });
  await toggle.click();
  const field = page.getByRole('textbox', { name: 'Replace with' });
  const go = page.getByRole('button', { name: 'Replace all' });
  await expect(go).toBeDisabled();
  await field.fill('  ');
  await expect(go).toBeDisabled();
  await field.fill(' Skåne ');
  await expect(go).toBeDisabled();
  // Only the case differs: that is a real fix.
  await field.fill('skåne');
  await expect(go).toBeEnabled();
  await field.fill('Blekinge');
  await expect(go).toBeEnabled();
  // No line's text matches: nothing to replace.
  const filter = page.getByRole('searchbox', { name: 'Filter transcript' });
  await filter.fill('Nowhere');
  await expect(go).toBeDisabled();
  // A speaker's name shows the line but is not text to replace.
  await filter.fill('Lindqvist');
  await expect(lines(page).first()).toBeVisible();
  await expect(go).toBeDisabled();
  await field.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('Enter in the replacement field replaces, and a case-only fix rewrites the lines', async ({ page }) => {
  await openWeekly(page);
  await page.getByRole('searchbox', { name: 'Filter transcript' }).fill('skåne');
  await page.getByRole('button', { name: 'Replace…' }).click();
  const field = page.getByRole('textbox', { name: 'Replace with' });
  await field.fill('SKÅNE');
  await field.press('Enter');
  await expect(page.getByText('Replaced in 3 lines')).toBeVisible();
  await expect(lines(page).filter({ hasText: /SKÅNE/ })).toHaveCount(3);
  await expect(lines(page).filter({ hasText: /Skåne/ })).toHaveCount(0);
});

test('a double click on Replace all runs it once', async ({ page }) => {
  await openWeekly(page);
  await page.getByRole('searchbox', { name: 'Filter transcript' }).fill('Skåne');
  await page.getByRole('button', { name: 'Replace…' }).click();
  await page.getByRole('textbox', { name: 'Replace with' }).fill('Blekinge');
  await page.evaluate(() => ((window as unknown as { __cluelessMockLatency: number }).__cluelessMockLatency = 300));
  await page.getByRole('button', { name: 'Replace all' }).dblclick();
  await expect(page.getByText('Replaced in 3 lines')).toHaveCount(1);
  await page.waitForTimeout(600);
  await expect(page.getByText('Replaced in 0 lines')).toHaveCount(0);
});

test('adds the replacement to the word list from the replace bar', async ({ page }) => {
  await openWeekly(page);
  await page.getByRole('searchbox', { name: 'Filter transcript' }).fill('Skåne');
  await page.getByRole('button', { name: 'Replace…' }).click();
  await page.getByRole('textbox', { name: 'Replace with' }).fill('Blekinge');
  await page.getByRole('checkbox', { name: 'Add to word list' }).check();
  await page.getByRole('button', { name: 'Replace all' }).click();
  await expect(page.getByText('Replaced in 3 lines')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => (JSON.parse(localStorage.getItem('clueless.mock.v1') ?? '{}').vocabulary ?? []).map((v: { text: string }) => v.text)),
    )
    .toEqual(['Blekinge']);
});

test('undoing every correction takes the banner away', async ({ page }) => {
  await openWeekly(page);
  await correctExport(page);
  await page.getByRole('button', { name: 'Edit line at 27:10' }).click();
  const editor = page.getByRole('textbox', { name: 'Line at 27:10' });
  await editor.fill('Sist ut är exporten. Det är flera som klagat.');
  await editor.press('Enter');
  await expect(editor).toHaveCount(0);
  const undos = page.locator('[data-sonner-toast]').filter({ hasText: 'Line corrected' }).getByRole('button', { name: 'Undo' });
  await expect(undos).toHaveCount(2);
  await undos.first().click();
  await expect(banner(page)).toBeVisible();
  await expect(undos).toHaveCount(1);
  await undos.first().click();
  await expect(lines(page).filter({ hasText: /Exporten är fortfarande seg\./ })).toHaveCount(1);
  await expect(banner(page)).toHaveCount(0);
});

test('escape cancels', async ({ page }) => {
  await openWeekly(page);
  await page.getByRole('button', { name: 'Edit line at 29:00' }).click();
  const editor = page.getByRole('textbox', { name: 'Line at 29:00' });
  await editor.fill('Nope');
  await editor.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(lines(page).filter({ hasText: /Exporten är fortfarande seg\./ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Edit line at 29:00' })).toBeFocused();
  await expect(banner(page)).toHaveCount(0);
});

test('a failed save keeps the draft in the editor', async ({ page }) => {
  await openWeekly(page);
  await page.getByRole('button', { name: 'Edit line at 29:00' }).click();
  const editor = page.getByRole('textbox', { name: 'Line at 29:00' });
  // Only spaces: the command refuses with empty_text.
  await editor.fill('   ');
  await editor.press('Enter');
  await expect(page.getByText('Enter some text.')).toBeVisible();
  await expect(editor).toHaveValue('   ');
  await expect(editor).toBeFocused();
  // The draft can still be fixed and saved.
  await editor.fill('Exportjobbet är fortfarande seg.');
  await editor.press('Enter');
  await expect(editor).toHaveCount(0);
  await expect(lines(page).filter({ hasText: /Exportjobbet är fortfarande seg\./ })).toHaveCount(1);
});

test('clicking the text edits the line; Shift+Enter is a new line, blur saves', async ({ page }) => {
  await openWeekly(page);
  await lines(page).filter({ hasText: /Exporten är fortfarande seg\./ }).getByText('Exporten är fortfarande seg.').click();
  const editor = page.getByRole('textbox', { name: 'Line at 29:00' });
  await expect(editor).toBeFocused();
  await editor.press('End');
  await editor.press('Shift+Enter');
  await editor.pressSequentially('Mycket');
  await expect(editor).toHaveValue('Exporten är fortfarande seg.\nMycket');
  await page.getByRole('searchbox', { name: 'Filter transcript' }).click();
  await expect(editor).toHaveCount(0);
  await expect(lines(page).filter({ hasText: 'Mycket' })).toHaveCount(1);
  await expect(banner(page)).toBeVisible();
});

test('no editing while processing', async ({ page }) => {
  await openWeekly(page);
  // The seed meeting, put back into processing (as when its fine pass runs again).
  await page.evaluate(() => {
    const key = 'clueless.mock.v1';
    const db = JSON.parse(localStorage.getItem(key) ?? '{}');
    db.meetings.find((m: { title: string | null }) => m.title === 'Veckomöte produkt').status = 'processing';
    localStorage.setItem(key, JSON.stringify(db));
  });
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('Processing…');
  await expect(lines(page)).toHaveCount(21);
  await expect(page.getByRole('button', { name: /^Edit line/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Replace…' })).toHaveCount(0);
  await lines(page).filter({ hasText: /Exporten är fortfarande seg\./ }).getByText('Exporten är fortfarande seg.').click();
  await expect(page.getByRole('textbox', { name: /^Line at/ })).toHaveCount(0);
});

test("typing n while editing doesn't create a task", async ({ page }) => {
  await openWeekly(page);
  await page.getByRole('button', { name: 'Edit line at 29:00' }).click();
  const editor = page.getByRole('textbox', { name: 'Line at 29:00' });
  await editor.press('End');
  await editor.press('n');
  await expect(editor).toHaveValue('Exporten är fortfarande seg.n');
  await expect(page).toHaveURL(/\/meeting\?id=/);
});

const wordList = (page: Page) => page.getByRole('region', { name: 'Word list', exact: true });

async function openSettings(page: Page) {
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(wordList(page)).toBeVisible();
}

test('adds and removes a word', async ({ page }) => {
  await openSettings(page);
  const list = wordList(page);
  await list.getByRole('textbox', { name: 'New word' }).fill('Clueless');
  await list.getByRole('button', { name: 'Add' }).click();
  await expect(list.getByRole('listitem')).toHaveText(['Clueless']);
  // Enter adds too, and the field is ready for the next word.
  const field = list.getByRole('textbox', { name: 'New word' });
  await expect(field).toHaveValue('');
  await field.fill('Wennersten');
  await field.press('Enter');
  await expect(list.getByRole('listitem')).toHaveCount(2);

  await page.reload();
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByText('Clueless', { exact: true })).toBeVisible();

  await list.getByRole('button', { name: 'Remove «Clueless»' }).click();
  await expect(list.getByText('Clueless', { exact: true })).toHaveCount(0);
  await expect(list.getByRole('listitem')).toHaveText(['Wennersten']);
});

test('duplicate is refused with a message', async ({ page }) => {
  await openSettings(page);
  const list = wordList(page);
  const field = list.getByRole('textbox', { name: 'New word' });
  await field.fill('Clueless');
  await field.press('Enter');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await field.fill('clueless');
  await field.press('Enter');
  await expect(page.getByText("That's already in the word list.")).toBeVisible();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  // The typed text stays so it can be fixed.
  await expect(field).toHaveValue('clueless');
});

test("shows entries that don't fit", async ({ page }) => {
  await expect(page.getByRole('link', { name: 'Settings' })).toBeVisible();
  await page.evaluate(() => ((window as unknown as { __cluelessMockLeftOut: string[] }).__cluelessMockLeftOut = ['Alfa', 'Beta']));
  await openSettings(page);
  await expect(wordList(page).getByText("2 entries don't fit and are left out: Alfa, Beta")).toBeVisible();
});
