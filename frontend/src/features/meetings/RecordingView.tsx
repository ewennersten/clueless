'use client';

/**
 * What the main window shows while a meeting is recorded. Built for a narrow window
 * next to the call: the clock, pause and stop, the language, notes that save as you
 * type, and the last live lines.
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Pause, Play, Square, TriangleAlert } from 'lucide-react';

import type { MeetingDetail } from '@/bindings/MeetingDetail';
import { useMutate } from '@/features/data';
import { Button, Field, PageHeader, Select } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';
import { summaryModelReady } from '@/lib/desktop';
import { elapsedLabel, MEETING_LANGUAGES, meetingTitle, speakerLabel } from './format';
import { MicPicker } from './MicPicker';
import { StatusChip } from './MeetingsPage';
import { useNotesSave } from './useNotesSave';
import { useRecording } from './useRecording';

function useElapsed(startedAt: string) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return elapsedLabel(now - Date.parse(startedAt));
}

/** Checked once per recording view (not on every data refresh): the analysis needs a summary model. */
function useSummaryReady() {
  const [ready, setReady] = useState(true);
  useEffect(() => {
    let live = true;
    summaryModelReady().then(
      (ok) => live && setReady(ok),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return ready;
}

export function RecordingView({ detail }: { detail: MeetingDetail }) {
  const { meeting, segments } = detail;
  const { t, i18n } = useTranslation();
  const mutate = useMutate();
  const recording = useRecording();
  const elapsed = useElapsed(meeting.startedAt);
  const notes = useNotesSave(meeting.id, meeting.notesMd);
  const [language, setLanguage] = useState(meeting.language);
  const languages = MEETING_LANGUAGES.includes(language) ? MEETING_LANGUAGES : [...MEETING_LANGUAGES, language];
  const paused = recording.status.paused;
  const summaryReady = useSummaryReady();

  const changeLanguage = async (next: string) => {
    const before = language;
    setLanguage(next);
    if (!(await mutate(() => clueless.meetings.update(meeting.id, { language: next })))) setLanguage(before);
  };

  const [hybrid, setHybrid] = useState(meeting.hybrid);
  const changeHybrid = async (next: boolean) => {
    const before = hybrid;
    setHybrid(next);
    if (!(await mutate(() => clueless.meetings.update(meeting.id, { hybrid: next })))) setHybrid(before);
  };

  const stop = async () => {
    await notes.flush();
    await recording.stop();
  };

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title={meetingTitle(meeting, t, i18n.language)}>
        <StatusChip status={meeting.status} transcript={meeting.transcript} />
      </PageHeader>
      <div className="mx-auto flex max-w-[720px] flex-col gap-4 px-4 py-4 sm:px-6">
        {!summaryReady && (
          <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-warning px-3 py-2 text-warning-fg">
            <TriangleAlert aria-hidden className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="flex-1">{t('meetings.recording.summaryMissing')}</span>
            <Link href="/settings#summary" className="underline">
              {t('meetings.recording.summarySettings')}
            </Link>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <span
            role="timer"
            aria-label={t('meetings.recording.elapsed')}
            className="font-display text-[44px] font-bold leading-[48px] tabular-nums [font-variation-settings:'wdth'_85]"
          >
            {elapsed}
          </span>
          {paused && <span className="text-fg-muted">{t('meetings.recording.paused')}</span>}
          <div className="ml-auto flex gap-2">
            <Button onClick={() => void (paused ? recording.resume() : recording.pause())}>
              {paused ? <Play aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} /> : <Pause aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />}
              {paused ? t('meetings.recording.resume') : t('meetings.recording.pause')}
            </Button>
            <Button variant="danger" onClick={() => void stop()}>
              <Square aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
              {t('meetings.recording.stop')}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-4">
          <Field label={t('meetings.recording.language')} htmlFor="recording-language">
            <Select
              id="recording-language"
              className="w-full sm:w-56"
              value={language}
              onValueChange={(code) => void changeLanguage(code)}
              options={languages.map((code) => ({ value: code, label: t(`languages.${code}`, { defaultValue: code }) }))}
            />
          </Field>
          <Field label={t('meetings.recording.mode')} htmlFor="recording-mode">
            <Select
              id="recording-mode"
              className="w-full sm:w-56"
              value={hybrid ? 'hybrid' : 'remote'}
              onValueChange={(mode) => void changeHybrid(mode === 'hybrid')}
              options={[
                { value: 'remote', label: t('meetings.recording.remote') },
                { value: 'hybrid', label: t('meetings.recording.hybrid') },
              ]}
            />
          </Field>
        </div>

        <Field label={t('settings.recording.microphone')} htmlFor="recording-mic">
          <MicPicker mode="during" id="recording-mic" className="w-full sm:w-56" />
        </Field>

        <Field label={t('meetings.recording.notes')} htmlFor="recording-notes">
          <textarea
            id="recording-notes"
            value={notes.value}
            onChange={(e) => notes.onChange(e.target.value)}
            onBlur={() => void notes.flush()}
            placeholder={t('meetings.recording.notesPlaceholder')}
            className="min-h-[200px] w-full resize-y rounded-input border border-line-strong bg-surface-2 px-2.5 py-2 leading-[19px] text-fg placeholder:text-fg-subtle hover:border-line-hover focus:border-focus focus-visible:outline-1 focus-visible:outline-offset-0"
          />
        </Field>

        <details open className="group rounded-lg bg-surface-1 px-3 py-2">
          <summary className="type-micro flex cursor-pointer list-none items-center gap-1 text-fg-subtle [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="h-3.5 w-3.5 transition-transform group-open:rotate-90" strokeWidth={1.75} />
            {t('meetings.recording.live')}
          </summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {segments.slice(-3).map((s) => (
              <li key={s.id} className="text-fg-muted">
                {s.channel === 'mic' && (
                  <span className="mr-1.5 text-[11px] font-semibold text-fg-subtle">
                    {speakerLabel(t, { channel: s.channel, ordinal: 0 }, hybrid ? undefined : t('people.me'))}
                  </span>
                )}
                {s.text}
              </li>
            ))}
            {segments.length === 0 && <li className="text-fg-subtle">{t('meetings.recording.liveEmpty')}</li>}
          </ul>
        </details>
      </div>
    </div>
  );
}
