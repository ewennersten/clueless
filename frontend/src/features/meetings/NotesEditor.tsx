'use client';

/** "My notes" on the meeting page: the same self-saving field as in the recording view. */
import { useTranslation } from 'react-i18next';

import type { Meeting } from '@/bindings/Meeting';
import { Field } from '@/features/ui';
import { useNotesSave } from './useNotesSave';

export function NotesEditor({ meeting }: { meeting: Meeting }) {
  const { t } = useTranslation();
  const notes = useNotesSave(meeting.id, meeting.notesMd);
  return (
    <Field label={t('meetings.page.notes')} htmlFor="meeting-notes">
      <textarea
        id="meeting-notes"
        value={notes.value}
        onChange={(e) => notes.onChange(e.target.value)}
        onBlur={() => void notes.flush()}
        placeholder={t('meetings.page.notesPlaceholder')}
        className="min-h-[200px] w-full resize-y rounded-input border border-line-strong bg-surface-2 px-2.5 py-2 leading-[19px] text-fg placeholder:text-fg-subtle hover:border-line-hover focus:border-focus focus-visible:outline-1 focus-visible:outline-offset-0"
      />
    </Field>
  );
}
