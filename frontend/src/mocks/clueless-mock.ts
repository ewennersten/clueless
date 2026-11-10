/**
 * Browser mock of the Clueless command layer (docs/SPEC.md, "Browser mock").
 *
 * `cluelessMockHandlers` implements every command in `CluelessCommands` with the same
 * rules as the Rust Store (see engine.ts). The Tauri `invoke` shim (mocks/tauri/core.ts)
 * routes Clueless commands here when the app runs in a plain browser during
 * development; inside Tauri the real commands are used.
 *
 * State is one in-memory database, persisted to localStorage after every mutation.
 * It is seeded on first load, or when the URL has `?mock=reset`.
 * Like a transaction, a failing command leaves the database unchanged.
 */
import type { ArgsOf, CommandName, ResultOf } from '@/lib/api/clueless';
import type { Analysis } from '@/bindings/Analysis';
import type { CommandError } from '@/bindings/CommandError';
import type { Placement } from '@/bindings/Placement';

import { commands, emptyDb, Engine, MOCK_DB_VERSION, systemClock, type CommandImpl, type MockDb } from './engine';
import { resetMockDevicePrefs } from './meeting-prefs';
import { buildSeedDatabase } from './seed';

const STORAGE_KEY = 'clueless.mock.v1';

let database: MockDb | null = null;

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function persist(db: MockDb) {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch (error) {
    console.debug('[clueless-mock] could not persist the mock database', error);
  }
}

function wantsReset(): boolean {
  try {
    return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('mock') === 'reset';
  } catch {
    return false;
  }
}

function load(): MockDb {
  if (!wantsReset()) {
    try {
      const raw = storage()?.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as MockDb;
        if (parsed && parsed.version === MOCK_DB_VERSION && Array.isArray(parsed.tasks)) return parsed;
      }
    } catch (error) {
      console.debug('[clueless-mock] ignoring an unreadable mock database', error);
    }
  }
  resetMockDevicePrefs();
  const seeded = buildSeedDatabase();
  persist(seeded);
  return seeded;
}

function current(): MockDb {
  if (!database) database = load();
  return database;
}

/** Throw away all mock data and load the demo seed again. */
export function resetMockDatabase(): void {
  resetMockDevicePrefs();
  database = buildSeedDatabase();
  persist(database);
}

/** Run a read-only command. */
function query<T>(run: (c: CommandImpl) => T): T {
  return run(commands(new Engine(current(), systemClock)));
}

/** Run a mutating command on a copy and commit it only if it succeeds. */
function mutate<T>(run: (c: CommandImpl) => T): T {
  const work = new Engine(structuredCloneDb(current()), systemClock);
  const result = run(commands(work));
  database = work.db;
  persist(database);
  return result;
}

function structuredCloneDb(db: MockDb): MockDb {
  return JSON.parse(JSON.stringify(db)) as MockDb;
}

type Handlers = { [K in CommandName]: (args: ArgsOf<K>) => ResultOf<K> | Promise<ResultOf<K>> };

