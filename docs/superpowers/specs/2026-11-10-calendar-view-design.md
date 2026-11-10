# Calendar view per board (2026-11-10)

## Why

SPEC §Views promises three views per board: Kanban and list (phase 1) and a calendar
(phase 3). The board band already has a disabled "Calendar" button ("Calendar comes
later"). Due dates are set in the drawer, the list, the inbox and quick add, but nothing
shows a board's tasks laid out over time, and moving a deadline takes a date picker per
task.

## What the maintainer asked for

Only the ROADMAP line: "Calendar view (month and week, drag to reschedule)". They skipped
the questions and asked for a design and a plan, so every product decision below that
the roadmap line doesn't settle is listed under "Calls made by Claude".

## What exists today (read before building)

- **Due dates already carry an optional time.** `tasks.due_at` + `tasks.due_has_time`:
  `YYYY-MM-DD` when `dueHasTime` is false, an RFC 3339 instant (the UI writes
  `toISOString()`, UTC `Z`) when true (`repo/tasks.rs::validate_due`). The seed has timed
  tasks ("Fix signup email that never arrives", tomorrow 16:00). No UI edits the time yet:
  the list/drawer date cell saves `dueHasTime: false` and reads `value.slice(0, 10)`
  (the UTC day). That is project 2's territory. The calendar must still show and keep
  existing times.
- `clueless.tasks.update(id, { dueAt, dueHasTime })` sets or clears the due date
  (`dueAt: null` clears it and forces `dueHasTime` false) and logs `updated` with
  `dueAt`/`dueHasTime` changes. **No backend change is needed.**
- `boards.view(id)` returns every non-trashed card on the board, completed ones included,
  in column-then-card order. The calendar renders from it, like the list.
- The view switch: `BoardPage` reads `?view=list`, the band's `View` group has Kanban,
  List and a disabled Calendar button, the V-then-K / V-then-L chord, palette commands
  `cmd:kanban` / `cmd:list`, the shortcut sheet rows.
- One `DndContext` (`KanbanDnd`) wraps the tab row and the workspace in every view: tabs
  are sorted in it, and cards are dropped on tabs through it. The calendar's drag joins
  it with its own id prefixes, like the tabs did.
- The house date picker `features/Calendar.tsx` is Monday first and builds dates from
  local Y/M/D parts. Its helpers (`parse`, `toValue`, `addDays`, `addMonths`, `today`)
  are private today.

## Goals

- A **Calendar** view on every board, next to Kanban and List, in **month** and **week**
  ranges.
- **Drag a task to another day to reschedule it.** A task with a time keeps its time of
  day. Drag a task without a date from the side list onto a day to give it one. Drag a
  task onto that list to remove its date.
- A **keyboard alternative** for every drag.
- Correct days in local time, Monday first, today visible, week numbers.

## Non-goals

- A calendar on All tasks or My day. Only per board for now.
- An hour grid, or setting or changing a time of day from the calendar. Project 2 may add
  time editing; see "Project 2" below.
- Creating a task on a day from the calendar. N (and "New task") switches to Kanban and
  opens the composer, as from the list view.
- Applying the list view's filters, sort or grouping. The calendar shows every card on
  the board.
- Showing date-type properties (only the built-in due date).
- Completing, multi-selecting (⌘-click) or deleting tasks from the calendar. The drawer
  does all of these.
- Dropping a calendar chip on another board's tab (card-to-tab drops stay Kanban-only,
  as in the list view). Sorting tabs keeps working.
- Fixing the list/drawer date cell that drops a time (left to project 2, see below).

## Anti-goals

- A task that lands on the wrong day because of UTC (a task due 00:30 local time must sit
  on that local day).
- A time that shifts when a task is moved across a daylight-saving change.
- A chip that flicks back to its old day between the drop and the saved board arriving,
  or two quick keyboard moves that end up as one.
- Native date or select controls (house controls only).
- Board color on chips or day cells. SPEC limits board color to tabs, the band, card
  index tabs, the drag shadow, toasts and option chips.

## The design

### Switching to it

- The band's Calendar button is enabled and works like Kanban/List (`aria-pressed`). The
  URL is `/board?id=…&view=calendar`. Switching boards keeps the view, as it does today.
- **V then C** switches to the calendar (same 1 s chord as V-K / V-L). The palette gets
  "Switch to calendar". The shortcut sheet gets the row.
