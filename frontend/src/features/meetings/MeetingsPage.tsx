'use client';

/** The meetings list: search over titles, notes and transcripts, status, and "Record". */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mic, Search } from 'lucide-react';

import type { MeetingStatus } from '@/bindings/MeetingStatus';
import type { TranscriptQuality } from '@/bindings/TranscriptQuality';
import { useCluelessQuery } from '@/features/data';
import { Button, Empty, Kbd, PageHeader, TextInput } from '@/features/ui';
import { CluelessError, clueless } from '@/lib/api/clueless';
import { DEFAULT_RECORDING_SHORTCUT, meetingPrefs, shortcutLabel } from '@/lib/desktop';
import { durationLabel, formatWhen, meetingTitle } from './format';
import { MicPicker } from './MicPicker';
import { useRecording } from './useRecording';

const CHIP: Record<MeetingStatus | 'rough', string> = {
  recording: 'bg-recording text-recording-fg',
  waiting: 'bg-surface-3 text-fg-muted',
  processing: 'bg-warning text-warning-fg',
  ready: 'bg-success text-success-fg',
  rough: 'bg-surface-3 text-fg',
};

/** recording / waiting / processing / ready; a ready meeting with only the live transcript reads "rough". */
export function StatusChip({ status, transcript }: { status: MeetingStatus; transcript: TranscriptQuality }) {
  const { t } = useTranslation();
  const key = status === 'ready' && transcript === 'rough' ? 'rough' : status;
  return (
    <span className={`inline-flex h-5 items-center whitespace-nowrap rounded-full px-2 text-[11px] font-semibold ${CHIP[key]}`}>
      {t(`meetings.status.${key}`)}
    </span>
  );
}

/** Why a recording did not start. A missing model names the models and links to where they are downloaded. */
function StartError({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const code = error instanceof CluelessError ? error.code : 'unknown';
  return (
    <div role="alert" className="mx-6 mt-3 flex flex-col gap-1 rounded-lg bg-surface-2 px-3 py-2.5 text-fg">
      <span className="font-semibold">{t(`errors.${code}`, { defaultValue: t('errors.unknown') })}</span>
      {code === 'model_missing' && error instanceof CluelessError && (
        <>
          <span className="text-fg-muted">{error.message}</span>
          <Link href="/settings#models" className="w-fit text-link underline hover:text-link-hover">
            {t('meetings.openModelSettings')}
          </Link>
        </>
      )}
    </div>
  );
}

/** The snippet marks matches with [brackets]. */
function Snippet({ text }: { text: string }) {
  return (
    <span className="truncate text-[12px] text-fg-subtle">
      {text.split(/[[\]]/).map((part, i) =>
        i % 2 ? (
          <b key={i} className="font-semibold text-fg">
            {part}
          </b>
        ) : (
          part
        ),
      )}
    </span>
  );
}

export function MeetingsPage() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const recording = useRecording();
  const [query, setQuery] = useState('');
  const term = query.trim();
  const { data: meetings, loading } = useCluelessQuery(() => clueless.meetings.list(), []);
  const { data: hits } = useCluelessQuery(() => (term ? clueless.meetings.search(term) : Promise.resolve(null)), [term]);
  const { data: prefs } = useCluelessQuery(() => meetingPrefs.get(), []);
  const active = recording.status.meetingId !== null;

  const byId = new Map((meetings ?? []).map((m) => [m.id, m]));
  const rows = term
    ? (hits ?? []).flatMap((hit) => {
        const meeting = byId.get(hit.meetingId);
        return meeting ? [{ meeting, snippet: hit.snippet }] : [];
      })
    : (meetings ?? []).map((meeting) => ({ meeting, snippet: null }));

  const record = async () => {
    const meeting = await recording.start();
    if (meeting) router.push(`/meeting?id=${meeting.id}`);
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <PageHeader title={t('nav.meetings')}>
        <label className="relative flex items-center">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fg-subtle" strokeWidth={1.75} />
          <TextInput
            type="search"
            aria-label={t('meetings.search')}
            placeholder={t('meetings.search')}
            className="w-56 pl-8"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {/* Icon beside, not inside: WebKit's native select ignores padding-left, so an inset icon covers the text. */}
        <label className="flex items-center gap-1.5">
          <Mic aria-hidden className="h-3.5 w-3.5 text-fg-subtle" strokeWidth={1.75} />
          <MicPicker mode={active ? 'during' : 'before'} className="w-48" />
        </label>
        <Button variant="primary" disabled={active} onClick={() => void record()}>
          <Mic aria-hidden className="h-4 w-4" strokeWidth={1.75} />
          {t('meetings.record')}
          <Kbd className="border-0 bg-ink text-brand">{shortcutLabel(prefs?.shortcut ?? DEFAULT_RECORDING_SHORTCUT)}</Kbd>
        </Button>
      </PageHeader>
      {recording.error != null && <StartError error={recording.error} />}
      {rows.length > 0 ? (
        <ul aria-label={t('nav.meetings')} className="flex flex-col py-2">
          {rows.map(({ meeting: m, snippet }) => (
            <li key={m.id}>
              <Link href={`/meeting?id=${m.id}`} className="flex items-center gap-4 px-6 py-2.5 text-fg hover:bg-surface-2">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-semibold">{meetingTitle(m, t, i18n.language)}</span>
                  {snippet && <Snippet text={snippet} />}
                </span>
                <span className="hidden w-32 shrink-0 text-fg-muted tabular-nums sm:block">{formatWhen(m.startedAt, i18n.language)}</span>
                <span className="hidden w-20 shrink-0 text-right text-fg-muted tabular-nums sm:block">
                  {m.status === 'recording' ? '' : durationLabel(m.startedAt, m.endedAt, t)}
                </span>
                <span className="flex w-36 shrink-0 justify-end">
                  <StatusChip status={m.status} transcript={m.transcript} />
                </span>
                <span className="hidden w-24 shrink-0 text-right text-[12px] text-fg-subtle tabular-nums md:block">
                  {m.pendingSuggestions > 0 ? t('meetings.pending', { count: m.pendingSuggestions }) : ''}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        !loading && <Empty>{term ? t('meetings.noMatches') : t('meetings.empty')}</Empty>
      )}
    </div>
  );
}
