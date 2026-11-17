import type { MeetingPrefs } from '@/bindings/MeetingPrefs';

/** Mirrors `MeetingPrefs::default()` in clueless-core. Shared by the prefs stub and the recording mock. */
export const mockMeetingPrefs: { current: MeetingPrefs } = {
  current: {
    defaultLanguage: 'sv',
    shortcut: 'Alt+Super+KeyR',
    neverKeepAudio: false,
    notifyReady: true,
    swedish: { live: 'pianissimo-sv-int8', fine: 'kb-whisper-large-q5_0' },
    other: { live: 'parakeet-tdt-0.6b-v3-int8', fine: 'large-v3-turbo' },
    micPrompt: true,
    micPromptIgnored: [],
  },
};

type DevicePrefs = { preferred_mic_device: string | null; preferred_system_device: string | null };

const DEVICE_PREFS_KEY = 'clueless.mock.devicePrefs';
let devicePrefsInMemory: DevicePrefs = { preferred_mic_device: null, preferred_system_device: null };

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * The device preferences (`get_recording_preferences`), shared by the stub and the recording mock.
 * Kept in localStorage so a reload keeps the choice, as the saved preference does in the app.
 */
export const mockDevicePrefs = {
  get current(): DevicePrefs {
    try {
      const raw = storage()?.getItem(DEVICE_PREFS_KEY);
      if (raw) return JSON.parse(raw) as DevicePrefs;
    } catch {
      // fall through to the in-memory copy
    }
    return devicePrefsInMemory;
  },
  set current(prefs: DevicePrefs) {
    devicePrefsInMemory = prefs;
    try {
      storage()?.setItem(DEVICE_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // the in-memory copy still answers
    }
  },
};

/** `?mock=reset` / `resetMockDatabase`: back to the system defaults. */
export function resetMockDevicePrefs() {
  mockDevicePrefs.current = { preferred_mic_device: null, preferred_system_device: null };
}

/** The mock's audio devices; the microphones are in the stored "Name (input)" format below. */
export const MOCK_AUDIO_DEVICES = [
  { name: 'MacBook Pro-mikrofon', device_type: 'Input' },
  { name: 'Jabra Evolve2 65', device_type: 'Input' },
  { name: 'MacBook Pro Speakers', device_type: 'Output' },
] as const;

/** The mock's system default microphone, as a stored device. */
export const MOCK_DEFAULT_MIC = 'MacBook Pro-mikrofon (input)';
