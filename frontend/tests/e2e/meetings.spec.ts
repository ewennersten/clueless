import { expect, test } from '@playwright/test';

import { pick } from './helpers';

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as unknown as { __errors: string[] }).__errors = errors;
  // Start every test from the seed data.
  await page.goto('/?mock=reset');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await page.getByRole('link', { name: 'Meetings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Meetings' })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect((page as unknown as { __errors: string[] }).__errors, 'uncaught page errors').toEqual([]);
});

const rows = (page: import('@playwright/test').Page) => page.getByRole('list', { name: 'Meetings' }).getByRole('listitem');

test('starts a recording and writes notes', async ({ page }) => {
  await page.getByRole('button', { name: /Record/ }).click();
  await expect(page).toHaveURL(/\/meeting\?id=/);
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(page.getByRole('timer')).toBeVisible();

  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  await page.getByRole('button', { name: 'Resume' }).click();

  const notes = page.getByRole('textbox', { name: 'Notes' });
  await notes.fill('Ask about the offer');
  // Saved 600 ms after the last keystroke.
  await page.waitForTimeout(900);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Notes' })).toHaveValue('Ask about the offer');

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);
  await expect(page.getByText('Ready', { exact: true })).toBeVisible();
});

test('lists meetings and searches the transcript', async ({ page }) => {
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText('Veckomöte produkt');
  await expect(rows(page).first()).toContainText('48 min');
  await expect(rows(page).last()).toContainText('Rough transcript');

  await page.getByRole('searchbox', { name: 'Search meetings' }).fill('offerten');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Veckomöte produkt');
});

test('shows the model-missing error', async ({ page }) => {
  await page.evaluate(() => {
    (window as unknown as { __cluelessMockMissingModel: boolean }).__cluelessMockMissingModel = true;
  });
  await page.getByRole('button', { name: /Record/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'transcription model' })).toContainText('Saknar modell: pianissimo-sv-int8');
  await expect(page.getByRole('link', { name: 'Open model settings' })).toHaveAttribute('href', '/settings#models');
  await expect(page).toHaveURL(/\/meetings/);
});

const openMeeting = async (page: import('@playwright/test').Page, index: 'first' | 'last') => {
  await rows(page)[index]().getByRole('link').click();
  await expect(page).toHaveURL(/\/meeting\?id=/);
};
const lines = (page: import('@playwright/test').Page) => page.getByRole('list', { name: 'Transcript' }).getByRole('listitem');

test('renames and deletes a meeting', async ({ page }) => {
  await openMeeting(page, 'first');
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toContainText('Veckomöte produkt');
  await expect(page.getByText('48 min')).toBeVisible();

  // Esc cancels, Enter saves.
  await expect(heading.getByRole('button')).toHaveAttribute('title', 'Rename');
  await heading.getByRole('button').click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Nope');
  await page.keyboard.press('Escape');
  await expect(heading).toContainText('Veckomöte produkt');
  await heading.getByRole('button').click();
  await page.getByRole('textbox', { name: 'Title' }).fill('Kvartalsmöte');
  await page.keyboard.press('Enter');
  await expect(heading).toContainText('Kvartalsmöte');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Kvartalsmöte');

  // An empty title goes back to the untitled name.
  await page.getByRole('heading', { level: 1 }).getByRole('button').click();
  await page.getByRole('textbox', { name: 'Title' }).fill('');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/^Meeting /);

  await page.getByRole('button', { name: 'Delete meeting' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Delete the meeting?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Delete meeting' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/meetings$/);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Rough transcript');
});

test('edits the notes', async ({ page }) => {
  await openMeeting(page, 'first');
  const notes = page.getByRole('textbox', { name: 'My notes' });
  await expect(notes).toHaveValue(/Region Skåne vill ha två prisalternativ/);
  await notes.fill('Only this');
  await page.waitForTimeout(900);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'My notes' })).toHaveValue('Only this');
});

