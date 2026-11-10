# Reminders and recurrence (2026-11-10)

## Why

Clueless keeps a due date on every task, but nothing tells the user when one is coming
up, and a task that happens every week has to be written again every week. ROADMAP
phase 3 lists "Reminders, recurrence, dependencies, time tracking". This design covers
the first two; dependencies and time tracking are a separate project (project 3), built
after this one.

What exists today, which this design builds on:

- **Due date:** `tasks.due_at` + `tasks.due_has_time`. Date-only dues are `YYYY-MM-DD`;
  timed dues are RFC 3339 instants (`validate_due` in `repo/tasks.rs`). The seed has timed
  tasks. But no UI sets a time: the due cell (`Cell` case `'due'` in
  `boards/ListCells.tsx`, used by the list and the drawer) always saves
  `dueHasTime: false`, which **drops** an existing time, and `DateCell` reads the day with
  `value.slice(0, 10)`, the UTC day, which is a day off for a timed due late or early in
  the day. This design fixes both and adds a time to the due editor.
- **Notifications:** `notifications::meeting_ready` sends a macOS notification through
  `tauri-plugin-notification` (on macOS: notify-rust → mac-notification-sys →
  `NSUserNotificationCenter`), gated by `MeetingPrefs.notify_ready`. The plugin has no
  click callback on desktop.
- **Background:** closing the main window hides it (`CloseRequested` → `hide()` in
  `lib.rs`); the app keeps running in the menu bar until the user quits. There is no
  launch at login.
- **Completion:** `completion::set_completed` sets `completed_at` and moves the card on
  every other board; `board_tasks::move_task` completes a task dropped into a "marks
  complete" column. `useSetCompleted` shows "Completed" with Undo for 4 s.

## What the maintainer asked for

The roadmap line only: "Reminders, recurrence, dependencies, time tracking". The
maintainer skipped the design questions and asked for plans; every product decision
below is listed under "Calls made by Claude".

## Goals

- Set a reminder on a task in two clicks from the drawer; get a macOS notification at
  that time while Clueless runs (window open or closed to the menu bar); clicking the
  notification opens the task.
- Make a task repeat (daily, weekly on chosen weekdays, monthly, yearly, every N);
  completing it moves it to its next due date, ready again, with Undo.
- Give the due date an optional time of day, and stop the due editor from losing it.

## Non-goals

- More than one reminder per task; reminders without a due date; snooze.
- Reminders while Clueless is not running (no launch agent, no launch at login, no
  system-scheduled notifications).
- A Settings toggle for reminder notifications (a reminder is opt-in per task; macOS
  turns the app's notifications off globally).
- Recurrence end dates or counts, "every 2nd Tuesday", "last weekday of the month",
  repeating "after completion".
- Quick add parsing of reminders or recurrence ("every monday"); reminder or repeat
  columns, filters or sort keys in the list view; recurrence on suggestions.
- A completed copy of each occurrence (history is in the activity log).

## Anti-goals

- A notification for a task that is completed, in the trash, or whose reminder time was
  already past when the user set it.
- The same reminder twice (each tick, or each launch).
- A flood of stale notifications after the Mac was off for a week.
- A due time silently dropped by editing the day; a day shown one off because of UTC.
- A misclick on a recurring task's checkbox that loses its checklist state for good.

## The design

### Due time

- The due editor (the popover behind the due cell in the list and the drawer) shows the
  month calendar and below it a **Time** field (house `TextInput`, 24 h `HH:MM`, empty =
  no time) with a clear button. Picking a day keeps the time the task has. Typing a valid
  time saves `dueHasTime: true` with the instant of that local date and time (ISO UTC with
  ms and `Z`); clearing the time saves the local date only. An invalid time shows the
  field in the error style and saves nothing.
- The due's day is always its **local** day (a timed due is converted from UTC before
  `slice`/compare). The same fix applies to `DateCell` for date-time property values.
- Cards keep showing the day only (unchanged); the drawer's due cell shows the time after
  the day when there is one.

### Reminders

