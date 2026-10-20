/**
 * Quick add parsing: the title as typed, with recognized tokens pulled out.
 *   #board     a board by its whole name, spaces included ("#Test 2"), else by
 *              name prefix (accents ignored)
 *   !option    an option of a select property (Priority first), by label prefix
 *   @person    a person, by first name, full name or alias ("@me", "@jag": Me)
 *   a date     today / idag, tomorrow / imorgon, weekdays (mon, tis, fredag, ...),
 *              2026-10-21, 21/10, 21 okt, Oct 21
 * Each kind is recognized once (the first match wins); the rest stays in the title.
 */
import type { Board } from '@/bindings/Board';
import type { Person } from '@/bindings/Person';
import type { PropertyDef } from '@/bindings/PropertyDef';

export interface Parsed {
  title: string;
  board?: { id: string; token: string };
  option?: { propertyId: string; optionId: string; token: string };
  person?: { id: string; token: string };
  /** YYYY-MM-DD */
  due?: { date: string; token: string };
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

// Matched with accents kept: "mån" and "sön" are weekdays, "man" and "son" are words.
const WEEKDAYS: string[][] = [
  ['sunday', 'sön', 'söndag'],
  ['mon', 'monday', 'mån', 'måndag'],
  ['tue', 'tues', 'tuesday', 'tis', 'tisdag'],
  ['wed', 'wednesday', 'ons', 'onsdag'],
  ['thu', 'thur', 'thurs', 'thursday', 'tors', 'torsdag'],
  ['fri', 'friday', 'fre', 'fredag'],
  ['saturday', 'lör', 'lördag'],
];

const MONTHS: string[][] = [
  ['jan', 'january', 'januari'],
  ['feb', 'february', 'februari'],
  ['mar', 'march', 'mars'],
  ['apr', 'april'],
  ['may', 'maj'],
  ['jun', 'june', 'juni'],
  ['jul', 'july', 'juli'],
  ['aug', 'august', 'augusti'],
  ['sep', 'sept', 'september'],
  ['oct', 'october', 'okt', 'oktober'],
  ['nov', 'november'],
  ['dec', 'december'],
];

function iso(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const monthOf = (word: string) => MONTHS.findIndex((names) => names.includes(fold(word).replace(/\.$/, '')));

/** A day of the given month this year, or next year if that day has passed. */
function upcoming(day: number, month: number, today: Date): string | null {
  if (day < 1 || day > 31 || month < 0) return null;
  const date = new Date(today.getFullYear(), month, day);
  if (date.getMonth() !== month) return null;
  if (date < new Date(today.getFullYear(), today.getMonth(), today.getDate())) date.setFullYear(date.getFullYear() + 1);
  return iso(date);
}

/** Dates from one word, or from two ("21 okt", "Oct 21"); returns the date and words used. */
function dateAt(words: string[], i: number, today: Date): { date: string; used: number } | null {
  const word = fold(words[i]).replace(/[.,]$/, '');
  const exact = words[i].toLowerCase().replace(/[.,]$/, '');
  if (['today', 'idag'].includes(word)) return { date: iso(today), used: 1 };
  if (['tomorrow', 'imorgon', 'imorn'].includes(word)) {
    const d = new Date(today);
    d.setDate(d.getDate() + 1);
    return { date: iso(d), used: 1 };
  }
  const weekday = WEEKDAYS.findIndex((names) => names.includes(exact));
  if (weekday >= 0) {
    // The next such day after today ("fri" on a Friday means next Friday).
    const d = new Date(today);
    const ahead = (weekday - d.getDay() + 7) % 7 || 7;
    d.setDate(d.getDate() + ahead);
    return { date: iso(d), used: 1 };
  }
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(word);
  if (m) return { date: `${m[1]}-${m[2]}-${m[3]}`, used: 1 };
  m = /^(\d{1,2})\/(\d{1,2})$/.exec(word);
  if (m) {
    const date = upcoming(Number(m[1]), Number(m[2]) - 1, today);
    return date ? { date, used: 1 } : null;
  }
  const next = words[i + 1];
  if (/^\d{1,2}$/.test(word) && next !== undefined && monthOf(next) >= 0) {
    const date = upcoming(Number(word), monthOf(next), today);
    return date ? { date, used: 2 } : null;
  }
  if (monthOf(word) >= 0 && next !== undefined && /^\d{1,2}[.,]?$/.test(next)) {
    const date = upcoming(Number(next.replace(/[.,]$/, '')), monthOf(word), today);
    return date ? { date, used: 2 } : null;
  }
  return null;
}

/** Folded, with runs of spaces collapsed (the input is split on whitespace). */
const foldName = (s: string) => fold(s).trim().split(/\s+/).join(' ');

/** Boards for a "#" word: whole names first (longest wins), then by prefix. */
function boardAt(words: string[], i: number, boards: Board[]): { board: Board; used: number } | null {
  const open = boards.filter((b) => !b.archivedAt);
  for (let used = words.length - i; used >= 1; used--) {
    const name = foldName(words.slice(i, i + used).join(' ').slice(1));
    const board = open.find((b) => foldName(b.name) === name);
    if (board) return { board, used };
  }
  const body = fold(words[i].slice(1));
  const board = open.find((b) => fold(b.name).startsWith(body));
  return board ? { board, used: 1 } : null;
}

/** Boards to suggest while a "#" word is typed: name prefix first, then a word in the name. */
export function suggestBoards(query: string, boards: Board[], limit = 4): Board[] {
  const q = fold(query);
  const open = boards.filter((b) => !b.archivedAt);
  const starts = open.filter((b) => fold(b.name).startsWith(q));
  const inside = open.filter((b) => !starts.includes(b) && foldName(b.name).split(/[\s-]+/).some((part) => part.startsWith(q)));
  return [...starts, ...inside].slice(0, limit);
}

/** The board name as it completes a "#" word. */
export const isWholeName = (query: string, board: Board) => foldName(query) === foldName(board.name);

export function parseQuickAdd(
  text: string,
  ctx: { boards: Board[]; people: Person[]; properties: PropertyDef[]; today?: Date },
): Parsed {
  const today = ctx.today ?? new Date();
  const words = text.split(/\s+/).filter(Boolean);
  const keep: string[] = [];
  const out: Parsed = { title: '' };

  // Select properties to search for "!", Priority first.
  const selects = ctx.properties
    .filter((p) => p.type === 'select' && !p.archivedAt)
    .sort((a, b) => Number(/priorit/i.test(b.name)) - Number(/priorit/i.test(a.name)));

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const body = fold(word.slice(1));
    if (word.startsWith('#') && body && !out.board) {
      const found = boardAt(words, i, ctx.boards);
      if (found) {
        out.board = { id: found.board.id, token: words.slice(i, i + found.used).join(' ') };
        i += found.used - 1;
        continue;
      }
    }
    if (word.startsWith('!') && body && !out.option) {
      let found: Parsed['option'];
      for (const p of selects) {
        const option = p.options.find((o) => fold(o.label).startsWith(body));
        if (option) {
          found = { propertyId: p.id, optionId: option.id, token: word };
          break;
        }
      }
      if (found) {
        out.option = found;
        continue;
      }
    }
    if (word.startsWith('@') && body && !out.person) {
      const person = ctx.people.find((p) => {
        if (p.isMe && ['me', 'jag', 'mig'].includes(body)) return true;
        const name = fold(p.displayName);
        return name.startsWith(body) || name.split(/\s+/).some((part) => part === body) || p.aliases.some((a) => fold(a) === body);
      });
      if (person) {
        out.person = { id: person.id, token: word };
        continue;
      }
    }
    if (!out.due) {
      const found = dateAt(words, i, today);
      if (found) {
        out.due = { date: found.date, token: words.slice(i, i + found.used).join(' ') };
        i += found.used - 1;
        continue;
      }
    }
    keep.push(word);
  }
  out.title = keep.join(' ');
  return out;
}
