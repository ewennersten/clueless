'use client';

/**
 * The searchable transcript: "mm:ss Name text" rows and a filter field. `scrollTo(startMs)`
 * (ref) or the `highlight` prop scrolls to the line that contains that moment and marks it
 * for a moment.
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';

import type { MeetingSpeaker } from '@/bindings/MeetingSpeaker';
import type { Person } from '@/bindings/Person';
import type { Segment } from '@/bindings/Segment';
import { TextInput, personName } from '@/features/ui';
import { stampLabel } from './format';

export interface TranscriptHandle {
  scrollTo: (startMs: number) => void;
}

const FLASH_MS = 2500;

/** The text with every match of `term` in a `<mark>`. */
function Marked({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;
  // shortcut: lower-casing can change a string's length (e.g. "İ"); then the marks may be a character off.
  const hay = text.toLowerCase();
  const needle = term.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, from)) {
    parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="rounded-sm bg-warning text-warning-fg">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

export const Transcript = forwardRef<
  TranscriptHandle,
  { segments: Segment[]; speakers: MeetingSpeaker[]; people: Person[]; highlight?: { startMs: number } }
>(function Transcript({ segments, speakers, people, highlight }, ref) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('');
  const [flash, setFlash] = useState<{ id: string } | null>(null);
  const rowRefs = useRef(new Map<string, HTMLLIElement>());

  const names = useMemo(() => {
    const me = people.find((p) => p.isMe);
    const map = new Map<string, string>();
    for (const s of speakers) {
      const person = s.channel === 'mic' ? (people.find((p) => p.id === s.personId) ?? me) : people.find((p) => p.id === s.personId);
      map.set(s.id, person ? personName(person, t('people.me')) : s.channel === 'mic' ? t('people.me') : t('meetings.transcript.speaker', { n: s.ordinal }));
    }
    return map;
  }, [speakers, people, t]);
  // A live system line has no speaker ("—"); a mic line is always Me, even without a speaker row.
  const nameOf = (s: Segment) =>
    s.speakerId
      ? (names.get(s.speakerId) ?? t('meetings.transcript.noSpeaker'))
      : s.channel === 'mic'
        ? t('people.me')
        : t('meetings.transcript.noSpeaker');

  const term = filter.trim();
  const needle = term.toLowerCase();
  const shown = needle ? segments.filter((s) => s.text.toLowerCase().includes(needle) || nameOf(s).toLowerCase().includes(needle)) : segments;

  const scrollTo = (startMs: number) => {
    // The line that contains the moment, else the nearest one after it (else the last).
    const seg =
      segments.find((s) => s.startMs <= startMs && startMs <= s.endMs) ??
      segments.find((s) => s.startMs >= startMs) ??
      segments[segments.length - 1];
    if (!seg) return;
    setFilter('');
    setFlash({ id: seg.id });
  };
  useImperativeHandle(ref, () => ({ scrollTo }));

  const target = highlight?.startMs;
  useEffect(() => {
    if (target !== undefined) scrollTo(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  useEffect(() => {
    if (!flash) return;
    rowRefs.current.get(flash.id)?.scrollIntoView({ block: 'center' });
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  return (
    <section aria-label={t('meetings.transcript.title')} className="flex min-h-0 flex-1 flex-col gap-2">
      <label className="relative flex items-center">
        <Search aria-hidden className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fg-subtle" strokeWidth={1.75} />
        <TextInput
          type="search"
          aria-label={t('meetings.transcript.filter')}
          placeholder={t('meetings.transcript.filter')}
          className="w-full pl-8"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </label>
      {shown.length > 0 ? (
        <ul aria-label={t('meetings.transcript.title')} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto rounded-lg bg-surface-1 p-2 leading-[22px]">
          {shown.map((s) => (
            <li
              key={s.id}
              ref={(el) => {
                if (el) rowRefs.current.set(s.id, el);
                else rowRefs.current.delete(s.id);
              }}
              data-highlight={flash?.id === s.id ? 'true' : undefined}
              className={`rounded-md px-2 py-0.5 text-fg-muted ${flash?.id === s.id ? 'bg-surface-3 text-fg' : ''}`}
            >
              <span className="mr-1.5 text-[11px] font-semibold text-fg-subtle tabular-nums">
                {stampLabel(s.startMs)} {nameOf(s)}
              </span>
              <Marked text={s.text} term={term} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-2 py-4 text-fg-subtle">{t(term ? 'meetings.transcript.noMatches' : 'meetings.transcript.empty')}</p>
      )}
    </section>
  );
});
