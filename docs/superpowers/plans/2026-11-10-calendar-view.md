# Calendar view Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every board gets a Calendar view (month and week) where tasks sit on their due
day, are dragged to another day (or to and from a "No date" column) to reschedule, and
are moved a day or a week with ⌥-arrows.

**Architecture:** Frontend only. `CalendarView.tsx` renders the board's existing
`BoardView.cards` by local due day. Date math lives in a new `features/dates.ts`, which
also takes the date picker's private helpers. The drag joins the one `KanbanDnd`
`DndContext` with `cal:` / `day:` / `cal-tray` ids, its own collision branch and a
`reschedule()` that holds a pending due per task until the saved board shows it. Saving
is the existing `clueless.tasks.update(id, { dueAt, dueHasTime })`. No migration,
command, DTO, binding or mock change.

**Tech Stack:** React 18, @dnd-kit/core 6 + @dnd-kit/sortable 10, Tailwind tokens,
react-i18next, `Intl.DateTimeFormat`, Playwright against the browser mock.

**Spec:** `docs/superpowers/specs/2026-11-10-calendar-view-design.md`

## Global Constraints

- Read `CLAUDE.md` (repo root) and the spec first. Product behavior comes from the spec.
  Where it is silent, ask; don't guess.
- i18n en + sv for every string. No literal strings in `src/features/**` (constants for
  symbols, as `KEY_ESC` does). Tokens only (no raw palette classes or hex). House controls
  only (`features/ui.tsx`, `features/Calendar.tsx`): no native select, date input or
  checkbox. Board color is not used on chips or cells.
- One `DndContext`: never nest a second one. Card, column and tab dragging must keep
  working.
- Dates are built from local Y/M/D parts. Never `new Date('YYYY-MM-DD')` and never
  `toISOString().slice(0, 10)` for a day. A timed due is written with `toISOString()`
  (UTC `Z`, ms), `dueHasTime: true`. A date-only due is `YYYY-MM-DD`, `dueHasTime: false`.
- Week starts Monday in both languages. Week numbers are ISO 8601. Locales via
  `dateLocale()` (`sv-SE` / `en-GB`).
- Motion: drop 200 ms with `SETTLE` (the existing `DragOverlay` animation), none under
  `prefers-reduced-motion: reduce` (the existing `prefersReducedMotion()`). The calendar
  adds no other motion. Pointer activation 4 px (the existing `PointerSensor`).
- `localStorage` key `clueless.ui.calendarRange`, values `month` | `week`, default
  `month`. Wrap storage access in try/catch like `rememberBoard`.
