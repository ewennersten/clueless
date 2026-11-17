import { expect, test } from '@playwright/test';

import { pick } from './helpers';

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as unknown as { __errors: string[] }).__errors = errors;
  await page.goto('/?mock=reset');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect((page as unknown as { __errors: string[] }).__errors, 'uncaught page errors').toEqual([]);
});

test('changes the recording shortcut', async ({ page }) => {
  const recording = page.getByRole('region', { name: 'Recording', exact: true });
  await expect(recording.locator('kbd')).toHaveText('⌥⌘R');
  await recording.getByRole('button', { name: 'Change shortcut' }).click();
  await expect(recording.locator('kbd')).toHaveText('Press keys…');
  await page.keyboard.press('Alt+Meta+K');
  await expect(recording.locator('kbd')).toHaveText('⌥⌘K');

  // The quick add shortcut is a separate setting.
  await expect(page.getByRole('region', { name: 'Quick add', exact: true }).locator('kbd')).toHaveText('⌥⌘Space');
});

test('picks the meeting language and devices, and can keep no audio', async ({ page }) => {
  const recording = page.getByRole('region', { name: 'Recording', exact: true });
  await pick(page, recording.getByRole('combobox', { name: 'Default meeting language' }), 'English');
  await pick(page, recording.getByRole('combobox', { name: 'Microphone' }), 'MacBook Pro-mikrofon');
  await pick(page, recording.getByRole('combobox', { name: 'System audio' }), 'MacBook Pro Speakers');
  const never = recording.getByRole('checkbox', { name: 'Never keep audio' });
  await expect(never).not.toBeChecked();
  await expect(recording.getByText("high-accuracy pass then can't run")).toBeVisible();
  await never.click();
  await expect(never).toBeChecked();
  await expect(recording.getByRole('combobox', { name: 'Default meeting language' })).toHaveText('English');
  await expect(recording.getByRole('combobox', { name: 'Microphone' })).toHaveText('MacBook Pro-mikrofon');
  await expect(recording.getByRole('combobox', { name: 'System audio' })).toHaveText('MacBook Pro Speakers');
});

test('downloads a model', async ({ page }) => {
  const models = page.getByRole('region', { name: 'Models', exact: true });
  const row = models.getByRole('group', { name: 'Swedish: high accuracy' });
  await expect(row.getByText('Downloaded')).toBeVisible();

  // A model that is not on disk yet shows its size and license and can be downloaded.
  await pick(page, row.getByRole('combobox'), 'kb-whisper-medium-q5_0');
  await expect(row.getByText('514 MB')).toBeVisible();
  await expect(row.getByText('Apache-2.0')).toBeVisible();
  await row.getByRole('button', { name: 'Download' }).click();
  await expect(row.getByRole('progressbar')).toBeVisible();
  await expect(row.getByText('Downloaded')).toBeVisible();
  await expect(row.getByRole('progressbar')).toHaveCount(0);

  await expect(models.getByText('Pianissimo by Klang AI; ONNX by moonhouse (CC BY 4.0)')).toBeVisible();
});

test('shows the license text of the models and closes it with Esc', async ({ page }) => {
  await page.getByRole('button', { name: 'License text' }).click();
  const dialog = page.getByRole('dialog', { name: 'License text' });
  await expect(dialog).toContainText('Creative Commons Attribution 4.0 (CC BY 4.0)');
  await expect(dialog).toContainText('Pianissimo by Klang AI');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('the ready notification can be turned off and stays off', async ({ page }) => {
  const recording = page.getByRole('region', { name: 'Recording', exact: true });
  const notify = recording.getByRole('checkbox', { name: 'Notify when a meeting is ready' });
  await expect(notify).toBeChecked();
  await notify.click();
  await expect(notify).not.toBeChecked();

  // Leave the page and come back: the saved preference is read again.
  await page.getByRole('link', { name: 'Meetings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Meetings' })).toBeVisible();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(recording.getByRole('checkbox', { name: 'Notify when a meeting is ready' })).not.toBeChecked();
});

test('mic prompt setting and ignored apps', async ({ page }) => {
  const recording = page.getByRole('region', { name: 'Recording', exact: true });
  const ask = recording.getByRole('checkbox', { name: 'Ask to record when the microphone is in use' });
  await expect(ask).toBeChecked();
  await expect(recording.getByText('Not asking for')).toHaveCount(0);

  // An app ignored from the banner while Settings is open shows up when the window regains focus.
  const prefs = () => page.evaluate(() => (window as unknown as { __mockInvoke: (cmd: string) => Promise<{ micPrompt: boolean; micPromptIgnored: unknown[] }> }).__mockInvoke('meeting_prefs_get'));
  await page.evaluate(async () => {
    const invoke = (window as unknown as { __mockInvoke: (cmd: string, args?: unknown) => Promise<unknown> }).__mockInvoke;
    const current = (await invoke('meeting_prefs_get')) as object;
    await invoke('meeting_prefs_set', { prefs: { ...current, micPromptIgnored: [{ bundleId: 'com.apple.VoiceMemos', name: 'Voice Memos' }] } });
    window.dispatchEvent(new Event('focus'));
  });
  await expect(recording.getByText('Not asking for')).toBeVisible();
  await expect(recording.getByText('Voice Memos', { exact: true })).toBeVisible();

  await ask.click();
  await expect(ask).not.toBeChecked();
  expect((await prefs()).micPrompt).toBe(false);

  await recording.getByRole('button', { name: 'Remove Voice Memos' }).click();
  await expect(recording.getByText('Not asking for')).toHaveCount(0);
  expect((await prefs()).micPromptIgnored).toEqual([]);
});

test('warns about a non-local Ollama endpoint', async ({ page }) => {
  const summary = page.getByRole('region', { name: 'Summary model', exact: true });
  await pick(page, summary.getByRole('combobox', { name: 'Provider' }), 'Ollama');
  const address = summary.getByRole('textbox', { name: 'Ollama address' });

  await address.fill('http://localhost:11434');
  await address.blur();
  await pick(page, summary.getByRole('combobox', { name: 'Model' }), 'llama3.2:3b');
  await expect(summary.getByRole('combobox', { name: 'Model' })).toHaveText('llama3.2:3b');
  await expect(summary.getByText(/^Meeting text is sent to/)).toHaveCount(0);

  await address.fill('http://192.168.1.20:11434');
  await address.blur();
  await expect(summary.getByText('Meeting text is sent to 192.168.1.20:11434')).toBeVisible();

  // Built-in needs no warning.
  await pick(page, summary.getByRole('combobox', { name: 'Provider' }), 'Built-in');
  await expect(summary.getByText(/^Meeting text is sent to/)).toHaveCount(0);
});

test('downloads a built-in summary model', async ({ page }) => {
  const summary = page.getByRole('region', { name: 'Summary model', exact: true });
  await pick(page, summary.getByRole('combobox', { name: 'Model' }), /^Qwen 3\.5 9B/);
  await summary.getByRole('button', { name: 'Download' }).click();
  await expect(summary.getByRole('progressbar')).toBeVisible();
  await expect(summary.getByText('Downloaded')).toBeVisible();
});

test('the models link scrolls to the models section', async ({ page }) => {
  await page.goto('/settings?mock=reset#models');
  const heading = page.getByRole('heading', { name: 'Models', exact: true });
  await expect(heading).toBeVisible();
  await expect(heading).toBeInViewport();
  // The sections above it are scrolled out of the way.
  await expect(page.getByRole('heading', { name: 'Language', exact: true })).not.toBeInViewport();
});
