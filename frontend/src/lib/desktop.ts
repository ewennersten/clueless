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
/** A `CommandError` when a start from the tray or the shortcut failed (not `model_missing`, which opens Settings). */
export const RECORDING_START_FAILED_EVENT = 'clueless://recording-start-failed';

/** The audio pipeline's events while recording (names checked against Rust in recorder.rs), → i18n key under `meetings.capture`; the payload's fields are its params. */
export const CAPTURE_ERROR_EVENTS: Record<string, string> = {
  'recording-error': 'recordingError',
  'mic-unavailable': 'micUnavailable',
  'transcription-error': 'transcriptionError',
  'mic-recovery-exhausted': 'micRecoveryExhausted',
};
export const CAPTURE_WARNING_EVENTS: Record<string, string> = {
  'mic-swap-failed': 'micSwapFailed',
  'mic-fell-back': 'micFellBack',
  'transcription-warning': 'transcriptionWarning',
};

/** False when no summary model is configured or the built-in one isn't downloaded (the analysis can't run). */
export const summaryModelReady = (): Promise<boolean> => invoke<boolean>('summary_model_ready');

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

/** Emitted to the mic prompt window each time it is shown. */
export const MIC_PROMPT_EVENT = 'clueless://mic-prompt';

/** The app that started using the microphone; `name` is null when it has none. */
export interface MicPromptShown {
  bundleId: string;
  name: string | null;
}

export const micPrompt = {
  /** Rust hides the window on any answer. */
  answer: (answer: 'record' | 'later' | 'ignore'): Promise<void> => invoke<void>('mic_prompt_answer', { answer }),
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

/** Event of the built-in summary model download: `{ model, progress, status }`. */
export const BUILTIN_DOWNLOAD_EVENT = 'builtin-ai-download-progress';

export type SummaryProvider = 'builtin-ai' | 'ollama';

export interface SummaryModelConfig {
  provider: SummaryProvider;
  model: string;
  whisperModel: string;
  ollamaEndpoint: string | null;
}

/** The model the meeting summaries use (the `settings` table). Unknown providers read as built-in. */
export const summaryModel = {
  get: async (): Promise<SummaryModelConfig> => {
    const saved = await invoke<(Omit<SummaryModelConfig, 'provider'> & { provider: string }) | null>('api_get_model_config');
    if (!saved) return { provider: 'builtin-ai', model: '', whisperModel: '', ollamaEndpoint: null };
    const known = saved.provider === 'ollama' || saved.provider === 'builtin-ai';
    return { ...saved, provider: known ? (saved.provider as SummaryProvider) : 'builtin-ai', model: known ? saved.model : '' };
  },
  set: (config: SummaryModelConfig): Promise<void> =>
    invoke<void>('api_save_model_config', {
      provider: config.provider,
      model: config.model,
      whisperModel: config.whisperModel,
      ollamaEndpoint: config.ollamaEndpoint,
    }),
};

export interface BuiltinModel {
  name: string;
  display_name: string;
  status: { type: 'not_downloaded' | 'downloading' | 'available' | 'corrupted' | 'error' };
  size_mb: number;
}

/** The built-in summary models (llama.cpp sidecar). Progress arrives on `BUILTIN_DOWNLOAD_EVENT`. */
export const builtinModels = {
  list: (): Promise<BuiltinModel[]> => invoke<BuiltinModel[]>('builtin_ai_list_models'),
  download: (name: string): Promise<void> => invoke<void>('builtin_ai_download_model', { modelName: name }),
};

export interface OllamaModel {
  name: string;
  size: string;
}

export const ollama = {
  /** Rejects with a message when Ollama can't be reached or has no models. */
  models: (endpoint: string | null): Promise<OllamaModel[]> => invoke<OllamaModel[]>('get_ollama_models', { endpoint }),
  /** False when meeting text would leave this computer. */
  isLocal: (endpoint: string): Promise<boolean> => invoke<boolean>('ollama_is_local_endpoint', { endpoint }),
};

export interface AudioDevice {
  name: string;
  device_type: 'Input' | 'Output';
}

/** The chosen devices are stored as "Name (input)" / "Name (output)"; null is the system default. */
export interface DevicePrefs {
  preferred_mic_device: string | null;
  preferred_system_device: string | null;
  [other: string]: unknown;
}

export const audioDevices = {
  list: (): Promise<AudioDevice[]> => invoke<AudioDevice[]>('get_audio_devices'),
  getPrefs: (): Promise<DevicePrefs> => invoke<DevicePrefs>('get_recording_preferences'),
  /** Pass the object `getPrefs` returned with the devices changed: other fields are kept as they are. */
  setPrefs: (preferences: DevicePrefs): Promise<void> => invoke<void>('set_recording_preferences', { preferences }),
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
