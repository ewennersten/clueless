import { expect, test, type Page } from '@playwright/test';

import { emitMock } from './helpers';

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as unknown as { __errors: string[] }).__errors = errors;
  await page.goto('/mic-prompt?mock=reset');
});

test.afterEach(async ({ page }) => {
  expect((page as unknown as { __errors: string[] }).__errors, 'uncaught page errors').toEqual([]);
});

const answers = (page: Page) => page.evaluate(() => (window as unknown as { __micPromptAnswers?: string[] }).__micPromptAnswers);

test('the banner names the app and records on click', async ({ page }) => {
  await emitMock(page, 'clueless://mic-prompt', { bundleId: 'com.microsoft.teams2', name: 'Microsoft Teams' });
  await expect(page.getByText('Microsoft Teams is using the microphone')).toBeVisible();
  await expect(page.locator('b', { hasText: 'Microsoft Teams' })).toBeVisible();
  await expect(page.getByText('Record the meeting?')).toBeVisible();
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  await expect.poll(() => answers(page)).toEqual(['record']);
});

test("with a name, Don't ask for the app is answered as ignore", async ({ page }) => {
  await emitMock(page, 'clueless://mic-prompt', { bundleId: 'com.microsoft.teams2', name: 'Microsoft Teams' });
  await page.getByRole('button', { name: "Don't ask for Microsoft Teams" }).click();
  await expect.poll(() => answers(page)).toEqual(['ignore']);
});

test('without a name it hides the ignore button', async ({ page }) => {
  await emitMock(page, 'clueless://mic-prompt', { bundleId: 'com.apple.WebKit.GPU', name: null });
  await expect(page.getByText('The microphone is in use')).toBeVisible();
  await expect(page.getByRole('button', { name: /Don't ask/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect.poll(() => answers(page)).toEqual(['later']);
});