- **One reminder per task, relative to the due.** Stored as `tasks.remind_before_min`
  (INTEGER, NULL = no reminder): minutes before the due's *anchor*. The anchor is the due
  instant for a timed due, and **local midnight at the start of the due day** for a
  date-only due. So for a date-only due, −540 is "on the day at 09:00" and 900 is "the
  day before at 09:00". Range: timed 0…40320, date-only −1439…40320 (four weeks); outside
  → `invalid_reminder`. Because it is relative, a reminder follows its due wherever the
  due moves (drawer, list, the calendar view's drag, recurrence).
- A reminder needs a due date (`reminder_needs_due`). Clearing the due clears the
  reminder. Switching a due between date-only and timed replaces the reminder with the new
  kind's first preset (date-only: on the day at 09:00 = −540; timed: at the due time = 0),
  so the meaning never silently changes.
- **Presets** (the only way the UI sets it): date-only due — "On the day at 9:00", "1 day
  before at 9:00", "2 days before at 9:00", "1 week before at 9:00"; timed due — "At due
  time", "5 minutes before", "15 minutes before", "30 minutes before", "1 hour before",
  "1 day before". Any other value (from a future import) is shown as "Custom".
- **Firing.** The app checks every 30 s while it runs. A reminder fires when its fire
  time has come, the task is not completed and not in the trash, and that fire time has
  not been handled yet. Handled = `tasks.reminder_sent_for` (internal, never in the DTO)
  holds that fire instant (or a later one). A fire time more than **24 h** in the past
  never fires (the app was quit or the Mac was off; nothing is written for it); anything
  newer fires once on the next check, so a reminder missed while the app was quit fires
  right after launch.
- **Setting** a reminder, or changing the due of a task with one, whose fire time is
  already past marks it handled at once: it never fires. Moving the due later re-arms it.
- **Notification:** title = the task title; body in the UI language (like the tray):
  "Due today" / "Förfaller i dag", "Due tomorrow" / "Förfaller i morgon",
  "Due Fri 14 Nov" / "Förfaller fre 14 nov", with " at 14:00" / " kl. 14:00" for a timed
  due, and "Overdue since Fri 14 Nov" / "Försenad sedan fre 14 nov" when the due day has
  passed. Do Not Disturb is left to macOS. Each fire writes activity `reminded`
  (payload `{ "fireAt": … }`), shown in the drawer as "Reminder sent" / "Påminnelse
  skickad".
- **Click opens the task:** Clueless comes to the front, the main window is shown (also
  when it was closed to the menu bar), and the task opens in All tasks (`/?task=<id>`).
  This needs our own `NSUserNotificationCenter` delegate on macOS (the plugin can't report
  clicks); see Architecture. In `tauri:dev` (an unbundled binary) clicks may not route;
  the release app is the reference.
- In the browser mock nothing fires (there is no scheduler); the UI to set reminders works.

### Recurrence

- **Rule, stored as structured JSON** in `tasks.recurrence_json` (NULL = doesn't repeat),
  DTO `RecurrenceRule`:
  `{ "freq": "daily" | "weekly" | "monthly" | "yearly", "interval": 1…99,
  "weekdays": [1…7] (weekly only, ISO Monday = 1, non-empty, stored sorted and unique),
  "monthDay": 1…31 (monthly only, required) }`. Anything else → `invalid_recurrence`.
  JSON over RRULE text: the rule set is small and fixed, the UI edits fields, the mock is
  TypeScript, and serde/ts-rs give one typed shape on both sides; RRULE would need a
  parser on both sides for features we don't offer.
- A rule needs a due date (`recurrence_needs_due`); clearing the due clears the rule (one
  activity row records both). Changing the due by hand re-bases a monthly rule's
  `monthDay` and a weekly rule with **one** weekday on the new due's day/weekday (a rule
  with several weekdays is kept), so dragging a monthly task from the 15th to the 20th
  means "the 20th from now on".
- **Series** from the current due D (local date): daily — D + k·N days; weekly — days on
  the chosen weekdays in weeks 0, N, 2N… counted from D's week (Monday start); monthly —
  `monthDay` in months 0, N, 2N… after D's month, clamped to the month's last day (31 →
  30 Apr, 28/29 Feb; the next month is the 31st again); yearly — D's month and day every N
  years (29 Feb → 28 Feb in other years).
- **Completing a recurring task advances the same task** instead of completing it:
  - the due moves to the first date of the series that is after **both** the current due
    and today (local); a timed due keeps its local time of day (across DST), and its
    instant must be after now. Missed occurrences are skipped: a daily task last done
    three days ago comes back for tomorrow, not for the day before yesterday.
  - every checklist item is unchecked; title, description, properties, assignee,
    comments, card fields, boards and columns stay; `completed_at` stays empty.
  - the reminder follows the new due (re-armed by the rule above).
  - activity `recurred` with `{ fromDue, toDue, dueHasTime, checklistDone: [ids],
    reminderSentFor }` (the last two are what Undo needs; the drawer's activity shows
    "Repeated" / "Upprepad").
  - From a checkbox (card, list, drawer, All tasks, people): nothing moves.
  - Dropped into a "marks complete" column from a normal column: the card **stays where
    it was** (the drop is not applied) and no other board changes. A move between two
    "marks complete" columns, or within one, is a plain move.
  - The toast reads "Next due Fri 14 Nov" / "Nästa gång fre 14 nov" with **Undo** for
    4 s. Undo (`task_occurrence_undo`) restores the due, re-checks the items that were
    checked and restores the reminder's handled state, as long as the due is still the one
    the advance set; otherwise it fails `nothing_to_undo` (toast `errors.nothing_to_undo`).
    Activity `occurrence_undone`.
- A task that is already completed when it gets a rule stays completed; re-opening it and
  completing it again advances it. Re-opening a recurring task is a normal re-open.
- "Doesn't repeat" removes the rule; then completing completes as usual. That is how a
  series ends.
- **Trash:** a recurring task is one task, so the trash rules apply unchanged: trashed, it
  never reminds and never advances; restored, it comes back with its rule and due as they
  were (overdue if the date passed); deleted for good, the rule goes with it.
- **Presets** in the drawer's Repeat menu: "Doesn't repeat", "Every day", "Every weekday
  (Mon–Fri)", "Every week on {{weekday}}", "Every month on day {{day}}", "Every year on
  {{date}}", and "Custom…" (a popover: "Every [N] [days|weeks|months|years]", and for weeks
  seven weekday toggle buttons, at least one on). The weekday, day and date come from the
  current due.

