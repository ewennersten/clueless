# Reminders and recurrence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One reminder per task, relative to its due date, delivered as a macOS notification
while Clueless runs (click opens the task); repeating tasks that move on to their next due
date when completed, with Undo; and an optional time of day in the due editor.

**Architecture:** Three new `tasks` columns (`remind_before_min`, `reminder_sent_for`,
`recurrence_json`). Pure, time-zone-parameterised rules in `clueless-core`
(`recurrence.rs`, `reminder.rs`); `task_update`, `set_completed` and `move_task` apply them;
one new command `task_occurrence_undo`. The app crate runs a 30 s reminder tick after the
database opens and delivers notifications, on macOS through its own
`NSUserNotificationCenter` delegate so a click opens the task. The browser mock mirrors the
rules (no scheduler).

**Tech Stack:** Rust (sqlx, SQLite, chrono), Tauri 2, `tauri-plugin-notification`, `objc`
0.2 (macOS), ts-rs, Next.js 14 / React 18, Tailwind tokens, react-i18next, Playwright
against the browser mock.

**Spec:** `docs/superpowers/specs/2026-11-10-reminders-recurrence-design.md`

**Depends on:** project 1 (calendar view) has landed. Nothing here needs its details: a
due moved by its drag goes through `task_update`, so reminders follow and rules re-base
like any hand edit. If project 1 already added a time field or a local-day fix to the due
editor, Task 6 reuses it and only adds what is missing (check `features/tasks/` and
`boards/ListCells.tsx` first).

## Global Constraints

- Read `CLAUDE.md` (repo root) and the spec first. SPEC is the source of truth for product
  behavior; documents are in English, the product in English and Swedish.
- Commands are typed and added to `frontend/src-tauri/src/clueless_commands.rs`, its
  registration in `frontend/src-tauri/src/lib.rs`, `CluelessCommands` + `COMMAND_NAMES` in
  `frontend/src/lib/api/clueless.ts`, and the browser mock (`frontend/src/mocks/engine.ts`,
  `frontend/src/mocks/clueless-mock.ts`) in the same change; the drift test in
  `clueless_commands.rs` fails otherwise. Errors are `CommandError { code, message }`.
- Every mutation writes `activity_log` in the same transaction (including `reminded`).
  New mutations get a step in `crates/clueless-core/tests/activity.rs`.
- UUID v4 ids, ISO-8601 UTC with ms and `Z` (`util::now_iso`; format instants with
  `to_rfc3339_opts(SecondsFormat::Millis, true)`).
- i18n en + sv (`frontend/src/i18n/locales/en.json`, `sv.json`) for every string; no literal
  strings in `src/features/**`. Tokens only. House controls only (`Select`, `TextInput`,
  `Button`, `IconButton` from `@/features/ui`, the `Calendar`); never a native select,
  date, time input or checkbox.
- No network, no new crate, no telemetry. macOS code behind `#[cfg(target_os = "macos")]`.
- Rules fixed by the spec (exact values): reminder range timed `0..=40320`, date-only
  `-1439..=40320`; presets date-only `-540, 900, 2340, 9540`, timed `0, 5, 15, 30, 60, 1440`;
  kind-switch defaults date-only `-540`, timed `0`; missed window 24 h; tick 30 s; rule
  `interval` `1..=99`, weekdays ISO `1..=7` (Monday = 1), `monthDay` `1..=31`.
- Error codes: `invalid_reminder`, `reminder_needs_due`, `invalid_recurrence`,
  `recurrence_needs_due`, `nothing_to_undo`.
