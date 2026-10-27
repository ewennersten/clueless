'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useErrorMessage } from '@/features/data';
import { clueless } from '@/lib/api/clueless';

/**
 * A notes field that saves itself: 600 ms after the last keystroke, and on `flush()`
 * (blur, stop, leaving the page). `initial` is read once; remount (key) to reset.
 */
export function useNotesSave(meetingId: string, initial: string, delayMs = 600) {
  const [value, setValue] = useState(initial);
  const current = useRef(initial);
  const saved = useRef(initial);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const message = useErrorMessage();

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const next = current.current;
    if (next === saved.current) return;
    const before = saved.current;
    saved.current = next;
    try {
      await clueless.meetings.update(meetingId, { notesMd: next });
    } catch (error) {
      console.error(error);
      saved.current = before; // try again on the next change or blur
      toast.error(message(error));
    }
  }, [meetingId, message]);

  const onChange = useCallback(
    (next: string) => {
      current.current = next;
      setValue(next);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), delayMs);
    },
    [flush, delayMs],
  );

  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => void flushRef.current(), []);

  return { value, onChange, flush };
}