### UI

- **Task drawer:** two new rows after Due — **Reminder** / **Påminnelse** and **Repeat** /
  **Upprepa** — each a house `Select` (Repeat's "Custom…" opens a house popover). Both are
  disabled with a hint "Set a due date first" / "Välj ett förfallodatum först" while the
  task has no due.
- **Cards:** when the due chip shows, a small bell icon follows it if the task has a
  reminder, and a repeat icon if it recurs (both with an i18n `aria-label`/`title`).
- **App shell:** listens for `clueless://open-task` (`{ taskId }`) and opens
  `/?task=<id>`.

### Data model

Migration `…_reminders_recurrence.sql`:

- `ALTER TABLE tasks ADD COLUMN remind_before_min INTEGER;`
- `ALTER TABLE tasks ADD COLUMN reminder_sent_for TEXT;`
- `ALTER TABLE tasks ADD COLUMN recurrence_json TEXT;`

`Task` gains `remindBeforeMin: number | null` and `recurrence: RecurrenceRule | null`
(`reminder_sent_for` is skipped in serde/ts-rs). No new tables.

For project 4 (JSON export/import): the new data is these three `tasks` columns
(`reminder_sent_for` is internal state; export may leave it out and import may set it to
NULL, which makes a past reminder within 24 h fire once). Its plan re-checks the schema at
build time.

### Commands

- `task_update` (`UpdateTaskInput`) gains `remindBeforeMin?: number | null` and
  `recurrence?: RecurrenceRule | null` (both "absent = unchanged, null = clear", like
  `dueAt`), with the validation and due coupling above; changes are tracked in the
  `updated` activity payload.
- `task_set_completed` and `task_move` follow the recurrence rules above (same signatures).
- New: `task_occurrence_undo(id) -> Task`; errors `not_found`, `nothing_to_undo`.
- Not commands (the app crate calls the `Store` directly): `reminders_to_fire(now)` and
  `reminder_mark_sent(task_id, fire_at)` (activity `reminded`).
- Error codes for the UI: `invalid_reminder`, `reminder_needs_due`, `invalid_recurrence`,
  `recurrence_needs_due`, `nothing_to_undo` (en + sv in `errors.*`).

### Architecture

- **clueless-core:** pure modules `recurrence.rs` (rule validation, `next_due`) and
  `reminder.rs` (validation, `fire_at`, the 24 h rule), each taking the time zone and
  "now" as parameters so tests are deterministic; the repo code passes `chrono::Local`
  and `Utc::now()`.
- **App crate:** `reminders.rs` starts after the database in `setup`: a 30 s
  `tokio::time::interval` calls a testable `tick(store, now, tz, notify)`; notifications go
  through `notifications::reminder`. On macOS, `notifications/macos.rs` (behind
  `#[cfg(target_os = "macos")]`, with the existing `objc` crate) delivers reminder
  notifications itself with `userInfo { taskId }` and installs one
  `NSUserNotificationCenter` delegate that, on activation, shows the main window
  (`tray::focus_main_window`) and emits `clueless://open-task`. Because mac-notification-sys
  replaces the center's delegate on every send, the meeting-ready notification re-installs
  ours right after it is shown. Other platforms send through the plugin without click
  routing (Windows comes later).
- **Mock:** the same rules in TypeScript (`mocks/recurrence.ts` for the series), no
  scheduler.

### Docs

- SPEC §2: the built-in fields table gets "reminder" and "recurrence" rows and the due row
  says "date only, or date and time; the time is optional in the editor"; new subsections
  "Reminders" and "Recurrence" after "Completion" with the rules above in product terms;
  "Phase 3 extras" keeps only dependencies and time tracking; the schema line lists the
  three columns.
- ROADMAP: split "Reminders, recurrence, dependencies, time tracking" into
  "Reminders and recurrence" (ticked) and "Dependencies and time tracking" (open).
- HANDOVER: a manual check (release app: a reminder 1 minute ahead fires with the window
  closed, click opens the task; quit, wait past a reminder, relaunch: it fires once; a
  weekly task completed from the card and by drop into Done comes back with the next date;
  Undo restores the checklist).

## Constraints

- CLAUDE.md: typed commands mirrored in `clueless_commands.rs`, `CluelessCommands` and the
  mock; activity in the same transaction for every mutation (including `reminded`); i18n
  en + sv; tokens only; house controls only (no native time or date input).
- No network, no new host. `objc` is already a macOS dependency; no new crate.
- Platform code behind `#[cfg(target_os = "macos")]`.
- Do not change completion behaviour for tasks without a rule (all existing tests stay).

## Left to the builder

- Module and component names beyond those above; where the Repeat "Custom…" popover lives.
- The exact icons (lucide `Bell`, `Repeat` are the obvious picks) and the error style of
  the time field.
- How the delegate class is declared with `objc` 0.2, as long as one delegate is
  installed and survives the meeting-ready notification.
- Test shape, as long as each rule above has one.

## Calls made by Claude (not the maintainer)

- Reminders are relative to the due (one integer), need a due date, one per task.
- Date-only reminders are anchored at local midnight; presets use 09:00.
- A due time is added to the due editor (the field already existed in the data), and the
  editor's time-dropping and UTC-day bugs are fixed in this project.
- Missed reminders fire on the next check if under 24 h late; older ones are skipped
  silently (nothing is written). A reminder already past when set never fires.
- No Settings toggle for reminder notifications.
- Click opens the task in All tasks, after showing the main window.
- Completing a recurring task advances the same task (no copies); missed occurrences are
  skipped; the checklist resets; nothing else changes.
- A drop of a recurring card into a "marks complete" column leaves the card where it was.
- Undo for an advance is a dedicated command that reverts the last `recurred` entry.
- Recurrence counts from the due date, never from the completion date.
- Changing the due by hand re-bases a monthly rule's day and a single-weekday weekly rule.
- Clearing the due clears the reminder and the rule; switching date-only ↔ timed resets
  the reminder to the new kind's first preset.
- Structured JSON rule, not RRULE.
- Trash needs no special rules: a trashed task neither reminds nor advances.
- Note for project 3 (dependencies): a recurring task never becomes completed, so a task
  "blocked by" a recurring one stays blocked; that project decides what that means.

## Questions for the maintainer

1. **When you complete a repeating task, should the same task move on to its next date
   (with its checklist unchecked), or should a new task be created for the next time while
   the completed one stays in Done?** Recommended, and assumed: the same task moves on;
   past completions are in its activity log.
2. **Should the next date count from the due date (skipping missed ones: "every Monday"
   stays on Mondays), or from the day you completed it ("two weeks after I last did it")?**
   Recommended, and assumed: from the due date, skipping missed ones; no "after completion"
   option.
3. **Is a reminder always tied to the due date (e.g. "1 day before at 9:00"), or do you also
   want a free reminder time on a task without a due date?** Recommended, and assumed: tied
   to the due date; a task needs a due date to get a reminder.
4. **Reminders missed while Clueless was quit or the Mac was off: fire them at the next
   start if they are less than 24 hours late, and skip older ones?** Recommended, and
   assumed: yes (24 h).
5. **Should the due date get an optional time of day in the editor (needed for "1 hour
   before" reminders)?** Recommended, and assumed: yes, a 24-hour time field under the
   calendar; cards keep showing the day only.