- Event name: `clueless://open-task`, payload `{ taskId: string }`.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before `pnpm lint` / `pnpm build` (they write `frontend/.next`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if something listens, do not stop it: skip them, run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit` instead
  and say so. `pnpm test:e2e` reuses a running server and is safe.
- After adding a migration, `touch /Users/eliaswennersten/Developer/clueless/crates/clueless-core/src/lib.rs`
  (sqlx caches migrations). Never edit an applied migration.
- `cargo fmt -p clueless-core` only (never `--all`). No new clippy warnings
  (`clueless-core` is `-D warnings`).
- Never delete or touch files in `~/Library/Application Support/io.github.ewennersten.clueless/`
  (model files included).
- Work on `main`. Commit messages in English, ending with exactly
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- Copy (en / sv), used verbatim:
  - `task.reminder` "Reminder" / "Påminnelse"; `task.repeat` "Repeat" / "Upprepa";
    `task.needsDue` "Set a due date first" / "Välj ett förfallodatum först";
    `task.dueTime` "Time" / "Tid"; `task.clearTime` "Remove time" / "Ta bort tid".
  - `reminder.none` "No reminder" / "Ingen påminnelse"; `reminder.dayAt9` "On the day at 9:00" /
    "Samma dag kl. 9.00"; `reminder.daysBeforeAt9` (plural) one "1 day before at 9:00" /
    "1 dag före kl. 9.00", other "{{count}} days before at 9:00" / "{{count}} dagar före kl. 9.00";
    `reminder.weekBeforeAt9` "1 week before at 9:00" / "1 vecka före kl. 9.00";
    `reminder.atDue` "At due time" / "Vid förfallotiden"; `reminder.minutesBefore` (plural)
    other "{{count}} minutes before" / "{{count}} minuter före"; `reminder.hourBefore`
    "1 hour before" / "1 timme före"; `reminder.dayBefore` "1 day before" / "1 dag före";
    `reminder.custom` "Custom" / "Anpassad"; `reminder.icon` "Has a reminder" / "Har en påminnelse".
  - `repeat.none` "Doesn't repeat" / "Upprepas inte"; `repeat.daily` "Every day" / "Varje dag";
    `repeat.weekdays` "Every weekday (Mon–Fri)" / "Varje vardag (mån–fre)";
    `repeat.weekly` "Every week on {{weekday}}" / "Varje vecka på {{weekday}}";
    `repeat.monthly` "Every month on day {{day}}" / "Varje månad den {{day}}";
    `repeat.yearly` "Every year on {{date}}" / "Varje år den {{date}}";
    `repeat.custom` "Custom…" / "Anpassad…"; `repeat.every` "Every" / "Var";
    `repeat.unit.days|weeks|months|years` "days|weeks|months|years" / "dag|vecka|månad|år";
    `repeat.summary` (custom rules shown in the menu) "Every {{count}} {{unit}}" / "Var {{count}}:e {{unit}}";
    `repeat.icon` "Repeats" / "Upprepas".
  - `task.nextDueToast` "Next due {{date}}" / "Nästa gång {{date}}" (Undo uses the existing `task.undo`).
  - `activity.task.reminded` "Reminder sent" / "Påminnelse skickad";
    `activity.task.recurred` "Repeated" / "Upprepad" (the renderer passes no params);
    `activity.task.occurrence_undone` "Repeat undone" / "Upprepning ångrad".
  - `errors.invalid_reminder` "That reminder isn't possible for this due date." / "Den påminnelsen går inte med det här förfallodatumet.";
    `errors.reminder_needs_due` / `errors.recurrence_needs_due` "Set a due date first." / "Välj ett förfallodatum först.";
    `errors.invalid_recurrence` "That repeat rule isn't valid." / "Den upprepningen är inte giltig.";
    `errors.nothing_to_undo` "Nothing to undo — the task has changed since." / "Inget att ångra – uppgiften har ändrats sedan dess.".
  - Notification bodies (Rust, Task 4): see the spec's Reminders section, verbatim.

## Review Focus

1. A due edit that changes kind (date-only ↔ timed) or clears the due must never leave a
   reminder whose meaning flipped, or a rule without a due. Tests in Task 2.
2. A timed due seen from a time zone far from UTC: the due editor shows the local day and
   picking a new day keeps the time (today it drops `dueHasTime` and reads the UTC day).
   Test in Task 6 (e2e with `timezoneId: 'Pacific/Auckland'`).
3. A recurring card dropped into Done on Kanban ends in its original column, not completed,
   with the next due; no other board moves. Tests in Task 3 (Rust) and Task 7 (e2e).
4. Reminders that must not fire: completed, trashed, already handled, set in the past, or
   more than 24 h late after a relaunch; and a due moved later fires again. Tests in
   Task 2 and Task 4.
5. Month ends and leap days (31 → 28/29 Feb → 31 Mar; 29 Feb yearly) and a long-overdue
   recurring task (next due is after today, not a past date). Tests in Task 1.

---

### Task 1: Recurrence and reminder rules (pure)

**Files:**
- Create: `crates/clueless-core/src/recurrence.rs`, `crates/clueless-core/src/reminder.rs`
- Modify: `crates/clueless-core/src/lib.rs` (`pub mod recurrence; pub mod reminder;`)
- Modify: `crates/clueless-core/src/model.rs` (the DTOs below, `#[ts(export)]`)
- Test: `crates/clueless-core/tests/recurrence.rs`, `crates/clueless-core/tests/reminders.rs` (new)

**Interfaces:**
- Produces (model.rs):
  - `enum Freq { Daily, Weekly, Monthly, Yearly }` — serde/ts `"daily" | "weekly" | "monthly" | "yearly"`.
  - `struct RecurrenceRule { freq: Freq, interval: u32, weekdays: Vec<u8>, month_day: Option<u8> }`
    — camelCase; TS `{ freq; interval: number; weekdays: number[]; monthDay: number | null }`;
    `Deserialize` with `#[serde(default)]` on `weekdays` and `month_day`.
- Produces (recurrence.rs):
  - `pub fn validate(rule: &RecurrenceRule) -> Result<RecurrenceRule>` — normalized copy
    (weekdays sorted, unique); `invalid_recurrence` when: interval outside 1..=99; weekly with
    no weekday or a weekday outside 1..=7; weekdays on a non-weekly rule; monthly without
    `month_day` or outside 1..=31; `month_day` on a non-monthly rule.
  - `pub fn next_date(rule: &RecurrenceRule, due: NaiveDate, today: NaiveDate) -> NaiveDate`
    — the first date of the series (spec "Series") after both `due` and `today`.
  - `pub fn next_due<Tz: TimeZone>(rule: &RecurrenceRule, due_at: &str, has_time: bool, now: DateTime<Utc>, tz: &Tz) -> Result<String>`
    — date-only: `next_date(rule, due, today_in_tz).format("%Y-%m-%d")`; timed: same local
    time of day on the first series date whose instant is after both the due and `now`
    (a non-existent local time takes the first valid instant after it), as ISO UTC ms `Z`.
  - `pub fn rebase(rule: &RecurrenceRule, due: NaiveDate) -> RecurrenceRule` — monthly:
    `month_day = due.day()`; weekly with exactly one weekday: that weekday becomes
    `due.weekday()`; otherwise unchanged.
  - `pub fn local_date<Tz: TimeZone>(due_at: &str, has_time: bool, tz: &Tz) -> Option<NaiveDate>`.
- Produces (reminder.rs):
  - `pub const DATE_ONLY_DEFAULT: i32 = -540; pub const TIMED_DEFAULT: i32 = 0; pub const MISSED_WINDOW_HOURS: i64 = 24;`
  - `pub fn validate(remind_before_min: i32, has_time: bool) -> Result<()>` (`invalid_reminder`).
  - `pub fn fire_at<Tz: TimeZone>(due_at: &str, has_time: bool, remind_before_min: i32, tz: &Tz) -> Option<DateTime<Utc>>`
    — anchor: the due instant, or local midnight starting the due day; minus the minutes.
  - `pub fn should_fire(fire_at: DateTime<Utc>, sent_for: Option<&str>, now: DateTime<Utc>) -> bool`
    — `fire_at <= now`, `now - fire_at < 24 h`, and `sent_for` is None or parses to an
    instant before `fire_at`.

- [ ] **Step 1: Write the failing tests.** Dates are explicit (the functions take `today`/`now`);
  2026-11-09 is a Monday. `tz = FixedOffset::east_opt(3600).unwrap()` unless noted.
  `tests/recurrence.rs`:
  - `daily_every_n_days`: daily 2, due 2026-11-10, today 2026-11-10 → 2026-11-12.
  - `weekly_on_chosen_weekdays`: weekly 1 `[1,3]`: due 2026-11-09 → 2026-11-11; due 2026-11-11 → 2026-11-16.
    Weekly 2 `[5]`: due 2026-11-13 → 2026-11-27. Weekly 1 `[1,2,3,4,5]`: due 2026-11-13 → 2026-11-16.
  - `monthly_clamps_to_month_end`: monthDay 31: due 2027-01-31 → 2027-02-28; due 2027-02-28 → 2027-03-31;
    due 2027-03-31 → 2027-04-30; due 2028-01-31 → 2028-02-29. Monthly 3, monthDay 15: due 2026-11-15 → 2027-02-15.
  - `yearly_from_leap_day`: yearly 1, due 2028-02-29 → 2029-02-28.
  - `missed_occurrences_are_skipped`: daily 1, due 2026-11-01, today 2026-11-10 → 2026-11-11;
    weekly 1 `[1]`, due 2026-10-19, today 2026-11-10 → 2026-11-16.
  - `early_completion_moves_past_the_due`: daily 1, due 2026-11-12, today 2026-11-10 → 2026-11-13.
  - `timed_due_keeps_local_time`: daily 1, due `"2026-11-09T08:00:00.000Z"` (09:00 at +01:00):
    now `2026-11-09T07:00:00Z` → `"2026-11-10T08:00:00.000Z"`; now `2026-11-12T10:00:00Z` → `"2026-11-13T08:00:00.000Z"`.
    Date-only `"2026-11-09"`, now `2026-11-09T23:30:00Z` (00:30 on the 10th at +01:00) → `"2026-11-11"`.
  - `invalid_rules_are_rejected`: interval 0, interval 100, weekly `[]`, weekly `[8]`, daily with `[1]`,
    monthly with `None`, monthly 32, yearly with `Some(3)` → each `Err` with code `invalid_recurrence`;
    `validate(weekly [3,1,3])` → weekdays `[1,3]`.
  - `rebase_follows_a_hand_edited_due`: monthly 15 on 2026-11-20 → monthDay 20; weekly `[5]` on
    2026-11-12 (Thu) → `[4]`; weekly `[1,3]` on 2026-11-12 → `[1,3]`; daily unchanged.
  - `rule_json_shape`: `serde_json::to_value(weekly 1 [1,3])` == `{"freq":"weekly","interval":1,"weekdays":[1,3],"monthDay":null}`;
    `{"freq":"daily","interval":1}` deserializes with empty weekdays.
  `tests/reminders.rs`:
  - `fire_at_date_only_anchors_at_local_midnight`: due `"2026-11-20"`, −540 → `2026-11-20T08:00:00Z`; 900 → `2026-11-19T08:00:00Z`.
  - `fire_at_timed_counts_back_from_the_due`: due `"2026-11-20T13:00:00.000Z"`, 60 → `2026-11-20T12:00:00Z`; 0 → 13:00Z.
  - `reminder_ranges`: timed −1 → `invalid_reminder`; timed 40321 → err; date-only −1440 → err; date-only −1439, 0, 40320 → ok.
  - `should_fire_once_within_a_day`: fire `10:00Z`: now 09:59 → false; now 10:00:30 → true; with `sent_for` = the fire instant → false;
    `sent_for` = 09:00 → true; now = fire + 25 h → false.
- [ ] **Step 2: Run** `cargo test -p clueless-core --test recurrence --test reminders`. Expected: compile errors (modules don't exist).
- [ ] **Step 3: Implement** the DTOs and both modules. `next_date` steps through the series
  (one `next_after(rule, d)` at a time) until past both bounds; cap the loop at 100 000 steps
  (`// shortcut: iterates occurrences; fine for decades of daily dues`). Yearly 29 Feb clamps
  to 28 Feb and drifts there (`// shortcut: no leap-day anchor, upgrade if anyone complains`).
- [ ] **Step 4: Run** `cargo test -p clueless-core`, then `cargo fmt -p clueless-core` and
  `cargo clippy -p clueless-core --all-targets -- -D warnings`. Expected: pass, clean.
- [ ] **Step 5: Commit** — "Core: recurrence series and reminder fire times (pure rules)".

### Task 2: Reminder and rule on the task (storage, task_update, firing queries)

**Files:**
- Create: `crates/clueless-core/migrations/20261111000000_reminders_recurrence.sql` (use the next
  free timestamp if project 1 took this one)
- Modify: `crates/clueless-core/src/model.rs` (`Task`, `UpdateTaskInput`, `ReminderDue`)
- Modify: `crates/clueless-core/src/repo/tasks.rs` (`update`, `create` insert list), new
  `crates/clueless-core/src/repo/reminders.rs` (+ `repo/mod.rs`)
- Modify: `crates/clueless-core/src/store.rs`
- Modify: `frontend/src/mocks/engine.ts` (task update rules), `frontend/src/mocks/clueless-mock.ts` (self-check), `frontend/src/mocks/seed.ts`
- Regenerate: `frontend/src/bindings/*` (`pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend bindings`)
- Test: `crates/clueless-core/tests/reminders.rs`, `crates/clueless-core/tests/recurrence.rs`, `crates/clueless-core/tests/activity.rs`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - Migration: `ALTER TABLE tasks ADD COLUMN remind_before_min INTEGER;`,
    `… ADD COLUMN reminder_sent_for TEXT;`, `… ADD COLUMN recurrence_json TEXT;`.
  - `Task` gains `remind_before_min: Option<i32>`, `#[serde(skip)] #[ts(skip)] reminder_sent_for: Option<String>`,
    and `recurrence: Option<RecurrenceRule>` read from `recurrence_json`
    (`#[sqlx(rename = "recurrence_json", json(nullable))]`, or a manual `FromRow` if that
    attribute doesn't fit). TS: `remindBeforeMin: number | null; recurrence: RecurrenceRule | null`.
  - `UpdateTaskInput` gains `remind_before_min: Option<Option<i32>>` and
    `recurrence: Option<Option<RecurrenceRule>>` (`double_option`, `#[ts(optional)]`, like `due_at`).
  - `pub struct ReminderDue { pub task: Task, pub fire_at: String }` (not exported to TS).
  - `Store::reminders_to_fire(&self, now: DateTime<Utc>) -> Result<Vec<ReminderDue>>` — tasks with a
    due and a reminder, not completed, not trashed, for which `reminder::should_fire` holds
    (time zone: `chrono::Local`). Read-only.
  - `Store::reminder_mark_sent(&self, task_id: String, fire_at: String) -> Result<()>` — sets
    `reminder_sent_for`; activity `reminded`, entity `task`, payload `{ "fireAt": fire_at }`.

Rules in `tasks::update` (in order, one `updated` activity row with every change tracked as
`remindBeforeMin` and `recurrence`):
1. The due clears → reminder and rule clear.
2. `due_has_time` flips (due kept) and the input sets no reminder → an existing reminder becomes
   `DATE_ONLY_DEFAULT` / `TIMED_DEFAULT` for the new kind.
3. A reminder or rule given without a due (after rule 1) → `reminder_needs_due` / `recurrence_needs_due`.
4. `reminder::validate` and `recurrence::validate` (store the normalized rule).
5. The due changed by this input and the input sets no rule → an existing rule is `recurrence::rebase`d on the new due's local date.
6. When the due, its kind or the reminder changed: `reminder_sent_for` = the new fire instant if it
   is `<= now`, else NULL (a reminder already past never fires; a later one re-arms).
The mock applies the same six rules in `engine.ts` (the browser's local time zone), and
stores `reminderSentFor` privately (never in the returned task).

- [ ] **Step 1: Write the failing tests** (dues in 2099 unless the test needs "now"; helpers from `tests/common`):
  - `reminders.rs` `reminder_is_set_and_logged`: due `"2099-01-10"`, update `remind_before_min: Some(Some(-540))`
    → `task.remind_before_min == Some(-540)`; the newest activity is `updated` with key `remindBeforeMin`.
  - `reminders.rs` `reminder_and_rule_need_a_due`: no due → `reminder_needs_due`, and a rule → `recurrence_needs_due`.
  - `reminders.rs` `clearing_the_due_clears_reminder_and_rule`: both set, `due_at: Some(None)` → both `None`.
  - `reminders.rs` `switching_due_kind_resets_the_reminder`: date-only with 900 → timed due → `Some(0)`;
    back to date-only → `Some(-540)`; a switch that also sets 15 keeps 15.
  - `reminders.rs` `invalid_reminder_is_rejected`: timed due with −5 → `invalid_reminder`, task unchanged.
  - `reminders.rs` `reminders_to_fire_skips_completed_trashed_and_sent`: four tasks with timed due
    `now + 40 min` and reminder 30 (fire time `now + 10 min`, safely in the future when set);
    complete one, trash one; `reminders_to_fire(now + 11 min)` returns only the other two;
    `reminder_mark_sent` one of them with its `fire_at` → the next call returns one;
    `reminders_to_fire(now + 25 h)` returns none.
  - `reminders.rs` `a_reminder_set_in_the_past_never_fires`: timed due `now + 10 min`, reminder 60 (fire
    time 50 min ago) → `reminders_to_fire(now)` is empty.
  - `reminders.rs` `moving_the_due_later_rearms`: fire, mark sent, move the due 1 day later → fires at the new time
    (`reminders_to_fire(new fire + 1 min)` returns it).
  - `recurrence.rs` `rule_is_stored_normalized`: due `"2099-01-05"`, rule weekly `[3,1,3]` → `task.recurrence`
    weekdays `[1,3]`; `task_get` round-trips it; invalid interval → `invalid_recurrence`.
  - `recurrence.rs` `hand_edit_rebases_a_monthly_rule`: monthly 5 on `"2099-01-05"`, due → `"2099-01-20"` → monthDay 20;
    the same update that also sets a rule keeps the given rule.
  - `activity.rs`: `logged!(s, "task", "reminder_mark_sent", s.reminder_mark_sent(tid.clone(), fire))`.
- [ ] **Step 2: Run** `cargo test -p clueless-core --test reminders --test recurrence`. Expected: FAIL (fields and methods missing).
- [ ] **Step 3: Implement** the migration (then touch `src/lib.rs`), the model, the six rules,
  `repo/reminders.rs` and the two `Store` methods.
- [ ] **Step 4: Run** `cargo test -p clueless-core`; `cargo fmt -p clueless-core`; clippy as in Task 1.
- [ ] **Step 5: Mock and bindings:** run the bindings script; mirror the rules in `engine.ts`
  (`MOCK_DB_VERSION` + 1); in `seed.ts` add `remind?: number` and `recurrence?: RecurrenceRule` to
  `TaskSpec` and give "Weekly planning" (rituals board, due today 09:30) a weekly rule on today's
  weekday and reminder 15; if the rituals board has no "marks complete" column, add one ("Done")
  for Task 7's drop test. Add to `runMockSelfTest`: clearing a due clears reminder and rule; a
  kind switch resets the reminder; a reminder without a due fails `reminder_needs_due`.
- [ ] **Step 6: Verify** `cargo test -p clueless --lib`, the lint/build-or-tsc step, `check:i18n`, `test:e2e`. Expected: all pass.
- [ ] **Step 7: Commit** — "Tasks: a reminder and a repeat rule on the task (storage, rules, mock)".

### Task 3: Completing a recurring task, and Undo

**Files:**
- Modify: `crates/clueless-core/src/repo/completion.rs`, `crates/clueless-core/src/repo/board_tasks.rs` (`move_task`)
- Modify: `crates/clueless-core/src/store.rs`, `crates/clueless-core/src/repo/checklist.rs` (a reset helper)
- Modify: `frontend/src-tauri/src/clueless_commands.rs`, `frontend/src-tauri/src/lib.rs`, `frontend/src/lib/api/clueless.ts`
- Create: `frontend/src/mocks/recurrence.ts` (TS port of `next_date`/`next_due`)
- Modify: `frontend/src/mocks/engine.ts` (`setCompleted`, `moveTask`, the undo), `frontend/src/mocks/clueless-mock.ts`
- Modify: `docs/SPEC.md` (§2 fields table, new "Reminders" and "Recurrence" subsections after
  "Completion", "Phase 3 extras" keeps dependencies and time tracking, schema line)
- Test: `crates/clueless-core/tests/recurrence.rs`, `crates/clueless-core/tests/activity.rs`

**Interfaces:**
- Consumes: Tasks 1–2.
- Produces:
  - `completion::set_completed(conn, id, true, origin)` on a task with a rule that is not completed
    → `advance(conn, &task)`: due = `recurrence::next_due(rule, due, has_time, Utc::now(), &Local)`,
    every checklist item `done = 0`, `reminder_sent_for` per Task 2 rule 6, activity `recurred`
    payload `{ "fromDue", "toDue", "dueHasTime", "checklistDone": [ids], "reminderSentFor" }`;
    no `completed_at`, no card moves. Returns the task. Completing a task without a rule, and
    re-opening any task, is unchanged.
  - `move_task` into a "marks complete" column **from a normal column** for a not-completed task with
    a rule: no reposition; `advance`; returns the unchanged membership. Every other move is as today.
  - `Store::task_occurrence_undo(&self, id: String) -> Result<Task>`: the task's newest `recurred`
    activity, valid only if the task's current due equals its `toDue`, the task is not completed and
    no later `recurred`/`occurrence_undone` row exists; restores `fromDue`/`dueHasTime`, sets
    `done = 1` on the listed items that still exist, restores `reminder_sent_for`; activity
    `occurrence_undone`. Otherwise `nothing_to_undo`.
  - Command `task_occurrence_undo(id: String) -> Task`; client `clueless.tasks.occurrenceUndo(id: string): Promise<Task>`.

- [ ] **Step 1: Write the failing tests** in `tests/recurrence.rs`:
  - `completing_advances_the_same_task`: a task on board A (normal + Done) and board B (normal + Done),
    in A's normal column, due `"2099-01-10"`, daily 1, reminder −540, a checklist parent with one child,
    both checked; `task_set_completed(id, true)` → `completed_at` None, due `"2099-01-11"`, both items
    unchecked, memberships on A and B identical to before, newest activity `recurred` with
    `fromDue "2099-01-10"`, `toDue "2099-01-11"`, `checklistDone` both ids.
  - `drop_into_done_keeps_the_card`: same task; `task_move(id, A, done_column, End)` → its A membership
    (column and position) is unchanged, due advanced, not completed, B unchanged.
  - `moves_between_done_columns_are_plain`: board with two Done columns; a not-completed task with a rule
    placed in the first (flag the column after placing); move to the second → it moves, due unchanged.
  - `completed_task_given_a_rule_stays_completed`: complete, then set a rule → still completed; re-open,
    complete → advanced.
  - `undo_restores_due_checklist_and_reminder_state`: after the advance, `task_occurrence_undo` → due
    `"2099-01-10"`, both items checked, newest activity `occurrence_undone`; a second undo → `nothing_to_undo`.
  - `undo_after_an_edit_fails`: advance, change the due by hand, undo → `nothing_to_undo`, due unchanged.
  - `activity.rs`: `logged!` for `task_set_completed` on a task with a rule and for `task_occurrence_undo`.
  The existing `rules.rs` completion tests must stay green unchanged.
- [ ] **Step 2: Run** `cargo test -p clueless-core --test recurrence`. Expected: FAIL.
- [ ] **Step 3: Implement** the core changes and the store method.
- [ ] **Step 4: Run** `cargo test -p clueless-core`; fmt; clippy.
- [ ] **Step 5: Command, client, mock:** wire `task_occurrence_undo` in the four places; port the series
  to `mocks/recurrence.ts` and apply the same advance/undo rules in `engine.ts`; add the Task 1 date
  cases (daily 2, monthly 31 → Feb 28, weekly `[1,3]`, missed daily) and "a drop of a recurring task
  into Done keeps its column" to `runMockSelfTest`.
- [ ] **Step 6: SPEC:** the Reminders and Recurrence rules of the spec in product terms; the due row
  "date only, or date and time (`due_has_time`); the time is optional in the editor"; rows "reminder"
  and "recurrence"; schema `tasks(… remind_before_min, reminder_sent_for, recurrence_json …)`.
- [ ] **Step 7: Verify** `cargo test -p clueless --lib` (drift test), `cargo test -p clueless-core`, the
  lint/build-or-tsc step, `check:i18n`, `test:e2e`.
- [ ] **Step 8: Commit** — "Tasks: completing a repeating task moves it to its next date, with undo".

### Task 4: The reminder tick and its notifications (app crate)

**Files:**
- Create: `frontend/src-tauri/src/reminders.rs` (`mod reminders;` in `lib.rs`)
- Modify: `frontend/src-tauri/src/notifications/mod.rs` (`reminder` + `reminder_text`)
- Modify: `frontend/src-tauri/src/lib.rs` (`reminders::setup(_app.handle())` after `meetings::setup`)

**Interfaces:**
- Consumes: `Store::reminders_to_fire`, `Store::reminder_mark_sent` (Task 2); `crate::meetings::recorder::store(app)`;
  `crate::tray::ui_language(app)`.
- Produces:
  - `pub async fn tick(store: &Store, now: DateTime<Utc>, notify: &(dyn Fn(&ReminderDue) + Sync)) -> Result<usize, CoreError>`
    — for each `reminders_to_fire(now)`: `notify`, then `reminder_mark_sent(id, fire_at)`; returns the count.
  - `pub fn setup(app: &AppHandle)` — spawns a `tokio::time::interval(Duration::from_secs(30))`
    loop (`MissedTickBehavior::Delay`; the first tick is immediate, so missed reminders fire at launch)
    calling `tick` with `Utc::now()` and `notifications::reminder`; errors are logged, never panic.
  - `pub fn reminder<R: Runtime>(app: &AppHandle<R>, due: &ReminderDue)` and
    `fn reminder_text<Tz: TimeZone>(swedish: bool, due_at: &str, has_time: bool, now: DateTime<Utc>, tz: &Tz) -> String`
    (the body; the title is the task title). Off macOS (and until Task 5) it sends with the plugin
    like `meeting_ready`.

- [ ] **Step 1: Write the failing tests** (`#[cfg(test)]` in each file, in-memory store as in `recorder.rs` tests):
  - `reminders.rs` `tick_fires_each_reminder_once`: a task with timed due `now + 40 min`, reminder 30;
    `tick(now + 11 min)` notifies once and returns 1; a second `tick` notifies nothing; the task's
    activity has one `reminded`.
  - `reminders.rs` `tick_after_a_long_quit_sends_nothing_stale`: `tick(now + 25 h)` → 0.
  - `notifications` `reminder_text_reads_like_the_spec` (tz +01:00, now `2026-11-10T09:00:00Z`):
    `(false, "2026-11-10", false)` → "Due today"; `(true, "2026-11-11", false)` → "Förfaller i morgon";
    `(false, "2026-11-13T13:00:00.000Z", true)` → "Due Fri 13 Nov at 14:00";
    `(true, "2026-11-13T13:00:00.000Z", true)` → "Förfaller fre 13 nov kl. 14:00";
    `(false, "2026-11-06", false)` → "Overdue since Fri 6 Nov"; `(true, "2026-11-06", false)` → "Försenad sedan fre 6 nov".
- [ ] **Step 2: Run** `cargo test -p clueless --lib reminder`. Expected: FAIL.
- [ ] **Step 3: Implement** (weekday/month abbreviations as two small arrays per language; Local tz in `reminder`).
- [ ] **Step 4: Run** `cargo test -p clueless --lib`. Expected: pass. Clippy on the app crate adds no warnings in these files.
- [ ] **Step 5: Commit** — "Reminders: a 30 s tick sends due reminders as notifications".

### Task 5: Clicking a reminder opens the task

**Files:**
- Create: `frontend/src-tauri/src/notifications/macos.rs` (`#[cfg(target_os = "macos")] mod macos;`)
- Modify: `frontend/src-tauri/src/notifications/mod.rs` (`reminder` uses `macos::deliver` on macOS; `meeting_ready` re-installs the delegate after `show`)
- Modify: `frontend/src-tauri/src/lib.rs` (`notifications::init(app.handle())` in `setup`)
- Modify: `frontend/src/lib/desktop.ts` (`OPEN_TASK_EVENT`), `frontend/src/components/shell/AppShell.tsx`

**Interfaces:**
- Produces:
  - `pub const OPEN_TASK_EVENT: &str = "clueless://open-task";` (Rust) and
    `export const OPEN_TASK_EVENT = 'clueless://open-task';` (desktop.ts), payload `{ taskId }`.
  - `pub fn init<R: Runtime>(app: &AppHandle<R>)` — stores the handle in a `OnceLock`, installs the
    delegate (macOS; no-op elsewhere).
  - macOS: `pub fn deliver(title: &str, body: &str, task_id: &str)` — an `NSUserNotification` with
    `userInfo = { "taskId": … }` delivered on `NSUserNotificationCenter.defaultUserNotificationCenter`
    (if that is nil — an unbundled dev binary — fall back to the plugin, without click routing);
    `pub fn install_delegate()` — one delegate class implementing
    `userNotificationCenter:didActivateNotification:` (read `taskId`, call `tray::focus_main_window`,
    emit `OPEN_TASK_EVENT`) and `userNotificationCenter:shouldPresentNotification:` → YES (banners
    also show while Clueless is in front).
  - AppShell: `listen<{ taskId: string }>(OPEN_TASK_EVENT, …)` → `router.push(\`/?task=${taskId}\`)` (desktop only, like the others).

- [ ] **Step 1: Write the failing test**: in `notifications/mod.rs`, `open_task_event_matches_desktop_ts`
  reads `../src/lib/desktop.ts` (as the existing capture-event name test does; find it with
  `graft grep CAPTURE_ERROR_EVENTS`) and asserts it contains `OPEN_TASK_EVENT = 'clueless://open-task'`.
- [ ] **Step 2: Run** `cargo test -p clueless --lib open_task_event`. Expected: FAIL.
- [ ] **Step 3: Implement** the module, the re-install after `meeting_ready`, the constant and the listener.
- [ ] **Step 4: Verify by hand** if the maintainer's `tauri:dev` is not running (check port 3118; never
  stop it): `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend tauri:dev`, give a task a
  timed due 2 minutes ahead with "1 minute before", close the window, wait, click the banner → the
  window shows the task. If clicks don't route under `tauri:dev`, say so in the report; the release-app
  check goes into HANDOVER (Task 7). Then `cargo test -p clueless --lib`, the tsc step, `test:e2e`.
- [ ] **Step 5: Commit** — "Reminders: clicking the notification opens the task".

### Task 6: Due time in the editor, and the local-day fix

**Files:**
- Create: `frontend/src/features/tasks/DueCell.tsx`, `frontend/src/features/tasks/dueTime.ts`
- Modify: `frontend/src/features/Calendar.tsx` (export `localDay`), `frontend/src/features/boards/ListCells.tsx`
  (`DateCell` uses `localDay`; `Cell` case `'due'` renders `DueCell`)
- Modify: i18n en/sv (`task.dueTime`, `task.clearTime`)
- Test: `frontend/tests/e2e/reminders.spec.ts` (new; follow `trash.spec.ts` for setup)

**Interfaces:**
- Produces:
  - `localDay(value: string): string` — `YYYY-MM-DD` as is; an instant → its local date.
  - `dueParts(dueAt: string | null, hasTime: boolean): { day: string | null; time: string | null }` (local `HH:MM`).
  - `parseTime(text: string): string | null` — accepts `H:MM`, `HH:MM`, `HHMM`, `H.MM`; returns `HH:MM` or null.
  - `combineDue(day: string, time: string | null): { dueAt: string; dueHasTime: boolean }` — with a time, the
    local date-time as ISO UTC (`new Date(y, m-1, d, h, min).toISOString()`).
  - `DueCell({ task, label, display, className }: { task: Task; label: string; display: ReactNode; className?: string })`
    — the `DateCell` popover with the `Calendar`, then a `TextInput` labelled `task.dueTime` (saves on
    Enter/blur through `parseTime`; invalid → `aria-invalid` and the error token, nothing saved) and an
    `IconButton` `task.clearTime`. Picking a day keeps the current time. The drawer's display adds the
    time after the `DueChip` when `dueHasTime`.

- [ ] **Step 1: Write the failing e2e tests** in `reminders.spec.ts`:
  - `picking a day keeps the due time` (with `test.use({ timezoneId: 'Pacific/Auckland' })` in its
    `describe`): open "Weekly planning" (due today 09:30); the due editor's calendar marks today and the
    time field shows `09:30`; pick tomorrow → the time field still shows `09:30` and the card's chip
    reads tomorrow's label.
  - `a time can be added and removed`: on a date-only task type `1405` + Enter → the drawer shows `14:05`;
    `task.clearTime` → no time shown; type `25:00` → the field is `aria-invalid` and the due is unchanged.
- [ ] **Step 2: Run** `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e -- reminders.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the helpers, `DueCell` and the `localDay` fix; add the i18n keys.
- [ ] **Step 4: Verify** the spec file, the tsc/lint step, `check:i18n`, `check:style`, full `test:e2e`.
- [ ] **Step 5: Commit** — "Due date: an optional time in the editor; the day is the local day".

### Task 7: Reminder and Repeat in the drawer, card icons, the next-due toast

**Files:**
- Create: `frontend/src/features/tasks/ReminderSelect.tsx`, `frontend/src/features/tasks/RepeatSelect.tsx`
- Modify: `frontend/src/features/tasks/TaskPanel.tsx` (two rows after Due, ~line 432)
- Modify: `frontend/src/features/tasks/TaskCard.tsx` (icons after the `DueChip`)
- Modify: `frontend/src/features/tasks/useSetCompleted.ts` (the next-due toast), `frontend/src/features/boards/KanbanDnd.tsx` (`onDragEnd`, ~line 494)
- Modify: i18n en/sv (the Copy keys under `reminder.*`, `repeat.*`, `task.*`, `activity.task.*`, `errors.*`)
- Modify: `docs/HANDOVER.md` (manual check), `docs/ROADMAP.md`
- Test: `frontend/tests/e2e/reminders.spec.ts`

**Interfaces:**
- Consumes: `UpdateTaskInput.remindBeforeMin/recurrence` (Task 2), `clueless.tasks.occurrenceUndo` (Task 3).
- Produces:
  - `ReminderSelect({ task }: { task: Task })` — house `Select`; options per the due's kind (Global
    Constraints presets), "Custom" shown only for a value outside them; disabled with `task.needsDue`
    without a due; saves `{ remindBeforeMin }`.
  - `RepeatSelect({ task }: { task: Task })` — house `Select` with the spec's presets built from the due
    (weekday/day/date via `Intl` in the UI language) plus `repeat.custom`, which opens a house popover:
    a number `TextInput` (1–99), a `Select` of units, and for weeks seven toggle `Button`s with
    `aria-pressed` (the last one on can't be turned off); a custom rule shows `repeat.summary`.
    Disabled with `task.needsDue` without a due; saves `{ recurrence }`.
  - `useSetCompleted` — when the returned task has a rule and `completedAt === null` after completing,
    the toast is `task.nextDueToast` (date as the card's label) for 4 s with `task.undo` →
    `clueless.tasks.occurrenceUndo(id)`; `nothing_to_undo` shows `errors.nothing_to_undo`. Export
    `useNextDueToast(): (task: Task) => void` for the drop path.
  - `KanbanDnd.onDragEnd` — when the dragged card has a rule, is not completed, its start column is
    normal and the target marks complete: after `tasks.move` resolves, `settle(false)` (the card returns)
    and `useNextDueToast` with `clueless.tasks.get(id)`'s task.
  - `TaskCard` — when the due chip shows: lucide `Bell` (`reminder.icon`) if `remindBeforeMin !== null`,
    `Repeat` (`repeat.icon`) if `recurrence !== null`, `aria-hidden` icons inside a `title`/`aria-label`
    span, `text-fg-muted`.

- [ ] **Step 1: Write the failing e2e tests** in `reminders.spec.ts`:
  - `set a reminder and a repeat from the drawer`: open a date-only task; pick `reminder.dayAt9`, then
    `repeat.weekly` → its card shows both icons; clear the due → both selects show their "none" and are
    disabled with `task.needsDue`.
  - `custom repeat`: choose `repeat.custom`, set 2 weeks, turn on Monday and Thursday → the select shows
    `repeat.summary` (count 2); turning the last weekday off is not possible.
  - `completing a repeating task moves it to its next date`: "Weekly planning" (seeded weekly, reminder 15):
    check it on its card → it stays unchecked in its column, the chip shows the date a week later, the toast
    shows `task.nextDueToast`; Undo → the chip is back to today.
  - `dropping a repeating card into Done keeps it in its column` (Review Focus 3): drag "Weekly planning"
    to the rituals board's Done column (helper from the drag specs) → after the drop it is back in "This
    week", not completed, chip a week later.
  - `a reminder follows the due kind`: on a date-only task with `reminder.daysBeforeAt9` (1), add a time
    (Task 6) → the select shows `reminder.atDue`.
- [ ] **Step 2: Run** the spec file. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the components, the rows, the icons, the toast and the drop path; add the keys.
- [ ] **Step 4: Docs:** HANDOVER manual check (release app, rebuilt): a reminder 1 minute ahead fires with the
  window closed and the click opens the task; quit, wait past a reminder (under 24 h), relaunch → it fires
  once; "Weekly planning"-style task completed from the card and by a drop into Done comes back a week later
  with its checklist unchecked; Undo restores it; a timed due keeps its time when the day is changed.
  ROADMAP: replace "Reminders, recurrence, dependencies, time tracking" with "- [x] Reminders and
  recurrence" and "- [ ] Dependencies and time tracking" (if project 3 already split it, tick only ours).
- [ ] **Step 5: Verify** the full `test:e2e`, the lint/build-or-tsc step, `check:i18n`, `check:style`,
  `cargo test -p clueless --lib`, `cargo test -p clueless-core`.
- [ ] **Step 6: Commit** — "Drawer: reminder and repeat; cards show them; next-due toast with undo".
