/** Formatting for meetings: titles, dates and lengths. */

const MINUTE = 60_000;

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
export function meetingTitle(m: { title: string | null; startedAt: string }, locale: string): string {
  if (m.title) return m.title;
  return `${locale.startsWith('sv') ? 'Möte' : 'Meeting'} ${formatWhen(m.startedAt, locale)}`;
}

/** "48 min" or "1 h 5 min"; "—" without an end time (a meeting that crashed has none). */
export function durationLabel(startedAt: string, endedAt: string | null): string {
  if (!endedAt) return '—';
  const minutes = Math.max(1, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / MINUTE));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** "3:07" or "1:02:09" for the running clock. */
export function elapsedLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = String(total % 60).padStart(2, '0');
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