test('filters the transcript', async ({ page }) => {
  await openMeeting(page, 'first');
  await expect(lines(page)).toHaveCount(21);
  await expect(lines(page).first()).toContainText('00:08');
  await expect(lines(page).first()).toContainText('Me');
  await expect(lines(page).nth(8)).toContainText('Anna');
  await expect(lines(page).nth(10)).toContainText('Speaker 2');

  const filter = page.getByRole('searchbox', { name: 'Filter transcript' });
  await filter.fill('OFFERT');
  await expect(lines(page)).toHaveCount(3);
  await expect(page.locator('mark').first()).toHaveText(/offert/i);

  // The speaker's name counts too.
  await filter.fill('speaker 2');
  await expect(lines(page)).toHaveCount(5);

  await filter.fill('zzz');
  await expect(lines(page)).toHaveCount(0);
  await expect(page.getByText('No lines match.')).toBeVisible();
});

const whoIsWho = (page: import('@playwright/test').Page) => page.getByRole('region', { name: "Who's who?" });

test('names a speaker and the transcript shows the name', async ({ page }) => {
  await openMeeting(page, 'first');
  const box = whoIsWho(page);
  await expect(box).toBeVisible();
  // The unnamed speaker with a couple of their lines; Anna is already Speaker 1.
  await expect(box).toContainText('Speaker 2');
  await expect(box).toContainText('“Jag har gått igenom skärmbilderna i onboardingen');
  await expect(lines(page).nth(10)).toContainText('Speaker 2');

  await box.getByRole('button', { name: 'Person for Speaker 2' }).click();
  await page.getByRole('option', { name: 'Erik Johansson' }).click();

  // Everyone on the call is named, so the box goes away and the transcript shows the name.
  await expect(box).toHaveCount(0);
  await expect(lines(page).nth(10)).toContainText('Erik');
  await page.reload();
  await expect(lines(page).nth(10)).toContainText('Erik');
  await expect(whoIsWho(page)).toHaveCount(0);
});

test('skip hides the box', async ({ page }) => {
  await openMeeting(page, 'first');
  await whoIsWho(page).getByRole('button', { name: 'Skip' }).click();
  await expect(whoIsWho(page)).toHaveCount(0);
  await expect(lines(page).nth(10)).toContainText('Speaker 2');
  await page.reload();
  await expect(lines(page)).toHaveCount(21);
  await expect(whoIsWho(page)).toHaveCount(0);
});

test('creates a new person from the picker', async ({ page }) => {
  await openMeeting(page, 'first');
  const box = whoIsWho(page);
  await box.getByRole('button', { name: 'Person for Speaker 2' }).click();
  await page.getByRole('option', { name: 'New person…' }).click();
  await box.getByRole('textbox', { name: 'Name of the new person' }).fill('Sofia Berg');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect(lines(page).nth(10)).toContainText('Sofia Berg');
});

test('a long Who is who list scrolls inside its box and leaves the analysis in view', async ({ page }) => {
  await openMeeting(page, 'first');
  // Add 12 more unnamed speakers to the meeting; the last one only said ".".
  await page.evaluate(() => {
    type Db = { meetings: { id: string; title: string }[]; meetingSpeakers: object[]; segments: object[] };
    const key = 'clueless.mock.v1';
    const db = JSON.parse(window.localStorage.getItem(key)!) as Db;
    const meetingId = db.meetings.find((m) => m.title === 'Veckomöte produkt')!.id;
    for (let ordinal = 3; ordinal <= 14; ordinal++) {
      const speakerId = crypto.randomUUID();
      db.meetingSpeakers.push({ id: speakerId, meetingId, channel: 'system', ordinal, personId: null, lines: [] });
      db.segments.push({
        id: crypto.randomUUID(),
        meetingId,
        speakerId,
        channel: 'system',
        pass: 'fine',
        startMs: ordinal * 100_000,
        endMs: ordinal * 100_000 + 3000,
        text: ordinal === 14 ? '.' : `jag är talare nummer ${ordinal} i samtalet`,
      });
    }
    window.localStorage.setItem(key, JSON.stringify(db));
  });
  await page.reload();

  const box = whoIsWho(page);
  await expect(box).toContainText('Speaker 14');
  await expect(box.getByText('No lines')).toHaveCount(1);
  await expect(box.getByRole('button', { name: 'Skip' })).toBeVisible();

  const list = box.getByRole('list');
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  expect(await list.evaluate((el) => el.clientHeight)).toBeLessThanOrEqual(0.4 * 900 + 1);
  // The analysis below the box is still on screen.
  await expect(page.getByRole('heading', { name: 'Summary' })).toBeInViewport();
});

