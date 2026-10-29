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
  },
};

/** The device preferences (`get_recording_preferences`), shared by the stub and the recording mock. */
export const mockDevicePrefs: { current: { preferred_mic_device: string | null; preferred_system_device: string | null } } = {
  current: { preferred_mic_device: null, preferred_system_device: null },
};

/** The mock's system default microphone, as a stored device. */
export const MOCK_DEFAULT_MIC = 'MacBook Pro Microphone (input)';
