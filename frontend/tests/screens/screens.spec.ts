import { expect, test, type Page } from '@playwright/test';

/**
 * Screenshots of every screen at 1440×900 and 1280×800, for comparing with the design
 * handoff by eye. Run with `pnpm test:screens`; images land in `screens/` (ignored by
 * git). The clock is frozen so dates and due chips are stable.
 */
const SIZES = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1280x800', width: 1280, height: 800 },
];

const NOW = new Date('2026-10-16T10:00:00');

async function open(page: Page, url: string) {
  await page.clock.setFixedTime(NOW);
  await page.goto(url);
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).or(page.getByRole('combobox', { name: 'New task' }))).toBeVisible();
  await page.waitForTimeout(500);
}

const board = (page: Page) => page.getByRole('link', { name: 'Boards', exact: true }).click();

const SCREENS: { name: string; go: (page: Page) => Promise<void> }[] = [
  { name: '01-all-tasks', go: async (page) => open(page, '/?mock=reset') },
  {
    name: '02-board-kanban',
    go: async (page) => {
      await open(page, '/?mock=reset');
      await board(page);
      await expect(page.getByRole('tabpanel')).toBeVisible();
    },
  },
  {
    name: '03-board-list',
    go: async (page) => {
      await open(page, '/?mock=reset');
      await board(page);
      await page.getByRole('button', { name: 'List' }).click();
      await expect(page.getByRole('table', { name: 'Tasks' })).toBeVisible();
    },
  },
  {
    name: '04-task-drawer',
    go: async (page) => {
      await open(page, '/?mock=reset');
      await board(page);
      await page.getByRole('button', { name: 'Fix signup email that never arrives', exact: true }).click();
      await expect(page.getByRole('complementary', { name: 'Task details' })).toBeVisible();
    },
  },
  { name: '04b-date-picker', go: datePicker },
  {
    name: '05-board-settings',
    go: async (page) => {
      await open(page, '/?mock=reset');
      await board(page);
      await page.getByRole('button', { name: 'Board settings' }).click();
      await expect(page.getByRole('region', { name: 'Property library' })).toBeVisible();
    },
  },
  {
    name: '06-palette',
    go: async (page) => {
      await open(page, '/?mock=reset');
      await board(page);
      await page.keyboard.press('Meta+k');
      await page.getByRole('combobox', { name: 'Search' }).fill('launch');
    },
  },
  {
    name: '07-quick-add',
    go: async (page) => {
      await open(page, '/quick-add?mock=reset');
      await page.getByRole('combobox', { name: 'New task' }).fill('Renew domain fri !high #home @maya');
    },
  },
  {
    name: '08-first-run',
    go: async (page) => {
      await open(page, '/?mock=reset');
      await page.evaluate(() => {
        const key = 'clueless.mock.v1';
        const db = JSON.parse(localStorage.getItem(key) ?? '{}');
        Object.assign(db, { boards: [], columns: [], boardTasks: [], listSettings: {} });
        localStorage.setItem(key, JSON.stringify(db));
        localStorage.removeItem('clueless.ui.lastBoard');
      });
      await open(page, '/boards');
      await expect(page.getByRole('heading', { name: 'Every client gets a folder' })).toBeVisible();
    },
  },
  { name: '09-people', go: async (page) => open(page, '/people?mock=reset&id=me') },
  { name: '10-property-library', go: async (page) => open(page, '/properties?mock=reset') },
  {
    name: '11-shortcuts',
    go: async (page) => {
      await open(page, '/?mock=reset');
      await page.keyboard.press('Shift+?');
      await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    },
  },
  {
    name: '12-meetings',
    go: async (page) => {
      await open(page, '/meetings?mock=reset');
      await expect(page.getByRole('combobox', { name: 'Microphone' })).toBeVisible();
    },
  },
  { name: '13-recording', go: recording },
  {
    name: '14-meeting',
    go: async (page) => {
      await open(page, '/meetings?mock=reset');
      await page.getByRole('list', { name: 'Meetings' }).getByRole('link').first().click();
      await expect(page.getByRole('list', { name: 'Transcript' })).toBeVisible();
      // The analysis on the left; a timestamp marks its line in the transcript.
      await page.getByRole('button', { name: 'Go to 09:30 in the transcript' }).click();
    },
  },
  { name: '14b-correction', go: correction },
  {
    name: '15-who-is-who',
    go: async (page) => {
      await open(page, '/meetings?mock=reset');
      await page.getByRole('list', { name: 'Meetings' }).getByRole('link').first().click();
      await expect(page.getByRole('region', { name: "Who's who?" })).toBeVisible();
    },
  },
  {
    name: '16-settings',
    go: async (page) => {
      await open(page, '/settings?mock=reset');
      await expect(page.getByRole('heading', { name: 'Summary model' })).toBeVisible();
      await expect(page.getByRole('combobox', { name: 'Microphone' })).toBeVisible();
    },
  },
  { name: '16c-word-list', go: wordList },
  {
    name: '16b-dropdown',
    go: async (page) => {
      await open(page, '/settings?mock=reset');
      await page.getByRole('region', { name: 'Recording', exact: true }).getByRole('combobox', { name: 'Microphone' }).click();
      await expect(page.getByRole('listbox')).toBeVisible();
    },
  },
  {
    name: '17-inbox',
    go: async (page) => {
      await open(page, '/inbox?mock=reset');
      await expect(page.getByRole('list', { name: 'Veckomöte produkt' }).getByRole('listitem')).toHaveCount(5);
    },
  },
];

