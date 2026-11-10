/**
 * In-memory implementation of every Clueless command, mirroring the Rust Store
 * (crates/clueless-core/src/repo/*.rs) rule for rule: validation and error codes,
 * fractional positions, global symmetric completion, checklist cascades, property
 * value normalization and the activity log.
 *
 * The engine works on a plain JSON-serializable `MockDb`. The command layer and
 * persistence live in clueless-mock.ts; the demo data in seed.ts is built through the
 * same commands, so it is always valid.
 *
 * Integer fields (`wipLimit`, `sourceStartMs`, checklist counts) are JSON numbers, as
 * over Tauri. `toNum` also accepts a stray bigint defensively.
 */
import { generateKeyBetween } from 'fractional-indexing';

import type { ActivityEntry } from '@/bindings/ActivityEntry';
import type { Analysis } from '@/bindings/Analysis';
import type { Board } from '@/bindings/Board';
import type { BoardPlacement } from '@/bindings/BoardPlacement';
import type { BoardProperty } from '@/bindings/BoardProperty';
import type { BoardPropertyView } from '@/bindings/BoardPropertyView';
import type { CardField } from '@/bindings/CardField';
import type { CardFields } from '@/bindings/CardFields';
import type { ChecklistItem } from '@/bindings/ChecklistItem';
import type { Column } from '@/bindings/Column';
import type { CommandError } from '@/bindings/CommandError';
import type { Comment } from '@/bindings/Comment';
import type { CreateColumnInput } from '@/bindings/CreateColumnInput';
import type { CreateTaskInput } from '@/bindings/CreateTaskInput';
import type { Channel } from '@/bindings/Channel';
import type { Meeting } from '@/bindings/Meeting';
import type { MeetingDetail } from '@/bindings/MeetingDetail';
import type { MeetingHit } from '@/bindings/MeetingHit';
import type { MeetingItem } from '@/bindings/MeetingItem';
import type { MeetingSpeaker } from '@/bindings/MeetingSpeaker';
import type { MeetingStatus } from '@/bindings/MeetingStatus';
import type { Membership } from '@/bindings/Membership';
import type { NewOptionSpec } from '@/bindings/NewOptionSpec';
import type { Person } from '@/bindings/Person';
import type { PersonInput } from '@/bindings/PersonInput';
import type { Placement } from '@/bindings/Placement';
import type { Pass } from '@/bindings/Pass';
import type { PropertyDef } from '@/bindings/PropertyDef';
import type { PropertyOption } from '@/bindings/PropertyOption';
import type { PropertyType } from '@/bindings/PropertyType';
import type { PropertyValue } from '@/bindings/PropertyValue';
import type { Quote } from '@/bindings/Quote';
import type { RecordingStatus } from '@/bindings/RecordingStatus';
import type { SearchHit } from '@/bindings/SearchHit';
import type { Segment } from '@/bindings/Segment';
import type { JsonValue } from '@/bindings/serde_json/JsonValue';
import type { ListSettings } from '@/bindings/ListSettings';
import type { Suggestion } from '@/bindings/Suggestion';
import type { Task } from '@/bindings/Task';
import type { TaskDetail } from '@/bindings/TaskDetail';
import type { TaskSummary } from '@/bindings/TaskSummary';
import type { TextRestore } from '@/bindings/TextRestore';
import type { TranscriptQuality } from '@/bindings/TranscriptQuality';
import type { VocabularyEntry } from '@/bindings/VocabularyEntry';
import type { WordChange } from '@/bindings/WordChange';
import { COLOR_KEYS } from '@/features/colors';
import type { ArgsOf, CommandName, ResultOf } from '@/lib/api/clueless';
import { MOCK_AUDIO_DEVICES, MOCK_DEFAULT_MIC, mockDevicePrefs, mockMeetingPrefs } from './meeting-prefs';

// ---------------------------------------------------------------------------
// Database shape
// ---------------------------------------------------------------------------

/** `T` with any `bigint` replaced by `number` (the JSON wire form). */
export type Wire<T> = T extends bigint
  ? number
  : T extends (infer U)[]
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T;

type ColumnRow = Wire<Column>;
type TaskRow = Wire<Task>;
type PropertyRow = Omit<PropertyDef, 'options'>;

export const MOCK_DB_VERSION = 15;

/** Every table of the Rust schema, as arrays in insertion (rowid) order. */
export interface MockDb {
  version: number;
  boards: Board[];
  columns: ColumnRow[];
  tasks: TaskRow[];
  boardTasks: Membership[];
  properties: PropertyRow[];
  options: PropertyOption[];
  boardProperties: BoardProperty[];
  values: PropertyValue[];
  checklist: ChecklistItem[];
  comments: Comment[];
  people: Person[];
  /** Rows in insertion order; `meetingSpeakers[].lines` is always empty (as in Rust). */
  meetings: Meeting[];
  meetingSpeakers: Wire<MeetingSpeaker>[];
  segments: Wire<Segment>[];
  /** meeting_items: decisions and open questions of the last analysis. */
  meetingItems: Wire<MeetingItem>[];
  suggestions: Wire<Suggestion>[];
  /** The word list, in the order the words were added. */
  vocabulary: VocabularyEntry[];
  activity: ActivityEntry[];
  /** board_view_settings: board id → saved list settings. */
  listSettings: Record<string, ListSettings>;
  /** board_card_settings: board id → the built-in fields its cards show. */
  cardSettings: Record<string, CardFields>;
  /** task_card_fields: task id → field → shown on its cards (overrides the boards). */
  taskCardFields: Record<string, Record<string, boolean>>;
  /** Not a table: the recorder's state (lives in the app process, not the database). */
  recording: RecordingStatus;
  /** Not a table: meeting id → the canned analysis last applied, which meeting_reanalyze applies again. */
  analyses: Record<string, Analysis>;
  /** meetings.analyzed_transcript: meeting id → the transcript text its analysis read (absent = unknown). */
  analyzedTranscripts: Record<string, string>;
}

/** Built-in list fields and the ones a list can be grouped by (views.rs). */
const LIST_FIELDS = ['title', 'column', 'due', 'assignee', 'completed', 'boards'];
const LIST_GROUP_FIELDS = ['column', 'assignee', 'completed'];

/** Built-in card fields (cards.rs); properties are `property:<id>`. */
const CARD_FIELDS: CardField[] = ['assignee', 'due', 'description', 'checklist'];

export function defaultCardFields(): CardFields {
  return { assignee: true, due: true, description: false, checklist: true };
}

export function defaultListSettings(): ListSettings {
  return { sort: [], filters: [], groupBy: 'column', hidden: [] };
}

/** Source of ids and timestamps; the seed uses a deterministic one. */
export interface Clock {
  now(): string;
  newId(): string;
}

/** A UUID v4 string built from a random source in [0, 1). */
export function uuidFrom(random: () => number): string {
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) out += '-';
    else if (i === 14) out += '4';
    else {
      const r = Math.floor(random() * 16);
      out += hex[i === 19 ? (r & 0x3) | 0x8 : r];
    }
  }
  return out;
}

export const systemClock: Clock = {
  // toISOString() is always UTC with milliseconds and a `Z`, like util::now_iso.
  now: () => new Date().toISOString(),
  newId: () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : uuidFrom(Math.random),
};

/** A database with only the built-in "Me" person (what the migration creates). */
export function emptyDb(clock: Clock): MockDb {
  const now = clock.now();
  return {
    version: MOCK_DB_VERSION,
    boards: [],
    columns: [],
    tasks: [],
    boardTasks: [],
    properties: [],
    options: [],
    boardProperties: [],
    values: [],
    checklist: [],
    comments: [],
    meetings: [],
    meetingSpeakers: [],
    segments: [],
    meetingItems: [],
    suggestions: [],
    vocabulary: [],
    listSettings: {},
    cardSettings: {},
    taskCardFields: {},
    recording: { meetingId: null, paused: false, startedAt: null, micDevice: null },
    analyses: {},
    analyzedTranscripts: {},
    people: [
      {
        id: clock.newId(),
        displayName: 'Me',
        organization: null,
        email: null,
        aliases: [],
        notes: null,
        isMe: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    activity: [],
  };
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Deep copy through JSON, which is also the cast from stored rows to wire types. */
export function out<T>(value: unknown): T {
  return value === undefined ? (null as T) : (JSON.parse(JSON.stringify(value)) as T);
}

function fail(code: string, message: string): never {
  const error: CommandError = { code, message };
  throw error;
}

function notFound(entity: string, id: string): never {
  return fail('not_found', `${entity} not found: ${id}`);
}

/** repo::required — trim, and reject blanks with `code`. */
function required(value: unknown, code: string, what: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) fail(code, `${what} must not be empty`);
  return trimmed;
}

/** A required color key from the board palette (repo::color in Rust). */
function color(value: unknown, what: string): string {
  const key = required(value, 'color_required', what);
  if (!(COLOR_KEYS as readonly string[]).includes(key)) fail('invalid_color', `${what} "${key}" is not in the palette`);
  return key;
}

function optionalColor(value: string | null | undefined, what: string): string | null {
  return value == null ? null : color(value, what);
}

/** Binary string order, like SQLite's default collation for ASCII keys. */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function byPosition<T extends { position: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => cmp(a.position, b.position));
}

/** JSON value with object keys sorted, for structural equality. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonical((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value === undefined ? null : value;
}

function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

/** A number from a JSON number or a bigint (ts-rs types i64 as bigint). */
function toNum(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'bigint') return Number(value);
  return typeof value === 'number' ? value : Number(value);
}

/** f64::round: half away from zero. */
function roundHalfAway(n: number): number {
  return Math.sign(n) * Math.round(Math.abs(n));
}

/** Collects `{ field: { from, to } }` for an `updated` entry (activity::Changes). */
class Changes {
  private readonly map: Record<string, unknown> = {};
  track(field: string, from: unknown, to: unknown) {
    if (!jsonEqual(from, to)) this.map[field] = { from: from ?? null, to: to ?? null };
  }
  /** A change recorded as `value` instead of `{ from, to }` (e.g. without its content). */
  set(field: string, value: unknown) {
    this.map[field] = value;
  }
  isEmpty() {
    return Object.keys(this.map).length === 0;
  }
  payload(): JsonValue {
    return out<JsonValue>({ changes: this.map });
  }
}

// --- fractional ordering (order.rs) -----------------------------------------

function keyBetween(a: string | null, b: string | null): string {
  try {
    return generateKeyBetween(a, b);
  } catch (error) {
    return fail('invalid_order_key', error instanceof Error ? error.message : String(error));
  }
}

const END: Placement = { kind: 'end' };

/** order::place — the key for `movingId` among `(id, key)` siblings sorted by key. */
function place(siblings: [string, string][], placement: Placement | undefined, movingId: string): string {
  const others = siblings.filter(([id]) => id !== movingId);
  const indexOf = (target: string) => {
    const i = others.findIndex(([id]) => id === target);
    if (i < 0) notFound('sibling', target);
    return i;
  };
  const p = placement ?? END;
  switch (p.kind) {
    case 'start':
      return keyBetween(null, others[0]?.[1] ?? null);
    case 'end':
      return keyBetween(others[others.length - 1]?.[1] ?? null, null);
    case 'before': {
      const i = indexOf(p.id);
      return keyBetween(i > 0 ? others[i - 1][1] : null, others[i][1]);
    }
    case 'after': {
      const i = indexOf(p.id);
      return keyBetween(others[i][1], others[i + 1]?.[1] ?? null);
    }
    default:
      return fail('invalid_placement', 'unknown placement');
  }
}

function pairs<T extends { position: string }>(items: T[], id: (item: T) => string): [string, string][] {
  return byPosition(items).map((item) => [id(item), item.position]);
}

// --- dates (tasks::validate_due, properties::validate_value) ----------------

function validYmd(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= days;
}

/** chrono `%Y-%m-%d`. */
function isIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  return !!m && validYmd(+m[1], +m[2], +m[3]);
}

/** chrono `DateTime::parse_from_rfc3339`. */
function isRfc3339(s: string): boolean {
  const m =
    /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(\.\d+)?([Zz]|[+-](\d{2}):(\d{2}))$/.exec(s);
  if (!m || !validYmd(+m[1], +m[2], +m[3])) return false;
  if (+m[4] > 23 || +m[5] > 59 || +m[6] > 60) return false;
  if (m[9] !== undefined && (+m[9] > 23 || +m[10] > 59)) return false;
  return true;
}

// --- search tokenizer (FTS5 unicode61, diacritics kept) ---------------------

interface Token {
  text: string;
  start: number;
  end: number;
}

function tokenize(text: string): Token[] {
  // Built with the constructor: the `u` flag needs a newer TS target as a literal.
  const re = new RegExp('[\\p{L}\\p{N}\\p{Co}]+', 'gu');
  const tokens: Token[] = [];
  for (const m of text.matchAll(re)) {
    const start = m.index ?? 0;
    tokens.push({ text: m[0].toLowerCase(), start, end: start + m[0].length });
  }
  return tokens;
}

/** Spans `[first, last]` of token indexes where `phrase` matches (last word as prefix). */
function phraseMatches(tokens: Token[], phrase: string[]): [number, number][] {
  const spans: [number, number][] = [];
  const k = phrase.length - 1;
  for (let i = 0; i + k < tokens.length; i++) {
    let ok = true;
    for (let j = 0; j < k && ok; j++) ok = tokens[i + j].text === phrase[j];
    if (ok && tokens[i + k].text.startsWith(phrase[k])) spans.push([i, i + k]);
  }
  return spans;
}

