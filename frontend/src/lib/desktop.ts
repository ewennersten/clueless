/**
 * Desktop-only commands (windows, global shortcuts) that are not part of the Clueless
 * data model. In a plain browser (the dev mock) they do nothing.
 */
import { invoke } from '@tauri-apps/api/core';

import type { MeetingPrefs } from '@/bindings/MeetingPrefs';
import type { ModelStatus } from '@/bindings/ModelStatus';

export function inDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Emitted by the quick add window after it added a task. */
export const QUICK_ADDED_EVENT = 'clueless://quick-added';
/** Emitted to the quick add window each time it is shown. */
export const QUICK_ADD_SHOWN_EVENT = 'clueless://quick-add-shown';
/** `{ meetingId }` after each stored live segment and every status change of a meeting. */
export const MEETING_CHANGED_EVENT = 'clueless://meeting-changed';
/** A `RecordingStatus` on start, pause, resume and stop (from the UI, tray or shortcut). */
export const RECORDING_STATUS_EVENT = 'clueless://recording-status';

export interface QuickAdded {
  taskId: string;
  boardName: string | null;
  colorKey: string | null;
}

export const DEFAULT_QUICK_ADD_SHORTCUT = 'Alt+Super+Space';
export const DEFAULT_RECORDING_SHORTCUT = 'Alt+Super+KeyR';

export const quickAdd = {
  getShortcut: async (): Promise<string> =>
    inDesktop() ? invoke<string>('quick_add_shortcut_get') : DEFAULT_QUICK_ADD_SHORTCUT,
  /** Registers the new shortcut; rejects (keeping the old one) if it can't be used. */
  setShortcut: async (shortcut: string): Promise<string> =>
    inDesktop() ? invoke<string>('quick_add_shortcut_set', { shortcut }) : shortcut,
  show: async (): Promise<void> => {
    if (inDesktop()) await invoke('quick_add_show');
  },
  /** Hide the window this page runs in (the quick add window). */
  hideSelf: async (): Promise<void> => {
    if (!inDesktop()) return;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().hide();
  },
};

/** Meeting preferences (ui.json). Settings and the recorder read and write them here. */
export const meetingPrefs = {
  get: (): Promise<MeetingPrefs> => invoke<MeetingPrefs>('meeting_prefs_get'),
  /** Saves and re-registers a changed recording shortcut; rejects (with a message) when a
   *  model cannot fill its slot or the shortcut can't be registered. */
  set: (prefs: MeetingPrefs): Promise<void> => invoke<void>('meeting_prefs_set', { prefs }),
};

/** Transcription models for meetings. Progress arrives on the engines' own events:
 *  `parakeet-model-download-progress` (live models) and `model-download-progress` (fine models). */
export const meetingModels = {
  status: (): Promise<ModelStatus[]> => invoke<ModelStatus[]>('meeting_models_status'),
  download: (name: string): Promise<void> => invoke<void>('meeting_model_download', { name }),
};

/** "Alt+Super+Space" → "⌥⌘Space" for display. */
export function shortcutLabel(shortcut: string): string {
  const symbols: Record<string, string> = {
    alt: '⌥',
    option: '⌥',
    super: '⌘',
    cmd: '⌘',
    command: '⌘',
    cmdorctrl: '⌘',
    commandorcontrol: '⌘',
    shift: '⇧',
    control: '⌃',
    ctrl: '⌃',
  };
  return shortcut
    .split('+')
    .map((part) => symbols[part.toLowerCase()] ?? part.replace(/^Key([A-Z])$/, '$1'))
    .join('');
}

/** A keydown as a Tauri accelerator ("Alt+Super+K"), or null without a modifier. */
export function shortcutFromEvent(event: KeyboardEvent): string | null {
  const mods = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super'].filter(Boolean);
  const code = event.code;
  const key = code === 'Space' ? 'Space' : /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5) : /^F\d{1,2}$/.test(code) ? code : null;
  if (!key || mods.length === 0) return null;
  return [...mods, key].join('+');
}