- No backend change. If a task seems to need one, stop and ask.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before `pnpm lint` / `pnpm build` (they write `frontend/.next`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`. If something listens, do not stop it: skip them, run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit`
  instead, and say so. `pnpm test:e2e` and `test:screens` reuse a running server and are
  safe.
- Never delete model files in the app data dir. `cargo fmt -p clueless-core` only (not
  needed here).
- Work on `main`. Commit messages in English, ending with exactly
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- Copy (key: en / sv). Remove `board.calendarLater`. Reuse `board.calendar`,
  `datePicker.today`, `board.overdue`, `task.undo`.

  | key | en | sv |
  |---|---|---|
  | `palette.calendar` | Switch to calendar | Byt till kalender |
  | `shortcuts.calendar` | Calendar | Kalender |
  | `shortcuts.calendarPeriod` | Previous or next month or week (calendar) | Föregående eller nästa månad eller vecka (kalender) |
  | `shortcuts.calendarMove` | Move the focused task a day or a week (calendar) | Flytta den markerade uppgiften en dag eller en vecka (kalender) |
  | `calendar.month` | Month | Månad |
  | `calendar.week` | Week | Vecka |
  | `calendar.range` | Range | Visning |
  | `calendar.previousMonth` | Previous month | Föregående månad |
  | `calendar.nextMonth` | Next month | Nästa månad |
  | `calendar.previousWeek` | Previous week | Föregående vecka |
  | `calendar.nextWeek` | Next week | Nästa vecka |
  | `calendar.weekNumber` | Week {{week}} | Vecka {{week}} |
  | `calendar.weekShort` | W{{week}} | v. {{week}} |
  | `calendar.more` | +{{count}} more | +{{count}} till |
  | `calendar.showAll` | Show all {{count}} tasks on {{date}} | Visa alla {{count}} uppgifter, {{date}} |
  | `calendar.noDate` | No date | Inget datum |
  | `calendar.noDateEmpty` | Every open task has a date. | Alla öppna uppgifter har ett datum. |
  | `calendar.completed` | Completed | Klar |
  | `calendar.movedTo` | Moved to {{date}} | Flyttad till {{date}} |
  | `calendar.dateRemoved` | Removed the date from “{{title}}” | Tog bort datumet från ”{{title}}” |

## Review Focus

1. A timed task moved across the end of daylight saving keeps its local time (16:00 stays
   16:00). Test in Task 3 (`Europe/Stockholm`, 24 Oct → 27 Oct 2026).
2. A task due just after local midnight sits on its local day, not the UTC day. Test in
   Task 1 (`2026-11-11T23:30:00.000Z` in Stockholm is Thursday 12 Nov, 00:30).
3. After a drop the chip never flicks back while the save is in flight, and a failed save
   puts it back with an error toast. Tests in Task 3 (mock latency 400 ms, and a throwing
   `task_update`).
4. Two quick ⌥→ presses move a task two days, not one, and focus stays on it. Test in
   Task 4.
5. Releasing a chip on the band, a tab or the toolbar, or pressing Esc, saves nothing.
   Board tabs still sort while the calendar is open. Tests in Task 3.

---

### Task 1: Date helpers, the view switch and the month view

**Files:**
- Create: `frontend/src/features/dates.ts`
- Modify: `frontend/src/features/Calendar.tsx` (import the moved helpers; no behavior change)
- Create: `frontend/src/features/boards/CalendarView.tsx`
- Modify: `frontend/src/features/boards/BoardPage.tsx` (mode `calendar`, the enabled button, V-C chord, N → Kanban from any non-Kanban view)
- Modify: `frontend/src/features/palette/CommandPalette.tsx` (`cmd:calendar`, `Calendar` icon, `/board?id=…&view=calendar`)
- Modify: `frontend/src/features/shortcuts/ShortcutSheet.tsx` (Boards: `[['V','C'], 'shortcuts.calendar']`, `[['PageUp','PageDown'], 'shortcuts.calendarPeriod']`)
- Modify: `frontend/src/i18n/locales/en.json`, `sv.json`
- Test: `frontend/tests/e2e/calendar.spec.ts` (new)

**Interfaces:**
- Produces (`features/dates.ts`, all local time):
  - moved from `Calendar.tsx`, same behavior: `parseDay(value: string | null | undefined): Date | null`
    (was `parse`), `toDay(d: Date): string` (was `toValue`, `YYYY-MM-DD`),
    `addDays(d: Date, n: number): Date`, `addMonths(d: Date, n: number): Date`,
    `startOfToday(): Date` (was `today`).
  - `weekStart(d: Date): Date`: the Monday of `d`'s week.
  - `isoWeek(d: Date): number`: the ISO 8601 week number.
  - `monthWeeks(anchor: Date): Date[][]`: Monday-first weeks covering `anchor`'s month,
    4–6 rows of 7.
  - `dueDay(dueAt: string | null, dueHasTime: boolean): string | null`: the local
    `YYYY-MM-DD` of a due value (date-only: the string itself; timed: the instant's local
    day).
  - `rescheduleDue(dueAt: string | null, dueHasTime: boolean, day: string): { dueAt: string; dueHasTime: boolean }`:
    date-only or no due → `{ dueAt: day, dueHasTime: false }`; timed → the same local
    hours and minutes on `day`, `toISOString()`, `dueHasTime: true`.
- Produces (`CalendarView.tsx`):
  `export function CalendarView(props: { view: BoardView; onOpen: (taskId: string) => void }): JSX.Element`.
  The `KanbanDnd` hooks are added in Task 3; this task renders static chips.
- Produces (DOM contract the later tasks and tests use): each shown day is a
  `<section aria-label={full date}>` with `data-day="YYYY-MM-DD"`. The tray is
  `<section aria-label={t('calendar.noDate')}>` with `data-day=""`. Each chip is a
  `<button data-cal-chip={taskId}>`.
- Consumes: `BoardView.cards` (`TaskSummary`), `dateLocale`, `IconButton`.

Rules (from the spec, §Switching, §Layout, §Chips):
- `BoardPage`: `mode` is `'kanban' | 'list' | 'calendar'` from `?view=`. `go(id, mode)`
  writes `&view=list` / `&view=calendar`. The calendar button is enabled with
  `aria-pressed`. The V chord accepts `c`. `useNewTaskRequest` switches to Kanban when
  `mode !== 'kanban'`.
- Toolbar: Today (`datePicker.today`), previous/next `IconButton`s (month or week
  labels), the title (month: `Intl { month: 'long', year: 'numeric' }`,
  `first-letter:uppercase`; week: `formatRange` of Monday–Sunday with
  `{ day: 'numeric', month: 'short', year: 'numeric' }` plus `calendar.weekNumber`), and a
  `role="group"` `aria-label={t('calendar.range')}` with Month/Week `aria-pressed` buttons.
  The range is read from and written to `clueless.ui.calendarRange`. The anchor starts at
  `startOfToday()`. PageUp/PageDown (window keydown, skipped when `isTypingTarget`) step
  the anchor by a month or a week.
- Month grid: weekday headers Monday first (`Intl` short, the 1 Jan 2024 trick from
  `Calendar.tsx`), a week-number column (`calendar.weekShort` with `isoWeek` of the row's
  Monday), rows from `monthWeeks(anchor)` filling the height. In-month days `bg-surface-1`,
  others `bg-canvas` with `text-fg-subtle` numbers. Today's number is in a
  `bg-brand text-brand-fg` pill and its section has `aria-current="date"`.
- Chips: cards grouped by `dueDay`. Order: open before completed; within each, date-only
  in `view.cards` order, then timed by time. 22 px, `bg-surface-2`, `rounded-input`,
  truncated title with `title={task.title}`. Timed chips start with the local `HH:MM`
  (`Intl { hour: '2-digit', minute: '2-digit' }`). Completed chips: `text-fg-subtle`,
  `title-strike`, sr-only `calendar.completed`. Open chips before today: a 3 px `bg-danger`
  start mark and sr-only `board.overdue`. Click or Enter calls `onOpen`.
- Tray: open cards with no due, in `view.cards` order, a count in the heading,
  `calendar.noDateEmpty` when empty. Width 220 px. The grid's min width is 7 × 88 px plus
  the week column, and the wrapper scrolls horizontally.
- In this task every cell shows all its chips (overflow comes in Task 2).

- [ ] **Step 1: Write the failing e2e tests** in `calendar.spec.ts`. In `beforeEach`:
  `page.clock.setFixedTime(new Date('2026-11-10T10:00:00'))` (a Tuesday), `goto('/?mock=reset')`,
  open Boards, and use the uncaught-error guard from `tabs.spec.ts`. Get day labels from
  the page:
  `dayLabel = (page, y, m, d) => page.evaluate(([y, m, d]) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'full' }).format(new Date(y, m - 1, d)), [y, m, d])`,
  and `day = (page, label) => page.getByRole('region', { name: label, exact: true })`.
  - `the calendar button opens the month view`: click "Calendar" → URL has
    `view=calendar`, the button is `aria-pressed="true"`, the title reads "November 2026",
    the first weekday header is "Mon", and the first row's week label is "W44" (Mon 26 Oct).
  - `tasks sit on their due day`: day 11 Nov contains a chip "16:00 Fix signup email that
    never arrives" (accessible name matches `/^16:00.*Fix signup email/`). Day 12 Nov
    contains "Finalize pricing page copy". Day 24 Nov contains "Plan the launch retro".
    Day 10 Nov has `aria-current="date"`.
  - `open tasks without a date are in the tray`: region "No date" lists "Set up a public
    status page", "Load test the API" and "Update the privacy policy" in that order, and
    no other region does.
  - `completed tasks show muted`: complete "Finalize pricing page copy" with the mock
    handler `task_set_completed`, reload → its chip is still on 12 Nov and its name
    contains "Completed".
  - `a task due after local midnight sits on its local day` (`test.use({ timezoneId: 'Europe/Stockholm' })`
    in a `describe`): create a task on Product launch with `task_create`
    (`dueAt: '2026-11-11T23:30:00.000Z'`, `dueHasTime: true`, first column of `board_view`),
    reload → its chip is in day 12 Nov and starts with "00:30" (Review Focus 2).
  - `navigation and range`: "Next month" → "December 2026". PageUp twice → "October 2026".
    "Today" → "November 2026". Click "Week" → the title contains "Week 46". Reload → still
    week (remembered). Switch board tab → still the calendar.
  - `v then c switches to the calendar`: press `v`, `c` → URL has `view=calendar`. Press
    `v`, `k` → Kanban.
  - `the palette switches to the calendar`: ⌘K, type "calendar", Enter → calendar shown.
  - `n from the calendar opens the composer in Kanban`: press `n` → URL has no `view=` and
    the composer input is focused.
- [ ] **Step 2: Run** `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e -- calendar.spec.ts`.
  Expected: FAIL (the Calendar button is disabled).
- [ ] **Step 3: Implement** `dates.ts` (move the helpers, `Calendar.tsx` imports them),
  `CalendarView`, the `BoardPage` / palette / sheet changes and the i18n keys above.
- [ ] **Step 4: Verify.** The calendar spec passes. Then the full `test:e2e` (the date picker
  tests in `controls.spec.ts` must stay green after the move), the lint/build or tsc step,
  `check:i18n`, `check:style`.
- [ ] **Step 5: Commit**: "Calendar: month view of a board's tasks by due date".

### Task 2: Week view and month overflow

**Files:**
- Modify: `frontend/src/features/boards/CalendarView.tsx`
- Test: `frontend/tests/e2e/calendar.spec.ts`

**Interfaces:**
- Consumes: Task 1's `CalendarView`, `monthWeeks`, `weekStart`, `isoWeek`, the
  `data-day` / `data-cal-chip` contract.
- Produces: `function fitCount(rowHeight: number): number` (module-local) =
  `Math.max(1, Math.floor((rowHeight - 24) / 24))`.

Rules:
- Week view: seven full-height day columns headed by `Intl { weekday: 'short' }` and the
  day number ("Mon 9"), the same `<section>` labels and `data-day` as the month. Each
  column lists all its chips and scrolls on its own (`overflow-y-auto`). The tray stays.
  Today is marked as in the month.
- Month overflow: one `ResizeObserver` on the grid gives the row height → `fitCount`. A day
  with more than `fit` chips shows the first `fit − 1` and a "+N more" button
  (`calendar.more`, `aria-label={t('calendar.showAll', { count: total, date: fullDate })}`).
  It switches the range to week, sets the anchor to that day, and focuses that day's first
  chip. Switching this way also writes the remembered range.

- [ ] **Step 1: Write the failing e2e tests:**
  - `the week view lists the week's days`: Week → seven day regions from Mon 9 to Sun
    15 Nov in order. Day 11 Nov holds the "16:00 Fix signup…" chip. "Next week" → the
    title contains "Week 47" and day 16 Nov holds "Översätt landningssidan till svenska".
  - `a full day shows more and opens the week`: create 8 tasks due `2026-11-18` on Product
    launch with `task_create`, reload, Month → day 18 Nov has a button matching
    `/^Show all 8 tasks on/`. Its visible chips plus the number in its text equal 8. Click
    it → the Week button is pressed, the title contains "Week 47", day 18 Nov holds all 8
    chips, and the focused element is a chip in day 18 Nov.
  - `the fit follows the window`: with the 8 tasks, `page.setViewportSize` to 900 px
    height → day 18 Nov shows fewer chips than at 1400 px height, and always a "Show all"
    button.
- [ ] **Step 2: Run** the calendar spec. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the week layout and the overflow.
- [ ] **Step 4: Verify.** Calendar spec, full `test:e2e`, lint/build or tsc, `check:style`.
- [ ] **Step 5: Commit**: "Calendar: week view and +N more in full days".

### Task 3: Drag a task to reschedule it

**Files:**
- Modify: `frontend/src/features/boards/KanbanDnd.tsx` (ids, collision branch, handlers, preview, pending dues, `reschedule`, overlay)
- Modify: `frontend/src/features/boards/CalendarView.tsx` (draggable chips, droppable days and tray, preview slot, pending dues)
- Modify: `frontend/src/features/boards/BoardPage.tsx` (pass `renderCalendarOverlay`)
- Modify: `frontend/src/i18n/locales/en.json`, `sv.json` (`calendar.dateRemoved`)
- Test: `frontend/tests/e2e/calendar.spec.ts`

**Interfaces:**
- Consumes: `dueDay`, `rescheduleDue` (Task 1), the `data-day` contract,
  `clueless.tasks.update(id: string, input: UpdateTaskInput)`, `useSettling`, `SETTLE`,
  `prefersReducedMotion`.
- Produces (in `KanbanDnd.tsx`):
  - `export const CAL_PREFIX = 'cal:'` (a chip's draggable id `cal:<taskId>`),
    `export const DAY_PREFIX = 'day:'` (a shown day `day:YYYY-MM-DD`),
    `export const CAL_TRAY_ID = 'cal-tray'`.
  - `export function useCalendarChip(taskId: string)`: `useDraggable({ id: CAL_PREFIX + taskId })`.
  - `export function useDayDrop(day: string | null)`: `useDroppable` for `DAY_PREFIX + day`, or
    `CAL_TRAY_ID` when `day` is null. Returns `{ setNodeRef, isOver }`.
  - `KanbanDnd` prop `renderCalendarOverlay: (card: TaskSummary) => ReactNode`.
  - Context additions:
    - `calendarActiveId: string | null`: the task whose chip is dragged.
    - `calendarOver: string | null | undefined`: the day under it (`YYYY-MM-DD`), `null`
      for the tray, `undefined` for nothing.
    - `pendingDue: Record<string, { dueAt: string | null; dueHasTime: boolean }>`.
    - `reschedule(taskId: string, day: string | null): boolean`: computes the target from
      the effective due (`pendingDue[taskId]` ?? the card's). Same day → `false`, nothing
      saved. Otherwise it sets `pendingDue[taskId]` at once, queues
      `clueless.tasks.update(taskId, …)` behind earlier calendar saves (one promise chain,
      as `tabSaves.queue`), and returns `true`. `day === null` saves `{ dueAt: null }` and
      shows the `calendar.dateRemoved` toast with a `task.undo` action that restores the
      previous `{ dueAt, dueHasTime }`. A failed save drops that task's pending entry (the
      error toast comes from `mutate`).
    - A pending entry is removed once `view.cards` shows that task with that due value (an
      effect on `view`).

Rules:
- Collision: when the active id starts with `CAL_PREFIX`, return `pointerWithin` over the
  `DAY_PREFIX` and `CAL_TRAY_ID` containers only (`[]` when none). `isCardTarget` and
  `keyboardCoordinates` exclude `CAL_PREFIX`, `DAY_PREFIX` and `CAL_TRAY_ID`. The tab and
  lane branches stay first and unchanged.
- `onDragStart` for a chip sets `calendarActiveId`. `onDragOver` sets `calendarOver`.
  `onDragEnd`: no target → reset. A target → `reschedule(taskId, day)` then reset.
  `onDragCancel` resets.
- Chips spread only `listeners.onPointerDown` (no `attributes`, no keyboard listener),
  composed with their own `onClick` / `onKeyDown`.
- `CalendarView` places a chip on `dueDay(pendingDue[id] ?? task)`. While dragging, the
  active chip renders as the dashed slot (`border-2 border-dashed border-line-strong`,
  22 px) in `calendarOver` when it is defined (a day or the tray), else in its own place.
  In the month view the slot always takes a visible place in a full day. A day or tray
  with `isOver` gets `bg-surface-3`.
- Overlay (`renderCalendarOverlay` in `BoardPage`): the chip at its own width with
  `shadow-lift`, inside the board's `data-color`, `cursor-grabbing`. The drop animation is
  the existing one.

- [ ] **Step 1: Write the failing e2e tests.** Add a `dragChip(page, chip, target)` helper
  like `dragTab` (down, 8 px, 12 steps to the target's centre, 150 ms hover, up, 250 ms).
  Count `task_update` calls by wrapping `window.__cluelessMock.handlers.task_update` as
  `countReorders` does.
  - `dragging a chip to another day reschedules it`: drag "Finalize pricing page copy"
    (12 Nov) onto 19 Nov → the chip is in 19 Nov. `task_get` gives
    `{ dueAt: '2026-11-19', dueHasTime: false }`. After reload it is still there. The Kanban
    card's due chip reads "Thu 19 Nov".
  - `a timed task keeps its time across daylight saving` (`describe` with
    `timezoneId: 'Europe/Stockholm'`, clock `2026-10-23T10:00:00`): drag "Fix signup email
    that never arrives" (Sat 24 Oct, 16:00) onto Tue 27 Oct → `task_get` dueAt is
    `'2026-10-27T15:00:00.000Z'`, `dueHasTime` true, and the chip reads "16:00…"
    (Review Focus 1).
  - `a chip from the tray gets a date`: drag "Load test the API" from "No date" onto 13 Nov
    → it is in 13 Nov and gone from the tray. dueAt `'2026-11-13'`.
  - `dropping on the tray removes the date, undo restores it`: drag "16:00 Fix signup…"
    onto "No date" → it is in the tray and the toast reads "Removed the date from “Fix
    signup email that never arrives”". Click Undo → back on 11 Nov with "16:00", and
    `task_get` gives the original dueAt and `dueHasTime: true`.
  - `same day, outside, and escape save nothing`: drag a chip within its own day, drag one
    onto the band's board name, and drag one over 20 Nov then press Escape before release
    → the `task_update` counter is 0 and the chips are where they started (Review Focus 5).
  - `the dropped day holds while saving`: `__cluelessMockLatency = 400`, drop "Finalize
    pricing page copy" on 19 Nov → within 100 ms it is in 19 Nov, and after 600 ms it is
    still there (Review Focus 3).
  - `a failed save puts the chip back`: make `task_update` throw a command error once, drop
    on 19 Nov → an error toast shows and the chip is back on 12 Nov (Review Focus 3).
  - `a click still opens the task`: click a chip (no move) → the drawer "Task details" opens
    with that title.
  - `tabs still sort in the calendar`: in the calendar, drag the "Team rituals" tab before
    "Home" (as `tabs.spec.ts` does) → the tab order changes and the calendar is still shown
    (Review Focus 5).
- [ ] **Step 2: Run** the calendar spec. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the interfaces and rules above.
- [ ] **Step 4: Verify.** Calendar spec, then the full `test:e2e` (`smoke.spec.ts` card drags
  and `tabs.spec.ts` must stay green), lint/build or tsc, `check:i18n`, `check:style`.
- [ ] **Step 5: Commit**: "Calendar: drag a task to another day, or to and from No date".

### Task 4: Keyboard moves, focus keys and docs

**Files:**
- Modify: `frontend/src/features/boards/CalendarView.tsx` (focus arrows, ⌥-arrows, status region, follow the period)
- Modify: `frontend/src/features/shortcuts/ShortcutSheet.tsx` (Cards: `[['⌥','←','→','↑','↓'], 'shortcuts.calendarMove']`)
- Modify: `frontend/src/i18n/locales/en.json`, `sv.json` (`calendar.movedTo`)
- Modify: `frontend/tests/screens/screens.spec.ts` (screens `03b-board-calendar` month and `03c-board-calendar-week`)
- Modify: `docs/SPEC.md` (§2 Views), `docs/ROADMAP.md` (tick), `docs/HANDOVER.md` (manual check (n))
- Test: `frontend/tests/e2e/calendar.spec.ts`

**Interfaces:**
- Consumes: `reschedule`, `pendingDue` (Task 3), `dueDay`, `addDays`, the `data-day` /
  `data-cal-chip` contract.
- Produces: nothing new for other tasks.

Rules:
- One `onKeyDown` on the calendar wrapper (the Kanban pattern). The target's
  `data-cal-chip` gives the task. Days are the `[data-day]` sections in DOM order, the
  tray last. ↑/↓: the previous or next chip in the same day. ←/→: the nearest day in that
  direction that has chips, at the same index or its last chip. Ignore when a chip drag
  is active or `metaKey`/`ctrlKey` is held.
- ⌥←/⌥→ (±1 day), ⌥↑/⌥↓ (±7 days) on a grid chip: `preventDefault`, target =
  `addDays(parseDay(dueDay(effective due)), n)`, `reschedule(taskId, toDay(target))`. If
  the target is outside the shown period, move the anchor to it. Refocus
  `[data-cal-chip="<id>"]` after the render. Announce `calendar.movedTo` with the full
  date in a visually hidden `role="status"`. On a tray chip ⌥-arrows do nothing.
- Chips carry `aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"`.
- SPEC §2 Views: replace "**Per board:** Kanban and list/table (phase 1), calendar
  (phase 3)." with "**Per board:** Kanban, list/table and calendar." and add after the
  list-settings bullet:
  "- **Calendar** (decided 2026-11-10, see `docs/superpowers/specs/2026-11-10-calendar-view-design.md`):
  a month or a week of the board's tasks by due date (local time, Monday first, ISO week
  numbers; the month/week choice is remembered). Every card on the board shows, the list's
  filters do not apply; completed tasks show muted and open tasks without a date are
  listed under "No date". Dragging a task to another day sets its due date (a task with a
  time keeps its time of day), dragging it onto "No date" clears it (with Undo), and
  ⌥←/⌥→ and ⌥↑/⌥↓ move a focused task a day or a week. A full month day shows "+N more",
  which opens that week."
- ROADMAP: tick "Calendar view (month and week, drag to reschedule)".
- HANDOVER, under "Manual checks", item (n): "**(n) Calendar view** (design:
  `docs/superpowers/specs/2026-11-10-calendar-view-design.md`; browser mock and Tauri
  app): open a board's Calendar (or V then C). Tasks sit on their days, today is marked,
  and the week starts Monday with week numbers. Drag a task to another day and one from
  "No date" onto a day. Drop one on "No date" and Undo. Move a timed task and check its
  time is kept. Focus a chip and press ⌥→ twice: it moves two days and keeps focus. Switch
  to Week, reload (still Week), and fill a day until "+N more" appears. With reduced
  motion on, the drop doesn't animate."

- [ ] **Step 1: Write the failing e2e tests:**
  - `alt+arrow moves the focused chip`: focus "Finalize pricing page copy" (12 Nov), press
    `Alt+ArrowRight` → the chip is in 13 Nov, it is the focused element, the status reads
    "Moved to " + the label of 13 Nov, and `task_get` dueAt is `'2026-11-13'`.
  - `two quick alt+arrows add up`: `__cluelessMockLatency = 400`, focus it, press
    `Alt+ArrowRight` twice without waiting → after the saves, dueAt is `'2026-11-14'` and
    the chip is focused in 14 Nov (Review Focus 4).
  - `alt+down moves a week and the calendar follows`: in Week view (week 46), focus
    "Finalize pricing page copy", press `Alt+ArrowDown` → the title contains "Week 47" and
    the chip is focused in 19 Nov.
  - `a timed chip keeps its time on alt+arrow`: focus "16:00 Fix signup…", `Alt+ArrowLeft`
    → in 10 Nov, still "16:00".
  - `arrows move focus between chips`: focus the 11 Nov chip, `ArrowRight` → the 12 Nov
    chip is focused. `ArrowLeft` → back. No `task_update` call.
  - `alt+arrow on a tray chip does nothing`: focus "Load test the API", `Alt+ArrowRight` →
    still in the tray and the `task_update` counter is 0.
- [ ] **Step 2: Run** the calendar spec. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the keys, the status region, the sheet row and the i18n key.
  Add the two screens (clock frozen as the file does; Calendar, then Week). Update SPEC,
  ROADMAP and HANDOVER with the text above.
- [ ] **Step 4: Verify.** The full `test:e2e`, `test:screens` (the new screens are written;
  compare them by eye with `02-board-kanban`), lint/build or tsc, `check:i18n`,
  `check:style`.
- [ ] **Step 5: Commit**: "Calendar: Alt+arrows move a task a day or a week; docs".