/** FTS5 `snippet(..., '[', ']', '…', 12)` for one column. */
function snippet(text: string, tokens: Token[], spans: [number, number][]): string {
  const WINDOW = 12;
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  const first = sorted[0]?.[0] ?? 0;
  const startTok = tokens.length <= WINDOW ? 0 : Math.max(0, Math.min(first - 2, tokens.length - WINDOW));
  const endTok = Math.min(tokens.length - 1, startTok + WINDOW - 1);
  const opens = new Set<number>();
  const closes = new Set<number>();
  let open = -1;
  let close = -1;
  for (const [a, b] of sorted) {
    if (a > endTok || b < startTok) continue;
    const s = Math.max(a, startTok);
    const e = Math.min(b, endTok);
    if (open >= 0 && s <= close + 1) {
      close = Math.max(close, e);
    } else {
      if (open >= 0) {
        opens.add(open);
        closes.add(close);
      }
      open = s;
      close = e;
    }
  }
  if (open >= 0) {
    opens.add(open);
    closes.add(close);
  }
  const from = startTok === 0 ? 0 : tokens[startTok].start;
  const to = endTok === tokens.length - 1 ? text.length : tokens[endTok].end;
  let result = startTok === 0 ? '' : '…';
  let cursor = from;
  for (let i = startTok; i <= endTok; i++) {
    const t = tokens[i];
    result += text.slice(cursor, t.start);
    if (opens.has(i)) result += '[';
    result += text.slice(t.start, t.end);
    if (closes.has(i)) result += ']';
    cursor = t.end;
  }
  result += text.slice(cursor, to);
  if (to < text.length) result += '…';
  return result;
}

