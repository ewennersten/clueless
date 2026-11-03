/** Formatting for meetings: titles, dates and lengths. */
import type { TFunction } from 'i18next';

import type { MeetingSpeaker } from '@/bindings/MeetingSpeaker';

const MINUTE = 60_000;

/** The languages a meeting can be recorded in (the recording view and the default in Settings). */
export const MEETING_LANGUAGES = ['sv', 'en'];

function tag(locale: string) {
  // en-GB reads "Tue 23 Oct", like the rest of the app; Swedish "tis 23 okt".
  return locale.startsWith('sv') ? 'sv-SE' : 'en-GB';
}

/** "tis 23 okt 10:00". */
export function formatWhen(iso: string, locale: string): string {
  const date = new Date(iso);
  const day = new Intl.DateTimeFormat(tag(locale), { weekday: 'short', day: 'numeric', month: 'short' }).format(date);
  const time = new Intl.DateTimeFormat(tag(locale), { hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  return `${day.replace(/\./g, '')} ${time}`;
}

/** The title, or "Möte tis 23 okt 10:00" for an untitled meeting. */
export function meetingTitle(m: { title: string | null; startedAt: string }, t: TFunction, locale: string): string {
  return m.title || t('meetings.untitled', { when: formatWhen(m.startedAt, locale) });
}

/**
 * What a speaker is called: the person's name, else "Room n" for a room voice on the mic
 * ("Room" for the live mic, ordinal 0), else "Speaker n" for a voice on the call.
 */
export function speakerLabel(t: TFunction, s: Pick<MeetingSpeaker, 'channel' | 'ordinal'>, name?: string): string {
  if (name) return name;
  if (s.channel === 'system') return t('meetings.transcript.speaker', { n: s.ordinal });
  return s.ordinal === 0 ? t('meetings.transcript.roomLive') : t('meetings.transcript.room', { n: s.ordinal });
}

/** "48 min" or "1 h 5 min"; "—" without an end time (a meeting that crashed has none). */
export function durationLabel(startedAt: string, endedAt: string | null, t: TFunction): string {
  if (!endedAt) return '—';
  const minutes = Math.max(1, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / MINUTE));
  return minutes < 60
    ? t('meetings.durationMin', { minutes })
    : t('meetings.durationHours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

/** "3:07" or "1:02:09" for the running clock. */
export function elapsedLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = String(total % 60).padStart(2, '0');
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Transcript timestamp: "03:07" or "1:02:09" from a segment's start. */
export function stampLabel(ms: number): string {
  const total = Math.floor(ms / 1000);
  const s = String(total % 60).padStart(2, '0');
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${String(m).padStart(2, '0')}:${s}`;
}