- **Month or week** is chosen in the calendar's toolbar and remembered for every board in
  `localStorage` `clueless.ui.calendarRange` (`month` | `week`, default `month`). This is a
  UI convenience like `clueless.ui.lastBoard`, not domain data. Opening the calendar
  always shows the period that contains today.

### Layout

```
┌ toolbar: [Today] ‹ ›  November 2026 · (Week 46 in week view)   [Month|Week] ┐
├──────────────────────────────────────────────────────────┬─────────────────┤
│    Mon   Tue   Wed   Thu   Fri   Sat   Sun                │ No date   3     │
│ 45 [27]  [28]  ...                                        │ ▢ Set up a …    │
│ 46  9   (10)   11 ▢Fix…  12 ▢Fin… ...                     │ ▢ Load test …   │
│ ...                                                       │ ▢ Update the …  │
└──────────────────────────────────────────────────────────┴─────────────────┘
```

- **Toolbar** (inside the workspace, above the grid): "Today" (reuses
  `datePicker.today`), previous and next icon buttons (labels "Previous month" / "Next
  month" or "Previous week" / "Next week"), the title, and a Month/Week toggle of two
  `aria-pressed` buttons in neutral tokens. The month title is `Intl` `{ month: 'long',
  year: 'numeric' }` with the first letter upper-cased (as the date picker does). The
  week title is the range (`formatRange`, e.g. "9–15 Nov 2026") and "Week 46" /
  "Vecka 46".
- **Week start is Monday in both languages**, matching the house date picker and the
  locales the app formats in (`sv-SE`, `en-GB`). Weekday headers use `Intl` short names.
- **Week numbers**: ISO 8601 week numbers in a narrow column left of each month row
  ("W46" / "v. 46") and in the week view's title. Swedish users plan by week numbers.
- **Today**: the day number sits in a `bg-brand text-brand-fg` pill and the day carries
  `aria-current="date"`. There is no "selected day" in the big calendar, so brand is
  unambiguous.
- **Month view**: as many weeks as the month spans (4–6 rows), filling the workspace
  height. Days of the previous and next month fill the first and last rows. They are muted
  (`bg-canvas`, number `text-fg-subtle`; in-month days are `bg-surface-1`) but show their
  tasks and accept drops. Each day is a `<section>` labelled with its full date
  (`dateStyle: 'full'`) and holds a list of chips.
- **Week view**: seven day columns of full height, headed "Mon 9" etc. Each lists
  **all** its chips and scrolls on its own if needed.
- **No date** (the tray): a 220 px column right of the grid, in both ranges. It is headed
  "No date" with a count and lists the board's **open** tasks without a due date in board
  order (column, then card position). It scrolls on its own. When it is empty it says
  "Every open task has a date." The grid has a minimum width of 7 × 88 px plus the
  week-number column. Below that the workspace scrolls horizontally, as Kanban does.

### Chips

- A chip is one line, 22 px high, neutral: `bg-surface-2`, `rounded-input`, truncated
  title, a native `title` tooltip with the full title. A timed task's chip starts with
  its local time (`Intl` `{ hour: '2-digit', minute: '2-digit' }`, e.g. "16:00").
- **Order within a day**: open before completed. Within each group, date-only tasks come
  first in board order, then timed tasks by time.
- **Completed** tasks show on their day, muted (`text-fg-subtle`, the `title-strike`
  line, no draw animation), with an sr-only "Completed". They can be dragged like any
  chip. Completed tasks without a date are not shown (not in the tray).
- **Overdue**: an open task on a day before today gets a 3 px `bg-danger` mark at the
  chip's start and an sr-only "Overdue" (the `board.overdue` text). No overdue mark on
  completed chips.
- A chip is a `<button>`. Click or Enter opens the drawer (the existing `TaskPanel`). The
  pointer drag starts after 4 px, so a click stays a click.
- Board color is not used on chips or cells.

### Overflow in the month view

- A month cell shows as many chips as fit its height. One `ResizeObserver` on the grid
  gives the row height, and every row has the same height, so one number applies to all
  cells: `fit = max(1, floor((rowHeight − 24) / 24))` (24 px day header, 22 px chip +
  2 px gap). When a day has more tasks than `fit`, it shows `fit − 1` chips and a
  "+N more" line ("+3 more" / "+3 till"). The line is a button labelled "Show all N tasks
  on <date>" that switches to the **week view of that week**, where the day lists
  everything, and focuses that day's first chip. There is no popover.
- While a chip is dragged over a full day, its drop slot takes one of the visible places,
  so the landing place is always visible, and the day is highlighted (below).

### Drag to reschedule (pointer)

- Chips in the grid and in the tray are draggable with the pointer. The `KeyboardSensor`
  is not attached to chips: Space does nothing on them, and the keyboard path is below.
- **While dragging**, the chip is drawn in the shared `DragOverlay`: the same chip at its
  own width with the board-colored `shadow-lift` (the drag shadow is one of the allowed
  board-color places) and `cursor-grabbing`. The day under the pointer (or the tray) is
  highlighted with `bg-surface-3`. The chip's own place becomes a dashed slot
  (`border-2 border-dashed border-line-strong`, the Kanban drop-slot look). The slot moves
  to where the chip will sort in the hovered day. When the pointer is over nothing, the
  slot is back in the chip's own day.
- **Drop on a day** → the task's due date becomes that day:
  - date-only task, or a task from the tray: `{ dueAt: 'YYYY-MM-DD', dueHasTime: false }`.
  - timed task: same local time of day on the new local day, written as `toISOString()`
    with `dueHasTime: true`. Built from local parts (`new Date(y, m, d, h, min)`), so a
    move across a DST change keeps 16:00 at 16:00.
  - Dropped on its own day: nothing is saved.
- **Drop on "No date"** → `{ dueAt: null }`. A toast "Removed the date from “<title>”"
  with Undo (`task.undo`) restores the exact previous `dueAt` and `dueHasTime`, as the
  trash's Undo does. Undo matters because a timed task dragged back from the tray comes
  back date-only.
- **Drop anywhere else, or Esc** → cancelled, nothing saved, the chip stays put.
- After a drop the chip stays in its new day until the saved board arrives, and longer if
  more saves for it are queued. If a save fails, the error toast shows (as everywhere) and
  the chip returns to its saved day.
- Only shown days are drop targets, so a drop never lands outside the shown period.
- A task on several boards has one due date (SPEC: due date is global), so rescheduling
  it here moves it on every board.
- **Motion**: the drop settles with the existing `DragOverlay` animation (200 ms
  `SETTLE`). The slot moves without transition. Under `prefers-reduced-motion: reduce`
  there is no drop animation (the existing `prefersReducedMotion()`). The calendar adds no
  other motion.

### Keyboard

- Chips are in the tab order. **↑/↓** move focus within a day. **←/→** move to the
  nearest chip in the previous or next day that has chips, in reading order (the Kanban
  column rule with days as columns). Tray chips form one more "day" after the last grid
  day.
- **⌥←/⌥→** move the focused grid chip one day earlier or later. **⌥↑/⌥↓** move it one
  week. The move is saved like a drop, keeps a timed task's time, and the focus stays on
  the moved chip. A visually hidden `role="status"` announces "Moved to Tuesday,
  12 November 2026" (`dateStyle: 'full'`). If the new day is outside the shown period,
  the calendar moves to the period that contains it. Repeated presses add up even before
  the first save lands (each move starts from the last requested date). Chips carry
  `aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown"`.
- A tray chip has no date to shift: Enter opens the drawer, where the date is set with
  the house date picker. ⌥-arrows do nothing on it.
- **PageUp/PageDown** go to the previous or next month (or week) when focus is not in a
  typing target or popover (`isTypingTarget`, which already covers `[data-date-picker]`).
- The shortcut sheet gets: "V C — Calendar", "⌥ ← → ↑ ↓ — Move the focused task a day
  or a week (calendar)", "PageUp PageDown — Previous or next month or week (calendar)".

### Architecture

- **No backend change**: no migration, command, DTO, binding or mock change. Rescheduling
  is `clueless.tasks.update`. Activity is already logged by it.
- `frontend/src/features/dates.ts` (new): the date helpers moved out of
  `features/Calendar.tsx` (which imports them back unchanged), plus `isoWeek`,
  `weekStart`, `monthWeeks`, and the two due helpers that are the **only** place the
  calendar reads or writes a due value: `dueDay` (the local `YYYY-MM-DD` of a due value)
  and `rescheduleDue` (the new `{ dueAt, dueHasTime }` for a day).
- `frontend/src/features/boards/CalendarView.tsx` (new): toolbar, month/week grid, tray,
  chips, focus keys.
- `KanbanDnd` gets the calendar's drag pieces: a `cal:` draggable prefix per chip, `day:`
  droppables per shown day and a `cal-tray` droppable. They get their own collision
  branch (a dragged chip only meets days and the tray, by `pointerWithin`; nothing under
  the pointer means no target), the preview of where the chip lands, and a
  `reschedule(taskId, day | null)` that keeps a pending due value per task until the
  saved board shows it. Saves run one after another, as the tab saves do. Card, column
  and tab dragging ignore the new ids.

### Project 2 (reminders, recurrence) and later projects

- The due time already exists, so the calendar shows and preserves it from day one. If
  project 2 adds a time editor, the calendar needs nothing. If it changes how the due
  value is stored, it updates `dueDay` / `rescheduleDue` in `features/dates.ts` and the
  calendar follows.
- An hour grid in the week view would be an addition (a second layout for timed chips),
  not a rewrite.
- A recurring task (project 2) shows once, on its current due date. Future occurrences
  are not drawn.
- Project 4 (export): the calendar adds **no tables or fields**. The month/week choice is
  a `localStorage` UI preference and is not exported.
- Project 6 (light mode): the calendar uses only semantic tokens.

### Docs

- SPEC §2 Views: "**Per board:** Kanban, list/table and calendar." plus a Calendar bullet
  (the plan has the text).
- ROADMAP: tick "Calendar view (month and week, drag to reschedule)".
- HANDOVER: a manual check (n) (the plan has the text).

## Constraints

- CLAUDE.md: i18n en + sv for every string, no literal strings in `src/features/**`,
  tokens only, house controls only, one `DndContext`.
- Do not regress Kanban, list, tab-reorder or card-to-tab drag tests.
- Dates from local parts only. Never `new Date('YYYY-MM-DD')` (UTC midnight) or
  `toISOString().slice(0, 10)` for a day.

## Left to the builder

- The exact chip, cell and toolbar classes within the tokens named above.
- Whether the calendar drag pieces live in `KanbanDnd.tsx` or a sibling module, as long as
  one `DndContext` stays.
- How `fit` is measured, as long as all cells use one number and it follows window
  resizes.

## Calls made by Claude (not the maintainer)

- Week view is seven day columns listing tasks, with times as labels. No hour grid.
- Monday first in both languages, with ISO week numbers in the month rows and week title.
- Today is marked with a brand-colored pill on the day number.
- Completed tasks show muted on their day and can be dragged. Completed tasks without a
  date are not shown.
- Open tasks without a date are listed in a "No date" side column you can drag from and
  onto. Dropping onto it clears the date, with Undo.
- Month overflow: "+N more" switches to that week's week view instead of opening a
  popover.
- Moving a timed task keeps its local time of day.
- Keyboard: ⌥←/⌥→ a day, ⌥↑/⌥↓ a week (the ⌥-arrow move convention of the board tabs),
  PageUp/PageDown change period, V then C opens the calendar. No keyboard drag (Space) on
  chips.
- The month/week choice is one global `localStorage` preference. The shown period always
  starts at today.
- The calendar ignores the list's filters and shows every card on the board.
- No calendar on All tasks, no task creation on a day, no drops onto board tabs from the
  calendar.
- Recurring tasks (project 2) show only their current due date.
- The list/drawer date cell's dropped time and UTC-day read are not fixed here (project 2
  edits due times).

## Questions for the maintainer

1. **Completed tasks in the calendar:** show them muted (struck through) on their day, or
   hide them? *Recommended and assumed: show them muted. Hiding them loses the "what got
   done this week" overview.*
2. **Tasks without a date:** a "No date" column beside the calendar that you drag from to
   schedule, and drop onto to remove a date (with Undo)? *Recommended and assumed: yes.*
3. **Week view:** seven day columns that list the day's tasks (times shown as labels), or
   an hour-by-hour grid like a calendar app? *Recommended and assumed: day columns. Few
   tasks have a time today, and an hour grid can be added if reminders make times common.*
4. **Week numbers:** show ISO week numbers ("v. 46") in the month view and the week title?
   *Recommended and assumed: yes.*
5. **Adding a task on a day** straight from the calendar (for example double-click a day):
   now or later? *Recommended and assumed: later. N switches to Kanban as it does from the
   list.*