async function recording(page: Page) {
  await open(page, '/meetings?mock=reset');
  await page.getByRole('button', { name: /Record/ }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Microphone' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Notes' }).fill('Ask about the offer\nSend the draft on Friday');
}

/** A corrected line with the prompt under it, and the "transcript has changed" banner. */
async function correction(page: Page) {
  await open(page, '/meetings?mock=reset');
  await page.getByRole('list', { name: 'Meetings' }).getByRole('link').first().click();
  await page.getByRole('button', { name: 'Edit line at 29:00' }).click();
  const editor = page.getByRole('textbox', { name: 'Line at 29:00' });
  await editor.fill('Exportjobbet är fortfarande seg.');
  await editor.press('Enter');
  await expect(page.getByRole('group', { name: 'Correction' })).toBeVisible();
  await page.getByRole('group', { name: 'Correction' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
}

/** Settings scrolled to the word list, with a few entries and a left-out line. */
async function wordList(page: Page) {
  await open(page, '/settings?mock=reset');
  const region = page.getByRole('region', { name: 'Word list', exact: true });
  const field = region.getByRole('textbox', { name: 'New word' });
  for (const text of ['Clueless', 'Wennersten', 'Kungsholmen Strandpromenad Konferensanläggning']) {
    await field.fill(text);
    await field.press('Enter');
  }
  await expect(region.getByRole('listitem')).toHaveCount(3);
  await page.evaluate(() => ((window as unknown as { __cluelessMockLeftOut: string[] }).__cluelessMockLeftOut = ['Alfa', 'Beta']));
  await field.fill('Gamma');
  await field.press('Enter');
  await expect(region.getByText('2 entries don')).toBeVisible();
  await region.evaluate((el) => el.scrollIntoView({ block: 'center' }));
}

async function datePicker(page: Page) {
  await open(page, '/?mock=reset');
  await board(page);
  await page.getByRole('button', { name: 'Fix signup email that never arrives', exact: true }).click();
  const drawer = page.getByRole('complementary', { name: 'Task details' });
  await expect(drawer).toBeVisible();
  // Clicking while the drawer still slides in scrolls it (Playwright scrolls the target into view).
  await page.waitForTimeout(400);
  await drawer.getByRole('button', { name: 'Due for Fix signup email that never arrives' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
}

// The recording view sits next to a call, so it also gets a narrow window.
test('400x800 13-recording', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await recording(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'screens/400x800/13-recording.png' });
});

test('400x800 14b-correction', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await correction(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'screens/400x800/14b-correction.png' });
});

// A line being edited, before it is saved.
test('400x800 14c-line-editing', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await open(page, '/meetings?mock=reset');
  await page.getByRole('list', { name: 'Meetings' }).getByRole('link').first().click();
  await page.getByRole('button', { name: 'Edit line at 29:00' }).click();
  await page.getByRole('textbox', { name: 'Line at 29:00' }).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'screens/400x800/14c-line-editing.png' });
});

test('400x800 16c-word-list', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await wordList(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'screens/400x800/16c-word-list.png' });
});

// Boards need a wider window; the inbox shows the calendar in a narrow one.
test('400x800 04b-date-picker', async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 });
  await open(page, '/inbox?mock=reset');
  await page.getByRole('button', { name: /^Due date/ }).last().click();
  await expect(page.getByRole('grid')).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'screens/400x800/04b-date-picker.png' });
});

for (const size of SIZES) {
  for (const screen of SCREENS) {
    test(`${size.name} ${screen.name}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await screen.go(page);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `screens/${size.name}/${screen.name}.png` });
    });
  }
}
