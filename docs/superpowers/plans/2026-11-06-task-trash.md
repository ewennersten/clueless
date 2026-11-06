# Task trash and multi-select delete Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace task archiving with a trash: delete one or many tasks (Undo right after),
find them in a Trash page, restore them where they were, or delete them for good.

**Architecture:** `tasks.archived_at` is renamed `deleted_at` (= in the trash). Five bulk
commands in `clueless-core` replace `task_set_archived`; the browser mock mirrors them. The
UI gets a shared selection hook and selection bar (list view, All tasks, Kanban ⌘-click), a
trash undo toast, a delete-for-good confirmation, and a `/trash` page in the rail.

**Tech Stack:** Rust (sqlx, SQLite), Tauri 2 commands, ts-rs bindings, Next.js 14 / React 18,
Tailwind tokens, react-i18next, Playwright against the browser mock.

**Spec:** `docs/superpowers/specs/2026-11-06-task-trash-design.md`

## Global Constraints

- Read `CLAUDE.md` (repo root) first. SPEC is the source of truth for product behavior.
- Commands are typed and added to `frontend/src-tauri/src/clueless_commands.rs`, its
  registration in `frontend/src-tauri/src/lib.rs`, `CluelessCommands` in
  `frontend/src/lib/api/clueless.ts` and the browser mock in the same change (a Rust test in
  `clueless_commands.rs` fails if they drift). Errors are `CommandError { code, message }`.
