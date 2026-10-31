'use client';

/**
 * Shown under a transcript line after a correction changed a word: replace the same word in the
 * rest of the meeting, and/or add the new word to the word list. Every correction's toast can
 * undo it (`useUndoToast`).
 */
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import type { CorrectionUndo } from '@/bindings/CorrectionUndo';
import type { WordChange } from '@/bindings/WordChange';
import { useErrorMessage, useMutate } from '@/features/data';
import { Button, Checkbox } from '@/features/ui';
import { clueless, CluelessError } from '@/lib/api/clueless';

/** A toast whose Undo action reverts that one correction. */
export function useUndoToast() {
  const { t } = useTranslation();
  const mutate = useMutate();
  return useCallback(
    (message: string, undo: CorrectionUndo) =>
      toast(message, {
        duration: 8000,
        action: { label: t('meetings.correction.undo'), onClick: () => void mutate(() => clueless.meetings.undoCorrection(undo)) },
      }),
    [t, mutate],
  );
}

export function CorrectionPrompt({
  meetingId,
  change,
  others,
  autoFocus,
  onClose,
}: {
  meetingId: string;
  change: WordChange;
  others: number;
  autoFocus: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const message = useErrorMessage();
  const undoToast = useUndoToast();
  const [add, setAdd] = useState(false);
  // After Enter, carry the keyboard user into the prompt; a blur save leaves focus where it went.
  const focusFirst = useCallback(
    (el: HTMLDivElement | null) => {
      if (el && autoFocus) el.querySelector<HTMLElement>('button, input')?.focus();
    },
    [autoFocus],
  );

  // A second click while Replace or Done is in flight would run it again.
  const [busy, setBusy] = useState(false);

  const replace = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const done = await mutate(() => clueless.meetings.applyWord(meetingId, change, add));
      if (!done) return;
      onClose();
      undoToast(t('meetings.correction.replaced', { count: done.segments.length }), done.undo);
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (add) {
        try {
          await clueless.vocabulary.add(change.to);
        } catch (error) {
          // Already in the list is what the user wanted.
          if (!(error instanceof CluelessError && error.code === 'duplicate')) {
            toast.error(message(error));
            return;
          }
        }
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="group"
      aria-label={t('meetings.correction.label')}
      ref={focusFirst}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-surface-2 px-2.5 py-2 text-fg"
    >
      {others > 0 && (
        // The copy names both words, so it wraps in a narrow window instead of widening the page.
        <Button size="sm" variant="primary" className="max-w-full !h-auto min-h-7 !whitespace-normal py-1 text-left" disabled={busy} onClick={() => void replace()}>
          {t('meetings.correction.replace', { from: change.from, to: change.to, count: others })}
        </Button>
      )}
      <label className="flex items-center gap-2">
        <Checkbox checked={add} onCheckedChange={setAdd} />
        {t('meetings.correction.addWord', { to: change.to })}
      </label>
      <Button size="sm" disabled={busy} onClick={() => void finish()}>
        {t('meetings.correction.done')}
      </Button>
    </div>
  );
}