/** One handler per Clueless command. Errors are thrown as `{ code, message }`. */
export const cluelessMockHandlers: Handlers = {
  // boards
  boards_list: (a) => query((c) => c.boards_list(a)),
  board_create: (a) => mutate((c) => c.board_create(a)),
  board_update: (a) => mutate((c) => c.board_update(a)),
  board_reorder: (a) => mutate((c) => c.board_reorder(a)),
  board_set_archived: (a) => mutate((c) => c.board_set_archived(a)),
  board_view: (a) => query((c) => c.board_view(a)),
  board_list_settings_set: (a) => mutate((c) => c.board_list_settings_set(a)),
  board_card_field_set: (a) => mutate((c) => c.board_card_field_set(a)),
  // columns
  column_create: (a) => mutate((c) => c.column_create(a)),
  column_update: (a) => mutate((c) => c.column_update(a)),
  column_reorder: (a) => mutate((c) => c.column_reorder(a)),
  column_delete: (a) => mutate((c) => c.column_delete(a)),
  // tasks
  tasks_list: (a) => query((c) => c.tasks_list(a)),
  task_get: (a) => query((c) => c.task_get(a)),
  task_create: (a) => mutate((c) => c.task_create(a)),
  task_update: (a) => mutate((c) => c.task_update(a)),
  tasks_trash: (a) => mutate((c) => c.tasks_trash(a)),
  tasks_restore: (a) => mutate((c) => c.tasks_restore(a)),
  tasks_delete_forever: (a) => mutate((c) => c.tasks_delete_forever(a)),
  trash_list: (a) => query((c) => c.trash_list(a)),
  trash_empty: (a) => mutate((c) => c.trash_empty(a)),
  task_set_completed: (a) => mutate((c) => c.task_set_completed(a)),
  task_add_to_board: (a) => mutate((c) => c.task_add_to_board(a)),
  task_remove_from_board: (a) => mutate((c) => c.task_remove_from_board(a)),
  task_card_field_set: (a) => mutate((c) => c.task_card_field_set(a)),
  task_move: (a) => mutate((c) => c.task_move(a)),
  // properties
  properties_list: (a) => query((c) => c.properties_list(a)),
  property_create: (a) => mutate((c) => c.property_create(a)),
  property_update: (a) => mutate((c) => c.property_update(a)),
  property_reorder: (a) => mutate((c) => c.property_reorder(a)),
  property_set_archived: (a) => mutate((c) => c.property_set_archived(a)),
  property_value_count: (a) => query((c) => c.property_value_count(a)),
  property_delete: (a) => mutate((c) => c.property_delete(a)),
  option_create: (a) => mutate((c) => c.option_create(a)),
  option_update: (a) => mutate((c) => c.option_update(a)),
  option_reorder: (a) => mutate((c) => c.option_reorder(a)),
  option_delete: (a) => mutate((c) => c.option_delete(a)),
  board_property_set: (a) => mutate((c) => c.board_property_set(a)),
  board_property_remove: (a) => mutate((c) => c.board_property_remove(a)),
  board_property_reorder: (a) => mutate((c) => c.board_property_reorder(a)),
  property_value_set: (a) => mutate((c) => c.property_value_set(a)),
  // checklist
  checklist_add: (a) => mutate((c) => c.checklist_add(a)),
  checklist_update_text: (a) => mutate((c) => c.checklist_update_text(a)),
  checklist_toggle: (a) => mutate((c) => c.checklist_toggle(a)),
  checklist_move: (a) => mutate((c) => c.checklist_move(a)),
  checklist_delete: (a) => mutate((c) => c.checklist_delete(a)),
  // comments
  comment_add: (a) => mutate((c) => c.comment_add(a)),
  comment_update: (a) => mutate((c) => c.comment_update(a)),
  comment_delete: (a) => mutate((c) => c.comment_delete(a)),
  // people
  people_list: (a) => query((c) => c.people_list(a)),
  person_get_me: (a) => query((c) => c.person_get_me(a)),
  person_create: (a) => mutate((c) => c.person_create(a)),
  person_update: (a) => mutate((c) => c.person_update(a)),
  person_delete: (a) => mutate((c) => c.person_delete(a)),
  // meetings
  meetings_list: (a) => query((c) => c.meetings_list(a)),
  meeting_get: (a) => query((c) => c.meeting_get(a)),
  meeting_update: (a) => mutate((c) => c.meeting_update(a)),
  speaker_assign: (a) => mutate((c) => c.speaker_assign(a)),
  meeting_delete: (a) => mutate((c) => c.meeting_delete(a)),
  meetings_search: (a) => query((c) => c.meetings_search(a)),
  // recording
  recording_start: (a) => mutate((c) => c.recording_start(a)),
  recording_stop: (a) => mutate((c) => c.recording_stop(a)),
  recording_pause: (a) => mutate((c) => c.recording_pause(a)),
  recording_resume: (a) => mutate((c) => c.recording_resume(a)),
  recording_status: (a) => query((c) => c.recording_status(a)),
  recording_switch_mic: (a) => mutate((c) => c.recording_switch_mic(a)),
  meeting_reanalyze: (a) => mutate((c) => c.meeting_reanalyze(a)),
  // transcript corrections and the word list
  segment_correct: (a) => mutate((c) => c.segment_correct(a)),
  transcript_apply_word: (a) => mutate((c) => c.transcript_apply_word(a)),
  transcript_correction_undo: (a) => mutate((c) => c.transcript_correction_undo(a)),
  vocabulary_list: (a) => query((c) => c.vocabulary_list(a)),
  vocabulary_add: (a) => mutate((c) => c.vocabulary_add(a)),
  vocabulary_delete: (a) => mutate((c) => c.vocabulary_delete(a)),
  // suggestions
  suggestions_list: (a) => query((c) => c.suggestions_list(a)),
  suggestion_update: (a) => mutate((c) => c.suggestion_update(a)),
  suggestion_accept: (a) => mutate((c) => c.suggestion_accept(a)),
  suggestion_dismiss: (a) => mutate((c) => c.suggestion_dismiss(a)),
  suggestion_restore: (a) => mutate((c) => c.suggestion_restore(a)),
  suggestions_accept_all: (a) => mutate((c) => c.suggestions_accept_all(a)),
  inbox_count: (a) => query((c) => c.inbox_count(a)),
  // activity and search
  activity_for_task: (a) => query((c) => c.activity_for_task(a)),
  search_tasks: (a) => query((c) => c.search_tasks(a)),
};

export function isCluelessCommand(name: string): name is CommandName {
  return Object.prototype.hasOwnProperty.call(cluelessMockHandlers, name);
}

/** Dispatch one command by name, rejecting with `{ code, message }` like Tauri. */
export async function invokeCluelessMock(name: CommandName, args: unknown): Promise<unknown> {
  const handler = cluelessMockHandlers[name] as (args: unknown) => unknown;
  // Tests set a latency to stand in for the IPC round trip a real app has.
  const latency = (globalThis as { __cluelessMockLatency?: number }).__cluelessMockLatency;
  if (latency) await new Promise((resolve) => setTimeout(resolve, latency));
  return handler(args ?? {});
}

