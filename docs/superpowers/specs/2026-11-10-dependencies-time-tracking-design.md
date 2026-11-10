# Dependencies and time tracking (2026-11-10)

Phase 3, project 3 of 6 (after the calendar view and reminders/recurrence, before
export). Two small features that share the task drawer: tasks that wait for other tasks,
and time spent on a task.

## Why

A task often can't start before another is done ("deploy the fix" waits for "find the
root cause"), and today the only way to say so is a free-text note or a home-made
"Blocked" checkbox that nobody updates. Separately, the maintainer wants to see how much
time went into a task without a second app.

## What the maintainer asked for

Only the roadmap line: "Reminders, recurrence, dependencies, time tracking" (SPEC
"Phase 3 extras": "dependencies (blocked by / blocks) and time tracking"). This project
owns dependencies and time tracking; reminders and recurrence are project 2. The
maintainer skipped the design questions and asked for plans, so every product decision
below is Claude's (listed under "Calls made by Claude"); the few that change what gets
built are under "Questions for the maintainer".

## Goals

- Say that a task is blocked by other tasks (on any board) and see it at a glance on
  cards and in the list.
- A blocked task stops being blocked the moment its last open blocker is completed, with
  nothing to update by hand.
- Start and stop a timer on a task from its drawer, see the running timer from every
  page, and add, edit or delete time by hand.

## Non-goals

- Automatic moves or notifications when a task gets unblocked.
- Dependency graphs, Gantt charts, lead/lag times, dependency types other than
  "blocked by".
- Timesheets, reports or time totals across tasks, a list column for tracked time,
  billing, rounding rules.