test('a rough meeting has no Who is who box', async ({ page }) => {
  await openMeeting(page, 'last');
  await expect(lines(page)).toHaveCount(5);
  await expect(whoIsWho(page)).toHaveCount(0);
});

const mode = (page: import('@playwright/test').Page) => page.getByRole('combobox', { name: 'Meeting', exact: true });

test('hybrid meeting names room voices', async ({ page }) => {
  await page.getByRole('button', { name: /Record/ }).click();
  await expect(mode(page)).toContainText('Remote');
  await pick(page, mode(page), 'Hybrid');
  await expect(mode(page)).toContainText('Hybrid');
  await page.reload();
  await expect(mode(page)).toContainText('Hybrid');

  await page.getByRole('button', { name: 'Stop' }).click();
  const box = whoIsWho(page);
  const rowsIn = box.getByRole('listitem');
  await expect(rowsIn).toHaveCount(3);
  await expect(rowsIn.nth(0)).toContainText('Room 1');
  await expect(rowsIn.nth(1)).toContainText('Room 2');
  await expect(rowsIn.nth(2)).toContainText('Speaker 1');
  await expect(box).toContainText('Pick Me for your own voice in the room.');
  await expect(lines(page).nth(0)).toContainText('Room 1');
  // Room speech outside every voice is "Room": shown in the transcript, never offered for naming.
  const leftover = lines(page).filter({ hasText: 'Jag tar det.' });
  await expect(leftover).toContainText('Room');
  await expect(leftover).not.toContainText(/Room \d|Me/);

  await box.getByRole('button', { name: 'Person for Room 1' }).click();
  await page.getByRole('option', { name: /^Me\b/ }).click();
  await expect(lines(page).nth(0)).toContainText('Me');
  await expect(lines(page).nth(0)).not.toContainText('Room');
  await expect(box.getByRole('listitem').filter({ hasText: 'Room 2' })).toBeVisible();

  // "Room" never blocks the box from finishing.
  await box.getByRole('button', { name: 'Person for Room 2' }).click();
  await page.getByRole('option', { name: /Anna Lindqvist/ }).click();
  await box.getByRole('button', { name: 'Person for Speaker 1' }).click();
  await page.getByRole('option', { name: /Erik Johansson/ }).click();
  await expect(whoIsWho(page)).toHaveCount(0);
  await expect(leftover).toContainText('Room');
});

test('a remote recording has no room voices and its mic line is Me', async ({ page }) => {
  await page.getByRole('button', { name: /Record/ }).click();
  await expect(mode(page)).toContainText('Remote');
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(lines(page).nth(0)).toContainText('Me');
  await expect(page.getByText('Room', { exact: false })).toHaveCount(0);
  // The system speaker is still unnamed, but Me is not offered for it.
  await whoIsWho(page).getByRole('button', { name: 'Person for Speaker 1' }).click();
  await expect(page.getByRole('option', { name: /^Me\b/ })).toHaveCount(0);
});

test('rough meeting shows the note', async ({ page }) => {
  await openMeeting(page, 'last');
  await expect(page.getByText('Rough transcript — the high-accuracy pass failed')).toBeVisible();
  await expect(lines(page)).toHaveCount(5);
  // Live mic lines are Me; live system lines have no speaker.
  await expect(lines(page).nth(0)).toContainText('Me');
  await expect(lines(page).nth(1)).toContainText('—');
  await expect(lines(page).nth(1)).toContainText('Bilderna är klara');
});

test('?t= scrolls to and marks the line', async ({ page }) => {
  await openMeeting(page, 'first');
  await page.goto(`${page.url()}&t=725000`);
  const line = lines(page).filter({ hasText: 'Jag skickar offerten senast fredag.' });
  await expect(line).toHaveAttribute('data-highlight', 'true');
  await expect(line).toBeInViewport();
  // The mark fades.
  await expect(line).not.toHaveAttribute('data-highlight', 'true', { timeout: 5000 });
});

test('a meeting still being processed shows the progress line and keeps the notes editable', async ({ page }) => {
  await page.evaluate(() => {
    (window as unknown as { __cluelessMockStopStatus: string }).__cluelessMockStopStatus = 'processing';
  });
  await page.getByRole('button', { name: /Record/ }).click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('status')).toHaveText('Processing…');
  const notes = page.getByRole('textbox', { name: 'My notes' });
  await notes.fill('Written while processing');
  await page.waitForTimeout(900);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'My notes' })).toHaveValue('Written while processing');
});

