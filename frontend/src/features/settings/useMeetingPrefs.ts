'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import type { MeetingPrefs } from '@/bindings/MeetingPrefs';
import { meetingPrefs } from '@/lib/desktop';

/**
 * The meeting preferences. They are saved as a whole, so every save reads the current
 * ones first: two sections on the page then never overwrite each other with stale values.
 * `update` rejects (with the backend's message) when the change can't be saved.
 */
export function useMeetingPrefs() {
  const { t } = useTranslation();
  const [prefs, setPrefs] = useState<MeetingPrefs>();

  useEffect(() => {
    const load = () =>
      meetingPrefs.get().then(setPrefs).catch((e) => {
        console.error(e);
        toast.error(t('settings.loadFailed'));
      });
    void load();
    // Rust changes prefs behind the page's back (the mic prompt's "Don't ask"): read them again on return.
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [t]);

  const update = useCallback(async (change: (current: MeetingPrefs) => MeetingPrefs) => {
    const next = change(await meetingPrefs.get());
    await meetingPrefs.set(next);
    setPrefs(next);
  }, []);

  return { prefs, update };
}