// ---------------------------------------------------------------------------
// Self-test (development aid): the key rules on a fresh database
// ---------------------------------------------------------------------------

function check(condition: boolean, message: string) {
  if (!condition) throw new Error(`clueless mock self-test failed: ${message}`);
}

function expectCode(run: () => unknown, code: string) {
  try {
    run();
  } catch (error) {
    check((error as CommandError).code === code, `expected ${code}, got ${JSON.stringify(error)}`);
    return;
  }
  check(false, `expected ${code}, but the command succeeded`);
}

/**
 * Exercise completion, the checklist cascade and option deletion on a fresh,
 * isolated database (the persisted mock data is untouched). Throws on failure.
 */
export function runMockSelfTest(): { ok: true; checks: string[] } {
  const e = new Engine(emptyDb(systemClock), systemClock);
  const c = commands(e);
  const END: Placement = { kind: 'end' };
  const passed: string[] = [];
  const board = (name: string) => {
    const b = c.board_create({
      input: {
        name,
        colorKey: 'cobalt',
        placement: END,
        columns: [
          { name: 'To do', marksComplete: false },
          { name: 'Doing', marksComplete: false },
          { name: 'Done', marksComplete: true },
        ],
      },
    });
    return { b, cols: c.board_view({ id: b.id }).columns };
  };
  const columnOf = (taskId: string, boardId: string) =>
    c.task_get({ id: taskId }).memberships.find((m) => m.boardId === boardId)?.columnId;
  const titlesIn = (boardId: string, columnId: string) =>
    c
      .board_view({ id: boardId })
      .cards.filter((card) => card.memberships.some((m) => m.boardId === boardId && m.columnId === columnId))
      .map((card) => card.task.title);

  // --- completion ---------------------------------------------------------
  const a = board('A');
  const b = board('B');
  const plain = c.board_create({
    input: { name: 'Plain', colorKey: 'lime', placement: END, columns: [{ name: 'List', marksComplete: false }] },
  });
  const plainCol = c.board_view({ id: plain.id }).columns[0].id;
  c.task_create({
    input: { title: 'Already done', dueHasTime: false, boards: [{ boardId: b.b.id, columnId: b.cols[2].id, placement: END }] },
  });
  const t = c.task_create({
    input: {
      title: 'T',
      dueHasTime: false,
      boards: [
        { boardId: a.b.id, columnId: a.cols[1].id, placement: END },
        { boardId: b.b.id, placement: END },
        { boardId: plain.id, placement: END },
      ],
    },
  }).task.id;
  c.task_move({ taskId: t, boardId: a.b.id, columnId: a.cols[2].id, placement: END });
  check(c.task_get({ id: t }).task.completedAt !== null, 'drop into Done completes');
  check(columnOf(t, a.b.id) === a.cols[2].id, 'origin board keeps the drop');
  check(columnOf(t, b.b.id) === b.cols[2].id, 'other board moves to Done');
  check(titlesIn(b.b.id, b.cols[2].id).join() === 'T,Already done', 'other board puts it at the top of Done');
  check(columnOf(t, plain.id) === plainCol, 'board without Done never moves');
  c.task_move({ taskId: t, boardId: b.b.id, columnId: b.cols[1].id, placement: END });
  check(c.task_get({ id: t }).task.completedAt === null, 'moving out of Done re-opens');
  check(columnOf(t, a.b.id) === a.cols[0].id, 're-open moves other boards to the first normal column');
  check(columnOf(t, b.b.id) === b.cols[1].id, 're-open keeps the origin drop');
  c.task_set_completed({ id: t, completed: true });
  check(columnOf(t, a.b.id) === a.cols[2].id && columnOf(t, b.b.id) === b.cols[2].id, 'checkbox moves every board');
  c.task_set_completed({ id: t, completed: false });
  check(columnOf(t, a.b.id) === a.cols[0].id && columnOf(t, b.b.id) === b.cols[0].id, 'unchecking moves every board');
  c.task_set_completed({ id: t, completed: true });
  const cBoard = board('C');
  c.task_add_to_board({ taskId: t, input: { boardId: cBoard.b.id, columnId: cBoard.cols[0].id, placement: END } });
  check(columnOf(t, cBoard.b.id) === cBoard.cols[2].id, 'a completed task added to a board goes to Done');
  c.column_update({ id: a.cols[1].id, input: { marksComplete: true } });
  check(c.task_get({ id: t }).task.completedAt !== null, 'toggling marks complete changes nothing');
  expectCode(() => c.column_delete({ id: b.cols[2].id, moveCardsTo: null }), 'column_not_empty');
  expectCode(() => c.task_add_to_board({ taskId: t, input: { boardId: a.b.id, placement: END } }), 'already_on_board');
  expectCode(() => c.task_create({ input: { title: '  ', dueHasTime: false, boards: [] } }), 'title_required');
  expectCode(() => c.board_create({ input: { name: 'X', colorKey: 'blue', placement: END, columns: [] } }), 'invalid_color');
  passed.push('completion');

  // --- checklist cascade --------------------------------------------------
  const add = (text: string, parentId: string | null) =>
    c.checklist_add({ taskId: t, parentId, text, placement: END }).id;
  const parent = add('Parent', null);
  const child = add('Child', parent);
  const grandchild = add('Grandchild', child);
  const sibling = add('Sibling', null);
  const done = (id: string) => c.task_get({ id: t }).checklist.find((i) => i.id === id)?.done === true;
  c.checklist_toggle({ id: parent, done: true });
  check(done(parent) && done(child) && done(grandchild) && !done(sibling), 'checking a parent checks descendants');
  c.checklist_toggle({ id: grandchild, done: false });
  check(!done(grandchild) && !done(child) && !done(parent), 'unchecking a child unchecks ancestors');
  c.checklist_toggle({ id: child, done: true });
  check(done(child) && done(grandchild) && !done(parent), 'checking the last child does not check the parent');
  expectCode(() => c.checklist_move({ id: parent, parentId: grandchild, placement: END }), 'invalid_parent');
  c.checklist_delete({ id: parent });
  check(c.task_get({ id: t }).checklist.map((i) => i.id).join() === sibling, 'delete removes the subtree');
  passed.push('checklist');

  // --- option deletion ----------------------------------------------------
  const color = (label: string) => ({ label, colorKey: 'signal' });
  const prio = c.property_create({
    input: { name: 'Priority', type: 'select', options: [color('Low'), color('High')], placement: END },
  });
  const tags = c.property_create({
    input: { name: 'Tags', type: 'multi_select', options: [color('x'), color('y')], placement: END },
  });
  const [low, high] = prio.options;
  const [x, y] = tags.options;
  c.property_value_set({ taskId: t, propertyId: prio.id, value: high.id });
  c.property_value_set({ taskId: t, propertyId: tags.id, value: [x.id, y.id, x.id] });
  const values = () => c.tasks_list({ filter: {} }).find((s) => s.task.id === t)?.values ?? {};
  check(JSON.stringify(values()[tags.id]) === JSON.stringify([x.id, y.id]), 'tags are de-duplicated');
  c.option_delete({ id: high.id });
  c.option_delete({ id: x.id });
  check(!(prio.id in values()), 'deleting the selected option clears the value');
  check(JSON.stringify(values()[tags.id]) === JSON.stringify([y.id]), 'deleting a tag removes it from lists');
  c.option_delete({ id: y.id });
  check(!(tags.id in values()), 'removing the last tag clears the value');
  expectCode(() => c.property_value_set({ taskId: t, propertyId: prio.id, value: high.id }), 'invalid_property_value');
  c.property_value_set({ taskId: t, propertyId: prio.id, value: low.id });
  passed.push('options');

  // --- trash --------------------------------------------------------------
  const tr = board('Trash');
  const keep = c.task_create({ input: { title: 'Budgetpost', dueHasTime: false, boards: [{ boardId: tr.b.id, columnId: tr.cols[1].id, placement: END }] } }).task.id;
  c.tasks_trash({ ids: [keep, keep] });
  check(!c.tasks_list({ filter: {} }).some((s) => s.task.id === keep), 'a trashed task leaves the lists');
  check(!c.board_view({ id: tr.b.id }).cards.some((card) => card.task.id === keep), 'a trashed task leaves the board');
  check(c.search_tasks({ query: 'budgetpost', limit: null }).length === 0, 'a trashed task leaves the search');
  check(c.trash_list({}).map((s) => s.task.id).join() === keep, 'the trash lists it');
  c.tasks_restore({ ids: [keep] });
  check(columnOf(keep, tr.b.id) === tr.cols[1].id && c.task_get({ id: keep }).task.deletedAt === null, 'restore puts it back in its column');
  expectCode(() => c.tasks_delete_forever({ ids: [keep] }), 'not_in_trash');
  expectCode(() => c.tasks_trash({ ids: [keep, 'missing'] }), 'not_found');
  c.task_create({ input: { title: 'Gammal', dueHasTime: false, boards: [{ boardId: tr.b.id, columnId: tr.cols[0].id, placement: END }] } });
  const old = c.tasks_list({ filter: {} }).find((s) => s.task.title === 'Gammal')?.task.id ?? '';
  c.tasks_trash({ ids: [old] });
  c.column_delete({ id: tr.cols[0].id, moveCardsTo: null });
  check(columnOf(old, tr.b.id) === tr.cols[1].id && c.task_get({ id: old }).task.completedAt === null, 'a column holding only a trashed task deletes without a target');
  c.task_update({ id: old, input: { title: 'Gammal 2' } });
  c.tasks_delete_forever({ ids: [old] });
  expectCode(() => c.task_get({ id: old }), 'not_found');
  const left = e.db.activity.filter((a) => a.taskId === old || a.entityId === old);
  check(left.length === 1 && left[0].action === 'deleted' && left[0].taskId === null && JSON.stringify(left[0].payload) === '{}', 'delete for good leaves one bare deleted entry');
  c.tasks_trash({ ids: [keep] });
  c.trash_empty({});
  check(c.trash_list({}).length === 0 && !e.db.tasks.some((x) => x.id === keep), 'emptying the trash deletes for good');
  passed.push('trash');

  // --- meetings -----------------------------------------------------------
  const seg = (channel: 'mic' | 'system', pass: 'live' | 'fine', startMs: number, text: string, speaker?: number) => ({
    channel,
    pass,
    startMs,
    endMs: startMs + 1000,
    text,
    speaker,
  });
  const m = c.meeting_get({
    id: e.seedMeeting({
      title: 'Veckomöte',
      language: 'sv',
      status: 'ready',
      transcript: 'fine',
      startedAt: '2026-10-20T08:00:00.000Z',
      endedAt: null,
      notesMd: 'Anteckningar om exporten',
      speakers: [{ ordinal: 1, personId: null }],
      segments: [
        seg('system', 'fine', 5000, 'Offerten skickas på fredag', 1),
        seg('mic', 'fine', 1000, 'Hej allihop'),
        seg('system', 'live', 0, 'grov text'),
      ],
    }).id,
  });
  check(m.speakers.map((s) => s.channel).join() === 'mic,system', 'the microphone speaker comes first');
  check(m.segments.map((s) => s.text).join() === 'Hej allihop,Offerten skickas på fredag', 'a fine transcript shows the fine pass in time order');
  check(m.segments[1].speakerId === m.speakers[1].id && m.segments[0].speakerId === m.speakers[0].id, 'segments belong to their speaker');
  check(c.meetings_list({}).length === 1 && c.meetings_list({})[0].pendingSuggestions === 0, 'the list has a summary per meeting');
  check(c.meetings_search({ query: 'offert skick', limit: null })[0]?.snippet === '[Offerten skickas] på fredag', 'search matches word prefixes with a bracketed snippet');
  check(c.meetings_search({ query: 'exporten', limit: null })[0]?.title === 'Veckomöte', 'search covers the notes');
  check(c.meetings_search({ query: 'offert grov', limit: null }).length === 0, 'search needs every word in one row');
  check(c.meetings_search({ query: '  ', limit: null }).length === 0, 'a blank query finds nothing');
  check(m.speakers[1].lines.join() === 'Offerten skickas på fredag' && m.speakers[0].lines.join() === 'Hej allihop', 'speakers carry their longest lines, short ones only fill up');
  const said = (text: string) => ({ id: 'x', meetingId: 'm', speakerId: 's', channel: 'system' as const, pass: 'fine' as const, startMs: 0, endMs: 1, text });
  check(e.speakerLines('s', [said('.'), said('ja')]).join() === 'ja', 'a line without letters or digits never counts');
  expectCode(() => c.speaker_assign({ id: m.speakers[0].id, personId: null }), 'invalid_speaker');
  expectCode(() => c.speaker_assign({ id: m.speakers[1].id, personId: 'missing' }), 'not_found');
  check(!m.meeting.speakersDone, 'Who is who is open until the speakers are named');
  c.speaker_assign({ id: m.speakers[1].id, personId: c.person_get_me({}).id });
  check(c.meeting_get({ id: m.meeting.id }).meeting.speakersDone, 'naming the last speaker finishes Who is who');
  expectCode(() => c.meeting_update({ id: m.meeting.id, input: { language: ' ' } }), 'language_required');
  expectCode(() => c.meeting_update({ id: m.meeting.id, input: { hybrid: true } }), 'hybrid_locked');
  expectCode(() => c.meeting_get({ id: 'missing' }), 'not_found');
  const renamed = c.meeting_update({ id: m.meeting.id, input: { title: null, notesMd: 'Nytt' } });
  check(renamed.title === null && renamed.notesMd === 'Nytt', 'update clears the title and sets the notes');
  const logged = e.db.activity.length;
  c.meeting_update({ id: m.meeting.id, input: {} });
  check(e.db.activity.length === logged, 'an update without changes logs nothing');
  const from = c.task_create({
    input: { title: 'Skicka offert', dueHasTime: false, boards: [], source: { meetingId: m.meeting.id, quote: 'Offerten skickas' } },
  }).task.id;
  c.meeting_delete({ id: m.meeting.id });
  check(c.task_get({ id: from }).task.sourceMeetingId === null, 'deleting a meeting unlinks its tasks');
  check(e.db.segments.length === 0 && e.db.meetingSpeakers.length === 0, 'deleting a meeting removes segments and speakers');
  check(e.db.activity[e.db.activity.length - 1]?.action === 'deleted', 'deleting a meeting is logged');
  expectCode(() => c.meeting_delete({ id: m.meeting.id }), 'not_found');
  passed.push('meetings');

  // --- suggestions --------------------------------------------------------
  const sales = board('Försäljning');
  const sm = e.seedMeeting({
    title: 'Inkorg',
    language: 'sv',
    status: 'ready',
    transcript: 'fine',
    startedAt: '2026-10-21T08:00:00.000Z',
    endedAt: null,
    notesMd: '- Exporten måste undersökas',
    speakers: [{ ordinal: 1, personId: null }],
    segments: [
      seg('system', 'fine', 1000, 'Jag skickar offerten senast fredag', 1),
      seg('mic', 'fine', 5000, 'Då kör vi två prisalternativ'),
      seg('system', 'fine', 9000, 'Jag fixar texterna före lunch', 1),
    ],
  });
  const spk = e.speakerOf(sm.id, 1);
  const none = { descriptionMd: null, assigneePersonId: null, assigneeSpeakerId: null, dueAt: null, boardId: null };
  const offer = e.transcriptQuote(sm.id, 'Jag skickar offerten senast fredag');
  const texts = e.transcriptQuote(sm.id, 'Jag fixar texterna före lunch');
  const notes = e.notesQuote(sm.id, 'Exporten måste undersökas');
  const analysis = (extra: Analysis['suggestions'] = []): Analysis => ({
    summary: 'Sammanfattning',
    items: [{ kind: 'decision', text: 'Två alternativ', quote: e.transcriptQuote(sm.id, 'Då kör vi två prisalternativ') }],
    suggestions: [
      { ...none, title: 'Skicka offerten', quote: offer, boardId: sales.b.id, assigneeSpeakerId: spk, dueAt: '2026-10-23' },
      { ...none, title: 'Fixa texterna', quote: texts, assigneeSpeakerId: spk },
      { ...none, title: '  ', quote: texts },
      { ...none, title: 'Dålig referens', quote: notes, boardId: 'missing', dueAt: 'imorgon', assigneePersonId: 'missing' },
      ...extra,
    ],
  });
  e.applyAnalysis(sm.id, analysis());
  const pending = () => c.suggestions_list({ meetingId: sm.id });
  check(pending().map((s) => s.title).join() === 'Skicka offerten,Fixa texterna,Dålig referens', 'a blank title is skipped; suggestions come in quote-time order, notes last');
  const [bad] = pending().filter((s) => s.title === 'Dålig referens');
  check(bad.boardId === null && bad.dueAt === null && bad.assigneePersonId === null, 'a bad due date or dangling id is dropped, not rejected');
  check(c.inbox_count({}) === 3 && c.meetings_list({}).find((x) => x.id === sm.id)?.pendingSuggestions === 3, 'the inbox and the meeting count pending suggestions');
  const sd = c.meeting_get({ id: sm.id });
  check(sd.meeting.summary === 'Sammanfattning' && sd.items.length === 1 && sd.pendingSuggestions === 3, 'meeting_get carries the summary, decisions and the pending count');
  check(c.suggestions_list({ meetingId: null }).length === 3 && c.suggestions_list({ meetingId: 'missing' }).length === 0, 'the list can be limited to a meeting');
  const [offerS, textsS] = pending();
  expectCode(() => c.suggestion_accept({ id: textsS.id }), 'board_required');
  expectCode(() => c.suggestion_update({ id: textsS.id, input: { title: ' ' } }), 'title_required');
  expectCode(() => c.suggestion_update({ id: textsS.id, input: { dueAt: '2026-13-40' } }), 'invalid_due');
  expectCode(() => c.suggestion_update({ id: textsS.id, input: { assigneePersonId: 'missing' } }), 'not_found');
  const archived = board('Arkiv');
  c.board_set_archived({ id: archived.b.id, archived: true });
  expectCode(() => c.suggestion_update({ id: textsS.id, input: { boardId: archived.b.id } }), 'board_archived');
  const me = c.person_get_me({}).id;
  c.speaker_assign({ id: spk, personId: me });
  check(pending().filter((s) => s.assigneeSpeakerId === spk).every((s) => s.assigneePersonId === me), 'naming the speaker fills the assignee of their suggestions');
  const handPicked = c.person_create({ input: { displayName: 'Pelle', aliases: [] } }).id;
  c.suggestion_update({ id: textsS.id, input: { assigneePersonId: handPicked, boardId: sales.b.id } });
  c.speaker_assign({ id: spk, personId: null });
  c.speaker_assign({ id: spk, personId: me });
  check(pending().find((s) => s.id === textsS.id)?.assigneePersonId === handPicked, 'naming a speaker keeps an assignee picked by hand');
  const logged2 = e.db.activity.length;
  c.suggestion_update({ id: textsS.id, input: { boardId: sales.b.id } });
  check(e.db.activity.length === logged2, 'an update without changes logs nothing');
  const task = c.suggestion_accept({ id: offerS.id });
  check(task.task.title === 'Skicka offerten' && task.task.dueAt === '2026-10-23' && task.task.assigneePersonId === me, 'accept creates the task from the suggestion');
  check(task.task.sourceMeetingId === sm.id && task.task.sourceQuote === offer.text && task.task.sourceStartMs === 1000, 'the task keeps the meeting quote and its time as source');
  check(columnOf(task.task.id, sales.b.id) === sales.cols[0].id, 'the task lands in the first column of the board');
  check(e.db.activity.some((a) => a.entityType === 'suggestion' && a.entityId === offerS.id && a.action === 'accepted'), 'accept is logged');
  expectCode(() => c.suggestion_accept({ id: offerS.id }), 'suggestion_not_pending');
  expectCode(() => c.suggestion_dismiss({ id: offerS.id }), 'suggestion_not_pending');
  expectCode(() => c.suggestion_accept({ id: 'missing' }), 'not_found');
  const accepted = c.suggestions_accept_all({ meetingId: sm.id });
  check(accepted.length === 1 && accepted[0].task.title === 'Fixa texterna' && accepted[0].task.assigneePersonId === handPicked, 'accept all takes the suggestions with a board and leaves the rest');
  check(pending().map((s) => s.title).join() === 'Dålig referens', 'a suggestion without a board stays pending');
  expectCode(() => c.suggestions_accept_all({ meetingId: 'missing' }), 'not_found');
  c.suggestion_dismiss({ id: bad.id });
  check(pending().length === 0 && c.inbox_count({}) === 0, 'dismiss takes the suggestion out of the inbox');
  expectCode(() => c.suggestion_update({ id: bad.id, input: { title: 'x' } }), 'suggestion_not_pending');
  expectCode(() => c.suggestion_restore({ id: offerS.id }), 'suggestion_not_dismissed');
  expectCode(() => c.suggestion_restore({ id: 'missing' }), 'not_found');
  check(c.suggestion_restore({ id: bad.id }).status === 'pending' && c.inbox_count({}) === 1, 'restore puts a dismissed suggestion back in the inbox');
  check(e.db.activity.some((a) => a.entityId === bad.id && a.action === 'restored'), 'restore is logged');
  c.suggestion_dismiss({ id: bad.id });
  // A re-run keeps what was handled: overlapping quotes (whole words, same source) are not added again.
  const mic = e.transcriptQuote(sm.id, 'Då kör vi två prisalternativ');
  const partial = { ...offer, text: 'skickar offert' };
  e.applyAnalysis(sm.id, analysis([
    { ...none, title: 'Prisalternativ', quote: mic },
    { ...none, title: 'Delord', quote: partial },
  ]));
  check(pending().map((s) => s.title).join() === 'Delord,Prisalternativ', 'a re-run skips accepted and dismissed quotes, but a part of a word is no overlap');
  check(e.db.suggestions.filter((s) => s.meetingId === sm.id).length === 5, 'accepted and dismissed suggestions stay after a re-run');
  c.meeting_delete({ id: sm.id });
  check(e.db.suggestions.every((s) => s.meetingId !== sm.id) && e.db.meetingItems.length === 0, 'deleting a meeting removes its decisions and suggestions');
  passed.push('suggestions');

  // --- recording ----------------------------------------------------------
  expectCode(() => c.recording_stop({}), 'not_recording');
  const rec = c.recording_start({ language: null });
  check(rec.status === 'recording' && rec.language === 'sv', 'start creates a Swedish recording meeting');
  expectCode(() => c.recording_start({ language: 'en' }), 'already_recording');
  c.recording_pause({});
  check(c.recording_status({}).paused, 'pause sets the paused flag');
  const switched = c.recording_switch_mic({ device: 'Jabra Evolve2 65 (input)' });
  check(switched.paused && switched.micDevice === 'Jabra Evolve2 65 (input)', 'a mic switch keeps the pause');
  check(c.recording_switch_mic({ device: '' }).micDevice !== '', 'a blank device is the system default');
  check(c.recording_switch_mic({ device: null }).micDevice !== null, 'the system default opens a mic');
  expectCode(() => c.meeting_reanalyze({ id: rec.id }), 'busy');
  c.recording_stop({});
  const stopped = c.meeting_get({ id: rec.id }).meeting;
  check(stopped.status === 'ready' && stopped.transcript === 'fine' && stopped.endedAt !== null, 'stop ends the meeting with a canned fine transcript');
  check(c.meeting_get({ id: rec.id }).segments.length === 3, 'stop adds three canned segments');
  check(c.recording_status({}).meetingId === null, 'stop clears the status');
  expectCode(() => c.recording_switch_mic({ device: null }), 'not_recording');
  const canned = c.suggestions_list({ meetingId: rec.id });
  check(canned.length === 2 && canned.filter((s) => s.boardId !== null).length === 1, 'stop adds two canned suggestions, one with a board');
  check(canned.every((s) => s.assigneeSpeakerId !== null && s.quote.startMs !== null), 'the canned suggestions carry their speaker and a transcript quote');
  check(c.meeting_get({ id: rec.id }).meeting.summary !== null, 'stop adds a canned summary');
  c.suggestion_dismiss({ id: canned[0].id });
  c.meeting_reanalyze({ id: rec.id });
  const rerun = c.suggestions_list({ meetingId: rec.id });
  check(rerun.length === 1 && rerun[0].title === canned[1].title, 're-analysis applies the canned analysis again; a dismissed suggestion stays gone');
  check(c.meeting_get({ id: rec.id }).meeting.status === 'ready', 're-analysis in the browser finishes at once');
  expectCode(() => c.meeting_reanalyze({ id: 'missing' }), 'not_found');
  for (const busy of ['waiting', 'processing'] as const) {
    e.meeting(rec.id).status = busy;
    expectCode(() => c.meeting_reanalyze({ id: rec.id }), 'busy');
  }
  e.meeting(rec.id).status = 'ready';
  passed.push('recording');

  // --- transcript corrections ---------------------------------------------
  const cm = e.seedMeeting({
    title: 'Rättning',
    language: 'sv',
    status: 'ready',
    transcript: 'fine',
    startedAt: '2026-10-22T08:00:00.000Z',
    endedAt: null,
    notesMd: '',
    speakers: [],
    segments: [
      seg('mic', 'fine', 0, 'Ana tar budgeten'),
      seg('mic', 'fine', 2000, 'Sen pratar Ana, (ana) och Anas bil'),
    ],
  });
  e.applyAnalysis(cm.id, { summary: 'x', items: [], suggestions: [{ ...none, title: 'Budget', quote: e.transcriptQuote(cm.id, 'Ana tar budgeten') }] });
  const lines = () => c.meeting_get({ id: cm.id }).segments.map((s) => s.text).join('|');
  const [first] = c.meeting_get({ id: cm.id }).segments;
  const fixed = c.segment_correct({ segmentId: first.id, text: ' Anna tar budgeten ' });
  check(fixed.segment.text === 'Anna tar budgeten' && fixed.change?.from === 'Ana' && fixed.change.to === 'Anna', 'a correction finds the changed word');
  check(fixed.others === 2, 'whole words only: "Ana," and "(ana)" count, "Anas" does not');
  check(c.suggestions_list({ meetingId: cm.id })[0].quote.text === 'Anna tar budgeten', 'quotes in the line follow the correction');
  check(c.meeting_get({ id: cm.id }).meeting.analysisOutdated, 'a correction marks the analysis outdated');
  expectCode(() => c.segment_correct({ segmentId: first.id, text: 'Anna tar budgeten' }), 'unchanged');
  expectCode(() => c.segment_correct({ segmentId: first.id, text: ' ' }), 'empty_text');
  const all = c.transcript_apply_word({ meetingId: cm.id, change: { from: 'Ana', to: 'Anna' }, addToVocabulary: true });
  check(lines() === 'Anna tar budgeten|Sen pratar Anna, (anna) och Anas bil', 'replace everywhere: each occurrence keeps its first letter case');
  expectCode(() => c.transcript_apply_word({ meetingId: cm.id, change: { from: ' ', to: 'Anna' }, addToVocabulary: false }), 'empty_text');
  check(c.vocabulary_list({}).entries.map((v) => v.text).join() === 'Anna' && all.undo.vocabularyId !== null, 'the word joins the word list');
  check(c.transcript_apply_word({ meetingId: cm.id, change: { from: 'x', to: 'anna' }, addToVocabulary: true }).undo.vocabularyId === null, 'a listed word is not added twice');
  expectCode(() => c.vocabulary_add({ text: 'ANNA' }), 'duplicate');
  c.transcript_correction_undo({ undo: all.undo });
  check(lines() === 'Anna tar budgeten|Sen pratar Ana, (ana) och Anas bil' && c.vocabulary_list({}).entries.length === 0, 'undo restores the lines and the word list');
  c.meeting_reanalyze({ id: cm.id });
  check(!c.meeting_get({ id: cm.id }).meeting.analysisOutdated, 'a re-run clears the banner');
  c.transcript_correction_undo({ undo: fixed.undo });
  check(lines().startsWith('Ana tar budgeten') && c.meeting_get({ id: cm.id }).meeting.analysisOutdated, 'undo after a re-run restores what still exists and keeps the banner');
  c.segment_correct({ segmentId: first.id, text: 'Anna tar budgeten' });
  check(!c.meeting_get({ id: cm.id }).meeting.analysisOutdated, 'editing back to the analyzed text clears the banner');
  c.segment_correct({ segmentId: first.id, text: 'Ana tar budgeten' });
  e.meeting(cm.id).status = 'processing';
  expectCode(() => c.segment_correct({ segmentId: first.id, text: 'Anna' }), 'busy');
  e.meeting(cm.id).status = 'ready';
  // A replacement with an upper-case letter after its first is as typed, whatever the occurrence's case.
  c.transcript_apply_word({ meetingId: cm.id, change: { from: 'ana', to: 'ANNA' }, addToVocabulary: false });
  check(lines() === 'ANNA tar budgeten|Sen pratar ANNA, (ANNA) och Anas bil', 'mixed-case or all-caps words are kept as typed');
  passed.push('corrections');

  return { ok: true, checks: passed };
}

// ---------------------------------------------------------------------------
// Development handle: window.__cluelessMock in plain browsers
// ---------------------------------------------------------------------------

declare global {
  interface Window {
    __cluelessMock?: {
      handlers: typeof cluelessMockHandlers;
      reset: typeof resetMockDatabase;
      selfTest: typeof runMockSelfTest;
    };
  }
}

if (
  typeof window !== 'undefined' &&
  process.env.NODE_ENV === 'development' &&
  !('__TAURI_INTERNALS__' in window)
) {
  window.__cluelessMock = { handlers: cluelessMockHandlers, reset: resetMockDatabase, selfTest: runMockSelfTest };
}