- Every mutation writes `activity_log` in the same transaction.
- i18n en + sv for every string; no literal strings in `src/features/**`. Tokens only (no raw
  palette classes or hex). House controls only (`Checkbox`, `Button`, `Modal` from
  `@/features/ui`); never native checkboxes, selects or dialogs.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before `pnpm lint` / `pnpm build` (they write `frontend/.next`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if something listens, skip them, run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit` instead
  and say so. `pnpm test:e2e` is always safe.
- `cargo fmt -p clueless-core` only (never `--all`). No new clippy warnings
  (`clueless-core` is `-D warnings`).
- Never delete or touch files in `~/Library/Application Support/io.github.ewennersten.clueless/`.
- Work on `main`. Commit messages in English, ending with exactly
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- Copy (en / sv), used verbatim:
  - `task.delete` "Delete" / "Radera"; `task.restore` "Restore" / "Återställ";
    `task.deleteForever` "Delete for good" / "Radera för gott";
    `task.trashedNote` "This task is in the trash" / "Uppgiften ligger i papperskorgen".
  - `trash.moved` (plural) one "Moved to the trash" / "Flyttad till papperskorgen",
    other "{{count}} tasks moved to the trash" / "{{count}} uppgifter flyttade till papperskorgen";
    `trash.undo` "Undo" / "Ångra".
  - `trash.confirmTitle` (plural) one "Delete the task for good?" / "Radera uppgiften för gott?",
    other "Delete {{count}} tasks for good?" / "Radera {{count}} uppgifter för gott?";
    `trash.confirmBody` "This can't be undone." / "Det går inte att ångra.";
    the confirm button uses the existing `common.delete`, the cancel button `common.cancel`
    (add it if missing: "Cancel" / "Avbryt").
  - `nav.trash` "Trash" / "Papperskorg"; `trash.title` "Trash" / "Papperskorg";
    `trash.count` (plural) one "1 task" / "1 uppgift", other "{{count}} tasks" / "{{count}} uppgifter";
    `trash.emptyTrash` "Empty trash" / "Töm papperskorgen";
    `trash.emptyState` "The trash is empty." / "Papperskorgen är tom.";
    `trash.deletedOn` "Deleted {{date}}" / "Raderad {{date}}".
  - `selection.count` "{{count}} selected" / "{{count}} markerade";
    `selection.clear` "Clear selection" / "Avmarkera";
    `selection.select` "Select {{title}}" / "Markera {{title}}";
    `selection.selectAll` "Select all" / "Markera alla".
  - Remove `task.archive`, `task.unarchive`, `task.archivedNote` (boards and properties keep
    their own archive keys).

## Review Focus

1. A task opened by URL after it was trashed (`/board?id=…&task=…`, the inbox toast's
   "Open"): the drawer shows the trashed note with Restore, never a blank or a crash. Test
   in Task 2.
2. ⌘-click on a Kanban card must neither open the drawer nor start a drag; a plain click
   after a ⌘-click selection opens the card and clears the selection. Test in Task 3.
3. A selection must never act on rows the user can't see: when a filter hides a selected
   row, the bar's count and the Delete action cover only visible rows. Test in Task 3.
4. Undo after a bulk delete restores exactly those tasks, in their old columns. Test in
   Task 3.
5. Delete for good and Empty trash: one click on the confirm button deletes once (busy
   guard); Empty trash is disabled when the trash is empty. Test in Task 4.

---

### Task 1: Trash in the domain and the command layer

**Files:**
- Create: `crates/clueless-core/migrations/20261106000000_task_trash.sql`
- Modify: `crates/clueless-core/src/model.rs` (`Task.archived_at` → `deleted_at`; remove `TaskFilter.include_archived`)
- Modify: `crates/clueless-core/src/repo/tasks.rs` (remove `set_archived`; add the trash functions)
- Modify: `crates/clueless-core/src/repo/views.rs:24`, `crates/clueless-core/src/repo/search.rs:31` (`archived_at` → `deleted_at`)
- Modify: `crates/clueless-core/src/repo/columns.rs` (`delete`) and `crates/clueless-core/src/repo/board_tasks.rs` (a placement-only move)
- Modify: `crates/clueless-core/src/store.rs` (replace `task_set_archived`)
- Modify: `frontend/src-tauri/src/clueless_commands.rs`, `frontend/src-tauri/src/lib.rs`
- Modify: `frontend/src/lib/api/clueless.ts`, `frontend/src/mocks/engine.ts`, `frontend/src/mocks/clueless-mock.ts`, `frontend/src/mocks/seed.ts`
- Modify (keep the build green): `frontend/src/features/tasks/TaskPanel.tsx`, `frontend/src/features/boards/BoardPage.tsx:79`
- Regenerate: `frontend/src/bindings/*` (`pnpm --dir … bindings`)
- Modify: `docs/SPEC.md` (§2 new "Trash" subsection after "One task, many boards"; schema line `tasks(… deleted_at …)`)
- Test: `crates/clueless-core/tests/trash.rs` (new), `crates/clueless-core/tests/rules.rs:710`, `crates/clueless-core/tests/activity.rs:277-284`

**Interfaces:**
- Produces (Rust `Store`):
  - `tasks_trash(&self, ids: Vec<String>) -> Result<Vec<Task>>`
  - `tasks_restore(&self, ids: Vec<String>) -> Result<Vec<Task>>`
  - `tasks_delete_forever(&self, ids: Vec<String>) -> Result<()>`
  - `trash_list(&self) -> Result<Vec<TaskSummary>>` (most recently trashed first)
  - `trash_empty(&self) -> Result<()>`
- Produces (commands, same names and shapes): `tasks_trash(ids: Vec<String>) -> Vec<Task>`,
  `tasks_restore(ids: Vec<String>) -> Vec<Task>`, `tasks_delete_forever(ids: Vec<String>) -> ()`,
  `trash_list() -> Vec<TaskSummary>`, `trash_empty() -> ()`. `task_set_archived` is gone.
- Produces (TS client): `clueless.tasks.trash(ids: string[])`, `clueless.tasks.restore(ids: string[])`,
  `clueless.tasks.deleteForever(ids: string[])`, `clueless.trash.list()`, `clueless.trash.empty()`.
  `Task.deletedAt: string | null` replaces `archivedAt`. `TaskFilter` has no `includeArchived`.
- Error codes: unknown id → the existing `not_found`; `tasks_delete_forever` on a task not
  in the trash → `not_in_trash`. Either way nothing in the batch changes.

Rules every implementation (Rust and mock) follows:
- Each command runs in one transaction; ids are de-duplicated; an empty list is a no-op.
- `tasks_trash` sets `deleted_at` = `updated_at` = now on tasks not already trashed;
  activity `trashed`, entity `task`. Already trashed: unchanged, no activity.
- `tasks_restore` clears `deleted_at` on trashed tasks; activity `restored`. Not trashed:
  unchanged, no activity.
- `tasks_delete_forever` checks every id is trashed first, then `DELETE FROM tasks`
  (the cascades and the FTS trigger clean up); activity `deleted`, entity `task`,
  `task_id` = the id, payload `{ "title": <title> }`, written before the delete.
- `trash_empty` = `tasks_delete_forever` over every trashed task.
- Column delete: "not empty" (`column_not_empty`) counts only tasks with
  `deleted_at IS NULL`. Visible cards move to the target as today. Trashed tasks in the
  column move to the end of the target column, or with no target to the end of the
  board's first remaining column by position; with no remaining column their placement on
  that board is deleted. Trashed tasks move **placement only**: no completion rules, no
  `completed_at` change (a `board_tasks` helper that reuses `move_task`'s end-of-column
  position key without its completion step).

- [ ] **Step 1: Write the failing tests** in `crates/clueless-core/tests/trash.rs`, using the
  helpers in `tests/common` (`store`, `board`, `task`, `on`; read them first):
  - `trashed_task_is_hidden_everywhere`: a task "Budget" on board B, assigned to a person;
    after `tasks_trash` it is missing from `tasks_list(TaskFilter::default())`,
    `tasks_list` filtered by that assignee, `board_view(B)` cards and
    `search_tasks("budget")`; `trash_list()` returns it; `task_get` still returns it with
    `deleted_at.is_some()`.
  - `restore_puts_it_back_where_it_was`: a task on two boards, the middle card of a
    column on one; record `(board_id, column_id, position)` of its memberships; trash then
    restore; memberships are identical and `deleted_at` is `None`.
  - `bulk_commands_are_all_or_nothing`: `tasks_trash(vec![a, "missing"])` errs with
    code `not_found` and `a` is not trashed; `tasks_delete_forever(vec![trashed, untrashed])`
    errs with `not_in_trash` and both still exist.
  - `trash_and_restore_are_idempotent`: trashing a trashed task keeps its first
    `deleted_at` and adds no activity row; restoring an untrashed task adds none.
  - `delete_forever_removes_the_task_and_its_data`: a trashed task with a comment, a
    checklist item, a property value, a card-field override and a placement; after
    `tasks_delete_forever` `task_get` errs `not_found` and `SELECT COUNT(*)` for that id is 0
    in `comments`, `checklist_items`, `task_property_values`, `task_card_fields`,
    `board_tasks` and `tasks_fts`; `activity_log` has a row with `action = 'deleted'`,
    `task_id` = the id and the title in the payload.
  - `delete_forever_keeps_the_suggestion_and_meeting`: accept a suggestion into a task (the
    setup in `tests/suggestions.rs` shows how), trash it, delete it for good; the suggestion
    row exists with `task_id` NULL and the meeting still exists.
  - `trash_empty_deletes_only_trashed_tasks`: `a` trashed, `b` not; after `trash_empty`
    `a` is gone and `b` remains; `trash_list()` is empty.
  - `column_delete_ignores_trashed_cards`: (1) column X holds only a trashed task, the
    board's first other column marks complete; `column_delete(X, None)` succeeds; the
    task's placement on that board is in that first column and `completed_at` is `None`.
    (2) column Y holds a visible and a trashed task; `column_delete(Y, None)` errs
    `column_not_empty`; with target Z (marks complete) both move to Z and the trashed one's
    `completed_at` stays `None`. (3) If the store allows deleting a board's last column,
    deleting it with only a trashed task succeeds and the restored task has no membership
    on that board.
  - Update `rules.rs:710` to `tasks_trash(vec![id])`; replace the two `task_set_archived`
    entries in `activity.rs` with `tasks_trash`, `tasks_restore`, and (on a trashed task)
    `tasks_delete_forever` and `trash_empty`, each `logged!` with entity `"task"`.

- [ ] **Step 2: Run them to verify they fail**
  Run: `cargo test -p clueless-core --test trash`
  Expected: compile errors (the `Store` methods don't exist).

- [ ] **Step 3: Implement** the migration (`ALTER TABLE tasks RENAME COLUMN archived_at TO deleted_at;`),
  the model change, the repo functions and `Store` methods above, the column-delete rule,
  and remove `set_archived`. Replace the comment on `set_archived` with one on the trash
  functions. Keep board and property `archived_at` untouched.

- [ ] **Step 4: Run the core tests**
  Run: `cargo test -p clueless-core`
  Expected: all pass. Then `cargo fmt -p clueless-core` and
  `cargo clippy -p clueless-core --all-targets -- -D warnings` (clean).

- [ ] **Step 5: Wire the commands** in `clueless_commands.rs` and `lib.rs`, the client in
  `clueless.ts` (group `trash: { list, empty }` next to `tasks`), and the mock: the five
  commands in `engine.ts` with the same rules (including column delete), `clueless-mock.ts`
  dispatch, `MOCK_DB_VERSION` 14 → 15, `includeArchived` removed. In `seed.ts` the
  `archived` spec flag becomes `trashed` and calls `tasks_trash`. Add to the mock
  self-check in `clueless-mock.ts` (the function near line 224): trash hides a task from
  `tasks_list`, `board_view` and `search_tasks`; restore returns it to the same column;
  `tasks_delete_forever` on an untrashed task fails `not_in_trash`; a column holding only a
  trashed task deletes without a target.
  Minimal UI edits so it compiles: `TaskPanel.tsx` uses `task.deletedAt` and calls
  `clueless.tasks.trash([task.id])` / `restore([task.id])` (labels stay until Task 2);
  `BoardPage.tsx:79` uses `deletedAt`. Run `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend bindings`.

- [ ] **Step 6: Update `docs/SPEC.md`**: a "Trash" subsection in §2 with the rules of the
  spec's Data, Commands and Columns sections in product terms, and `deleted_at` in the
  schema line.

- [ ] **Step 7: Verify everything**
  Run: `cargo test -p clueless --lib` (the drift test passes), `cargo test -p clueless-core`,
  the lint/build or tsc step per Global Constraints, `pnpm --dir … check:i18n`,
  `pnpm --dir … test:e2e`. Expected: all pass.

- [ ] **Step 8: Commit** — "Tasks: a trash replaces archiving (domain, commands, mock)".

### Task 2: Delete from the drawer, Undo, and the trashed note

**Files:**
- Create: `frontend/src/features/tasks/useTrashTasks.ts`
- Create: `frontend/src/features/tasks/ConfirmDeleteForever.tsx`
- Modify: `frontend/src/features/tasks/TaskPanel.tsx` (⋯ menu ~line 464, archived note ~line 515)
- Modify: `frontend/src/i18n/en/*`, `frontend/src/i18n/sv/*` (wherever `task.*` lives)
- Test: `frontend/tests/e2e/trash.spec.ts` (new; follow `helpers.ts` and the language the other specs use)

**Interfaces:**
- Consumes: Task 1's `clueless.tasks.trash/restore/deleteForever`, `Task.deletedAt`.
- Produces:
  - `useTrashTasks(): (ids: string[]) => Promise<void>` — calls `trash(ids)` through
    `useMutate`, then a toast `t('trash.moved', { count: ids.length })` with duration 8000
    and action `t('trash.undo')` that calls `restore(ids)` (the same shape as
    `useUndoToast` in `meetings/CorrectionPrompt.tsx`).
  - `ConfirmDeleteForever({ open, count, onOpenChange, onConfirm }: { open: boolean; count: number; onOpenChange: (open: boolean) => void; onConfirm: () => Promise<void> })`
    — a house `Modal` titled `trash.confirmTitle` (count), body `trash.confirmBody`,
    buttons `common.cancel` and `common.delete` (danger/primary variant per `ui.tsx`); a
    `busy` state makes a second click a no-op; closes after `onConfirm` resolves.

- [ ] **Step 1: Write the failing e2e tests** in `trash.spec.ts`:
  - `delete from the drawer and undo`: open a seeded task on a board; ⋯ → `task.delete`;
    the drawer closes, the card is gone from its column, a toast shows `trash.moved` (one);
    click `trash.undo`; the card is back in the same column.
  - `a trashed task opened by URL shows the note`: trash a task through the drawer, then
    go to `/board?id=<board>&task=<task>`; the drawer shows `task.trashedNote` with
    `task.restore`; Restore → the note disappears and the card is back on the board.
  - `delete for good from the drawer asks first`: on a trashed task's drawer, click
    `task.deleteForever`; the dialog shows `trash.confirmTitle` (one); Cancel keeps the
    task; again and confirm → the drawer closes and the task is not in All tasks.
- [ ] **Step 2: Run** `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e -- trash.spec.ts`
  Expected: FAIL (the labels don't exist).
- [ ] **Step 3: Implement**: the ⋯ menu item shows `task.delete` (Trash2 icon) for an
  untrashed task → `useTrashTasks()([task.id])`, then close the drawer; for a trashed task
  it shows `task.restore`. The archived note becomes the trashed note with a `task.restore`
  button and a `task.deleteForever` button opening `ConfirmDeleteForever` (count 1;
  confirm → `deleteForever([id])`, then close the drawer). If the board page's drawer
  does not open a task that is not among the board's cards, make it load the task by id
  (Review Focus 1). Add the i18n keys; remove `task.archive`, `task.unarchive`,
  `task.archivedNote`.
- [ ] **Step 4: Verify**: the e2e file passes; then the lint/build or tsc step,
  `check:i18n`, `check:style`, and the full `test:e2e`.
- [ ] **Step 5: Commit** — "Tasks: delete from the drawer with Undo; trashed tasks show a note".

### Task 3: Select several and delete (list view, All tasks, Kanban)

**Files:**
- Create: `frontend/src/features/tasks/useSelection.ts`
- Create: `frontend/src/features/tasks/SelectionBar.tsx`
- Modify: `frontend/src/features/boards/ListView.tsx` (header row ~line 190, rows ~line 247)
- Modify: `frontend/src/features/tasks/AllTasksPage.tsx` (header ~line 90, rows ~line 104)
- Modify: `frontend/src/features/boards/KanbanView.tsx` (`SortableCard` ~line 111, `Shared`), `frontend/src/features/tasks/TaskCard.tsx` (a `marked` prop), `frontend/src/features/boards/BoardPage.tsx` (owns the board's selection)
- Modify: i18n en/sv (`selection.*`)
- Test: `frontend/tests/e2e/trash.spec.ts`

**Interfaces:**
- Consumes: `useTrashTasks` (Task 2).
- Produces:
  - `useSelection(visibleIds: string[], resetKey: string)` returning
    `{ ids: string[]; isSelected(id: string): boolean; toggle(id: string): void; setAll(on: boolean): void; clear(): void; allSelected: boolean; someSelected: boolean }`.
    `ids` is always the selected ids that are in `visibleIds` (pruned, in `visibleIds`
    order); `setAll(true)` selects exactly `visibleIds`; a change of `resetKey` clears it;
    Escape clears it (via `useWindowKeydown`, ignored while typing or a dialog is open).
  - `SelectionBar({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode })`
    — shown only when `count > 0`, absolutely positioned at the bottom centre of the view
    (`main` is `relative`), text `selection.count`, the action buttons as `children`, a
    clear `IconButton` labelled `selection.clear`. Used by Task 4 too.
  - `TaskCard` prop `marked?: boolean` — a selected ring in a brand token, distinct from the
    existing `selected` (open card) border.

Rules:
- List view and All tasks: a house `Checkbox` first in each row, `aria-label`
  `selection.select` with the title; the header gets one labelled `selection.selectAll`,
  checked when all visible rows are selected (indeterminate/mixed when some, if `Checkbox`
  supports it). The list view's checkbox goes before the completion check.
- Kanban: on the card title, ⌘-click (`event.metaKey`) calls `toggle` and
  `preventDefault`s, without opening; a plain click clears the selection and opens as
  today. Dragging is unchanged (one card).
- The reset key is the board id plus the view (Kanban/list) on the board page, and the
  filter state on All tasks. `visibleIds` is what the view renders after its filters.
- The bar's action is `task.delete` → `useTrashTasks()(selection.ids)`, then `clear()`.

- [ ] **Step 1: Write the failing e2e tests** in `trash.spec.ts`:
  - `select rows in the list view and delete them`: on a board's list view check two rows;
    the bar shows `selection.count` 2; Delete → both rows gone, one toast `trash.moved`
    (other, 2); Undo → both back in their old groups/columns.
  - `select all selects only what the filter shows`: on All tasks hide completed tasks
    (the existing toggle), click `selection.selectAll`; the count equals the visible rows.
    Then select a completed task with completed tasks shown, hide completed again → the
    bar count drops by one (Review Focus 3).
  - `⌘-click selects cards on the board`: ⌘-click two cards → both `marked`, the bar shows
    2, no drawer opens; Escape clears; ⌘-click one, then plain-click another → the drawer
    opens for that card and the bar is gone (Review Focus 2).
- [ ] **Step 2: Run** the e2e file. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the hook, the bar, and the three views per the rules above;
  add the i18n keys.
- [ ] **Step 4: Verify**: the e2e file passes; then the lint/build or tsc step,
  `check:i18n`, `check:style`, the full `test:e2e`.
- [ ] **Step 5: Commit** — "Tasks: select several in the list view, All tasks and Kanban, and delete them".

### Task 4: The Trash page

**Files:**
- Create: `frontend/src/app/trash/page.tsx` (same shape as `src/app/people/page.tsx`)
- Create: `frontend/src/features/trash/TrashPage.tsx`
- Modify: `frontend/src/components/shell/AppShell.tsx` (`NAV_BOTTOM`: `{ href: '/trash', labelKey: 'nav.trash', icon: Trash2 }` before Properties; no badge)
- Modify: i18n en/sv (`nav.trash`, `trash.*`)
- Modify: `docs/HANDOVER.md` (manual check), `docs/ROADMAP.md` (tick a matching item if one exists)
- Test: `frontend/tests/e2e/trash.spec.ts`

**Interfaces:**
- Consumes: `clueless.trash.list/empty`, `clueless.tasks.restore/deleteForever` (Task 1);
  `ConfirmDeleteForever`, `TaskPanel` (Task 2); `useSelection`, `SelectionBar` (Task 3).

Page:
- `PageHeader` titled `trash.title` with `trash.count` and an `trash.emptyTrash` button,
  disabled when the trash is empty; it opens `ConfirmDeleteForever` with the trash's count
  and confirms with `clueless.trash.empty()`.
- A table like All tasks: checkbox, title (a button that opens `TaskPanel` for that task,
  as All tasks does), the boards it is on (the same chips All tasks shows), and
  `trash.deletedOn` with the date formatted like All tasks' dates. Order as `trash_list`.
- `Empty` with `trash.emptyState` when there is nothing.
- `SelectionBar` actions: `task.restore` → `restore(ids)`; `task.deleteForever` → the
  confirmation (count = selected) → `deleteForever(ids)`; both clear the selection.

- [ ] **Step 1: Write the failing e2e tests** in `trash.spec.ts`:
  - `the seeded trashed task is in the trash`: the rail link `nav.trash` opens `/trash`;
    the seed's trashed task is listed with `trash.deletedOn`; it is not in All tasks.
  - `restore from the trash`: select it, `task.restore` → gone from the trash, present in
    All tasks.
  - `delete for good from the trash`: trash two tasks from a board, select both on
    `/trash`, `task.deleteForever` → the dialog says `trash.confirmTitle` (other, 2);
    Cancel keeps them; confirm (double-click the button) → both gone, and the trash count
    dropped by exactly 2 (Review Focus 5).
  - `empty the trash`: `trash.emptyTrash` → confirm → `trash.emptyState` shows and the
    button is disabled.
- [ ] **Step 2: Run** the e2e file. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the route, page, rail entry and i18n keys.
- [ ] **Step 4: Update docs**: HANDOVER gets a manual check — delete one task from the
  drawer and Undo; ⌘-click three cards and delete; restore one from the trash; delete one
  for good; empty the trash. ROADMAP: tick a matching item if one exists, add none.
- [ ] **Step 5: Verify**: the full `test:e2e`, the lint/build or tsc step, `check:i18n`,
  `check:style`, `cargo test -p clueless --lib`.
- [ ] **Step 6: Commit** — "Trash page: restore, delete for good, empty the trash".