/** search::fts_query — every word must match, as a prefix; quotes are stripped. */
function searchPhrases(query: string): string[][] {
  const phrases = String(query ?? '')
    .split(/\s+/)
    .map((word) => word.replace(/"/g, ''))
    .filter((word) => word.length > 0)
    .map((word) => tokenize(word).map((t) => t.text));
  return phrases.some((p) => p.length === 0) ? [] : phrases;
}

/**
 * One FTS row: every word must match in some column. Returns the snippet of the best
 * column and a rough bm25 stand-in (dense hits in short columns rank first, weighted
 * per column), or null when the row does not match.
 */
function rankRow(phrases: string[][], texts: string[], weights: number[]): { snippet: string; score: number } | null {
  const columns = texts.map((text) => ({ text, tokens: tokenize(text) }));
  const spans = columns.map(() => [] as [number, number][]);
  for (const phrase of phrases) {
    let matched = false;
    columns.forEach((col, i) => {
      const found = phraseMatches(col.tokens, phrase);
      if (found.length) matched = true;
      spans[i].push(...found);
    });
    if (!matched) return null;
  }
  const best = spans.reduce((b, s, i) => (s.length > spans[b].length ? i : b), 0);
  const score = columns.reduce((sum, col, i) => sum + (weights[i] * spans[i].length) / (col.tokens.length + 1), 0);
  return { snippet: snippet(columns[best].text, columns[best].tokens, spans[best]), score };
}

/** A meeting to seed the browser mock with; there is no create command in the UI yet. */
export interface SeedMeeting {
  title: string | null;
  language: string;
  status: MeetingStatus;
  transcript: TranscriptQuality;
  startedAt: string;
  endedAt: string | null;
  notesMd: string;
  summary?: string | null;
  /** System-audio speakers (ordinal 1..n); the microphone speaker (Me) is always added. */
  speakers: { ordinal: number; personId: string | null }[];
  /** `speaker` is a system-audio ordinal; microphone segments always use the microphone speaker. */
  segments: { channel: Channel; speaker?: number; pass: Pass; startMs: number; endMs: number; text: string }[];
}

// ---------------------------------------------------------------------------
// Engine: repository functions over one MockDb
// ---------------------------------------------------------------------------

export class Engine {
  constructor(
    readonly db: MockDb,
    private readonly clock: Clock,
  ) {}

  now() {
    return this.clock.now();
  }

  newId() {
    return this.clock.newId();
  }

  /** activity::record */
  record(taskId: string | null, entityType: string, entityId: string, action: string, payload: unknown) {
    this.db.activity.push({
      id: this.newId(),
      taskId,
      entityType,
      entityId,
      action,
      payload: out<JsonValue>(payload ?? null),
      createdAt: this.now(),
    });
  }

  // --- boards -------------------------------------------------------------

  board(id: string): Board {
    return this.db.boards.find((b) => b.id === id) ?? notFound('board', id);
  }

  boardPosition(id: string): string {
    return this.db.boards.find((b) => b.id === id)?.position ?? '';
  }

  // --- columns ------------------------------------------------------------

  column(id: string): ColumnRow {
    return this.db.columns.find((c) => c.id === id) ?? notFound('column', id);
  }

  columnOnBoard(boardId: string, id: string): ColumnRow {
    const column = this.column(id);
    if (column.boardId !== boardId) {
      fail('column_not_on_board', `column ${id} is not on board ${boardId}`);
    }
    return column;
  }

  columnsOf(boardId: string): ColumnRow[] {
    return byPosition(this.db.columns.filter((c) => c.boardId === boardId));
  }

  firstColumn(boardId: string, where: (c: ColumnRow) => boolean = () => true): ColumnRow | null {
    return this.columnsOf(boardId).find(where) ?? null;
  }

  createColumn(input: CreateColumnInput): ColumnRow {
    this.board(input.boardId);
    const name = required(input.name, 'name_required', 'Column name');
    const wipLimit = toNum(input.wipLimit);
    checkWipLimit(wipLimit);
    const id = this.newId();
    const position = place(
      pairs(this.db.columns.filter((c) => c.boardId === input.boardId), (c) => c.id),
      input.placement,
      id,
    );
    const now = this.now();
    const column: ColumnRow = {
      id,
      boardId: input.boardId,
      name,
      colorKey: optionalColor(input.colorKey, 'Column color'),
      position,
      marksComplete: !!input.marksComplete,
      wipLimit,
      createdAt: now,
      updatedAt: now,
    };
    this.db.columns.push(column);
    this.record(null, 'column', id, 'created', {
      boardId: input.boardId,
      name,
      marksComplete: column.marksComplete,
    });
    return column;
  }

  // --- tasks --------------------------------------------------------------

  task(id: string): TaskRow {
    return this.db.tasks.find((t) => t.id === id) ?? notFound('task', id);
  }

  /** The distinct tasks for `ids`, in order; an unknown id is `not_found` (tasks::load_all). */
  tasksFor(ids: string[]): TaskRow[] {
    return [...new Set(ids)].map((id) => this.task(id));
  }

  /** tasks::trash and tasks::restore: tasks already in the wanted state are left alone. */
  setTrashed(ids: string[], trashed: boolean): TaskRow[] {
    const tasks = this.tasksFor(ids);
    const now = this.now();
    for (const task of tasks) {
      if ((task.deletedAt !== null) === trashed) continue;
      Object.assign(task, { deletedAt: trashed ? now : null, updatedAt: now });
      this.record(task.id, 'task', task.id, trashed ? 'trashed' : 'restored', {});
    }
    return tasks;
  }

  /** tasks::delete_forever: the cascades of the foreign keys, done by hand. */
  deleteForever(ids: string[]) {
    const db = this.db;
    const tasks = this.tasksFor(ids);
    const loose = tasks.find((t) => t.deletedAt === null);
    if (loose) fail('not_in_trash', `task ${loose.id} is not in the trash`);
    for (const task of tasks) {
      // The task's history holds titles and edits, so it goes too; only a bare "deleted" stays.
      db.activity = db.activity.filter((a) => a.taskId !== task.id && !(a.entityType === 'task' && a.entityId === task.id));
      db.tasks.splice(db.tasks.indexOf(task), 1);
      db.boardTasks = db.boardTasks.filter((m) => m.taskId !== task.id);
      db.values = db.values.filter((v) => v.taskId !== task.id);
      db.checklist = db.checklist.filter((c) => c.taskId !== task.id);
      db.comments = db.comments.filter((c) => c.taskId !== task.id);
      delete db.taskCardFields[task.id];
      for (const suggestion of db.suggestions) if (suggestion.taskId === task.id) suggestion.taskId = null;
      this.record(null, 'task', task.id, 'deleted', {});
    }
  }

  /** The task's memberships, in board order. */
  membershipsFor(taskId: string): Membership[] {
    return this.db.boardTasks
      .filter((m) => m.taskId === taskId && this.db.boards.some((b) => b.id === m.boardId))
      .sort((a, b) => cmp(this.boardPosition(a.boardId), this.boardPosition(b.boardId)));
  }

  membership(boardId: string, taskId: string): Membership {
    return (
      this.db.boardTasks.find((m) => m.boardId === boardId && m.taskId === taskId) ??
      notFound('board membership', `${boardId}/${taskId}`)
    );
  }

  cardsIn(boardId: string, columnId: string): [string, string][] {
    return pairs(
      this.db.boardTasks.filter((m) => m.boardId === boardId && m.columnId === columnId),
      (m) => m.taskId,
    );
  }

  summaries(tasks: TaskRow[]): Wire<TaskSummary>[] {
    return tasks.map((task) => {
      const values: Record<string, JsonValue> = {};
      for (const v of this.db.values) if (v.taskId === task.id) values[v.propertyId] = v.value;
      const items = this.db.checklist.filter((c) => c.taskId === task.id);
      return {
        task,
        memberships: this.membershipsFor(task.id),
        values,
        checklistTotal: items.length,
        checklistDone: items.filter((c) => c.done).length,
        checklist: this.checklistOf(task.id),
        cardFields: { ...(this.db.taskCardFields[task.id] ?? {}) },
      };
    });
  }

  detail(id: string): Wire<TaskDetail> {
    const task = this.task(id);
    return {
      task,
      memberships: this.membershipsFor(id),
      values: this.valuesFor(id),
      checklist: this.checklistOf(id),
      comments: this.db.comments.filter((c) => c.taskId === id).sort((a, b) => cmp(a.createdAt, b.createdAt)),
      cardFields: { ...(this.db.taskCardFields[id] ?? {}) },
    };
  }

  // --- board membership (board_tasks.rs) ---------------------------------

  addToBoard(taskId: string, input: BoardPlacement): Membership {
    const task = this.task(taskId);
    const board = this.board(input.boardId);
    if (board.archivedAt !== null) fail('board_archived', 'Cannot add tasks to an archived board');
    if (this.db.boardTasks.some((m) => m.boardId === board.id && m.taskId === taskId)) {
      fail('already_on_board', 'The task is already on this board');
    }
    const completed = task.completedAt !== null;
    const doneColumn = completed ? this.firstColumn(board.id, (c) => c.marksComplete) : null;
    let column: ColumnRow;
    let placement: Placement;
    if (doneColumn) {
      column = doneColumn;
      placement = { kind: 'start' };
    } else {
      column =
        input.columnId !== undefined && input.columnId !== null
          ? this.columnOnBoard(board.id, input.columnId)
          : (this.firstColumn(board.id) ?? fail('board_has_no_columns', 'The board has no columns'));
      placement = input.placement ?? END;
    }
    const position = place(this.cardsIn(board.id, column.id), placement, taskId);
    this.db.boardTasks.push({ boardId: board.id, taskId, columnId: column.id, position, addedAt: this.now() });
    this.record(taskId, 'task', taskId, 'added_to_board', { boardId: board.id, columnId: column.id });
    if (column.marksComplete && !completed) this.setCompleted(taskId, true, board.id);
    return this.membership(board.id, taskId);
  }

  moveTask(taskId: string, boardId: string, columnId: string, placement: Placement | undefined): Membership {
    const membership = this.membership(boardId, taskId);
    const from = this.column(membership.columnId);
    const to = this.columnOnBoard(boardId, columnId);
    const moved = this.reposition(taskId, boardId, to.id, placement, null);
    const completed = this.task(taskId).completedAt !== null;
    if (to.marksComplete && !completed) {
      this.setCompleted(taskId, true, boardId);
    } else if (!to.marksComplete && from.marksComplete && completed) {
      this.setCompleted(taskId, false, boardId);
    }
    return { ...moved };
  }

  /** Change a card's column and position without completion side effects. */
  reposition(
    taskId: string,
    boardId: string,
    columnId: string,
    placement: Placement | undefined,
    reason: string | null,
  ): Membership {
    const row = this.membership(boardId, taskId);
    const fromColumnId = row.columnId;
    const position = place(this.cardsIn(boardId, columnId), placement, taskId);
    row.columnId = columnId;
    row.position = position;
    this.record(taskId, 'task', taskId, 'moved', { boardId, fromColumnId, toColumnId: columnId, reason });
    return { ...row };
  }

  // --- completion (completion.rs) -----------------------------------------

  setCompleted(taskId: string, completed: boolean, originBoardId: string | null): TaskRow {
    const task = this.task(taskId);
    if ((task.completedAt !== null) === completed) return task;
    const now = this.now();
    task.completedAt = completed ? now : null;
    task.updatedAt = now;
    const action = completed ? 'completed' : 'reopened';
    this.record(taskId, 'task', taskId, action, { originBoardId });
    for (const membership of this.membershipsFor(taskId)) {
      if (membership.boardId === originBoardId) continue;
      const current = this.column(membership.columnId);
      let target: ColumnRow | null = null;
      if (completed && !current.marksComplete) {
        target = this.firstColumn(membership.boardId, (c) => c.marksComplete);
      } else if (!completed && current.marksComplete) {
        target = this.firstColumn(membership.boardId, (c) => !c.marksComplete);
      }
      if (target) this.reposition(taskId, membership.boardId, target.id, { kind: 'start' }, action);
    }
    return this.task(taskId);
  }

  // --- properties (properties.rs) -----------------------------------------

  property(id: string): PropertyDef {
    const row = this.db.properties.find((p) => p.id === id) ?? notFound('property', id);
    return { ...row, options: byPosition(this.db.options.filter((o) => o.propertyId === id)) };
  }

  option(id: string): PropertyOption {
    return this.db.options.find((o) => o.id === id) ?? notFound('property option', id);
  }

  createOption(propertyId: string, input: NewOptionSpec, placement: Placement | undefined): PropertyOption {
    const property = this.property(propertyId);
    if (!hasOptions(property.type)) {
      fail('options_not_supported', 'Only select and tag properties have options');
    }
    const label = required(input?.label, 'label_required', 'Option label');
    const colorKey = color(input?.colorKey, 'Option color');
    const id = this.newId();
    const position = place(
      pairs(this.db.options.filter((o) => o.propertyId === propertyId), (o) => o.id),
      placement,
      id,
    );
    const option: PropertyOption = { id, propertyId, label, colorKey, position };
    this.db.options.push(option);
    this.record(null, 'property_option', id, 'created', { propertyId, label, colorKey });
    return option;
  }

  listForBoard(boardId: string): BoardPropertyView[] {
    return byPosition(this.db.boardProperties.filter((bp) => bp.boardId === boardId))
      .filter((bp) => this.db.properties.some((p) => p.id === bp.propertyId && p.archivedAt === null))
      .map((boardProperty) => ({ boardProperty, property: this.property(boardProperty.propertyId) }));
  }

  /** Replace a property's default (after what it referred to was deleted) and log it. */
  setDefault(row: PropertyRow, value: JsonValue | null, reason: string) {
    const from = row.defaultValue;
    Object.assign(row, { defaultValue: value, updatedAt: this.now() });
    this.record(null, 'property', row.id, 'updated', { defaultValue: { from, to: value }, reason });
  }

  /**
   * Give a new task the default of every property shown on `boardId` that has one,
   * unless the task already has a value (from an earlier board).
   */
  applyDefaults(taskId: string, boardId: string) {
    for (const { property } of this.listForBoard(boardId)) {
      if (property.defaultValue === null) continue;
      if (this.db.values.some((v) => v.taskId === taskId && v.propertyId === property.id)) continue;
      let value: JsonValue;
      try {
        value = this.validateValue(property, property.defaultValue);
      } catch {
        continue;
      }
      if (value !== null) this.writeValue(taskId, property.id, null, value, 'default');
    }
  }

  /** Check `value` against the property's type and return its normalized form. */
  validateValue(property: PropertyDef, value: JsonValue): JsonValue {
    const invalid = (message: string): never => fail('invalid_property_value', message);
    const optionIds = property.options.map((o) => o.id);
    switch (property.type) {
      case 'select': {
        if (typeof value !== 'string') return invalid('select value must be an option id');
        if (!optionIds.includes(value)) return invalid(`unknown option ${value}`);
        return value;
      }
      case 'multi_select': {
        if (!Array.isArray(value)) return invalid('tags value must be a list of option ids');
        const ids: string[] = [];
        for (const item of value) {
          if (typeof item !== 'string') return invalid('tags value must be a list of option ids');
          if (!optionIds.includes(item)) return invalid(`unknown option ${item}`);
          if (!ids.includes(item)) ids.push(item);
        }
        return ids.length ? ids : null;
      }
      case 'checkbox':
        if (typeof value !== 'boolean') return invalid('checkbox value must be true or false');
        return value;
      case 'number':
        if (typeof value !== 'number' || !Number.isFinite(value)) return invalid('value must be a number');
        return value;
      case 'slider': {
        if (typeof value !== 'number' || !Number.isFinite(value)) return invalid('value must be a number');
        const config = (property.config ?? {}) as Record<string, JsonValue>;
        const min = typeof config.min === 'number' ? config.min : 0;
        const max = typeof config.max === 'number' ? config.max : 10;
        const step = typeof config.step === 'number' ? config.step : 1;
        if (value < min || value > max) return invalid(`value must be between ${min} and ${max}`);
        const snapped = Math.min(max, Math.max(min, min + roundHalfAway((value - min) / step) * step));
        // Avoid float noise like 0.30000000000000004 in stored JSON.
        return roundHalfAway(snapped * 1e9) / 1e9;
      }
      case 'text':
        if (typeof value !== 'string') return invalid('text value must be a string');
        return value;
      case 'date':
        if (typeof value !== 'string') return invalid('date value must be a string');
        if (!isIsoDate(value) && !isRfc3339(value)) return invalid(`invalid date ${value}`);
        return value;
      case 'person':
        if (typeof value !== 'string') return invalid('person value must be a person id');
        this.person(value);
        return value;
      case 'url': {
        if (typeof value !== 'string') return invalid('url value must be a string');
        const s = value.trim();
        let protocol: string;
        try {
          protocol = new URL(s).protocol;
        } catch {
          return invalid(`invalid URL ${s}`);
        }
        if (!['http:', 'https:', 'mailto:'].includes(protocol)) {
          return invalid('URL must use http, https or mailto');
        }
        return s;
      }
      default:
        return fail('invalid_property_type', `unknown type ${String(property.type)}`);
    }
  }

  valueRow(taskId: string, propertyId: string): PropertyValue | null {
    return this.db.values.find((v) => v.taskId === taskId && v.propertyId === propertyId) ?? null;
  }

  /** Store (or, for null, clear) a value and log it. */
  writeValue(taskId: string, propertyId: string, before: JsonValue | null, value: JsonValue, reason: string | null) {
    const index = this.db.values.findIndex((v) => v.taskId === taskId && v.propertyId === propertyId);
    if (value === null) {
      if (index >= 0) this.db.values.splice(index, 1);
    } else if (index >= 0) {
      this.db.values[index] = { ...this.db.values[index], value, updatedAt: this.now() };
    } else {
      this.db.values.push({ taskId, propertyId, value, updatedAt: this.now() });
    }
    this.record(taskId, 'property_value', propertyId, value === null ? 'cleared' : 'set', {
      propertyId,
      from: before,
      to: value,
      reason,
    });
  }

  valuesFor(taskId: string): PropertyValue[] {
    return this.db.values
      .filter((v) => v.taskId === taskId && this.db.properties.some((p) => p.id === v.propertyId))
      .sort((a, b) =>
        cmp(
          this.db.properties.find((p) => p.id === a.propertyId)?.position ?? '',
          this.db.properties.find((p) => p.id === b.propertyId)?.position ?? '',
        ),
      );
  }

  // --- checklist (checklist.rs) -------------------------------------------

  item(id: string): ChecklistItem {
    return this.db.checklist.find((c) => c.id === id) ?? notFound('checklist item', id);
  }

  /** Ordered by parent then position: `parent_id IS NOT NULL, parent_id, position`. */
  checklistOf(taskId: string): ChecklistItem[] {
    return this.db.checklist
      .filter((c) => c.taskId === taskId)
      .sort(
        (a, b) =>
          (a.parentId === null ? 0 : 1) - (b.parentId === null ? 0 : 1) ||
          cmp(a.parentId ?? '', b.parentId ?? '') ||
          cmp(a.position, b.position),
      );
  }

  checklistSiblings(taskId: string, parentId: string | null): [string, string][] {
    return pairs(
      this.db.checklist.filter((c) => c.taskId === taskId && c.parentId === parentId),
      (c) => c.id,
    );
  }

  descendants(id: string): string[] {
    const outIds: string[] = [];
    let frontier = [id];
    while (frontier.length) {
      const next = this.db.checklist.filter((c) => c.parentId !== null && frontier.includes(c.parentId)).map((c) => c.id);
      outIds.push(...next);
      frontier = next;
    }
    return outIds;
  }

  /** Nearest first. */
  ancestors(id: string): string[] {
    const outIds: string[] = [];
    let current = this.db.checklist.find((c) => c.id === id)?.parentId ?? null;
    while (current !== null && !outIds.includes(current)) {
      outIds.push(current);
      const parentId: string | null = this.db.checklist.find((c) => c.id === current)?.parentId ?? null;
      current = parentId;
    }
    return outIds;
  }

  setDone(ids: string[], done: boolean): string[] {
    const changed: string[] = [];
    const now = this.now();
    for (const id of ids) {
      const item = this.db.checklist.find((c) => c.id === id);
      if (item && item.done !== done) {
        item.done = done;
        item.updatedAt = now;
        changed.push(id);
      }
    }
    return changed;
  }

  // --- meetings (meetings.rs) ---------------------------------------------

  meeting(id: string): Meeting {
    return this.db.meetings.find((m) => m.id === id) ?? notFound('meeting', id);
  }

  /** meetings::transcript_text: the segment texts in order, one per line. */
  transcriptText(meeting: Meeting): string {
    return this.meetingSegments(meeting).map((s) => s.text).join('\n');
  }

  /** corrections::refresh_outdated: outdated = the transcript differs from the text the analysis read (unknown counts as different). */
  refreshOutdated(meeting: Meeting) {
    const analyzed = this.db.analyzedTranscripts[meeting.id];
    Object.assign(meeting, { analysisOutdated: analyzed === undefined || analyzed !== this.transcriptText(meeting), updatedAt: this.now() });
  }

  /** The meeting with the segments of its current pass and its speakers, the microphone first. */
  meetingSegments(meeting: Meeting): Wire<Segment>[] {
    const pass: Pass = meeting.transcript === 'fine' ? 'fine' : 'live';
    return this.db.segments
      .map((segment, rowid) => ({ segment, rowid }))
      .filter(({ segment }) => segment.meetingId === meeting.id && segment.pass === pass)
      .sort((a, b) => a.segment.startMs - b.segment.startMs || a.rowid - b.rowid)
      .map(({ segment }) => segment);
  }

  /**
   * Up to three of the speaker's longest segments, those with at least four words first;
   * shorter ones only fill up what is left. A segment without a letter or digit never counts.
   */
  speakerLines(speakerId: string, segments: Wire<Segment>[]): string[] {
    const short = (t: string) => t.split(/\s+/).filter(Boolean).length < 4;
    return segments
      .filter((s) => s.speakerId === speakerId)
      .map((s) => s.text.trim())
      .filter((t) => /[\p{L}\p{N}]/u.test(t))
      .sort((a, b) => Number(short(a)) - Number(short(b)) || [...b].length - [...a].length)
      .slice(0, 3);
  }

  /** Speakers without a segment in the pass (left over from an earlier pass) are left out, except the mic of a Remote meeting. */
  meetingDetail(id: string): Wire<MeetingDetail> {
    const meeting = this.meeting(id);
    const segments = this.meetingSegments(meeting);
    const speakers = this.db.meetingSpeakers
      .filter(
        (s) =>
          s.meetingId === id &&
          ((!meeting.hybrid && s.channel === 'mic' && s.ordinal === 0) || segments.some((g) => g.speakerId === s.id)),
      )
      .sort((a, b) => Number(b.channel === 'mic') - Number(a.channel === 'mic') || a.ordinal - b.ordinal)
      .map((s) => ({ ...s, lines: this.speakerLines(s.id, segments) }));
    const items = this.db.meetingItems.filter((i) => i.meetingId === id).sort((a, b) => a.position - b.position);
    return { meeting, speakers, segments, items, pendingSuggestions: this.pendingCount(id) };
  }

  // --- decisions, questions and suggestions (suggestions.rs) ----------------

  pendingCount(meetingId: string): number {
    return this.db.suggestions.filter((s) => s.meetingId === meetingId && s.status === 'pending').length;
  }

  /** get_pending */
  pendingSuggestion(id: string): Wire<Suggestion> {
    const suggestion = this.db.suggestions.find((s) => s.id === id) ?? notFound('suggestion', id);
    if (suggestion.status !== 'pending') {
      fail('suggestion_not_pending', 'The suggestion has already been accepted or dismissed');
    }
    return suggestion;
  }

  /** A transcript quote for words that appear (as whole words) in a segment of the meeting's current pass. */
  transcriptQuote(meetingId: string, text: string): Quote {
    const wanted = ` ${normalize(text)} `;
    const segment = this.meetingSegments(this.meeting(meetingId)).find((s) => ` ${normalize(s.text)} `.includes(wanted));
    if (!segment) fail('quote_not_found', `no segment contains "${text}"`);
    return { text, source: 'transcript', segmentId: segment.id, speakerId: segment.speakerId, startMs: segment.startMs, endMs: segment.endMs, noteLine: null };
  }

  /** A notes quote for words that appear in one line of the meeting's notes. */
  notesQuote(meetingId: string, text: string): Quote {
    const wanted = ` ${normalize(text)} `;
    const line = this.meeting(meetingId).notesMd.split('\n').findIndex((l) => ` ${normalize(l)} `.includes(wanted));
    if (line < 0) fail('quote_not_found', `no note line contains "${text}"`);
    return { text, source: 'notes', segmentId: null, speakerId: null, startMs: null, endMs: null, noteLine: line + 1 };
  }

  /** The id of the meeting's system speaker with this ordinal. */
  speakerOf(meetingId: string, ordinal: number): string {
    const speaker = this.db.meetingSpeakers.find((s) => s.meetingId === meetingId && s.channel === 'system' && s.ordinal === ordinal);
    return (speaker ?? notFound('meeting_speaker', `${meetingId}#${ordinal}`)).id;
  }

  /** A dangling reference in a quote is dropped, not rejected (suggestions::clean_quote). */
  private cleanQuote(quote: Quote): Quote {
    return {
      ...quote,
      segmentId: this.db.segments.some((s) => s.id === quote.segmentId) ? quote.segmentId : null,
      speakerId: this.db.meetingSpeakers.some((s) => s.id === quote.speakerId) ? quote.speakerId : null,
    };
  }

  /**
   * Not a command (the pipeline calls it): suggestions::apply_analysis. Replaces summary,
   * decisions, questions and pending suggestions. Accepted and dismissed suggestions stay,
   * and a new one that overlaps one of them is not added again.
   */
  applyAnalysis(meetingId: string, analysis: Analysis) {
    const db = this.db;
    const meeting = this.meeting(meetingId);
    db.analyses[meetingId] = analysis;
    db.analyzedTranscripts[meetingId] = this.transcriptText(meeting);
    Object.assign(meeting, { summary: analysis.summary, analysisError: null, analysisOutdated: false, updatedAt: this.now() });
    db.meetingItems = db.meetingItems.filter((i) => i.meetingId !== meetingId);
    db.suggestions = db.suggestions.filter((s) => !(s.meetingId === meetingId && s.status === 'pending'));
    const handled = db.suggestions
      .filter((s) => s.meetingId === meetingId)
      .map((s) => ({ text: normalize(s.quote.text), source: s.quote.source as string }));
    analysis.items.forEach((item, position) =>
      db.meetingItems.push({ id: this.newId(), meetingId, kind: item.kind, text: item.text, quote: this.cleanQuote(item.quote), position }),
    );
    const now = this.now();
    let added = 0;
    for (const next of analysis.suggestions) {
      const title = next.title.trim();
      if (!title || overlaps(handled, next.quote)) continue;
      // A malformed due date or a dangling reference is dropped, not rejected.
      const dueOk = next.dueAt != null && isIsoDate(next.dueAt);
      db.suggestions.push({
        id: this.newId(),
        meetingId,
        title,
        descriptionMd: next.descriptionMd ?? null,
        assigneePersonId: db.people.some((p) => p.id === next.assigneePersonId) ? (next.assigneePersonId ?? null) : null,
        assigneeSpeakerId: db.meetingSpeakers.some((s) => s.id === next.assigneeSpeakerId) ? (next.assigneeSpeakerId ?? null) : null,
        dueAt: dueOk ? (next.dueAt ?? null) : null,
        boardId: db.boards.some((b) => b.id === next.boardId) ? (next.boardId ?? null) : null,
        quote: this.cleanQuote(next.quote),
        status: 'pending',
        taskId: null,
        createdAt: now,
        updatedAt: now,
      });
      added += 1;
    }
    // A speaker named while the analysis ran still counts.
    for (const s of db.suggestions) {
      if (s.meetingId === meetingId && s.status === 'pending' && s.assigneePersonId === null && s.assigneeSpeakerId !== null) {
        s.assigneePersonId = db.meetingSpeakers.find((sp) => sp.id === s.assigneeSpeakerId)?.personId ?? null;
      }
    }
    this.record(null, 'meeting', meetingId, 'analysis_applied', {
      items: analysis.items.length,
      suggestions: added,
      skipped: analysis.suggestions.length - added,
    });
  }

  /** suggestions::accept: the task goes on the suggestion's board (first column) with the quote as its source. */
  acceptSuggestion(id: string): string {
    const suggestion = this.pendingSuggestion(id);
    if (suggestion.boardId === null) fail('board_required', 'Pick a board before accepting the suggestion');
    // Checked up front: the mock has no transaction to roll back a half-made task.
    if (this.board(suggestion.boardId).archivedAt !== null) fail('board_archived', 'Cannot add tasks to an archived board');
    const fromTranscript = suggestion.quote.source === 'transcript';
    const taskId = this.createTask({
      title: suggestion.title,
      descriptionMd: suggestion.descriptionMd ?? undefined,
      assigneePersonId: suggestion.assigneePersonId ?? undefined,
      dueAt: suggestion.dueAt ?? undefined,
      dueHasTime: false,
      boards: [{ boardId: suggestion.boardId, placement: { kind: 'end' } }],
      source: {
        meetingId: suggestion.meetingId,
        quote: suggestion.quote.text,
        startMs: (fromTranscript ? suggestion.quote.startMs : null) ?? undefined,
        endMs: (fromTranscript ? suggestion.quote.endMs : null) ?? undefined,
      },
    });
    Object.assign(suggestion, { status: 'accepted', taskId, updatedAt: this.now() });
    this.record(null, 'suggestion', id, 'accepted', { taskId, meetingId: suggestion.meetingId });
    return taskId;
  }

  /** tasks::create */
  createTask(input: CreateTaskInput): string {
    const db = this.db;
    const title = required(input?.title, 'title_required', 'Task title');
    const assignee = input.assigneePersonId ?? null;
    if (assignee !== null) this.person(assignee);
    const dueAt = input.dueAt ?? null;
    validateDue(dueAt, !!input.dueHasTime);
    const source = input.source ?? {};
    const id = this.newId();
    const now = this.now();
    db.tasks.push({
      id,
      title,
      descriptionMd: input.descriptionMd ?? '',
      assigneePersonId: assignee,
      dueAt,
      dueHasTime: !!input.dueHasTime,
      completedAt: null,
      sourceMeetingId: source.meetingId ?? null,
      sourceQuote: source.quote ?? null,
      sourceStartMs: toNum(source.startMs),
      sourceEndMs: toNum(source.endMs),
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    this.record(id, 'task', id, 'created', { title });
    for (const placement of input.boards ?? []) {
      this.addToBoard(id, placement);
      this.applyDefaults(id, placement.boardId);
    }
    return id;
  }

  /** Not a command: meetings are created by the recorder. Mirrors meetings::create plus the pipeline's writes. */
  seedMeeting(input: SeedMeeting): Meeting {
    const me = this.db.people.find((p) => p.isMe) ?? notFound('person', 'me');
    const id = this.newId();
    const now = this.now();
    const title = input.title?.trim() || null;
    this.db.meetings.push({
      id,
      title,
      language: required(input.language, 'language_required', 'Language'),
      status: input.status,
      transcript: input.transcript,
      startedAt: input.startedAt,
      endedAt: input.endedAt,
      notesMd: input.notesMd,
      summary: input.summary ?? null,
      analysisError: null,
      speakersDone: false,
      hybrid: false,
      analysisOutdated: false,
      createdAt: now,
      updatedAt: now,
    });
    const speakerIds = new Map<string, string>();
    const speaker = (channel: Channel, ordinal: number, personId: string | null) => {
      const speakerId = this.newId();
      speakerIds.set(`${channel}:${ordinal}`, speakerId);
      this.db.meetingSpeakers.push({ id: speakerId, meetingId: id, channel, ordinal, personId, lines: [] });
    };
    speaker('mic', 0, me.id);
    for (const s of input.speakers) speaker('system', s.ordinal, s.personId);
    for (const s of input.segments) {
      const key = s.channel === 'mic' ? 'mic:0' : s.speaker === undefined ? null : `system:${s.speaker}`;
      const speakerId = key === null ? null : (speakerIds.get(key) ?? fail('invalid_speaker', `unknown speaker ${key}`));
      this.db.segments.push({
        id: this.newId(),
        meetingId: id,
        speakerId,
        channel: s.channel,
        pass: s.pass,
        startMs: s.startMs,
        endMs: s.endMs,
        text: s.text,
      });
    }
    this.record(null, 'meeting', id, 'created', { title, language: input.language });
    return this.meeting(id);
  }

  // --- people (people.rs) -------------------------------------------------

  person(id: string): Person {
    return this.db.people.find((p) => p.id === id) ?? notFound('person', id);
  }
}

function checkWipLimit(limit: number | null) {
  if (limit !== null && limit <= 0) fail('invalid_wip_limit', 'WIP limit must be positive');
}

function hasOptions(type: PropertyType): boolean {
  return type === 'select' || type === 'multi_select';
}

const PROPERTY_TYPES: PropertyType[] = [
  'select',
  'multi_select',
  'checkbox',
  'slider',
  'number',
  'text',
  'date',
  'person',
  'url',
];

/** properties::validate_config — normalize a property's type-specific config. */
/**
 * `value` without the option or person `id`: undefined when it doesn't refer to it,
 * null when nothing is left.
 */
function withoutReference(value: JsonValue, id: string): JsonValue | null | undefined {
  if (value === id) return null;
  if (Array.isArray(value) && value.includes(id)) {
    const kept = value.filter((x) => x !== id);
    return kept.length ? kept : null;
  }
  return undefined;
}

function validateConfig(type: PropertyType, config: JsonValue | undefined): JsonValue {
  const invalid = (message: string): never => fail('invalid_property_config', message);
  let map: Record<string, JsonValue> = {};
  if (config !== undefined && config !== null) {
    if (typeof config !== 'object' || Array.isArray(config)) return invalid('config must be an object');
    map = config;
  }
  let unit: string | null = null;
  if (map.unit !== undefined && map.unit !== null) {
    if (typeof map.unit !== 'string') return invalid('unit must be a string');
    unit = map.unit;
  }
  const number = (key: string): number | null => {
    const v = map[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isFinite(v)) return invalid(`${key} must be a number`);
    return v;
  };
  if (type === 'slider') {
    const min = number('min') ?? 0;
    const max = number('max') ?? 10;
    const step = number('step') ?? 1;
    if (min >= max) invalid('slider min must be below max');
    if (step <= 0) invalid('slider step must be positive');
    return { min, max, step, unit };
  }
  if (type === 'number') return { unit };
  return {};
}

/** people::clean */
function cleanPerson(input: PersonInput) {
  const optional = (s: string | undefined | null) => {
    const v = typeof s === 'string' ? s.trim() : '';
    return v ? v : null;
  };
  const aliases: string[] = [];
  for (const raw of input?.aliases ?? []) {
    const alias = String(raw).trim();
    if (alias && !aliases.some((a) => asciiLower(a) === asciiLower(alias))) aliases.push(alias);
  }
  return {
    displayName: required(input?.displayName, 'name_required', 'Name'),
    organization: optional(input?.organization),
    email: optional(input?.email),
    aliases,
    notes: optional(input?.notes),
  };
}

/** SQLite NOCASE folds ASCII only. */
function asciiLower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

function validateDue(dueAt: string | null, hasTime: boolean) {
  if (dueAt === null) return;
  const ok = hasTime ? isRfc3339(dueAt) : isIsoDate(dueAt);
  if (!ok) fail('invalid_due', `invalid due ${hasTime ? 'date-time' : 'date'}: ${dueAt}`);
}

/** extract::normalize: lowercase, everything but letters and digits a space, whitespace collapsed. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** suggestions::overlaps: one normalized quote contains the other as whole words, from the same source. */
function overlaps(handled: { text: string; source: string }[], quote: Quote): boolean {
  const wanted = ` ${normalize(quote.text)} `;
  return (
    wanted.trim() !== '' &&
    handled.some((h) => {
      const old = ` ${h.text} `;
      return h.source === quote.source && old.trim() !== '' && (old.includes(wanted) || wanted.includes(old));
    })
  );
}

/** Quote time ascending, quotes without a time (notes) last. */
function byQuoteTime(a: Quote, b: Quote): number {
  return Number(a.startMs === null) - Number(b.startMs === null) || (a.startMs ?? 0) - (b.startMs ?? 0);
}

// --- transcript corrections (correct.rs) -------------------------------------

/** Rust's char::is_alphanumeric. */
const WORD_CHAR = /^[\p{Alphabetic}\p{N}]$/u;

function charAt(text: string, i: number): string | undefined {
  const cp = text.codePointAt(i);
  return cp === undefined ? undefined : String.fromCodePoint(cp);
}

function isWord(c: string | undefined): boolean {
  return c !== undefined && WORD_CHAR.test(c);
}

/** correct::word_change: the one contiguous run of words that differs, as typed; null otherwise. */
function wordChange(old: string, next: string): WordChange | null {
  const spans = (t: string) =>
    [...t.matchAll(/[\p{Alphabetic}\p{N}]+/gu)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
  const a = spans(old);
  const b = spans(next);
  const wa = a.map(([s, e]) => old.slice(s, e));
  const wb = b.map(([s, e]) => next.slice(s, e));
  let prefix = 0;
  while (prefix < wa.length && prefix < wb.length && wa[prefix] === wb[prefix]) prefix++;
  let suffix = 0;
  while (suffix < Math.min(wa.length, wb.length) - prefix && wa[wa.length - 1 - suffix] === wb[wb.length - 1 - suffix]) suffix++;
  const endA = wa.length - suffix;
  const endB = wb.length - suffix;
  const ma = wa.slice(prefix, endA);
  const mb = wb.slice(prefix, endB);
  // A word on both sides of the run is an unchanged word between two changes.
  if (!ma.length || !mb.length || ma.some((w) => mb.includes(w))) return null;
  return { from: old.slice(a[prefix][0], a[endA - 1][1]), to: next.slice(b[prefix][0], b[endB - 1][1]) };
}

/** Whole-word, case-insensitive occurrences of `from` as [start, end) indexes. */
function wordMatches(text: string, from: string): [number, number][] {
  const found: [number, number][] = [];
  const wanted = [...from];
  let prev: string | undefined;
  for (let i = 0; i < text.length; ) {
    const c = charAt(text, i) as string;
    const boundary = !isWord(prev);
    prev = c;
    const last = found[found.length - 1];
    if (boundary && !(last && i < last[1])) {
      let end = i;
      const same = wanted.every((f) => {
        const t = charAt(text, end);
        if (t === undefined || t.toLowerCase() !== f.toLowerCase()) return false;
        end += t.length;
        return true;
      });
      if (same && end > i && !isWord(charAt(text, end))) found.push([i, end]);
    }
    i += c.length;
  }
  return found;
}

const UPPER = /^\p{Uppercase}/u;
const LOWER = /^\p{Lowercase}/u;

/** correct::replacement: a `to` with an upper-case letter after its first is as typed; else the first letter takes the occurrence's case, unless the edit raised it ("ana" → "Anna"). */
function replacement(occurrence: string, from: string, to: string): string {
  const first = charAt(to, 0);
  if (first === undefined) return to;
  const rest = to.slice(first.length);
  if (/\p{Uppercase}/u.test(rest)) return to;
  const raised = LOWER.test(from) && UPPER.test(to);
  if (UPPER.test(occurrence)) return first.toUpperCase() + rest;
  if (LOWER.test(occurrence) && !raised) return first.toLowerCase() + rest;
  return to;
}

function rewrite(text: string, from: string, using: (occurrence: string) => string): string {
  let out = '';
  let last = 0;
  for (const [s, e] of wordMatches(text, from)) {
    out += text.slice(last, s) + using(text.slice(s, e));
    last = e;
  }
  return out + text.slice(last);
}

function replaceWord(text: string, from: string, to: string): string {
  return rewrite(text, from, (o) => replacement(o, from, to));
}

/** correct::replace_exact: occurrences spelled exactly `from` become `to` as typed. */
function replaceExact(text: string, from: string, to: string): string {
  return rewrite(text, from, (o) => (o === from ? to : o));
}

/** The occurrences replaceWord would actually change. */
function countChanges(text: string, from: string, to: string): number {
  return wordMatches(text, from).filter(([s, e]) => replacement(text.slice(s, e), from, to) !== text.slice(s, e)).length;
}

/** corrections::within: `quote` is in `line` as whole words, compared as the analysis finds quotes. */
function within(quote: string, line: string): boolean {
  return ` ${normalize(line)} `.includes(` ${normalize(quote)} `);
}

/** corrections::editable — the pipeline would overwrite an edit made while it runs. */
function editable(meeting: Meeting) {
  if (meeting.status !== 'ready') fail('busy', `the meeting is ${meeting.status}`);
}

type Quoted = { id: string; meetingId: string; quote: Quote };

function quoted(db: MockDb): [Quoted[], Quoted[]] {
  return [db.meetingItems, db.suggestions];
}

/** corrections::rewrite_quotes for decisions/questions and suggestions; returns their old texts. */
function rewriteQuotes(db: MockDb, segmentIds: string[], using: (quote: string) => string): [TextRestore[], TextRestore[]] {
  const rewrite = (rows: Quoted[]) => {
    const old: TextRestore[] = [];
    for (const row of rows) {
      if (row.quote.segmentId === null || !segmentIds.includes(row.quote.segmentId)) continue;
      const text = using(row.quote.text);
      if (text === row.quote.text) continue;
      old.push({ id: row.id, text: row.quote.text });
      row.quote.text = text;
    }
    return old;
  };
  const [items, suggestions] = quoted(db);
  return [rewrite(items), rewrite(suggestions)];
}

/** Unicode case-insensitive, as corrections::find_word. */
function findWord(db: MockDb, text: string): VocabularyEntry | undefined {
  return db.vocabulary.find((v) => v.text.toLowerCase() === text.toLowerCase());
}

// ---------------------------------------------------------------------------
// Commands (store.rs): one function per Tauri command
// ---------------------------------------------------------------------------

export type CommandImpl = { [K in CommandName]: (args: ArgsOf<K>) => ResultOf<K> };

/** Every command over one engine. Results are deep copies in wire form. */
export function commands(e: Engine): CommandImpl {
  const db = e.db;
  return {
    // --- boards -----------------------------------------------------------

    boards_list: ({ includeArchived }) =>
      out(byPosition(db.boards.filter((b) => includeArchived || b.archivedAt === null))),

    board_create: ({ input }) => {
      const name = required(input?.name, 'name_required', 'Board name');
      const colorKey = color(input?.colorKey, 'Board color');
      const id = e.newId();
      const position = place(pairs(db.boards, (b) => b.id), input.placement, id);
      const now = e.now();
      db.boards.push({ id, name, colorKey, position, archivedAt: null, createdAt: now, updatedAt: now });
      e.record(null, 'board', id, 'created', { name, colorKey });
      for (const spec of input.columns ?? []) {
        e.createColumn({
          boardId: id,
          name: spec.name,
          colorKey: spec.colorKey,
          marksComplete: !!spec.marksComplete,
          placement: END,
        });
      }
      return out(e.board(id));
    },

    board_update: ({ id, input }) => {
      const board = e.board(id);
      const name = input?.name != null ? required(input.name, 'name_required', 'Board name') : board.name;
      const colorKey =
        input?.colorKey != null ? color(input.colorKey, 'Board color') : board.colorKey;
      const changes = new Changes();
      changes.track('name', board.name, name);
      changes.track('colorKey', board.colorKey, colorKey);
      if (changes.isEmpty()) return out(board);
      Object.assign(board, { name, colorKey, updatedAt: e.now() });
      e.record(null, 'board', id, 'updated', changes.payload());
      return out(board);
    },

    board_reorder: ({ id, placement }) => {
      const board = e.board(id);
      const position = place(pairs(db.boards, (b) => b.id), placement, id);
      Object.assign(board, { position, updatedAt: e.now() });
      e.record(null, 'board', id, 'moved', { position });
      return out(board);
    },

    board_set_archived: ({ id, archived }) => {
      const board = e.board(id);
      if ((board.archivedAt !== null) === archived) return out(board);
      const now = e.now();
      Object.assign(board, { archivedAt: archived ? now : null, updatedAt: now });
      e.record(null, 'board', id, archived ? 'archived' : 'unarchived', {});
      return out(board);
    },

    board_view: ({ id }) => {
      const board = e.board(id);
      const columns = e.columnsOf(id);
      const colPos = new Map(columns.map((c) => [c.id, c.position]));
      const cards = db.boardTasks
        .filter((m) => m.boardId === id && colPos.has(m.columnId))
        .map((m) => ({ m, task: db.tasks.find((t) => t.id === m.taskId) }))
        .filter((x): x is { m: Membership; task: TaskRow } => !!x.task && x.task.deletedAt === null)
        .sort((a, b) => cmp(colPos.get(a.m.columnId) ?? '', colPos.get(b.m.columnId) ?? '') || cmp(a.m.position, b.m.position))
        .map((x) => x.task);
      return out({
        board,
        columns,
        properties: e.listForBoard(id),
        cards: e.summaries(cards),
        listSettings: db.listSettings[id] ?? defaultListSettings(),
        cardFields: db.cardSettings[id] ?? defaultCardFields(),
      });
    },

    board_card_field_set: ({ boardId, field, show }) => {
      e.board(boardId);
      const fields = { ...(db.cardSettings[boardId] ?? defaultCardFields()), [field]: show };
      db.cardSettings[boardId] = fields;
      e.record(null, 'board', boardId, 'card_field_set', { field, show });
      return out(fields);
    },

    board_list_settings_set: ({ id, settings }) => {
      e.board(id);
      const kindOf = (field: string) => {
        if (LIST_FIELDS.includes(field)) return null;
        const property = field.startsWith('property:') ? db.properties.find((p) => p.id === field.slice('property:'.length)) : undefined;
        if (!property) fail('invalid_list_field', `Unknown list field "${field}"`);
        return property!.type;
      };
      for (const field of [...settings.sort.map((x) => x.field), ...settings.filters.map((x) => x.field), ...settings.hidden]) kindOf(field);
      if (settings.groupBy != null) {
        const kind = kindOf(settings.groupBy);
        const groupable = kind === null ? LIST_GROUP_FIELDS.includes(settings.groupBy) : ['select', 'person', 'checkbox'].includes(kind);
        if (!groupable) fail('invalid_list_group', `Can't group by "${settings.groupBy}"`);
      }
      const saved: ListSettings = { sort: settings.sort ?? [], filters: settings.filters ?? [], groupBy: settings.groupBy ?? null, hidden: settings.hidden ?? [] };
      db.listSettings[id] = saved;
      e.record(null, 'board', id, 'list_settings_updated', saved);
      return out(saved);
    },

    // --- columns ----------------------------------------------------------

    column_create: ({ input }) => out(e.createColumn(input)),

    column_update: ({ id, input }) => {
      const column = e.column(id);
      const name = input?.name != null ? required(input.name, 'name_required', 'Column name') : column.name;
      const colorKey = input?.colorKey !== undefined ? optionalColor(input.colorKey, 'Column color') : column.colorKey;
      const marksComplete = input?.marksComplete ?? column.marksComplete;
      const wipLimit = input?.wipLimit !== undefined ? toNum(input.wipLimit) : column.wipLimit;
      checkWipLimit(wipLimit);
      const changes = new Changes();
      changes.track('name', column.name, name);
      changes.track('colorKey', column.colorKey, colorKey);
      changes.track('marksComplete', column.marksComplete, marksComplete);
      changes.track('wipLimit', column.wipLimit, wipLimit);
      if (changes.isEmpty()) return out(column);
      // Toggling "marks complete" never changes the completion state of its tasks.
      Object.assign(column, { name, colorKey, marksComplete, wipLimit, updatedAt: e.now() });
      e.record(null, 'column', id, 'updated', changes.payload());
      return out(column);
    },

    column_reorder: ({ id, placement }) => {
      const column = e.column(id);
      const position = place(
        pairs(db.columns.filter((c) => c.boardId === column.boardId), (c) => c.id),
        placement,
        id,
      );
      Object.assign(column, { position, updatedAt: e.now() });
      e.record(null, 'column', id, 'moved', { position });
      return out(column);
    },

    column_delete: ({ id, moveCardsTo }) => {
      const column = e.column(id);
      const all = e.cardsIn(column.boardId, id).map(([taskId]) => taskId);
      // Trashed tasks are not cards: they move by placement only (columns::delete).
      const isTrashed = (taskId: string) => e.task(taskId).deletedAt !== null;
      const cards = all.filter((taskId) => !isTrashed(taskId));
      const trashed = all.filter(isTrashed);
      const target = moveCardsTo ?? null;
      if (cards.length && target === null) fail('column_not_empty', "Choose where the column's cards should go");
      if (target !== null && all.length) {
        if (target === id) fail('invalid_target_column', 'Cards cannot move to the column being deleted');
        e.columnOnBoard(column.boardId, target);
      }
      if (target !== null) for (const taskId of cards) e.moveTask(taskId, column.boardId, target, END);
      const destination = target ?? e.columnsOf(column.boardId).find((c) => c.id !== id)?.id ?? null;
      for (const taskId of trashed) {
        if (destination !== null) e.reposition(taskId, column.boardId, destination, END, null);
        else {
          db.boardTasks.splice(db.boardTasks.indexOf(e.membership(column.boardId, taskId)), 1);
          e.record(taskId, 'task', taskId, 'removed_from_board', { boardId: column.boardId, columnId: id });
        }
      }
      db.columns.splice(db.columns.indexOf(column), 1);
      e.record(null, 'column', id, 'deleted', {
        boardId: column.boardId,
        name: column.name,
        movedCardsTo: target,
        cardCount: cards.length,
      });
      return null;
    },

    // --- tasks ------------------------------------------------------------

    tasks_list: ({ filter }) => {
      const f = filter ?? {};
      const onBoard = (taskId: string, boardId?: string) =>
        db.boardTasks.some((m) => m.taskId === taskId && (boardId === undefined || m.boardId === boardId));
      const rows = db.tasks
        .map((task, rowid) => ({ task, rowid }))
        .filter(({ task }) => task.deletedAt === null)
        .filter(({ task }) => f.includeCompleted !== false || task.completedAt === null)
        .filter(({ task }) => f.boardId == null || onBoard(task.id, f.boardId))
        .filter(({ task }) => f.assigneePersonId == null || task.assigneePersonId === f.assigneePersonId)
        .filter(({ task }) => !f.withoutBoard || !onBoard(task.id))
        .sort((a, b) => cmp(b.task.createdAt, a.task.createdAt) || b.rowid - a.rowid)
        .map(({ task }) => task);
      return out(e.summaries(rows));
    },

    task_get: ({ id }) => out(e.detail(id)),

    task_create: ({ input }) => out(e.detail(e.createTask(input))),

    task_update: ({ id, input }) => {
      const before = e.task(id);
      const title = input?.title != null ? required(input.title, 'title_required', 'Task title') : before.title;
      const descriptionMd = input?.descriptionMd ?? before.descriptionMd;
      const assignee = input?.assigneePersonId !== undefined ? input.assigneePersonId : before.assigneePersonId;
      if (assignee !== null && input?.assigneePersonId != null) e.person(assignee);
      const dueAt = input?.dueAt !== undefined ? input.dueAt : before.dueAt;
      const dueHasTime = dueAt === null ? false : (input?.dueHasTime ?? before.dueHasTime);
      validateDue(dueAt, dueHasTime);
      const changes = new Changes();
      changes.track('title', before.title, title);
      changes.track('descriptionMd', before.descriptionMd, descriptionMd);
      changes.track('assigneePersonId', before.assigneePersonId, assignee);
      changes.track('dueAt', before.dueAt, dueAt);
      changes.track('dueHasTime', before.dueHasTime, dueHasTime);
      if (changes.isEmpty()) return out(before);
      Object.assign(before, { title, descriptionMd, assigneePersonId: assignee, dueAt, dueHasTime, updatedAt: e.now() });
      e.record(id, 'task', id, 'updated', changes.payload());
      return out(before);
    },

    tasks_trash: ({ ids }) => out(e.setTrashed(ids, true)),

    tasks_restore: ({ ids }) => out(e.setTrashed(ids, false)),

    tasks_delete_forever: ({ ids }) => {
      e.deleteForever(ids);
      return null;
    },

    trash_list: () =>
      out(
        e.summaries(
          db.tasks
            .map((task, rowid) => ({ task, rowid }))
            .filter(({ task }) => task.deletedAt !== null)
            .sort((a, b) => cmp(b.task.deletedAt ?? '', a.task.deletedAt ?? '') || b.rowid - a.rowid)
            .map(({ task }) => task),
        ),
      ),

    trash_empty: () => {
      e.deleteForever(db.tasks.filter((t) => t.deletedAt !== null).map((t) => t.id));
      return null;
    },

    task_set_completed: ({ id, completed }) => out(e.setCompleted(id, completed, null)),

    task_add_to_board: ({ taskId, input }) => out(e.addToBoard(taskId, input)),

    task_remove_from_board: ({ taskId, boardId }) => {
      const membership = e.membership(boardId, taskId);
      db.boardTasks.splice(db.boardTasks.indexOf(membership), 1);
      e.record(taskId, 'task', taskId, 'removed_from_board', { boardId, columnId: membership.columnId });
      return null;
    },

    task_move: ({ taskId, boardId, columnId, placement }) => out(e.moveTask(taskId, boardId, columnId, placement)),

    task_card_field_set: ({ taskId, field, show }) => {
      e.task(taskId);
      const known = field.startsWith('property:')
        ? db.properties.some((p) => p.id === field.slice('property:'.length))
        : (CARD_FIELDS as string[]).includes(field);
      if (!known) fail('invalid_card_field', `Unknown card field "${field}"`);
      const fields = { ...(db.taskCardFields[taskId] ?? {}) };
      if (show === null) delete fields[field];
      else fields[field] = show;
      db.taskCardFields[taskId] = fields;
      e.record(taskId, 'task', taskId, 'card_field_set', { field, show });
      return out({ ...fields });
    },

    // --- properties -------------------------------------------------------

    properties_list: ({ includeArchived }) =>
      out(
        byPosition(db.properties.filter((p) => includeArchived || p.archivedAt === null)).map((p) =>
          e.property(p.id),
        ),
      ),

    property_create: ({ input }) => {
      const name = required(input?.name, 'name_required', 'Property name');
      if (!PROPERTY_TYPES.includes(input.type)) {
        fail('invalid_property_type', `unknown type ${String(input.type)}`);
      }
      const config = validateConfig(input.type, input.config);
      const options = input.options ?? [];
      if (options.length && !hasOptions(input.type)) {
        fail('options_not_supported', 'Only select and tag properties have options');
      }
      const id = e.newId();
      const position = place(pairs(db.properties, (p) => p.id), input.placement, id);
      const now = e.now();
      db.properties.push({
        id,
        name,
        type: input.type,
        config,
        defaultValue: null,
        position,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      e.record(null, 'property', id, 'created', { name, type: input.type });
      for (const option of options) e.createOption(id, option, END);
      return out(e.property(id));
    },

    property_update: ({ id, input }) => {
      const before = e.property(id);
      const row = db.properties.find((p) => p.id === id) as PropertyRow;
      const name = input?.name != null ? required(input.name, 'name_required', 'Property name') : before.name;
      const config = input?.config != null ? validateConfig(before.type, input.config) : before.config;
      const checked = { ...before, config };
      let defaultValue: JsonValue | null;
      if (input?.defaultValue !== undefined) {
        defaultValue = input.defaultValue === null ? null : e.validateValue(checked, input.defaultValue);
      } else {
        // A config change (say, a narrower slider range) drops a default it no longer allows.
        defaultValue = null;
        if (before.defaultValue !== null) {
          try {
            defaultValue = e.validateValue(checked, before.defaultValue);
          } catch {
            defaultValue = null;
          }
        }
      }
      const changes = new Changes();
      changes.track('name', before.name, name);
      changes.track('config', before.config, config);
      changes.track('defaultValue', before.defaultValue, defaultValue);
      if (changes.isEmpty()) return out(before);
      Object.assign(row, { name, config, defaultValue, updatedAt: e.now() });
      e.record(null, 'property', id, 'updated', changes.payload());
      return out(e.property(id));
    },

    property_reorder: ({ id, placement }) => {
      e.property(id);
      const row = db.properties.find((p) => p.id === id) as PropertyRow;
      const position = place(pairs(db.properties, (p) => p.id), placement, id);
      Object.assign(row, { position, updatedAt: e.now() });
      e.record(null, 'property', id, 'moved', { position });
      return out(e.property(id));
    },

    property_set_archived: ({ id, archived }) => {
      const before = e.property(id);
      if ((before.archivedAt !== null) === archived) return out(before);
      const row = db.properties.find((p) => p.id === id) as PropertyRow;
      const now = e.now();
      Object.assign(row, { archivedAt: archived ? now : null, updatedAt: now });
      e.record(null, 'property', id, archived ? 'archived' : 'unarchived', {});
      return out(e.property(id));
    },

    property_value_count: ({ id }) => {
      e.property(id);
      return db.values.filter((v) => v.propertyId === id && db.tasks.some((t) => t.id === v.taskId && t.deletedAt === null)).length;
    },

    /** properties::delete: the cascades and the list-settings cleanup, done by hand. */
    property_delete: ({ id }) => {
      e.property(id);
      const field = `property:${id}`;
      db.properties = db.properties.filter((p) => p.id !== id);
      db.options = db.options.filter((o) => o.propertyId !== id);
      db.boardProperties = db.boardProperties.filter((bp) => bp.propertyId !== id);
      db.values = db.values.filter((v) => v.propertyId !== id);
      for (const fields of Object.values(db.taskCardFields)) delete fields[field];
      for (const [boardId, s] of Object.entries(db.listSettings)) {
        db.listSettings[boardId] = {
          sort: s.sort.filter((x) => x.field !== field),
          filters: s.filters.filter((x) => x.field !== field),
          groupBy: s.groupBy === field ? defaultListSettings().groupBy : s.groupBy,
          hidden: s.hidden.filter((h) => h !== field),
        };
      }
      const names = (p: JsonValue) => !!p && typeof p === 'object' && !Array.isArray(p) && p.propertyId === id;
      db.activity = db.activity.filter((a) => !(a.entityType === 'property' && a.entityId === id) && !names(a.payload));
      e.record(null, 'property', id, 'deleted', {});
      return null;
    },

    option_create: ({ propertyId, input, placement }) => out(e.createOption(propertyId, input, placement)),

    option_update: ({ id, input }) => {
      const option = e.option(id);
      const label = input?.label != null ? required(input.label, 'label_required', 'Option label') : option.label;
      const colorKey =
        input?.colorKey != null ? color(input.colorKey, 'Option color') : option.colorKey;
      const changes = new Changes();
      changes.track('label', option.label, label);
      changes.track('colorKey', option.colorKey, colorKey);
      if (changes.isEmpty()) return out(option);
      Object.assign(option, { label, colorKey });
      e.record(null, 'property_option', id, 'updated', changes.payload());
      return out(option);
    },

    option_reorder: ({ id, placement }) => {
      const option = e.option(id);
      const position = place(
        pairs(db.options.filter((o) => o.propertyId === option.propertyId), (o) => o.id),
        placement,
        id,
      );
      option.position = position;
      e.record(null, 'property_option', id, 'moved', { position });
      return out(option);
    },

    option_delete: ({ id }) => {
      const option = e.option(id);
      // Remove the option from every task value in the same transaction.
      for (const v of db.values.filter((x) => x.propertyId === option.propertyId)) {
        const next = withoutReference(v.value, id);
        if (next !== undefined) e.writeValue(v.taskId, option.propertyId, v.value, next, 'option_deleted');
      }
      const row = db.properties.find((p) => p.id === option.propertyId) as PropertyRow;
      if (row.defaultValue !== null) {
        const next = withoutReference(row.defaultValue, id);
        if (next !== undefined) e.setDefault(row, next, 'option_deleted');
      }
      db.options.splice(db.options.indexOf(option), 1);
      e.record(null, 'property_option', id, 'deleted', { propertyId: option.propertyId, label: option.label });
      return null;
    },

    board_property_set: ({ input }) => {
      e.board(input.boardId);
      e.property(input.propertyId);
      const entity = `${input.boardId}:${input.propertyId}`;
      const showOnCard = input.showOnCard ?? true;
      const showInList = input.showInList ?? true;
      const existing = db.boardProperties.find(
        (bp) => bp.boardId === input.boardId && bp.propertyId === input.propertyId,
      );
      if (existing) {
        const changes = new Changes();
        changes.track('showOnCard', existing.showOnCard, showOnCard);
        changes.track('showInList', existing.showInList, showInList);
        if (!changes.isEmpty()) {
          Object.assign(existing, { showOnCard, showInList });
          e.record(null, 'board_property', entity, 'updated', changes.payload());
        }
        return out(existing);
      }
      const position = place(
        pairs(db.boardProperties.filter((bp) => bp.boardId === input.boardId), (bp) => bp.propertyId),
        END,
        input.propertyId,
      );
      const row: BoardProperty = { boardId: input.boardId, propertyId: input.propertyId, position, showOnCard, showInList };
      db.boardProperties.push(row);
      e.record(null, 'board_property', entity, 'added', { boardId: input.boardId, propertyId: input.propertyId });
      return out(row);
    },

    board_property_remove: ({ boardId, propertyId }) => {
      const entity = `${boardId}:${propertyId}`;
      const index = db.boardProperties.findIndex((bp) => bp.boardId === boardId && bp.propertyId === propertyId);
      if (index < 0) notFound('board property', entity);
      db.boardProperties.splice(index, 1);
      e.record(null, 'board_property', entity, 'removed', { boardId, propertyId });
      return null;
    },

    board_property_reorder: ({ boardId, propertyId, placement }) => {
      const entity = `${boardId}:${propertyId}`;
      const position = place(
        pairs(db.boardProperties.filter((bp) => bp.boardId === boardId), (bp) => bp.propertyId),
        placement,
        propertyId,
      );
      const row =
        db.boardProperties.find((bp) => bp.boardId === boardId && bp.propertyId === propertyId) ??
        notFound('board property', entity);
      row.position = position;
      e.record(null, 'board_property', entity, 'moved', { position });
      return out(row);
    },

    property_value_set: ({ taskId, propertyId, value }) => {
      e.task(taskId);
      const property = e.property(propertyId);
      if (property.archivedAt !== null) fail('property_archived', 'The property is archived');
      const normalized = value === null || value === undefined ? null : e.validateValue(property, value);
      const before = e.valueRow(taskId, propertyId)?.value ?? null;
      const hasBefore = e.valueRow(taskId, propertyId) !== null;
      if ((hasBefore && jsonEqual(before, normalized)) || (!hasBefore && normalized === null)) {
        return out(e.valueRow(taskId, propertyId));
      }
      e.writeValue(taskId, propertyId, hasBefore ? before : null, normalized, null);
      return out(e.valueRow(taskId, propertyId));
    },

    // --- checklist --------------------------------------------------------

    checklist_add: ({ taskId, parentId, text, placement }) => {
      e.task(taskId);
      const parent = parentId ?? null;
      if (parent !== null && e.item(parent).taskId !== taskId) {
        fail('invalid_parent', 'The parent item belongs to another task');
      }
      const clean = required(text, 'text_required', 'Checklist item');
      const id = e.newId();
      const position = place(e.checklistSiblings(taskId, parent), placement, id);
      const now = e.now();
      db.checklist.push({ id, taskId, parentId: parent, text: clean, done: false, position, createdAt: now, updatedAt: now });
      // A new open child means its ancestors are no longer complete.
      const reopened = e.setDone(e.ancestors(id), false);
      e.record(taskId, 'checklist_item', id, 'added', { text: clean, parentId: parent, reopenedAncestors: reopened });
      return out(e.item(id));
    },

    checklist_update_text: ({ id, text }) => {
      const item = e.item(id);
      const clean = required(text, 'text_required', 'Checklist item');
      if (clean === item.text) return out(item);
      const from = item.text;
      Object.assign(item, { text: clean, updatedAt: e.now() });
      e.record(item.taskId, 'checklist_item', id, 'updated', { changes: { text: { from, to: clean } } });
      return out(item);
    },

    checklist_toggle: ({ id, done }) => {
      const item = e.item(id);
      // Toggling sets every descendant; unchecking also unchecks every ancestor.
      const changed = e.setDone([id, ...e.descendants(id)], done);
      if (!done) changed.push(...e.setDone(e.ancestors(id), false));
      e.record(item.taskId, 'checklist_item', id, done ? 'checked' : 'unchecked', { changedItemIds: changed });
      return out(e.checklistOf(item.taskId));
    },

    checklist_move: ({ id, parentId, placement }) => {
      const item = e.item(id);
      const parent = parentId ?? null;
      if (parent !== null) {
        if (parent === id || e.descendants(id).includes(parent)) {
          fail('invalid_parent', 'An item cannot move under itself');
        }
        if (e.item(parent).taskId !== item.taskId) {
          fail('invalid_parent', 'The parent item belongs to another task');
        }
      }
      const fromParentId = item.parentId;
      const wasDone = item.done;
      const position = place(e.checklistSiblings(item.taskId, parent), placement, id);
      Object.assign(item, { parentId: parent, position, updatedAt: e.now() });
      // An open item under a done parent re-opens the parent chain.
      let reopened: string[] = [];
      if (!wasDone || e.descendants(id).some((d) => !e.item(d).done)) {
        reopened = e.setDone(e.ancestors(id), false);
      }
      e.record(item.taskId, 'checklist_item', id, 'moved', {
        fromParentId,
        toParentId: parent,
        reopenedAncestors: reopened,
      });
      return out(item);
    },

    checklist_delete: ({ id }) => {
      const item = e.item(id);
      const removed = new Set([id, ...e.descendants(id)]);
      db.checklist = db.checklist.filter((c) => !removed.has(c.id));
      e.record(item.taskId, 'checklist_item', id, 'deleted', { text: item.text, removedCount: removed.size });
      return null;
    },

    // --- comments ---------------------------------------------------------

    comment_add: ({ taskId, bodyMd }) => {
      e.task(taskId);
      const body = required(bodyMd, 'comment_required', 'Comment');
      const id = e.newId();
      const now = e.now();
      const comment: Comment = { id, taskId, bodyMd: body, createdAt: now, updatedAt: now };
      db.comments.push(comment);
      e.record(taskId, 'comment', id, 'added', { bodyMd: body });
      return out(comment);
    },

    comment_update: ({ id, bodyMd }) => {
      const comment = db.comments.find((c) => c.id === id) ?? notFound('comment', id);
      const body = required(bodyMd, 'comment_required', 'Comment');
      if (body === comment.bodyMd) return out(comment);
      const from = comment.bodyMd;
      Object.assign(comment, { bodyMd: body, updatedAt: e.now() });
      e.record(comment.taskId, 'comment', id, 'updated', { changes: { bodyMd: { from, to: body } } });
      return out(comment);
    },

    comment_delete: ({ id }) => {
      const comment = db.comments.find((c) => c.id === id) ?? notFound('comment', id);
      db.comments.splice(db.comments.indexOf(comment), 1);
      e.record(comment.taskId, 'comment', id, 'deleted', { bodyMd: comment.bodyMd });
      return null;
    },

    // --- people -----------------------------------------------------------

    people_list: () =>
      out(
        [...db.people].sort(
          (a, b) => Number(b.isMe) - Number(a.isMe) || cmp(asciiLower(a.displayName), asciiLower(b.displayName)),
        ),
      ),

    person_get_me: () => out(db.people.find((p) => p.isMe) ?? notFound('person', 'me')),

    person_create: ({ input }) => {
      const c = cleanPerson(input);
      const id = e.newId();
      const now = e.now();
      const person: Person = { id, ...c, isMe: false, createdAt: now, updatedAt: now };
      db.people.push(person);
      e.record(null, 'person', id, 'created', { displayName: c.displayName });
      return out(person);
    },

    person_update: ({ id, input }) => {
      const person = e.person(id);
      const c = cleanPerson(input);
      const changes = new Changes();
      changes.track('displayName', person.displayName, c.displayName);
      changes.track('organization', person.organization, c.organization);
      changes.track('email', person.email, c.email);
      changes.track('aliases', person.aliases, c.aliases);
      changes.track('notes', person.notes, c.notes);
      if (changes.isEmpty()) return out(person);
      Object.assign(person, c, { updatedAt: e.now() });
      e.record(null, 'person', id, 'updated', changes.payload());
      return out(person);
    },

    person_delete: ({ id }) => {
      const person = e.person(id);
      if (person.isMe) fail('cannot_delete_me', 'The built-in Me person cannot be deleted');
      for (const task of db.tasks.filter((t) => t.assigneePersonId === id)) {
        Object.assign(task, { assigneePersonId: null, updatedAt: e.now() });
        e.record(task.id, 'task', task.id, 'updated', {
          changes: { assigneePersonId: { from: id, to: null } },
          reason: 'person_deleted',
        });
      }
      const personProps = new Set(db.properties.filter((p) => p.type === 'person').map((p) => p.id));
      for (const row of db.properties.filter((p) => personProps.has(p.id) && p.defaultValue === id)) {
        e.setDefault(row, null, 'person_deleted');
      }
      for (const v of db.values.filter((x) => personProps.has(x.propertyId) && x.value === id)) {
        e.writeValue(v.taskId, v.propertyId, id, null, 'person_deleted');
      }
      for (const s of db.suggestions.filter((x) => x.assigneePersonId === id)) s.assigneePersonId = null;
      db.people.splice(db.people.indexOf(person), 1);
      e.record(null, 'person', id, 'deleted', { displayName: person.displayName });
      return null;
    },

    // --- meetings ---------------------------------------------------------

    // Newest first.
    meetings_list: () =>
      out(
        db.meetings
          .map((m, rowid) => ({ m, rowid }))
          .sort((a, b) => cmp(b.m.startedAt, a.m.startedAt) || b.rowid - a.rowid)
          .map(({ m }) => ({
            id: m.id,
            title: m.title,
            status: m.status,
            transcript: m.transcript,
            startedAt: m.startedAt,
            endedAt: m.endedAt,
            pendingSuggestions: e.pendingCount(m.id),
          })),
      ),

    meeting_get: ({ id }) => out(e.meetingDetail(id)),

    meeting_update: ({ id, input }) => {
      const before = e.meeting(id);
      const title = input?.title !== undefined ? (input.title?.trim() || null) : before.title;
      const language = input?.language != null ? required(input.language, 'language_required', 'Language') : before.language;
      const notesMd = input?.notesMd ?? before.notesMd;
      const changes = new Changes();
      changes.track('title', before.title, title);
      changes.track('language', before.language, language);
      // Only the length: the notes must not outlive the meeting in the log.
      if (notesMd !== before.notesMd) changes.set('notesMd', { chars: [...notesMd].length });
      const speakersDone = input?.speakersDone ?? before.speakersDone;
      changes.track('speakersDone', before.speakersDone, speakersDone);
      const hybrid = input?.hybrid ?? before.hybrid;
      if (hybrid !== before.hybrid && before.status !== 'recording') {
        fail('hybrid_locked', 'Remote or Hybrid can only be changed while recording');
      }
      changes.track('hybrid', before.hybrid, hybrid);
      if (changes.isEmpty()) return out(before);
      if (hybrid !== before.hybrid) {
        // "Me" is the person of the mic speaker: in a Hybrid meeting nobody until named.
        const me = hybrid ? null : (db.people.find((p) => p.isMe) ?? notFound('person', 'me')).id;
        for (const s of db.meetingSpeakers) {
          if (s.meetingId === id && s.channel === 'mic' && s.ordinal === 0) s.personId = me;
        }
      }
      Object.assign(before, { title, language, notesMd, speakersDone, hybrid, updatedAt: e.now() });
      e.record(null, 'meeting', id, 'updated', changes.payload());
      return out(before);
    },

    // System speakers, and the room voices (mic 1..n) of a Hybrid meeting, can be named; the last one named finishes
    // "Who's who?". The mic's ordinal 0 never is: the user in Remote, the room's leftover speech in Hybrid.
    speaker_assign: ({ id, personId }) => {
      const speaker = db.meetingSpeakers.find((s) => s.id === id) ?? notFound('meeting_speaker', id);
      const meeting = e.meeting(speaker.meetingId);
      const micZero = (s: { channel: Channel; ordinal: number }) => s.channel === 'mic' && s.ordinal === 0;
      if (speaker.channel === 'mic' && (!meeting.hybrid || micZero(speaker))) {
        fail('invalid_speaker', 'The mic of a Remote meeting is the user, and the room\'s leftover speech has no name');
      }
      if (personId !== null) e.person(personId);
      speaker.personId = personId;
      // The speaker's pending suggestions follow the name; accepted tasks and assignees picked by hand (no speaker) stay.
      for (const s of db.suggestions) {
        if (s.assigneeSpeakerId === id && s.status === 'pending') {
          Object.assign(s, { assigneePersonId: personId, updatedAt: e.now() });
        }
      }
      const segments = e.meetingSegments(meeting);
      const done =
        !meeting.speakersDone &&
        !db.meetingSpeakers.some(
          (s) => s.meetingId === meeting.id && s.personId === null && !micZero(s) && segments.some((g) => g.speakerId === s.id),
        );
      if (done) Object.assign(meeting, { speakersDone: true, updatedAt: e.now() });
      e.record(null, 'meeting', meeting.id, 'speaker_assigned', { speakerId: id, personId, speakersDone: done });
      return out({ ...speaker, lines: e.speakerLines(id, segments) });
    },

    // Segments, speakers, decisions and suggestions cascade; tasks created from the meeting keep their quote but lose the link.
    meeting_delete: ({ id }) => {
      const meeting = e.meeting(id);
      // Its own and its suggestions' activity rows go too; only a bare "deleted" stays.
      const suggestionIds = new Set(db.suggestions.filter((s) => s.meetingId === id).map((s) => s.id));
      db.activity = db.activity.filter(
        (a) => !((a.entityType === 'meeting' && a.entityId === id) || (a.entityType === 'suggestion' && suggestionIds.has(a.entityId))),
      );
      db.meetings.splice(db.meetings.indexOf(meeting), 1);
      db.meetingSpeakers = db.meetingSpeakers.filter((s) => s.meetingId !== id);
      db.segments = db.segments.filter((s) => s.meetingId !== id);
      db.meetingItems = db.meetingItems.filter((i) => i.meetingId !== id);
      db.suggestions = db.suggestions.filter((s) => s.meetingId !== id);
      delete db.analyses[id];
      delete db.analyzedTranscripts[id];
      for (const task of db.tasks.filter((t) => t.sourceMeetingId === id)) task.sourceMeetingId = null;
      e.record(null, 'meeting', id, 'deleted', {});
      return null;
    },

    // --- recording (meetings/recorder.rs; no audio in the browser) ---------

    recording_start: ({ language }) => {
      if (db.recording.meetingId !== null) fail('already_recording', 'a recording is already running');
      // Tests flip this to see the "download the model" path.
      if ((globalThis as { __cluelessMockMissingModel?: boolean }).__cluelessMockMissingModel) {
        fail('model_missing', 'Saknar modell: pianissimo-sv-int8');
      }
      const meeting = e.seedMeeting({
        title: null,
        language: language?.trim() || mockMeetingPrefs.current.defaultLanguage,
        status: 'recording',
        transcript: 'live',
        startedAt: e.now(),
        endedAt: null,
        notesMd: '',
        speakers: [],
        segments: [],
      });
      db.recording = { meetingId: meeting.id, paused: false, startedAt: meeting.startedAt, micDevice: mockDevicePrefs.current.preferred_mic_device ?? MOCK_DEFAULT_MIC };
      return out(meeting);
    },

    // The browser has no pipeline: stopping finishes the fine pass at once with a canned transcript.
    recording_stop: () => {
      const id = db.recording.meetingId ?? fail('not_recording', 'no recording is running');
      const meeting = e.meeting(id);
      const now = e.now();
      // Test hook: leave the meeting waiting/processing, as when the fine pass is still queued or running.
      const stopStatus = (globalThis as { __cluelessMockStopStatus?: 'waiting' | 'processing' }).__cluelessMockStopStatus ?? 'ready';
      Object.assign(meeting, { endedAt: now, status: stopStatus, transcript: stopStatus === 'ready' ? 'fine' : 'live', updatedAt: now });
      e.record(null, 'meeting', id, 'ended', {});
      const changes = new Changes();
      changes.track('status', 'recording', stopStatus);
      e.record(null, 'meeting', id, 'state_changed', changes.payload());
      const mic = db.meetingSpeakers.find((s) => s.meetingId === id && s.channel === 'mic') ?? null;
      const system = { id: e.newId(), meetingId: id, channel: 'system' as const, ordinal: 1, personId: null, lines: [] };
      db.meetingSpeakers.push(system);
      // A Hybrid meeting splits the mic into room voices 1 and 2 (no person yet), and speech outside every voice stays
      // on the mic's ordinal 0 ("Room"); a Remote one is just Me.
      const room = (ordinal: number) => {
        const voice = { id: e.newId(), meetingId: id, channel: 'mic' as const, ordinal, personId: null, lines: [] };
        db.meetingSpeakers.push(voice);
        return voice.id;
      };
      const micLines: [Channel, string | null, string][] = meeting.hybrid
        ? [
            ['mic', room(1), 'Hej, då sätter vi igång.'],
            ['mic', room(2), 'Bra, jag har förberett en genomgång.'],
            ['mic', mic?.id ?? null, 'Jag tar det.'],
          ]
        : [['mic', mic?.id ?? null, 'Hej, då sätter vi igång.']];
      const canned: [Channel, string | null, string][] = [
        ...micLines,
        ['system', system.id, 'Hej! Jag har en fråga om planeringen.'],
        ['system', system.id, 'Vi hörs efter lunch.'],
      ];
      canned.forEach(([channel, speakerId, text], i) =>
        db.segments.push({ id: e.newId(), meetingId: id, speakerId, channel, pass: 'fine', startMs: i * 4000, endMs: i * 4000 + 3000, text }),
      );
      // The analysis runs when the fine pass is done: a summary and two suggestions, the first on the
      // first board and the second without one (accepting it needs a board).
      if (stopStatus === 'ready') {
        const board = byPosition(db.boards.filter((b) => b.archivedAt === null))[0];
        e.applyAnalysis(id, {
          summary: 'Kort genomgång av planeringen.',
          items: [],
          suggestions: [
            {
              title: 'Svara på frågan om planeringen',
              descriptionMd: null,
              assigneePersonId: null,
              assigneeSpeakerId: system.id,
              dueAt: null,
              boardId: board?.id ?? null,
              quote: e.transcriptQuote(id, 'Jag har en fråga om planeringen'),
            },
            {
              title: 'Höra av sig efter lunch',
              descriptionMd: null,
              assigneePersonId: null,
              assigneeSpeakerId: system.id,
              dueAt: null,
              boardId: null,
              quote: e.transcriptQuote(id, 'Vi hörs efter lunch'),
            },
          ],
        });
      }
      db.recording = { meetingId: null, paused: false, startedAt: null, micDevice: null };
      return null;
    },

    recording_pause: () => {
      if (db.recording.meetingId === null) fail('not_recording', 'no recording is running');
      db.recording.paused = true;
      return null;
    },

    recording_resume: () => {
      if (db.recording.meetingId === null) fail('not_recording', 'no recording is running');
      db.recording.paused = false;
      return null;
    },

    recording_status: () => out(db.recording),

    // As Recorder::switch_mic: `null` or blank opens the system default; the choice becomes the preference.
    recording_switch_mic: ({ device }) => {
      if (db.recording.meetingId === null) fail('not_recording', 'no recording is running');
      const chosen = device?.trim() ? device : null;
      // Tests: window.__cluelessMockUnplugged = "<stored device>" makes that microphone fail to open.
      const unplugged = (globalThis as { __cluelessMockUnplugged?: string }).__cluelessMockUnplugged;
      const known = MOCK_AUDIO_DEVICES.some((d) => d.device_type === 'Input' && `${d.name} (input)` === chosen);
      if (chosen && (!known || chosen === unplugged)) fail('mic_unavailable', `cannot open ${chosen}`);
      db.recording.micDevice = chosen ?? MOCK_DEFAULT_MIC;
      mockDevicePrefs.current = { ...mockDevicePrefs.current, preferred_mic_device: chosen };
      return out(db.recording);
    },

    // The browser has no queue: the canned analysis is applied again at once and the meeting stays ready.
    meeting_reanalyze: ({ id }) => {
      const status = e.meeting(id).status;
      if (status !== 'ready') fail('busy', `the meeting is ${status}`);
      // Tests: window.__cluelessMockAnalysisError makes the run fail and keeps what was there.
      if ((globalThis as { __cluelessMockAnalysisError?: boolean }).__cluelessMockAnalysisError) {
        Object.assign(e.meeting(id), { analysisError: 'analysis_failed: 3 of 3 chunks invalid', updatedAt: e.now() });
        return null;
      }
      const canned = db.analyses[id];
      if (canned) e.applyAnalysis(id, canned);
      return null;
    },

    // --- transcript corrections and the word list (corrections.rs) ----------

    segment_correct: ({ segmentId, text }) => {
      const segment = db.segments.find((s) => s.id === segmentId) ?? notFound('segment', segmentId);
      const meeting = e.meeting(segment.meetingId);
      editable(meeting);
      const next = required(text, 'empty_text', 'Segment text');
      if (next === segment.text) fail('unchanged', 'The text is unchanged');
      const before = segment.text;
      segment.text = next;
      const change = wordChange(before, next);
      // A quote the edit broke otherwise (words deleted, a repeated word changed once) becomes the whole line.
      const [items, suggestions] = rewriteQuotes(db, [segmentId], (quote) => {
        const fixed = change ? replaceExact(quote, change.from, change.to) : quote;
        return within(quote, before) && !within(fixed, next) ? next : fixed;
      });
      const others = change
        ? e.meetingSegments(meeting).reduce((n, s) => n + countChanges(s.text, change.from, change.to), 0)
        : 0;
      e.refreshOutdated(meeting);
      e.record(null, 'meeting', meeting.id, 'transcript_corrected', { segmentId, items: items.length, suggestions: suggestions.length });
      const undo = {
        meetingId: meeting.id,
        segments: [{ id: segmentId, text: before }],
        items,
        suggestions,
        vocabularyId: null,
      };
      return out({ segment, change, others, undo });
    },

    transcript_apply_word: ({ meetingId, change, addToVocabulary }) => {
      const meeting = e.meeting(meetingId);
      editable(meeting);
      required(change.from, 'empty_text', 'Word');
      required(change.to, 'empty_text', 'Word');
      const segments: Wire<Segment>[] = [];
      const old: TextRestore[] = [];
      for (const s of e.meetingSegments(meeting)) {
        const text = replaceWord(s.text, change.from, change.to);
        if (text === s.text) continue;
        old.push({ id: s.id, text: s.text });
        s.text = text;
        segments.push(s);
      }
      const [items, suggestions] = rewriteQuotes(db, segments.map((s) => s.id), (quote) => replaceWord(quote, change.from, change.to));
      const word = change.to.trim();
      let vocabularyId: string | null = null;
      if (addToVocabulary && word && !findWord(db, word)) {
        vocabularyId = e.newId();
        db.vocabulary.push({ id: vocabularyId, text: word });
      }
      if (segments.length) e.refreshOutdated(meeting);
      if (segments.length || vocabularyId) {
        e.record(null, 'meeting', meetingId, 'transcript_corrected', {
          segments: segments.length,
          items: items.length,
          suggestions: suggestions.length,
          vocabularyId,
        });
      }
      return out({ segments, undo: { meetingId, segments: old, items, suggestions, vocabularyId } });
    },

    // Rows gone since (a re-run deletes pending suggestions and decisions) are skipped, never recreated.
    transcript_correction_undo: ({ undo }) => {
      const meeting = e.meeting(undo.meetingId);
      editable(meeting);
      const restored: Wire<Segment>[] = [];
      for (const r of undo.segments) {
        const s = db.segments.find((x) => x.id === r.id && x.meetingId === meeting.id);
        if (!s) continue;
        s.text = r.text;
        restored.push(s);
      }
      let quotes = 0;
      const [items, suggestions] = quoted(db);
      for (const [rows, restores] of [[items, undo.items], [suggestions, undo.suggestions]] as const) {
        for (const r of restores) {
          const row = rows.find((x) => x.id === r.id && x.meetingId === meeting.id);
          if (!row) continue;
          row.quote.text = r.text;
          quotes += 1;
        }
      }
      db.vocabulary = db.vocabulary.filter((v) => v.id !== undo.vocabularyId);
      e.refreshOutdated(meeting);
      e.record(null, 'meeting', meeting.id, 'transcript_correction_undone', {
        segments: restored.length,
        quotes,
        vocabularyId: undo.vocabularyId,
      });
      return out(restored);
    },

    // In the order they were added; the browser builds no prompt, so nothing is left out.
    // Tests: window.__cluelessMockLeftOut = ["word", …] reports those as not fitting the prompt.
    vocabulary_list: () =>
      out({ entries: db.vocabulary, leftOut: (globalThis as { __cluelessMockLeftOut?: string[] }).__cluelessMockLeftOut ?? [] }),

    vocabulary_add: ({ text }) => {
      const word = required(text, 'empty_text', 'Word');
      if (findWord(db, word)) fail('duplicate', `"${word}" is already in the word list`);
      const entry = { id: e.newId(), text: word };
      db.vocabulary.push(entry);
      e.record(null, 'vocabulary', entry.id, 'created', { text: word });
      return out(entry);
    },

    vocabulary_delete: ({ id }) => {
      const entry = db.vocabulary.find((v) => v.id === id) ?? notFound('vocabulary', id);
      db.vocabulary.splice(db.vocabulary.indexOf(entry), 1);
      e.record(null, 'vocabulary', id, 'deleted', { text: entry.text });
      return null;
    },

    // --- suggestions (the inbox) --------------------------------------------

    // Pending only: newest meeting first, then by quote time (notes quotes last).
    suggestions_list: ({ meetingId }) => {
      const meetingRow = (id: string) => db.meetings.findIndex((m) => m.id === id);
      const startedAt = (id: string) => db.meetings[meetingRow(id)]?.startedAt ?? '';
      return out(
        db.suggestions
          .map((s, rowid) => ({ s, rowid }))
          .filter(({ s }) => s.status === 'pending' && (meetingId == null || s.meetingId === meetingId))
          .sort(
            (a, b) =>
              cmp(startedAt(b.s.meetingId), startedAt(a.s.meetingId)) ||
              meetingRow(b.s.meetingId) - meetingRow(a.s.meetingId) ||
              byQuoteTime(a.s.quote, b.s.quote) ||
              a.rowid - b.rowid,
          )
          .map(({ s }) => s),
      );
    },

    suggestion_update: ({ id, input }) => {
      const before = e.pendingSuggestion(id);
      const title = input?.title != null ? required(input.title, 'title_required', 'Suggestion title') : before.title;
      const descriptionMd = input?.descriptionMd !== undefined ? input.descriptionMd : before.descriptionMd;
      const assignee = input?.assigneePersonId !== undefined ? input.assigneePersonId : before.assigneePersonId;
      if (input?.assigneePersonId != null) e.person(input.assigneePersonId);
      const dueAt = input?.dueAt !== undefined ? input.dueAt : before.dueAt;
      validateDue(dueAt, false);
      const boardId = input?.boardId !== undefined ? input.boardId : before.boardId;
      if (input?.boardId != null && e.board(input.boardId).archivedAt !== null) {
        fail('board_archived', 'Cannot suggest an archived board');
      }
      // Picked by hand: naming the speaker later no longer changes it.
      const speakerId = assignee === before.assigneePersonId ? before.assigneeSpeakerId : null;
      const changes = new Changes();
      changes.track('title', before.title, title);
      changes.track('descriptionMd', before.descriptionMd, descriptionMd);
      changes.track('assigneePersonId', before.assigneePersonId, assignee);
      changes.track('assigneeSpeakerId', before.assigneeSpeakerId, speakerId);
      changes.track('dueAt', before.dueAt, dueAt);
      changes.track('boardId', before.boardId, boardId);
      if (changes.isEmpty()) return out(before);
      Object.assign(before, { title, descriptionMd, assigneePersonId: assignee, assigneeSpeakerId: speakerId, dueAt, boardId, updatedAt: e.now() });
      e.record(null, 'suggestion', id, 'updated', changes.payload());
      return out(before);
    },

    suggestion_accept: ({ id }) => out(e.detail(e.acceptSuggestion(id))),

    suggestion_dismiss: ({ id }) => {
      const suggestion = e.pendingSuggestion(id);
      Object.assign(suggestion, { status: 'dismissed', updatedAt: e.now() });
      e.record(null, 'suggestion', id, 'dismissed', {});
      return null;
    },

    suggestion_restore: ({ id }) => {
      const suggestion = db.suggestions.find((s) => s.id === id) ?? notFound('suggestion', id);
      if (suggestion.status !== 'dismissed') fail('suggestion_not_dismissed', 'Only a dismissed suggestion can be restored');
      Object.assign(suggestion, { status: 'pending', updatedAt: e.now() });
      e.record(null, 'suggestion', id, 'restored', {});
      return out(suggestion);
    },

    // Every pending suggestion with a usable board (not archived, with a column); the rest stay pending.
    suggestions_accept_all: ({ meetingId }) => {
      e.meeting(meetingId);
      const ids = db.suggestions
        .map((s, rowid) => ({ s, rowid }))
        .filter(({ s }) => s.meetingId === meetingId && s.status === 'pending' && s.boardId !== null)
        .filter(({ s }) => e.board(s.boardId as string).archivedAt === null && e.columnsOf(s.boardId as string).length > 0)
        .sort((a, b) => byQuoteTime(a.s.quote, b.s.quote) || a.rowid - b.rowid)
        .map(({ s }) => s.id);
      return out(ids.map((id) => e.detail(e.acceptSuggestion(id))));
    },

    inbox_count: () => db.suggestions.filter((s) => s.status === 'pending').length,

    // --- activity and search ---------------------------------------------

    activity_for_task: ({ taskId, limit }) => {
      const entries = db.activity
        .map((entry, rowid) => ({ entry, rowid }))
        .filter(({ entry }) => entry.taskId === taskId)
        .sort((a, b) => cmp(b.entry.createdAt, a.entry.createdAt) || b.rowid - a.rowid)
        .map(({ entry }) => entry);
      return out(entries.slice(0, Math.max(0, toNum(limit) ?? 200)));
    },

    search_tasks: ({ query, limit }) => {
      const phrases = searchPhrases(query);
      if (!phrases.length) return [];
      const hits: { hit: SearchHit; score: number; rowid: number }[] = [];
      db.tasks.forEach((task, rowid) => {
        if (task.deletedAt !== null) return;
        // Titles count double.
        const ranked = rankRow(phrases, [task.title, task.descriptionMd], [2, 1]);
        if (ranked) hits.push({ hit: { taskId: task.id, title: task.title, snippet: ranked.snippet }, score: ranked.score, rowid });
      });
      hits.sort((a, b) => b.score - a.score || a.rowid - b.rowid);
      return out(hits.slice(0, Math.max(0, toNum(limit) ?? 50)).map((h) => h.hit));
    },

    meetings_search: ({ query, limit }) => {
      const phrases = searchPhrases(query);
      if (!phrases.length) return [];
      // One hit per meeting: its best-scoring row (title/notes, or one segment).
      const hits: { hit: MeetingHit; score: number; rowid: number }[] = [];
      db.meetings.forEach((meeting, rowid) => {
        const rows = [
          rankRow(phrases, [meeting.title ?? '', meeting.notesMd], [2, 1]),
          ...db.segments.filter((s) => s.meetingId === meeting.id).map((s) => rankRow(phrases, [s.text], [1])),
        ].filter((r): r is { snippet: string; score: number } => r !== null);
        if (!rows.length) return;
        const best = rows.reduce((b, r) => (r.score > b.score ? r : b));
        hits.push({ hit: { meetingId: meeting.id, title: meeting.title, snippet: best.snippet }, score: best.score, rowid });
      });
      hits.sort((a, b) => b.score - a.score || a.rowid - b.rowid);
      return out(hits.slice(0, Math.max(0, toNum(limit) ?? 50)).map((h) => h.hit));
    },
  };
}
