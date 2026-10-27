'use client';

import { useCallback, useEffect, useState } from 'react';

import type { MeetingPrefs } from '@/bindings/MeetingPrefs';
import { meetingPrefs } from '@/lib/desktop';

/**
 * The meeting preferences. They are saved as a whole, so every save reads the current
 * ones first: two sections on the page then never overwrite each other with stale values.
 * `update` rejects (with the backend's message) when the change can't be saved.
 */
export function useMeetingPrefs() {
  const [prefs, setPrefs] = useState<MeetingPrefs>();

  useEffect(() => {
    void meetingPrefs.get().then(setPrefs);
  }, []);

  const update = useCallback(async (change: (current: MeetingPrefs) => MeetingPrefs) => {
    const next = change(await meetingPrefs.get());
    await meetingPrefs.set(next);
    setPrefs(next);
  }, []);

  return { prefs, update };
}
