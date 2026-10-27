import { expect, test } from '@playwright/test';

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