test('timestamp highlights the transcript line', async ({ page }) => {
  await openMeeting(page, 'first');
  await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible();
  await expect(page.getByText('Genomgång av offerten till Region Skåne, onboarding')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Decisions' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Open questions' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Vem äger exporten?' }).getByText('“Sist ut är exporten. Det är flera som har klagat.”')).toBeVisible();

  const decision = page.getByRole('listitem').filter({ hasText: 'Två prisalternativ i offerten' });
  // The quote is the evidence and is always shown, with the way to its line.
  await expect(decision.getByText('“Då gör vi ett med fast pris och ett med pris per användare.”')).toBeVisible();
  await decision.getByRole('button', { name: 'Go to 09:30 in the transcript' }).click();
  const line = lines(page).filter({ hasText: 'Då gör vi ett med fast pris' });
  await expect(line).toHaveAttribute('data-highlight', 'true');
  await expect(line).toBeInViewport();
});

test('drawer source opens the meeting at the quote', async ({ page }) => {
  await page.getByRole('link', { name: /^Inbox/ }).click();
  const offer = page.getByRole('listitem').filter({ hasText: 'Skicka offerten till Region Skåne' });
  await offer.getByText('Skicka offerten till Region Skåne', { exact: true }).click();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Open' }).click();
  const drawer = page.getByRole('complementary', { name: 'Task details' });
  const link = drawer.getByRole('link', { name: 'From the meeting Veckomöte produkt' });
  await expect(link).toHaveAttribute('href', /\/meeting\?id=.*&t=724000/);
  await expect(drawer.getByRole('blockquote')).toContainText('Jag skickar offerten senast fredag.');
  await link.click();
  await expect(page).toHaveURL(/\/meeting\?id=.*&t=724000/);
  const line = lines(page).filter({ hasText: 'Jag skickar offerten senast fredag.' });
  await expect(line).toHaveAttribute('data-highlight', 'true');
});

test('re-run analysis replaces pending suggestions', async ({ page }) => {
  await openMeeting(page, 'first');
  const waiting = page.getByRole('link', { name: 'Review' });
  await expect(page.getByText('5 suggestions waiting in the inbox')).toBeVisible();
  await expect(waiting).toHaveAttribute('href', /\/inbox\?meeting=/);

  // Dismiss one in the inbox; a re-run keeps it dismissed and puts the rest back.
  await waiting.click();
  await page.getByRole('listitem').filter({ hasText: 'Skicka offerten till Region Skåne' }).getByText('Skicka offerten till Region Skåne', { exact: true }).click();
  await page.keyboard.press('Backspace');
  await page.goBack();
  await expect(page.getByText('4 suggestions waiting in the inbox')).toBeVisible();

  await page.getByRole('button', { name: 'Run analysis again' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Replaces the summary, decisions and pending suggestions');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Run analysis again' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run analysis again' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('4 suggestions waiting in the inbox')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Decisions' })).toBeVisible();
});

test('re-run analysis is disabled while the meeting is processing', async ({ page }) => {
  await page.evaluate(() => {
    (window as unknown as { __cluelessMockStopStatus: string }).__cluelessMockStopStatus = 'processing';
  });
  await page.getByRole('button', { name: /Record/ }).click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('status')).toHaveText('Processing…');
  await expect(page.getByRole('button', { name: 'Run analysis again' })).toBeDisabled();
});

