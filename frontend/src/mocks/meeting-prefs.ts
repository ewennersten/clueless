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
