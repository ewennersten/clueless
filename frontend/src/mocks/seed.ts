/**
 * Demo data for the browser mock. Everything is created through the mock's own
 * commands, so the seed always obeys the same rules as the real backend (positions,
 * completion, value validation, activity log).
 *
 * Ids and timestamps come from a deterministic clock, so the content is identical on
 * every reset; dates are anchored to the current day so due dates stay relevant.
 */
import type { JsonValue } from '@/bindings/serde_json/JsonValue';
import type { Placement } from '@/bindings/Placement';
import type { PropertyType } from '@/bindings/PropertyType';

import { commands, emptyDb, Engine, uuidFrom, type Clock, type MockDb } from './engine';

const END: Placement = { kind: 'end' };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** mulberry32: a tiny deterministic PRNG. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SeedClock extends Clock {
  advance(ms: number): void;
}

function seedClock(startMs: number): SeedClock {
  const random = prng(0xc1e55);
  let time = startMs;
  return {
    now: () => {
      time += 1_000; // every write gets its own, increasing timestamp
      return new Date(time).toISOString();
    },
    newId: () => uuidFrom(random),
    advance: (ms) => {
      time += ms;
    },
  };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

interface ChecklistSpec {
  text: string;
  done?: boolean;
  children?: ChecklistSpec[];
}

type BoardKey = 'launch' | 'home' | 'rituals';
type PropKey = 'priority' | 'tags' | 'blocked' | 'effort' | 'estimate' | 'location' | 'reviewDate' | 'reviewer' | 'link';

interface TaskSpec {
  title: string;
  description?: string;
  assignee?: 'me' | 'anna' | 'erik' | 'maya' | 'sam';
  /** Days from today; `at` adds a time of day (local). */
  due?: { days: number; at?: [number, number] };
  on?: [BoardKey, string][];
  values?: Partial<Record<PropKey, JsonValue>>;
  checklist?: ChecklistSpec[];
  comments?: string[];
  completed?: boolean;
  archived?: boolean;
}

/** Build the demo database. `today` anchors due dates (defaults to now). */
export function buildSeedDatabase(today: Date = new Date()): MockDb {
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const clock = seedClock(midnight.getTime() - 21 * 24 * HOUR + 8 * HOUR);
  const engine = new Engine(emptyDb(clock), clock);
  const c = commands(engine);

  const localDate = (days: number) => {
    const d = new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate() + days);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const localDateTime = (days: number, [h, m]: [number, number]) =>
    new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate() + days, h, m).toISOString();

  // --- people ---------------------------------------------------------------
  const person = (displayName: string, rest: { organization?: string; email?: string; aliases?: string[]; notes?: string }) =>
    c.person_create({ input: { displayName, aliases: rest.aliases ?? [], ...rest } }).id;
  const people = {
    me: c.person_get_me({}).id,
    anna: person('Anna Lindqvist', {
      organization: 'Studio Norrsken',
      email: 'anna@norrsken.example',
      aliases: ['Anna', 'AL'],
      notes: 'Design lead for the launch.',
    }),
    erik: person('Erik Johansson', {
      organization: 'Studio Norrsken',
      email: 'erik@norrsken.example',
      aliases: ['Erik', 'EJ'],
      notes: 'Backend and infrastructure.',
    }),
    maya: person('Maya Patel', {
      organization: 'Harbor & Pine',
      email: 'maya@harborpine.example',
      aliases: ['Maya'],
      notes: 'Marketing partner, prefers async updates.',
    }),
    sam: person("Sam O'Connor", {
      aliases: ['Sammy'],
      notes: 'Neighbour, helps out with the garden and the garage.',
    }),
  };

  // --- property library: one of every type ------------------------------------
  const prop = (name: string, type: PropertyType, config?: JsonValue, options: [string, string][] = []) =>
    c.property_create({
      input: { name, type, config, options: options.map(([label, colorKey]) => ({ label, colorKey })), placement: END },
    });
  const defs = {
    priority: prop('Priority', 'select', undefined, [
      ['Low', 'indigo'],
      ['Medium', 'lemon'],
      ['High', 'tangerine'],
    ]),
    tags: prop('Tags', 'multi_select', undefined, [
      ['Design', 'grape'],
      ['Backend', 'cobalt'],
      ['Bug', 'signal'],
      ['Research', 'pine'],
    ]),
    blocked: prop('Blocked', 'checkbox'),
    effort: prop('Effort', 'slider', { min: 0, max: 10, step: 1, unit: 'pts' }),
    estimate: prop('Estimate', 'number', { unit: 'h' }),
    location: prop('Location', 'text'),
    reviewDate: prop('Review date', 'date'),
    reviewer: prop('Reviewer', 'person'),
    link: prop('Link', 'url'),
  };
  const option = (key: 'priority' | 'tags', label: string) => {
    const found = defs[key].options.find((o) => o.label === label);
    if (!found) throw new Error(`seed: unknown option ${label}`);
    return found.id;
  };
  const prio = (label: 'Low' | 'Medium' | 'High') => option('priority', label);
  const tags = (...labels: ('Design' | 'Backend' | 'Bug' | 'Research')[]) => labels.map((l) => option('tags', l));

  // --- boards -----------------------------------------------------------------
  const board = (name: string, colorKey: string, columns: [string, string?, boolean?][]) => {
    const b = c.board_create({
      input: {
        name,
        colorKey,
        placement: END,
        columns: columns.map(([col, color, done]) => ({ name: col, colorKey: color, marksComplete: !!done })),
      },
    });
    const cols = new Map(c.board_view({ id: b.id }).columns.map((col) => [col.name, col.id]));
    return { id: b.id, cols };
  };
  const boards: Record<BoardKey, { id: string; cols: Map<string, string> }> = {
    launch: board('Product launch', 'cobalt', [
      ['Backlog'],
      ['To do'],
      ['In progress'],
      ['Review'],
      ['Done', undefined, true],
    ]),
    home: board('Home', 'orchid', [
      ['Att göra'],
      ['Pågår'],
      ['Klart', undefined, true],
    ]),
    // No "marks complete" column: completion never moves cards here.
    rituals: board('Team rituals', 'pine', [
      ['This week'],
      ['Next week'],
      ['Ideas'],
      ['Parked'],
    ]),
  };
  const inProgress = boards.launch.cols.get('In progress');
  if (inProgress) c.column_update({ id: inProgress, input: { wipLimit: 3 } });

  const show = (key: BoardKey, props: PropKey[], hiddenOnCard: PropKey[] = []) => {
    for (const p of props) {
      c.board_property_set({
        input: { boardId: boards[key].id, propertyId: defs[p].id, showOnCard: !hiddenOnCard.includes(p), showInList: true },
      });
    }
  };
  show('launch', ['priority', 'tags', 'effort', 'link'], ['link']);
  show('home', ['priority', 'location', 'estimate']);
  show('rituals', ['reviewer', 'reviewDate', 'blocked']);

  // --- tasks ------------------------------------------------------------------
  const random = prng(7);
  const addItems = (taskId: string, items: ChecklistSpec[], parentId: string | null) => {
    for (const item of items) {
      const id = c.checklist_add({ taskId, parentId, text: item.text, placement: END }).id;
      if (item.children) addItems(taskId, item.children, id);
      if (item.done) c.checklist_toggle({ id, done: true });
    }
  };
  const task = (spec: TaskSpec) => {
    clock.advance(Math.round((2 + random() * 10) * HOUR));
    const placements = (spec.on ?? []).map(([key, column]) => {
      const columnId = boards[key].cols.get(column);
      if (!columnId) throw new Error(`seed: unknown column ${column}`);
      return { boardId: boards[key].id, columnId, placement: END };
    });
    const dueAt = spec.due ? (spec.due.at ? localDateTime(spec.due.days, spec.due.at) : localDate(spec.due.days)) : undefined;
    const id = c.task_create({
      input: {
        title: spec.title,
        descriptionMd: spec.description,
        assigneePersonId: spec.assignee ? people[spec.assignee] : undefined,
        dueAt,
        dueHasTime: !!spec.due?.at,
        boards: placements,
      },
    }).task.id;
    for (const [key, value] of Object.entries(spec.values ?? {}) as [PropKey, JsonValue][]) {
      c.property_value_set({ taskId: id, propertyId: defs[key].id, value });
    }
    if (spec.checklist) addItems(id, spec.checklist, null);
    for (const body of spec.comments ?? []) {
      clock.advance(17 * MINUTE);
      c.comment_add({ taskId: id, bodyMd: body });
    }
    if (spec.completed) c.task_set_completed({ id, completed: true });
    if (spec.archived) c.task_set_archived({ id, archived: true });
    return id;
  };

  // Product launch
  task({
    title: 'Write launch announcement',
    description:
      'Draft the blog post and the newsletter for launch day.\n\n- Lead with the **local-first** angle\n- Keep it under 600 words\n- Ask Anna for a hero image',
    assignee: 'maya',
    due: { days: 5 },
    on: [['launch', 'To do']],
    values: { priority: prio('High'), tags: tags('Research'), effort: 3 },
    comments: ['First outline is in the shared folder. Feedback welcome before Friday.'],
  });
  task({
    title: 'Finalize pricing page copy',
    description: 'Rewrite the three plan descriptions so they are easy to compare. Check tone with marketing.',
    assignee: 'anna',
    due: { days: 2 },
    on: [['launch', 'In progress']],
    values: {
      priority: prio('High'),
      tags: tags('Design'),
      effort: 5,
      link: 'https://example.com/drafts/pricing',
    },
  });
  task({
    title: 'Fix signup email that never arrives',
    description:
      'Some users never get the confirmation email. Probably the retry queue drops messages after a timeout.\n\nSteps to reproduce are in the comments.',
    assignee: 'erik',
    due: { days: 1, at: [16, 0] },
    on: [['launch', 'In progress']],
    values: { priority: prio('High'), tags: tags('Bug', 'Backend'), effort: 3 },
    checklist: [
      { text: 'Reproduce locally', done: true },
      {
        text: 'Find the root cause',
        children: [
          { text: 'Check retry queue logs', done: true },
          { text: 'Check the provider bounce list' },
        ],
      },
      { text: 'Write a regression test' },
      { text: 'Deploy the fix' },
    ],
    comments: [
      'Reproduced with a fresh account: the email shows up after about 20 minutes, or not at all.',
      'Looks like the timeout is 15 minutes. Raising it as a first step.',
    ],
  });
  task({
    title: 'Set up a public status page',
    description: 'A simple page that shows uptime for the API and the website.',
    on: [['launch', 'Backlog']],
    values: { priority: prio('Low'), tags: tags('Backend'), effort: 2 },
  });
  task({
    title: 'Prepare the demo script',
    description: 'A ten-minute walkthrough: create a board, add tasks, complete one, show search.',
    assignee: 'me',
    due: { days: 3, at: [14, 0] },
    on: [['launch', 'Review']],
    values: { priority: prio('Medium'), tags: tags('Research'), effort: 4 },
  });
  task({
    title: 'Accessibility audit of onboarding',
    description: 'Keyboard-only run-through and a screen reader pass on every onboarding step.',
    assignee: 'anna',
    due: { days: 9 },
    on: [['launch', 'To do']],
    values: { priority: prio('Medium'), tags: tags('Design', 'Research'), effort: 8 },
    checklist: [
      { text: 'Keyboard navigation' },
      { text: 'Screen reader', children: [{ text: 'VoiceOver' }, { text: 'NVDA' }] },
      { text: 'Colour contrast' },
    ],
  });
  task({
    title: 'Load test the API',
    description: 'Simulate launch-day traffic: 10x our current peak for 30 minutes.',
    assignee: 'erik',
    on: [['launch', 'Backlog']],
    values: { tags: tags('Backend'), effort: 5 },
  });
  task({
    title: 'Översätt landningssidan till svenska',
    description: 'Hela landningssidan ska finnas på svenska. Var noga med å, ä och ö i rubrikerna.',
    assignee: 'me',
    due: { days: 6 },
    on: [['launch', 'To do']],
    values: { priority: prio('Medium'), effort: 3 },
  });
  task({
    title: 'Press kit screenshots',
    description: 'Light and dark screenshots of the board, the task drawer and search.',
    assignee: 'maya',
    on: [['launch', 'Done']],
    values: { tags: tags('Design'), effort: 2 },
  });
  task({
    title: 'Choose the launch date',
    description: 'Agreed on a Tuesday morning so support is fully staffed.',
    assignee: 'me',
    on: [
      ['launch', 'Done'],
      ['rituals', 'This week'],
    ],
    values: { priority: prio('High') },
    comments: ['Tuesday it is. Calendar invite sent to everyone.'],
  });
  task({
    title: 'Summarize beta feedback',
    description: 'Group the feedback from the beta survey into themes and pick the top five fixes.',
    assignee: 'maya',
    due: { days: 4 },
    on: [['launch', 'Review']],
    values: { tags: tags('Research'), effort: 6, link: 'https://example.com/beta/survey-results' },
  });
  task({
    title: 'Update the privacy policy',
    description: 'Make sure it says clearly that nothing leaves the computer.',
    assignee: 'me',
    on: [['launch', 'To do']],
    values: { priority: prio('Low'), effort: 1 },
  });
  task({
    title: 'Plan the launch retro',
    description: 'Book an hour the week after launch. Collect notes on what went well and what did not.',
    assignee: 'anna',
    due: { days: 14 },
    on: [
      ['launch', 'Backlog'],
      ['rituals', 'Next week'],
    ],
    values: { priority: prio('Medium'), reviewer: people.me, reviewDate: localDate(12) },
  });
  task({
    title: 'Old landing page experiment',
    description: 'Archived: the A/B test was cancelled.',
    on: [['launch', 'Backlog']],
    archived: true,
  });

  // Home
  task({
    title: 'Byt till vinterdäck',
    description: 'Ring verkstaden och boka en tid innan första frosten.',
    due: { days: 4 },
    on: [['home', 'Att göra']],
    values: { priority: prio('Medium'), location: 'Däckverkstaden', estimate: 1.5 },
  });
  task({
    title: 'Boka tandläkartid',
    due: { days: 10 },
    on: [['home', 'Att göra']],
    values: { priority: prio('Low'), estimate: 0.5 },
  });
  task({
    title: 'Clean out the garage',
    description: 'Sort everything into keep, give away and recycle.',
    assignee: 'sam',
    on: [['home', 'Pågår']],
    values: { location: 'Garage', estimate: 4 },
    checklist: [
      {
        text: 'Sort',
        done: true,
        children: [{ text: 'Tools' }, { text: 'Bikes' }, { text: 'Garden furniture' }],
      },
      { text: 'Recycling run', children: [{ text: 'Metal' }, { text: 'Electronics' }] },
      { text: 'Give away the old shelves' },
    ],
  });
  task({
    title: 'Handla till helgen',
    due: { days: 1, at: [17, 30] },
    assignee: 'me',
    on: [['home', 'Att göra']],
    values: { priority: prio('Medium'), location: 'Matbutiken' },
    checklist: [
      { text: 'Kaffe', done: true },
      { text: 'Bröd' },
      { text: 'Middag lördag', children: [{ text: 'Potatis' }, { text: 'Lax' }, { text: 'Dill' }] },
    ],
  });
  task({
    title: 'Pay the electricity bill',
    assignee: 'me',
    on: [['home', 'Klart']],
    values: { estimate: 0.25 },
  });
  task({
    title: 'Måla staketet',
    description: 'Två lager. Köp färg i samma kulör som förra gången.',
    assignee: 'sam',
    due: { days: 18 },
    on: [['home', 'Att göra']],
    values: { priority: prio('High'), location: 'Trädgården', estimate: 6 },
    comments: ['Sam kan hjälpa till på lördag förmiddag.'],
  });
  task({
    title: 'Renew passport',
    description: 'Book an appointment online, bring the old passport and a photo.',
    assignee: 'me',
    due: { days: 20 },
    on: [['home', 'Pågår']],
    values: { priority: prio('High'), location: 'Passport office', estimate: 2 },
  });
  task({
    title: 'Plantera vårlökar',
    on: [['home', 'Klart']],
    values: { location: 'Trädgården', estimate: 1 },
  });
  task({
    title: 'Fix the leaking kitchen tap',
    description: 'Probably just a worn washer.',
    on: [['home', 'Att göra']],
    values: { priority: prio('Medium'), location: 'Kök', estimate: 1 },
  });
  task({
    title: 'Buy a farewell gift for Erik',
    description: 'Something for the new flat. Collect money from the team first.',
    assignee: 'me',
    due: { days: 8 },
    on: [
      ['home', 'Att göra'],
      ['rituals', 'Ideas'],
    ],
    values: { priority: prio('Low'), reviewer: people.anna },
  });

  // Team rituals
  task({
    title: 'Weekly planning',
    description: 'Go through every board, agree on the top three for the week.',
    assignee: 'me',
    due: { days: 0, at: [9, 30] },
    on: [['rituals', 'This week']],
    values: { reviewer: people.anna, reviewDate: localDate(0) },
  });
  task({
    title: 'Sprint retro',
    description: 'What went well, what did not, what we try next.',
    assignee: 'erik',
    due: { days: 2, at: [15, 0] },
    on: [['rituals', 'This week']],
    values: { reviewer: people.maya, reviewDate: localDate(2) },
  });
  task({
    title: 'Demo day agenda',
    assignee: 'maya',
    due: { days: 7 },
    on: [['rituals', 'Next week']],
    values: { reviewer: people.me },
  });
  task({
    title: 'Fika-schema för hösten',
    description: 'Turordning för fredagsfikat fram till jul.',
    assignee: 'anna',
    on: [['rituals', 'Ideas']],
  });
  task({
    title: 'Rotate the on-call schedule',
    description: 'Waiting for the new hires to finish onboarding.',
    assignee: 'erik',
    on: [['rituals', 'Next week']],
    values: { blocked: true, reviewer: people.erik },
  });
  task({
    title: 'Onboarding buddy programme',
    on: [['rituals', 'Parked']],
  });

  // On no board: only reachable in All tasks
  task({
    title: 'Read up on fractional indexing',
    description: 'How do the order keys stay short after many moves?',
    assignee: 'me',
  });
  task({
    title: 'Ring banken om räntan',
    due: { days: 3 },
    assignee: 'me',
  });
  task({
    title: 'Ideas for the summer trip',
    description: '- Archipelago by kayak\n- Hiking in the mountains\n- Train to the south coast',
  });

  // --- meetings ---------------------------------------------------------------
  // Created by the recorder in the real app, so they are seeded directly, not by a command.
  type Line = [at: string, who: 'me' | 1 | 2 | null, text: string];
  const lines = (pass: 'live' | 'fine', rows: Line[]) =>
    rows.map(([at, who, text]) => {
      const [m, s] = at.split(':').map(Number);
      const startMs = (m * 60 + s) * 1000;
      return {
        channel: who === 'me' ? ('mic' as const) : ('system' as const),
        speaker: who === 'me' || who === null ? undefined : who,
        pass,
        startMs,
        endMs: startMs + text.length * 70,
        text,
      };
    });
  const endsAfter = (startedAt: string, minutes: number) => new Date(Date.parse(startedAt) + minutes * MINUTE).toISOString();

  const weekly = localDateTime(-2, [10, 0]);
  const weeklyMeeting = engine.seedMeeting({
    title: 'Veckomöte produkt',
    language: 'sv',
    status: 'ready',
    transcript: 'fine',
    startedAt: weekly,
    endedAt: endsAfter(weekly, 48),
    notesMd: '- Region Skåne vill ha två prisalternativ\n- Releasen flyttas till 4 nov\n- Exporten måste undersökas',
    summary: 'Genomgång av offerten till Region Skåne, onboarding inför releasen och den långsamma exporten.',
    speakers: [
      { ordinal: 1, personId: people.anna },
      { ordinal: 2, personId: null },
    ],
    segments: lines('fine', [
      ['0:08', 'me', 'Hej allihop, då sätter vi igång. Vi har tre saker idag: offerten till Region Skåne, onboardingen inför releasen och den långsamma exporten.'],
      ['0:31', 1, 'Hej! Jag börjar gärna med Region Skåne, de har hört av sig igen.'],
      ['1:15', 'me', 'Ja, kör. Vad var det de ville ha?'],
      ['2:20', 1, 'De vill ha en reviderad offert innan månadsskiftet.'],
      ['4:05', 'me', 'Okej. Hur många användare räknar de med?'],
      ['6:40', 1, 'Ungefär tvåhundra till att börja med, och sedan växer det under året.'],
      ['8:10', 1, 'Region Skåne vill ha två alternativ.'],
      ['9:30', 'me', 'Då gör vi ett med fast pris och ett med pris per användare.'],
      ['12:04', 1, 'Jag skickar offerten senast fredag.'],
      ['13:50', 'me', 'Bra. Då går vi vidare till onboardingen.'],
      ['15:20', 2, 'Jag har gått igenom skärmbilderna i onboardingen och två av dem är fortfarande på engelska.'],
      ['17:05', 'me', 'Kan du lägga in de svenska texterna idag?'],
      ['18:10', 2, 'Ja, det fixar jag före lunch.'],
      ['19:30', 'me', 'Då flyttar vi releasen till den fjärde november så att onboardingen hinner bli klar.'],
      ['22:45', 1, 'Det låter rimligt. Jag meddelar kunderna när datumet är spikat.'],
      ['27:10', 'me', 'Sist ut är exporten. Det är flera som har klagat.'],
      ['29:00', 2, 'Exporten är fortfarande seg.'],
      ['31:25', 2, 'Jag har inte hunnit kolla loggarna.'],
      ['34:40', 'me', 'Okej, kan du titta på det imorgon? Det räcker med en första bild av var tiden går.'],
      ['36:15', 2, 'Visst, jag återkommer med resultatet på torsdag.'],
      ['44:30', 'me', 'Då tackar vi för idag och ses nästa vecka.'],
    ]),
  });

  // The analysis of the weekly meeting: summary, two decisions, an open question and five suggestions
  // (docs/superpowers/specs/2026-10-23-phase-2-mockups/inbox.html). Speaker 1 is named (Anna), speaker 2 is
  // not: their suggestions carry the speaker until "Who's who?" names them. Quotes are checked against the
  // transcript and the notes by the engine, so they stay verbatim.
  const weeklyId = weeklyMeeting.id;
  const tq = (text: string) => engine.transcriptQuote(weeklyId, text);
  // "senast fredag" / "på torsdag" resolved against the meeting date (the first such weekday on or after it).
  const weekdayAfterMeeting = (weekday: number) => {
    const meetingDay = new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate() - 2).getDay();
    return localDate(-2 + ((weekday - meetingDay + 7) % 7));
  };
  const suggest = (
    title: string,
    quote: ReturnType<typeof tq>,
    rest: { assignee?: string; speaker?: number; due?: string; board: BoardKey; description?: string },
  ) => ({
    title,
    descriptionMd: rest.description ?? null,
    assigneePersonId: rest.assignee ?? null,
    assigneeSpeakerId: rest.speaker === undefined ? null : engine.speakerOf(weeklyId, rest.speaker),
    dueAt: rest.due ?? null,
    boardId: boards[rest.board].id,
    quote,
  });
  engine.applyAnalysis(weeklyId, {
    summary: 'Genomgång av offerten till Region Skåne, onboarding inför releasen och den långsamma exporten.',
    items: [
      { kind: 'decision', text: 'Två prisalternativ i offerten', quote: tq('Då gör vi ett med fast pris och ett med pris per användare.') },
      { kind: 'decision', text: 'Releasen flyttas till 4 nov', quote: tq('Då flyttar vi releasen till den fjärde november') },
      { kind: 'question', text: 'Vem äger exporten?', quote: tq('Sist ut är exporten. Det är flera som har klagat.') },
    ],
    suggestions: [
      suggest('Skicka offerten till Region Skåne', tq('Jag skickar offerten senast fredag.'), {
        assignee: people.anna,
        due: weekdayAfterMeeting(5),
        board: 'launch',
      }),
      suggest('Lägg in de svenska texterna i onboardingen', tq('Ja, det fixar jag före lunch.'), { speaker: 2, board: 'launch' }),
      suggest('Meddela kunderna när releasedatumet är spikat', tq('Jag meddelar kunderna när datumet är spikat.'), {
        assignee: people.anna,
        board: 'launch',
      }),
      suggest('Ta fram en första bild av var tiden går i exporten', tq('Jag återkommer med resultatet på torsdag.'), {
        speaker: 2,
        due: weekdayAfterMeeting(4),
        board: 'rituals',
      }),
      suggest('Undersöka varför exporten är seg', engine.notesQuote(weeklyId, 'Exporten måste undersökas'), { board: 'rituals' }),
    ],
  });

  const quick = localDateTime(-5, [14, 0]);
  engine.seedMeeting({
    title: null,
    language: 'sv',
    status: 'ready',
    transcript: 'rough',
    startedAt: quick,
    endedAt: endsAfter(quick, 11),
    notesMd: '',
    speakers: [],
    segments: lines('live', [
      ['0:05', 'me', 'Vi tar det kort, jag vill bara stämma av läget på kampanjsidan.'],
      ['0:22', null, 'Bilderna är klara men texten saknas fortfarande.'],
      ['0:48', 'me', 'Kan du skriva den i morgon?'],
      ['1:02', null, 'Ja, det går bra.'],
      ['1:30', 'me', 'Perfekt, då bokar vi en genomgång på fredag.'],
    ]),
  });

  return engine.db;
}