test('analysis failure shows a warning with re-run', async ({ page }) => {
  await openMeeting(page, 'first');
  await page.evaluate(() => {
    (window as unknown as { __cluelessMockAnalysisError: boolean }).__cluelessMockAnalysisError = true;
  });
  await page.getByRole('button', { name: 'Run analysis again' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run analysis again' }).click();
  const warning = page.getByRole('alert').filter({ hasText: 'The analysis failed' });
  await expect(warning).toBeVisible();
  // The raw error is only a tooltip.
  await expect(warning).toHaveAttribute('title', /analysis_failed/);
  await expect(page.getByText('analysis_failed', { exact: false })).toHaveCount(0);

  await page.evaluate(() => {
    (window as unknown as { __cluelessMockAnalysisError: boolean }).__cluelessMockAnalysisError = false;
  });
  await warning.getByRole('button', { name: 'Run analysis again' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Run analysis again' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The analysis failed' })).toHaveCount(0);
});

test('new person from a search that matches nobody', async ({ page }) => {
  await openMeeting(page, 'first');
  const box = whoIsWho(page);
  const trigger = box.getByRole('button', { name: 'Person for Speaker 2' });
  await trigger.click();
  await page.getByRole('textbox', { name: 'Person for Speaker 2' }).fill('Sofia');
  await expect(page.getByRole('option', { name: 'Erik Johansson' })).toHaveCount(0);
  await page.getByRole('option', { name: 'New person…' }).click();
  const name = box.getByRole('textbox', { name: 'Name of the new person' });
  await expect(name).toHaveValue('Sofia');

  // Esc leaves the field, returns focus to the picker and does not close anything else.
  await page.keyboard.press('Escape');
  await expect(name).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(box).toBeVisible();

  await trigger.click();
  await page.getByRole('textbox', { name: 'Person for Speaker 2' }).fill('Sofia');
  await page.getByRole('option', { name: 'New person…' }).click();
  await box.getByRole('textbox', { name: 'Name of the new person' }).fill('Sofia Berg');
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect(lines(page).nth(10)).toContainText('Sofia Berg');
});

const JABRA = 'Jabra Evolve2 65';
const BUILT_IN = 'MacBook Pro-mikrofon';
const mic = (page: import('@playwright/test').Page) => page.getByRole('combobox', { name: 'Microphone' });

test('picks a microphone before recording', async ({ page }) => {
  await expect(mic(page)).toHaveText('System default');
  await pick(page, mic(page), JABRA);
  await expect(mic(page)).toHaveText(JABRA);
  await page.reload();
  await expect(mic(page)).toHaveText(JABRA);

  // Settings shows the same saved choice.
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('region', { name: 'Recording', exact: true }).getByRole('combobox', { name: 'Microphone' })).toHaveText(JABRA);
});

test('switches microphone during a recording', async ({ page }) => {
  await page.getByRole('button', { name: /Record/ }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(mic(page)).toHaveText(BUILT_IN);
  const before = await page.getByRole('timer').textContent();
  await page.evaluate(() => ((window as unknown as { __cluelessMockLatency: number }).__cluelessMockLatency = 400));

  // While the switch runs, the select shows the new choice (disabled), not the old mic.
  await pick(page, mic(page), JABRA);
  await expect(page.locator('#recording-mic:disabled')).toHaveText(JABRA);
  await expect(mic(page)).toBeEnabled();
  await expect(mic(page)).toHaveText(JABRA);
  // The clock keeps running through the switch.
  await expect(page.getByRole('timer')).not.toHaveText(before ?? '');

  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toHaveCount(0);
});

test('an unplugged microphone shows an error and keeps the current one', async ({ page }) => {
  await page.getByRole('button', { name: /Record/ }).click();
  await expect(page.getByRole('timer')).toBeVisible(); // the recording view, not the Meetings page's picker
  await expect(mic(page)).toHaveText(BUILT_IN);
  await page.evaluate((device) => {
    const w = window as unknown as { __cluelessMockUnplugged: string; __cluelessMockLatency: number };
    w.__cluelessMockUnplugged = device;
    w.__cluelessMockLatency = 400;
  }, `${JABRA} (input)`);

  await pick(page, mic(page), JABRA);
  await expect(page.locator('#recording-mic:disabled')).toHaveText(JABRA);
  await expect(page.getByText("The microphone couldn't be opened")).toBeVisible();
  await expect(mic(page)).toHaveText(BUILT_IN);
  await expect(mic(page)).toBeEnabled();
  await expect(page.getByRole('timer')).toBeVisible();
});

test('settings change during a recording only saves the preference', async ({ page }) => {
  await page.getByRole('button', { name: /Record/ }).click();
  // Wait for the recording view: the Meetings page's picker already shows the open mic, and
  // leaving before the view's navigation lands would drop it from the history.
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(mic(page)).toHaveText(BUILT_IN);

  await page.getByRole('link', { name: 'Settings' }).click();
  const settingsMic = page.getByRole('region', { name: 'Recording', exact: true }).getByRole('combobox', { name: 'Microphone' });
  await pick(page, settingsMic, JABRA);
  await expect(settingsMic).toHaveText(JABRA);

  // The running recording still uses the microphone it opened.
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(mic(page)).toHaveText(BUILT_IN);
});
