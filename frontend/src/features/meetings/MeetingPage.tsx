'use client';

/**
 * A finished meeting, split view: the analysis, your notes and the inbox link on the left, the
 * searchable transcript on the right. Rename inline, delete with a
 * confirm.
 */
import { useRouter, useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2 } from 'lucide-react';

import type { Meeting } from '@/bindings/Meeting';
import type { MeetingDetail } from '@/bindings/MeetingDetail';
import { useCluelessQuery, useMutate } from '@/features/data';
import { Button, IconButton, Modal, PageHeader, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';
import { durationLabel, formatWhen, meetingTitle } from './format';
import { StatusChip } from './MeetingsPage';
import { NotesEditor } from './NotesEditor';
import { Transcript, type TranscriptHandle } from './Transcript';
import { Analysis, InboxLink } from './Analysis';
import { needsWhoIsWho, WhoIsWho } from './WhoIsWho';

/** The title as a button; click to edit. Enter/blur saves, Esc cancels, empty clears it. */
function EditableTitle({ meeting }: { meeting: Meeting }) {
  const { t, i18n } = useTranslation();
  const mutate = useMutate();
  const [draft, setDraft] = useState<string | null>(null);
  const settled = useRef(false); // Enter/Esc already decided; the blur that follows must not save again

  const finish = async (save: boolean) => {
    if (settled.current || draft === null) return;
    settled.current = true;
    const next = draft.trim();
    setDraft(null);
    if (save && next !== (meeting.title ?? '')) await mutate(() => clueless.meetings.update(meeting.id, { title: next || null }));
  };

  const title = meetingTitle(meeting, t, i18n.language);
  if (draft === null) {
    return (
      <button
        type="button"
        title={t('meetings.page.rename')}
        className="group inline-flex max-w-full items-center gap-1.5 rounded-md text-left hover:bg-surface-2"
        onClick={() => {
          settled.current = false;
          setDraft(meeting.title ?? '');
        }}
      >
        <span className="truncate">{title}</span>
        <Pencil aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-subtle group-hover:text-fg-muted group-focus-visible:text-fg-muted" strokeWidth={1.75} />
      </button>
    );
  }
  return (
    <TextInput
      autoFocus
      aria-label={t('meetings.page.title')}
      placeholder={title}
      className="h-9 w-full max-w-[28rem] text-[18px] font-semibold"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') void finish(true);
        if (e.key === 'Escape') void finish(false);
      }}
    />
  );
}

export function MeetingPage({ detail }: { detail: MeetingDetail }) {
  const { meeting, speakers, segments, pendingSuggestions } = detail;
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const mutate = useMutate();
  const { data: people } = useCluelessQuery(() => clueless.people.list(), []);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const transcript = useRef<TranscriptHandle>(null);
  const at = Number(useSearchParams().get('t'));
  const waiting = meeting.status === 'waiting' || meeting.status === 'processing';

  const remove = async () => {
    setConfirmDelete(false);
    if ((await mutate(() => clueless.meetings.remove(meeting.id))) !== undefined) router.push('/meetings');
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto lg:overflow-hidden">
      <PageHeader title={<EditableTitle meeting={meeting} />}>
        <StatusChip status={meeting.status} transcript={meeting.transcript} />
        <IconButton aria-label={t('meetings.page.deleteMeeting')} title={t('meetings.page.deleteMeeting')} onClick={() => setConfirmDelete(true)}>
          <Trash2 aria-hidden className="h-4 w-4" strokeWidth={1.75} />
        </IconButton>
      </PageHeader>
      {needsWhoIsWho(meeting, speakers) && <WhoIsWho meeting={meeting} speakers={speakers} people={people ?? []} />}
      <div className="flex flex-col gap-0.5 px-6 pt-3 text-fg-muted">
        <p className="tabular-nums">
          {formatWhen(meeting.startedAt, i18n.language)} · {durationLabel(meeting.startedAt, meeting.endedAt, t)}
        </p>
        {meeting.status === 'ready' && meeting.transcript === 'rough' && <p className="text-fg-subtle">{t('meetings.page.rough')}</p>}
      </div>

      <div className="grid min-h-0 flex-1 gap-6 px-4 py-4 sm:px-6 lg:grid-cols-2">
        <div className="flex flex-col gap-4 lg:overflow-y-auto">
          {waiting && (
            <p role="status" className="rounded-lg bg-surface-1 px-3 py-2.5 text-fg-muted">
              {t(`meetings.page.${meeting.status}`)}
            </p>
          )}
          <Analysis detail={detail} onJump={(ms) => transcript.current?.scrollTo(ms)} />
          <NotesEditor key={meeting.id} meeting={meeting} />
          <InboxLink meetingId={meeting.id} count={pendingSuggestions} />
        </div>
        <Transcript
          ref={transcript}
          segments={segments}
          speakers={speakers}
          people={people ?? []}
          highlight={Number.isFinite(at) && at > 0 ? { startMs: at } : undefined}
          editableIn={meeting.status === 'ready' ? meeting.id : undefined}
        />
      </div>

      <Modal open={confirmDelete} onOpenChange={setConfirmDelete} title={t('meetings.page.deleteTitle')} closeLabel={t('common.close')}>
        <p className="text-fg-muted">{t('meetings.page.deleteBody')}</p>
        <div className="flex justify-end gap-2">
          <Button onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</Button>
          <Button variant="danger" onClick={() => void remove()}>
            {t('common.delete')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