- A built-in estimate field: the property library already has number properties (the
  seed's "Estimate" in hours); no "spent vs estimate" view.
- The running timer in the tray menu, a keyboard shortcut or palette command for the
  timer, an idle detector.
- Filtering All tasks by blocked (only the board list view gets the field).

## Anti-goals

- A task that looks blocked by something the user can't see: a trashed blocker never
  blocks, and a completed task never shows as blocked.
- Two timers running at once.
- A dependency cycle (A waits for B waits for A): it can never be saved.
- Time silently lost: a running timer is a stored start time, so quitting, a crash or a
  reload never loses it.

## The design

### Dependencies

**Rules**
- A link says "*blocker* blocks *blocked*" (read from the other side: *blocked* is
  blocked by *blocker*). Both are tasks; they may be on different boards or on none
  (tasks are global, SPEC §2 "One task, many boards").
- A task is **blocked** when it is not completed and at least one of its blockers is
  neither completed nor in the trash.
- A task can't block itself (`dependency_self`), and a link that would close a cycle
  through any number of tasks is refused (`dependency_cycle`). The cycle check follows
  every stored link, trashed tasks' included, so a restore can never bring a cycle back.
- Adding an existing link or removing a missing one changes nothing and writes no
  activity. An unknown task is `not_found`.
- **Completing a blocked task is allowed** and asks nothing (no prompt anywhere else in
  the app asks either; blockers go stale). Once completed it is not shown as blocked.
- **Trash:** links stay while a task is in the trash but are hidden: the trashed task is
  not listed as a blocker or as blocked, and does not block. Restoring brings the links
  back. Deleting for good removes the task's links (foreign-key cascade).
- **Recurrence (project 2):** links belong to the task row. If project 2 creates a new
  task for the next occurrence, the new task starts without links; if it reopens the same
  task, its links stay. This project adds nothing to recurrence.

**UI**
- **Drawer:** a "Dependencies" section after the checklist with two short lists,
  "Blocked by" and "Blocks". Each row: a small completion dot (done/open), the title (a
  button that opens that task in the drawer) and a remove button. Under each list an
  "Add" button opens the house `Picker` over the other tasks that are not completed and
  not in the trash, excluding the task itself and tasks already in that list, each with
  the board marks the ⌘K palette shows. A refused link shows the translated error toast
  (the existing `useMutate` path).
- **Card:** a blocked card shows a "Blocked" chip (lock icon) in its meta row. It is a
  state, not a card field: it can't be hidden and has no empty place. Completed cards
  never show it.
- **List view:** a built-in field `blocked` (column "Blocked", a lock icon when blocked,
  read-only since it is derived). It can be sorted, filtered (`is` checked / not checked)
  and grouped by, like `completed`; group labels reuse "Checked" / "Not checked".
- **Activity:** each add or remove writes one row on the blocked task (entity
  `dependency`, payload the two ids only, no titles, so deleting a task for good leaves
  no title behind on the other task).

### Time tracking

**Rules**
- A **time entry** belongs to a task and has a start and an end; an entry without an end
  is the **running timer**. Durations are end minus start.
- **One timer at a time, app-wide.** Starting a timer on a task stops the running one
  (on any task) at the same moment, in the same transaction; a unique index makes a
  second running entry impossible. Starting the task that is already running changes
  nothing. Stopping with nothing running changes nothing.
- The timer keeps running across quit, crash and restart: it is a stored start time and
  the time the app was closed counts. The top bar shows it again at the next start.
- **Trashing** a task stops its running timer; **completing** a task stops its running
  timer (by checkbox or by moving the card into a "marks complete" column). Re-opening or
  restoring does not restart it. A timer can't be started on a task in the trash
  (`task_in_trash`).
- **Manual entries:** "Add time" takes a date (house calendar, default today) and a
  duration typed as `h:mm` or whole minutes (`1:30`, `90`), more than 0 and at most 24 h.
  The entry starts at 12:00 local time on that date (noon keeps it on that date in any
  time zone change) and ends after the duration. Editing an entry changes its date (the
  time of day is kept) and duration the same way. A running entry can't be edited
  (`timer_running`), only stopped or deleted.
- Rust validates every start and end: RFC 3339 (`invalid_time`), stored as UTC with ms
  and `Z`; an added or edited entry must end after it starts (`invalid_time_range`); a
  stopped timer may end in the same millisecond it started.
- Deleting an entry never asks and offers Undo (the entry is added again with the same
  start and end). Deleting a task for good deletes its entries (cascade); its history
  goes with it as it already does.
- Recurrence (project 2): entries stay with the task row they were logged on.

**UI**
- **Drawer:** a "Time" section after Dependencies. The heading row has the total (all
  finished entries plus the running one, live) and a Start / Stop button (hidden on a
  trashed task). Below it the entries, newest first: date, duration as `h:mm` (the
  running one "Running" with a live `h:mm:ss`), an edit button (finished entries) that
  opens the same popover as "Add time", and a delete button. "Add time" opens a popover
  with the date and the duration field; Save is disabled while the duration doesn't
  parse, with a hint.
- **Top bar:** while a timer runs, a pill left of today's date on every page: a timer
  icon, the task title (truncated; a button that opens the task via `/?task=<id>`, the
  All tasks drawer), the live `h:mm:ss`, and a stop button. Nothing shows when no timer
  runs.
- **Activity:** `timer_started`, `timer_stopped`, `added`, `updated`, `deleted` (entity
  `time_entry`) on the entry's task.

### Data model

Two migrations (each with its own feature task), named after every migration present at
build time.

```sql
CREATE TABLE task_dependencies (
    blocker_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    blocked_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id),
    CHECK (blocker_id <> blocked_id)
);
CREATE INDEX task_dependencies_blocked ON task_dependencies (blocked_id);

CREATE TABLE time_entries (
    id         TEXT PRIMARY KEY,
    task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    started_at TEXT NOT NULL,
    ended_at   TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX time_entries_task ON time_entries (task_id, started_at);
-- At most one running timer in the whole app.
CREATE UNIQUE INDEX time_entries_one_running ON time_entries ((ended_at IS NULL)) WHERE ended_at IS NULL;
```

DTOs (ts-rs):
- `TaskSummary.blocked: bool` (cards and list).
- `TaskDetail.blocked_by: Vec<Task>`, `TaskDetail.blocks: Vec<Task>` (trashed tasks left
  out, in the order the links were made), `TaskDetail.time_entries: Vec<TimeEntry>`
  (newest start first).
- `TimeEntry { id, task_id, started_at, ended_at: Option<String>, created_at, updated_at }`.
- `RunningTimer { entry: TimeEntry, title: String }`.

**Project 4 (export)** must cover both tables with every column above; its plan re-checks
the schema at build time.

### Commands

| Command | Result | Errors |
|---|---|---|
| `task_dependency_add(blocker_id, blocked_id)` | `()` | `not_found`, `dependency_self`, `dependency_cycle` |
| `task_dependency_remove(blocker_id, blocked_id)` | `()` | `not_found` |
| `timer_start(task_id)` | `TimeEntry` (the running one) | `not_found`, `task_in_trash` |
| `timer_stop()` | `Option<TimeEntry>` (the stopped one) | — |
| `timer_current()` | `Option<RunningTimer>` | — |
| `time_entry_add(task_id, started_at, ended_at)` | `TimeEntry` | `not_found`, `invalid_time`, `invalid_time_range` |
| `time_entry_update(id, started_at, ended_at)` | `TimeEntry` | `not_found`, `invalid_time`, `invalid_time_range`, `timer_running` |
| `time_entry_delete(id)` | `()` | `not_found` |

`board_list_settings_set` accepts `blocked` as a sort, filter, group and hidden field.

### Docs changes

- **SPEC §2:** replace "Phase 3 extras" for these two with subsections "Dependencies"
  and "Time tracking" holding the rules above in product terms; add `blocked` to the
  list fields in "Views" (noting it is derived and read-only); a "Schema (phase 3)" line
  per table in §5.
- **ROADMAP:** tick "Reminders, recurrence, dependencies, time tracking" when this lands
  (project 2 lands first); if project 2's half is not ticked yet, leave the box and add
  "(dependencies and time tracking done)".
- **HANDOVER:** two manual checks (below in the plan) under "Manual checks".

## Constraints

- CLAUDE.md: commands typed and mirrored in `clueless_commands.rs` (+ `lib.rs`),
  `CluelessCommands` and the browser mock in the same change; activity in the same
  transaction; i18n en + sv; tokens only; house controls only (house `Picker`, the
  `Calendar` via `DateCell`, `Button`, `IconButton`, `TextInput`; no native date or time
  input).
- No network, no new dependency.
- The seed's checkbox property "Blocked" is renamed "On hold" so it doesn't collide with
  the built-in field (smoke e2e updated in the same change).

## Left to the builder

- The exact chip and pill styling within existing tokens (the blocked chip must differ
  from the overdue/today due chips).
- Component and hook file names beyond those in the plan, the width of the task picker.
- Test shape, as long as each rule above has one.

## Calls made by Claude (not the maintainer)

1. Dependencies are one link type, "blocks / blocked by", across boards, between any
   tasks.
2. Cycles are refused, through any number of tasks, counting links of trashed tasks.
3. Completing a blocked task is allowed without a warning; completed tasks never show as
   blocked.
4. Blocked means "at least one open, untrashed blocker"; a trashed blocker does not block
   and its links come back on restore.
5. The blocked chip is always shown on open cards; it is not a card field.
6. The list view gets a derived, read-only `blocked` field (sort, filter, group); All tasks
   does not.
7. No automatic moves or notifications when a task gets unblocked.
8. Activity for links is one row on the blocked task, with ids only.
9. Time tracking has both a start/stop timer and manual entries.
10. One running timer app-wide; starting another stops the first.
11. The running timer survives quit and restart (a stored start time).
12. Trashing or completing a task stops its running timer; nothing restarts it.
13. The running timer shows in the top bar on every page and in the drawer; not in the
    tray.
14. Manual time is a date plus a duration (`h:mm` or minutes, up to 24 h), stored as an
    entry starting at local noon; edits keep the time of day. No time-of-day picker.
15. Running entries can't be edited, only stopped or deleted. Deleting an entry offers
    Undo, never asks.
16. Totals only per task, in the drawer. No estimates: the existing number property covers
    them.
17. Links and entries stay with the task row through recurrence (whatever project 2 does).
18. The seed's "Blocked" checkbox property becomes "On hold"; the seed gets one link and
    two finished entries, and no running timer (it would tick in screenshots).

## Questions for the maintainer

1. **Completing a blocked task: allow it silently, warn, or refuse?** Recommended (and
   assumed): allow it, no prompt; the chip already said it was blocked.
2. **A timer left running when you quit: keep counting until you stop it, or stop it at
   quit?** Recommended (and assumed): keep counting; you see it in the top bar at the
   next start and can edit the entry. Stopping at quit would also stop it on every
   restart of the app.
3. **Should completing a task stop its running timer?** Recommended (and assumed): yes;
   un-completing doesn't restart it.
4. **Should the tray menu show the running timer with a Stop item?** Recommended (and
   assumed): not in this project; the top bar shows it in the app. It is a small
   follow-up in `tray.rs` if wanted.
5. **Is a built-in estimate (and "spent vs estimate") needed?** Recommended (and
   assumed): no; estimates stay a number property like the seed's "Estimate".
