'use client';

import { useCallback, useState } from 'react';

import type { Meeting } from '@/bindings/Meeting';
import type { RecordingStatus } from '@/bindings/RecordingStatus';
import { notifyDataChanged, useCluelessQuery, useMutate } from '@/features/data';
import { clueless } from '@/lib/api/clueless';

const IDLE: RecordingStatus = { meetingId: null, paused: false, startedAt: null, micDevice: null };

/**
 * The running recording (refreshed on every data change, which the desktop events
 * trigger) and its controls. `start` keeps its error in `error` instead of a toast,
 * so the page can explain it (a missing model links to Settings).
 */
export function useRecording() {
  const { data } = useCluelessQuery(() => clueless.recording.status(), []);
  const mutate = useMutate();
  const [error, setError] = useState<unknown>(null);

  const start = useCallback(async (language?: string): Promise<Meeting | undefined> => {
    setError(null);
    try {
      const meeting = await clueless.recording.start(language ?? null);
      notifyDataChanged();
      return meeting;
    } catch (e) {
      console.error(e);
      setError(e);
      return undefined;
    }
  }, []);

  return {
    status: data ?? IDLE,
    error,
    start,
    stop: () => mutate(() => clueless.recording.stop()),
    pause: () => mutate(() => clueless.recording.pause()),
    resume: () => mutate(() => clueless.recording.resume()),
  };
}
