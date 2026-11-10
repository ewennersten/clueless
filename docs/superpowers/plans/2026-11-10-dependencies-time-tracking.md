# Dependencies and time tracking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tasks can be blocked by other tasks (shown on cards and in the list), and time
can be tracked per task with a single app-wide timer and manual entries.

**Architecture:** Two new tables in `clueless-core` (`task_dependencies`, `time_entries`),
each with its own repo module and `Store` methods; `TaskSummary` gains a derived `blocked`
flag and `TaskDetail` the links and entries. Eight new commands are mirrored in the typed
client and the browser mock. The UI adds two drawer sections, a card chip, a list field and
a running-timer pill in the top bar.

**Tech Stack:** Rust (sqlx, SQLite), Tauri 2 commands, ts-rs bindings, Next.js 14 / React 18,
Tailwind tokens, react-i18next, Playwright against the browser mock.

**Spec:** `docs/superpowers/specs/2026-11-10-dependencies-time-tracking-design.md`

**Depends on:** projects 1 (calendar view) and 2 (reminders, recurrence) have landed. Before
Task 1, read the migrations, `model.rs` (`Task`, `TaskSummary`, `TaskDetail`),
`MOCK_DB_VERSION` and `docs/SPEC.md` §2 as they are then; use whatever they added (a new
`Task` column, a bumped mock version) and nothing they did not decide. If project 1 renders
tasks with `TaskCard`, the blocked chip appears there for free; nothing else here touches
projects 1–2.

## Global Constraints

- Read `CLAUDE.md` (repo root) first. SPEC is the source of truth for product behavior.
- Commands are typed and added to `frontend/src-tauri/src/clueless_commands.rs`, its
  registration in `frontend/src-tauri/src/lib.rs`, `CluelessCommands` + `COMMAND_NAMES` in
  `frontend/src/lib/api/clueless.ts` and the browser mock (`engine.ts` + `clueless-mock.ts`)
  in the same change (the drift test in `clueless_commands.rs` fails otherwise). Errors are
  `CommandError { code, message }`. Every new mutation gets a `logged!` step in
  `crates/clueless-core/tests/activity.rs`.
- Every mutation writes `activity_log` in the same transaction. UUID v4 ids (`util::new_id`),
  timestamps via `util::now_iso` (UTC, ms, `Z`); timestamps from the frontend are normalized
  to that form (`chrono::DateTime::parse_from_rfc3339` → UTC → `to_rfc3339_opts(Millis, true)`).
- New migration files are named with a timestamp after every file in
  `crates/clueless-core/migrations/`; then `touch crates/clueless-core/src/lib.rs` (sqlx
  caches migrations). Never edit an applied migration.
- i18n en + sv for every string; no literal strings in `src/features/**`. Tokens only (no raw
  palette classes or hex). House controls only (`Picker`, `DateCell` from
  `@/features/boards/ListCells`; `Button`, `IconButton`, `TextInput` from `@/features/ui`);
  never a native select, date/time input or checkbox.
- No network, no new dependency.
- Bump `MOCK_DB_VERSION` by one in each task that changes the mock DB shape (Tasks 1 and 3).
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before `pnpm lint` / `pnpm build` (they write `frontend/.next`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if something listens, do not stop it: skip them, run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit` instead
  and say so. `pnpm test:e2e` reuses a running server and is safe.
- `cargo fmt -p clueless-core` only (never `--all`). No new clippy warnings
  (`clueless-core` is `-D warnings`).
- Never delete or touch files in `~/Library/Application Support/io.github.ewennersten.clueless/`
  (model files included).
- Work on `main`. Commit messages in English, ending with exactly
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- Copy (en / sv), used verbatim:
  - `task.dependencies` "Dependencies" / "Beroenden"; `task.blockedBy` "Blocked by" /
    "Blockeras av"; `task.blocks` "Blocks" / "Blockerar"; `task.addBlocker` "Add a blocking
    task" / "Lägg till en blockerande uppgift"; `task.addBlocked` "Add a task it blocks" /
    "Lägg till en uppgift den blockerar"; `task.removeLink` "Remove {{title}}" /
    "Ta bort {{title}}".
  - `card.blocked` "Blocked" / "Blockerad"; `list.field.blocked` "Blocked" / "Blockerad".
  - `time.title` "Time" / "Tid"; `time.total` "Total {{duration}}" / "Totalt {{duration}}";
    `time.start` "Start timer" / "Starta tidtagning"; `time.stop` "Stop timer" /
    "Stoppa tidtagning"; `time.running` "Running" / "Pågår"; `time.add` "Add time" /
    "Lägg till tid"; `time.edit` "Edit time" / "Ändra tid"; `time.date` "Date" / "Datum";
    `time.duration` "Duration (h:mm or minutes)" / "Tid (h:mm eller minuter)";
    `time.invalidDuration` "Enter h:mm or minutes, up to 24 hours." /
    "Skriv h:mm eller minuter, högst 24 timmar."; `time.deleteEntry` "Delete entry" /
    "Radera posten"; `time.deleted` "Time entry deleted" / "Tidsposten raderad";
    `time.runningOn` "Timer running: {{title}}" / "Tidtagning pågår: {{title}}".
    Save uses `common.save`, Undo `task.undo`.
  - `activity.dependency.added` "Blocking task added" / "Blockerande uppgift tillagd";
    `activity.dependency.removed` "Blocking task removed" / "Blockerande uppgift borttagen";
    `activity.time_entry.timer_started` "Timer started" / "Tidtagning startad";
    `activity.time_entry.timer_stopped` "Timer stopped" / "Tidtagning stoppad";
    `activity.time_entry.added` "Time added" / "Tid tillagd"; `activity.time_entry.updated`
    "Time edited" / "Tid ändrad"; `activity.time_entry.deleted` "Time deleted" / "Tid raderad".
  - `errors.dependency_self` "A task can't block itself." / "En uppgift kan inte blockera sig
    själv."; `errors.dependency_cycle` "That would make the tasks wait for each other." /
    "Då skulle uppgifterna vänta på varandra."; `errors.task_in_trash` "That task is in the
    trash." / "Uppgiften ligger i papperskorgen."; `errors.invalid_time` "That time isn't
    valid." / "Tiden är inte giltig."; `errors.invalid_time_range` "The end must be after the
    start." / "Slutet måste vara efter starten."; `errors.timer_running` "Stop the timer
    first." / "Stoppa tidtagningen först."

## Review Focus

1. A trashed blocker must not block, and restoring it must bring the link and the "Blocked"
   chip back (users trash and undo all the time). Tests in Task 1 (Rust) and Task 2 (e2e).
2. A cycle through three or more tasks is refused and leaves no row and no activity behind.
   Test in Task 1 (`self_and_cycles_are_rejected`, plus a step in
   `failed_mutations_leave_no_activity`).
3. Stopping a timer in the same millisecond it started (a double click on Start/Stop) must
   succeed, not fail `invalid_time_range`. Test in Task 3.
4. A running timer survives a reload/restart and keeps counting from its stored start.
   Test in Task 4 (`page.reload()` with the persisted mock DB).
5. A manual entry for a chosen date stays on that local date (noon rule), also for
   "yesterday" and in the edit path that keeps the time of day. Test in Task 4.

---

### Task 1: Dependencies in the domain, commands and mock

**Files:**
- Create: `crates/clueless-core/migrations/<timestamp>_task_dependencies.sql` (the spec's
  `task_dependencies` table and index)
- Create: `crates/clueless-core/src/repo/dependencies.rs`; register in `repo/mod.rs`
- Modify: `crates/clueless-core/src/model.rs` (`TaskSummary.blocked`, `TaskDetail.blocked_by`, `TaskDetail.blocks`)
- Modify: `crates/clueless-core/src/repo/tasks.rs` (`summaries`, `detail`)
- Modify: `crates/clueless-core/src/repo/views.rs:11-12` (`FIELDS`, `GROUP_FIELDS` + `"blocked"`)
- Modify: `crates/clueless-core/src/store.rs` (two methods)
- Modify: `frontend/src-tauri/src/clueless_commands.rs`, `frontend/src-tauri/src/lib.rs`
- Modify: `frontend/src/lib/api/clueless.ts`, `frontend/src/mocks/engine.ts`, `frontend/src/mocks/clueless-mock.ts`, `frontend/src/mocks/seed.ts`
- Modify (keep the build green): the hand-built `TaskSummary` literals — `frontend/src/features/tasks/TaskPanel.tsx:400` gets `blocked: task.completedAt === null && detail.blockedBy.some((b) => b.completedAt === null)`, `frontend/src/features/properties/PropertyLibrary.tsx:167` gets `blocked: false`
- Modify: `frontend/tests/e2e/smoke.spec.ts:287-320` (the seed property is renamed)
- Regenerate: `frontend/src/bindings/*` (`pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend bindings`)
- Test: `crates/clueless-core/tests/dependencies.rs` (new), `tests/list_settings.rs`, `tests/activity.rs`

**Interfaces:**
- Produces (Rust `Store`):
  - `task_dependency_add(&self, blocker_id: String, blocked_id: String) -> Result<()>`
  - `task_dependency_remove(&self, blocker_id: String, blocked_id: String) -> Result<()>`
- Produces (model): `TaskSummary.blocked: bool`; `TaskDetail.blocked_by: Vec<Task>`,
  `TaskDetail.blocks: Vec<Task>` (trashed tasks left out, ordered by link `created_at`, then rowid).
- Produces (commands, same names and shapes; TS client):
  `clueless.tasks.addDependency(blockerId: string, blockedId: string)`,
  `clueless.tasks.removeDependency(blockerId: string, blockedId: string)`; both resolve `null`.
- Error codes: `not_found` (either task), `dependency_self`, `dependency_cycle`.

Rules (Rust and mock):
- `blocked` = the task's `completed_at` is null and it has a blocker with `completed_at`
  and `deleted_at` both null. Computed in bulk in `tasks::summaries` (one query over
  `json_each`, like the checklist counts).
- `add`: both tasks must exist (`tasks::get`, trashed ones included); same id →
  `dependency_self`; a cycle exists when `blocker_id` is reachable from `blocked_id` along
  "blocks" links (all links, trashed tasks' included):
  ```sql
  WITH RECURSIVE down(id) AS (
    SELECT blocked_id FROM task_dependencies WHERE blocker_id = :blocked
    UNION SELECT d.blocked_id FROM task_dependencies d JOIN down ON d.blocker_id = down.id)
  SELECT 1 FROM down WHERE id = :blocker
  ```
  → `dependency_cycle`. An existing link: no-op, no activity. Otherwise insert and record
  activity `task_id` = blocked, entity `dependency`, entity id = blocker, action `added`,
  payload `{ "blockerId", "blockedId" }` (no titles).
- `remove`: both tasks must exist; a missing link is a no-op; else delete and record
  `removed` with the same shape.
- The mock mirrors this with a `dependencies: { blockerId, blockedId, createdAt }[]` table
  and a BFS for the cycle; `LIST_FIELDS` / `LIST_GROUP_FIELDS` get `blocked`.
- Seed: rename the checkbox property "Blocked" to "On hold" (key `onHold`); add one link
  "Fix signup email that never arrives" blocks "Prepare the demo script".

- [ ] **Step 1: Write the failing tests** in `crates/clueless-core/tests/dependencies.rs`
  (helpers from `tests/common`: `store`, `board`, `task`, `on`):
  - `blocked_until_the_blocker_completes`: A blocks B on one board → in `board_view` B's
    summary `blocked == true`, A's `false`; `task_set_completed(A, true)` → B `false`;
    reopen A → `true`; complete B → B `false` (completed never blocked).
  - `detail_lists_both_directions`: `task_get(B).blocked_by` ids == `[A]`,
    `task_get(A).blocks` ids == `[B]`.
  - `links_work_across_boards_and_without_a_board`: A on board 1, B on board 2, C on no
    board; A blocks B and C blocks A → B blocked in board 2's view, A blocked in
    `tasks_list(TaskFilter::default())`.
  - `self_and_cycles_are_rejected`: `add(A, A)` errs `dependency_self`; with A→B and B→C,
    `add(C, A)` errs `dependency_cycle`; `task_dependencies` still has exactly 2 rows.
  - `adding_twice_and_removing_a_missing_link_change_nothing`: second `add(A, B)` and
    `remove(B, A)` are `Ok` and add no `activity_log` rows.
  - `trash_hides_links_and_restore_brings_them_back`: A blocks B; `tasks_trash([A])` → B
    not blocked, `task_get(B).blocked_by` empty; `tasks_restore([A])` → both back.
  - `delete_forever_removes_links`: A blocks B; trash and `tasks_delete_forever([A])` →
    `SELECT COUNT(*) FROM task_dependencies` is 0 and B is not blocked.
  - `unknown_task_is_not_found`: `add(A, "missing")` errs `not_found`.
  - In `list_settings.rs`: `blocked_is_a_list_field`: settings sorting, filtering
    (`is`, `true`) and grouping by `"blocked"` save and read back.
  - In `activity.rs`: `logged!(s, "dependency", "task_dependency_add", …)` and
    `task_dependency_remove`; in `failed_mutations_leave_no_activity` a refused cycle.
- [ ] **Step 2: Run** `cargo test -p clueless-core --test dependencies`
  Expected: compile errors (the `Store` methods don't exist).
- [ ] **Step 3: Implement** the migration, model fields, `repo/dependencies.rs`
  (`add`, `remove`, `blocked_ids(conn, ids_json) -> HashSet<String>`, `links_for_task(conn, id) -> (Vec<Task>, Vec<Task>)`),
  the `summaries`/`detail` additions, `FIELDS`/`GROUP_FIELDS`, and the `Store` methods.
- [ ] **Step 4: Run** `cargo test -p clueless-core`. Expected: all pass. Then
  `cargo fmt -p clueless-core` and `cargo clippy -p clueless-core --all-targets -- -D warnings`.
- [ ] **Step 5: Wire** the commands (`clueless_commands.rs`, `lib.rs`), the client, the mock
  (table, both commands, `blocked` in `summaries`, the detail fields, list fields,
  `MOCK_DB_VERSION` + 1), the seed changes, the two TS literals, smoke.spec's "Blocked" →
  "On hold", and regenerate the bindings. Add to the mock self-check in `clueless-mock.ts`:
  a link makes the blocked task `blocked` in `board_view`; completing the blocker clears it;
  `add` of a three-task cycle fails `dependency_cycle`; trashing the blocker clears
  `blocked`.
- [ ] **Step 6: Verify** `cargo test -p clueless --lib` (drift test), the lint/build or tsc
  step per Global Constraints, `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend check:i18n`,
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e`. Expected: all pass.
- [ ] **Step 7: Commit** — "Dependencies: blocked-by links in the domain, commands and mock".

### Task 2: Dependencies in the drawer, on cards and in the list

**Files:**
- Create: `frontend/src/features/tasks/Dependencies.tsx`
- Modify: `frontend/src/features/tasks/TaskPanel.tsx` (section after `<Checklist>`; new prop `onOpenTask?: (id: string) => void`)
- Modify: the four `TaskPanel` callers to pass `onOpenTask={setOpenTask}`: `features/boards/BoardPage.tsx:320`, `features/tasks/AllTasksPage.tsx:158`, `features/trash/TrashPage.tsx:118`, `features/people/PeoplePage.tsx:275`
- Modify: `frontend/src/features/tasks/TaskCard.tsx` (the chip in the meta row)
- Modify: `frontend/src/features/boards/listFields.ts` (`FieldKind` + `'blocked'`, `fieldsOf` after `completed`, `groupable`, `opsFor` → `['is']`, `rawValue` → `card.blocked`, `sortKey` and `groupCards` like `completed`)
- Modify: `frontend/src/features/boards/ListView.tsx` (`widthOf` 72px, group label like `completed`), `ListCells.tsx` (`Cell` case `blocked`: read-only lock icon), `ListToolbar.tsx:41` (`blocked` uses the check control)
- Modify: `frontend/src/i18n/locales/en.json`, `sv.json`
- Modify: `docs/SPEC.md` (§2 "Dependencies" subsection replacing that part of "Phase 3 extras"; `blocked` in "Views"; §5 schema line `task_dependencies(blocker_id, blocked_id, created_at)`)
- Test: `frontend/tests/e2e/dependencies.spec.ts` (new; follow `helpers.ts` and `trash.spec.ts`)

**Interfaces:**
- Consumes: Task 1's client calls and DTO fields.
- Produces: `Dependencies({ taskId, blockedBy, blocks, onOpenTask }: { taskId: string; blockedBy: Task[]; blocks: Task[]; onOpenTask?: (id: string) => void })`.

Rules:
- Two lists under the heading `task.dependencies`, sub-headed `task.blockedBy` and
  `task.blocks`. A row: a done/open dot (`bg-success` when completed), the title (a button
  calling `onOpenTask(id)`, plain text without it, struck through when completed) and an
  `IconButton` labelled `task.removeLink` with the title.
- Each list ends with a `Picker` (label `task.addBlocker` / `task.addBlocked`) whose items
  are `clueless.tasks.list({})` minus completed tasks, the task itself and tasks already in
  that list, rendered with the board marks as in `CommandPalette.tsx:137-142`. Picking calls
  `addDependency(picked, taskId)` for "Blocked by" and `addDependency(taskId, picked)` for
  "Blocks" through `useMutate` (errors toast as `errors.<code>`). Give `Picker` an optional
  `className` for its popover width so titles fit (e.g. 320 px); default unchanged.
- Card chip: when `card.blocked`, a chip with a `Lock` icon and `card.blocked` in the meta
  row before the due chip, in existing tokens, visibly different from the overdue (danger
  fill) and today (warning fill) due chips. Not a card field; no empty place.
- List: the `blocked` cell shows a `Lock` icon with `aria-label` `card.blocked` when
  blocked, nothing otherwise; it is not editable.

- [ ] **Step 1: Write the failing e2e tests** in `dependencies.spec.ts`:
  - `the seeded link shows on the card and in the drawer`: on Product launch, the card
    "Prepare the demo script" has text "Blocked"; open it → "Blocked by" lists
    "Fix signup email that never arrives"; click that title → the drawer shows that task
    and its "Blocks" lists "Prepare the demo script".
  - `completing the blocker unblocks`: complete "Fix signup email that never arrives" from
    its card's check → "Prepare the demo script" card has no "Blocked".
  - `link across boards and remove it`: open a Home task ("Att göra" column), "Add a
    blocking task" → pick "Write launch announcement" → its Home card shows "Blocked";
    remove the link with "Remove Write launch announcement" → no "Blocked".
  - `a cycle is refused`: open "Fix signup email that never arrives", "Add a blocking task"
    → pick "Prepare the demo script" → toast "That would make the tasks wait for each
    other."; its "Blocked by" list stays empty.
  - `completing a blocked task asks nothing`: click the check of "Prepare the demo script"
    → no dialog; the card is completed and shows no "Blocked".
  - `a trashed blocker does not block`: open "Fix signup email that never arrives", ⋯ →
    Delete → "Prepare the demo script" shows no "Blocked"; Undo in the toast → it shows
    "Blocked" again (Review Focus 1).
  - `filter and group the list by blocked`: Product launch list view; add filter Blocked
    is checked → only "Prepare the demo script" remains; group by Blocked → groups
    "Checked" and "Not checked" without the filter.
- [ ] **Step 2: Run** `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e -- dependencies.spec.ts`
  Expected: FAIL (no section, chip or field yet).
- [ ] **Step 3: Implement** the component, chip, list field, callers' `onOpenTask`, i18n keys,
  and the SPEC changes.
- [ ] **Step 4: Verify** the spec file passes; then the lint/build or tsc step, `check:i18n`,
  `check:style`, the full `test:e2e`.
- [ ] **Step 5: Commit** — "Dependencies: drawer section, blocked chip on cards, blocked list field".

### Task 3: Time entries and the timer in the domain, commands and mock

**Files:**
- Create: `crates/clueless-core/migrations/<timestamp>_time_entries.sql` (the spec's `time_entries` table and both indexes)
- Create: `crates/clueless-core/src/repo/time_entries.rs`; register in `repo/mod.rs`
- Modify: `crates/clueless-core/src/model.rs` (`TimeEntry`, `RunningTimer`, `TaskDetail.time_entries`)
- Modify: `crates/clueless-core/src/repo/tasks.rs` (`detail`; `set_deleted` stops the timer when trashing)
- Modify: `crates/clueless-core/src/repo/completion.rs` (completing stops the timer)
- Modify: `crates/clueless-core/src/store.rs` (six methods)
- Modify: `frontend/src-tauri/src/clueless_commands.rs`, `frontend/src-tauri/src/lib.rs`
- Modify: `frontend/src/lib/api/clueless.ts`, `frontend/src/mocks/engine.ts`, `frontend/src/mocks/clueless-mock.ts`, `frontend/src/mocks/seed.ts`
- Regenerate: `frontend/src/bindings/*`
- Test: `crates/clueless-core/tests/time_tracking.rs` (new), `tests/activity.rs`

**Interfaces:**
- Produces (model): `TimeEntry { id: String, task_id: String, started_at: String, ended_at: Option<String>, created_at: String, updated_at: String }`;
  `RunningTimer { entry: TimeEntry, title: String }`; `TaskDetail.time_entries: Vec<TimeEntry>`
  (newest `started_at` first).
- Produces (Rust `Store`):
  - `timer_start(&self, task_id: String) -> Result<TimeEntry>`
  - `timer_stop(&self) -> Result<Option<TimeEntry>>`
  - `timer_current(&self) -> Result<Option<RunningTimer>>`
  - `time_entry_add(&self, task_id: String, started_at: String, ended_at: String) -> Result<TimeEntry>`
  - `time_entry_update(&self, id: String, started_at: String, ended_at: String) -> Result<TimeEntry>`
  - `time_entry_delete(&self, id: String) -> Result<()>`
- Produces (commands, same names; TS client): `clueless.timer.start(taskId)`,
  `clueless.timer.stop()`, `clueless.timer.current()`, `clueless.time.add(taskId, startedAt, endedAt)`,
  `clueless.time.update(id, startedAt, endedAt)`, `clueless.time.delete(id)`.
- Produces (repo, for trash and completion): `time_entries::stop_for_task(conn, task_id: &str) -> Result<()>`.
- Error codes: `not_found` (entity `time_entry` or `task`), `task_in_trash`, `invalid_time`,
  `invalid_time_range`, `timer_running`.

Rules (Rust and mock):
- `timer_start`: task must exist; trashed → `task_in_trash`; if the running entry is this
  task's, return it unchanged (no activity); else stop the running entry (any task) at now,
  insert a new one with `started_at` = now, `ended_at` NULL. Activity on the entry's task,
  entity `time_entry`, entity id = entry id: `timer_stopped` for the old, `timer_started`
  for the new.
- `timer_stop`: no running entry → `Ok(None)`, no activity; else `ended_at` = now (never
  before `started_at`), `timer_stopped`.
- `stop_for_task` stops that task's running entry if any (`timer_stopped`); called from
  `tasks::set_deleted` when trashing and from `completion::set_completed` when completing.
- `add`/`update`: parse both with RFC 3339 (`invalid_time`), normalize to `now_iso` form,
  `ended_at` > `started_at` else `invalid_time_range`; `update` of a running entry →
  `timer_running`. Activity `added` payload `{ "ms": n }`, `updated` with `Changes` of
  `startedAt`/`endedAt`, `deleted` payload `{ "ms": n }` (0 for a running entry).
- The mock gets a `timeEntries: TimeEntry[]` table with the same rules (`MOCK_DB_VERSION` + 1).
- Seed: two finished entries on "Fix signup email that never arrives" via `time_entry_add`
  (1 h 30 min two days ago and 45 min yesterday, both starting at 10:00 local); no running timer.

- [ ] **Step 1: Write the failing tests** in `crates/clueless-core/tests/time_tracking.rs`:
  - `one_timer_runs_at_a_time`: `timer_start(A)` then `timer_start(B)` → A's entry has
    `ended_at.is_some()`; `timer_current()` is B's entry with `title` == B's title;
    `SELECT COUNT(*) FROM time_entries WHERE ended_at IS NULL` is 1.
  - `starting_the_running_task_again_changes_nothing`: second `timer_start(A)` returns the
    same id and adds no activity row.
  - `stop_ends_the_entry_and_is_harmless_when_idle`: `timer_start(A)` immediately followed
    by `timer_stop()` is `Ok(Some(e))` with `e.ended_at >= e.started_at` (Review Focus 3);
    `timer_current()` is `None`; another `timer_stop()` is `Ok(None)` and adds no activity.
  - `manual_entries`: add `("2026-11-09T11:00:00.000Z", "2026-11-09T12:30:00.000Z")` and a
    later one; `task_get(A).time_entries` is newest first; `update` to 45 min reads back;
    `delete` removes it; `add` with equal start and end errs `invalid_time_range`; with
    `"yesterday"` errs `invalid_time`; `update` of the running entry errs `timer_running`;
    `delete("missing")` errs `not_found`.
  - `times_are_normalized_to_utc`: `add(A, "2026-11-10T10:00:00+01:00", "2026-11-10T11:00:00+01:00")`
    stores `started_at == "2026-11-10T09:00:00.000Z"`.
  - `trash_and_complete_stop_the_timer`: `timer_start(A)`, `tasks_trash([A])` →
    `timer_current()` is `None`, A's entry ended; `tasks_restore([A])` → still `None`;
    `timer_start(A)` while trashed errs `task_in_trash` (trash it again first);
    `timer_start(B)`, `task_set_completed(B, true)` → `None`; moving C's card into "Done"
    (`task_move`) while C runs → `None`.
  - `delete_forever_removes_entries`: entries on A; trash and delete for good →
    `SELECT COUNT(*) FROM time_entries` is 0.
  - In `activity.rs`: `logged!` steps with entity `"time_entry"` for `timer_start`,
    `timer_stop`, `time_entry_add`, `time_entry_update`, `time_entry_delete`.
- [ ] **Step 2: Run** `cargo test -p clueless-core --test time_tracking`
  Expected: compile errors.
- [ ] **Step 3: Implement** the migration, model, repo module, the two hooks into trash and
  completion, and the `Store` methods.
- [ ] **Step 4: Run** `cargo test -p clueless-core`, then `cargo fmt -p clueless-core` and
  clippy as in Task 1. Expected: all pass, clean.
- [ ] **Step 5: Wire** the commands, client (groups `timer` and `time` next to `tasks`), the
  mock and the seed; regenerate bindings. Mock self-check additions: starting B stops A;
  `time_entry_add` with end ≤ start fails `invalid_time_range`; trashing the running task
  stops the timer.
- [ ] **Step 6: Verify** as in Task 1 Step 6.
- [ ] **Step 7: Commit** — "Time tracking: entries and one app-wide timer in the domain, commands and mock".

### Task 4: Time in the drawer and the running timer in the top bar; docs

**Files:**
- Create: `frontend/src/features/time/duration.ts`, `frontend/src/features/time/useRunningTimer.ts`, `frontend/src/features/time/TimeSection.tsx`, `frontend/src/features/time/RunningTimerPill.tsx`
- Modify: `frontend/src/features/tasks/TaskPanel.tsx` (`<TimeSection>` after `<Dependencies>`)
- Modify: `frontend/src/components/shell/AppShell.tsx:212` (`<RunningTimerPill />` before the date)
- Modify: `frontend/src/i18n/locales/en.json`, `sv.json`
- Modify: `docs/SPEC.md` (§2 "Time tracking" subsection; remove "Phase 3 extras" once both parts are covered, keeping reminders/recurrence wording if project 2 left any; §5 schema line `time_entries(id, task_id, started_at, ended_at, created_at, updated_at)`), `docs/ROADMAP.md` (per the spec's Docs changes), `docs/HANDOVER.md` (manual checks below)
- Test: `frontend/tests/e2e/time.spec.ts` (new)

**Interfaces:**
- Consumes: Task 3's client calls and DTOs; `DateCell` (`ListCells.tsx:222`).
- Produces:
  - `parseDuration(text: string): number | null` — ms; accepts `^\d+$` (minutes) or
    `^\d+:[0-5]\d$` (h:mm), trimmed; `null` unless 1 min ≤ result ≤ 24 h.
  - `formatDuration(ms: number): string` — `h:mm`, minutes floored (`5_400_000` → `"1:30"`).
  - `formatElapsed(ms: number): string` — `h:mm:ss`.
  - `noonOn(ymd: string): Date` — local 12:00 of `YYYY-MM-DD`; `withDate(iso: string, ymd: string): Date` —
    the same local time of day on `ymd` (the edit path).
  - `useRunningTimer(): { timer: RunningTimer | null; elapsed: number }` — reads
    `clueless.timer.current()` with `useCluelessQuery`; `elapsed` = now − `started_at`,
    re-rendered every 1000 ms only while a timer runs.
  - `TimeSection({ taskId, entries, trashed }: { taskId: string; entries: TimeEntry[]; trashed: boolean })`.
  - `RunningTimerPill()` — renders nothing when no timer runs.

Rules:
- `TimeSection`: heading `time.title`, then `time.total` (finished entries plus the live
  elapsed of this task's running entry), and a `Button` `time.start` / `time.stop`
  (`time.stop` when the running timer is this task's; hidden when `trashed`). Rows: date
  (the drawer's date format), `formatDuration` or `time.running` + `formatElapsed` for the
  running one, an edit `IconButton` (`time.edit`, finished entries only) and a delete
  `IconButton` (`time.deleteEntry`). Delete → toast `time.deleted`, duration 8000, action
  `task.undo` → `time.add(taskId, startedAt, endedAt)` with the deleted entry's times.
- "Add time" / edit popover (Radix popover like `AddToBoard`): `DateCell` (default today,
  or the entry's local date), a `TextInput` labelled `time.duration` (prefilled with
  `formatDuration` when editing), `time.invalidDuration` shown and `common.save` disabled
  while `parseDuration` is `null`. Save: add → `startedAt = noonOn(date)`; edit →
  `startedAt = withDate(entry.startedAt, date)`; `endedAt = startedAt + duration`, both
  `toISOString()`.
- `RunningTimerPill`: a rounded pill in the top bar with a `Timer` icon, the title (button,
  `aria-label` `time.runningOn`, `router.push('/?task=' + id)`), `formatElapsed(elapsed)` in
  `tabular-nums`, and an `IconButton` `time.stop` → `clueless.timer.stop()`.
- HANDOVER manual checks (browser mock and Tauri app):
  - (n) Dependencies: on a board, open a task and add a blocking task from another board;
    the card shows "Blocked"; complete the blocker → the chip goes; add a link back the
    other way → refused; trash the blocker and Undo → the chip goes and comes back; in the
    list view filter Blocked.
  - (o) Time: start a timer in a drawer, check the top-bar pill on another page; start one
    on another task → the first stops; quit the app and start it again → the pill is back
    and still counting; stop it; add 1:30 for yesterday, edit it to 45, delete it and Undo;
    complete a task with a running timer → it stops.

- [ ] **Step 1: Write the failing e2e tests** in `time.spec.ts`:
  - `start and stop from the drawer`: open "Set up a public status page", `time.start` →
    the top-bar pill shows the title and `/^0:00:0\d$/`; `time.stop` in the pill → the pill
    is gone; the drawer lists one entry `0:00`.
  - `one timer at a time`: start on task A, open task B and start → the pill shows B's
    title; A's drawer shows no `time.running` row.
  - `the seeded entries add up`: open "Fix signup email that never arrives" → `time.total`
    reads "Total 2:15".
  - `add, edit and delete by hand`: on a task without entries, Add time, type `1:30`, Save
    → a row `1:30` dated today and "Total 1:30"; edit it, pick yesterday in the calendar,
    type `45`, Save → the row reads `0:45` with yesterday's date (Review Focus 5); delete →
    toast `time.deleted`; Undo → the `0:45` row is back with yesterday's date.
  - `invalid durations are refused`: for each of `abc`, `0`, `1:75`, `25:00` the hint
    `time.invalidDuration` shows and Save is disabled.
  - `the timer survives a reload`: start a timer, `page.reload()` → the pill is still there
    and its seconds keep increasing (`expect.poll`) (Review Focus 4).
  - `trashing or completing the running task stops the timer`: start on a task, ⋯ → Delete
    → no pill; start on another, click its completion check → no pill.
  - `the pill opens the task`: start on a task, go to `/people`, click the pill's title →
    URL is `/?task=<id>` and the drawer shows that task.
- [ ] **Step 2: Run** `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e -- time.spec.ts`
  Expected: FAIL.
- [ ] **Step 3: Implement** the helpers, hook, section, pill, i18n keys and the docs.
- [ ] **Step 4: Verify** the spec file passes; then `cargo test -p clueless --lib`, the
  lint/build or tsc step, `check:i18n`, `check:style`, the full `test:e2e`.
- [ ] **Step 5: Commit** — "Time tracking: drawer section, running timer in the top bar; docs".
