# Task trash and multi-select delete (2026-11-06)

## Why

The maintainer wants to delete tasks, not only archive them, and to delete several at
once. Today "Archive" on a task hides it from boards, lists, All tasks and search, and
nothing in the app shows archived tasks again: in practice it is a deletion with no way
back and no way to really get rid of the data. The maintainer's verdict: replace task
archiving with a trash.

The maintainer's database has 0 archived tasks of 11 (checked 2026-11-06), so the
switch loses nothing.

## What the maintainer decided

- **Archive for tasks is replaced by a trash.** Boards and properties keep their
  archive (archived boards are listed and can be reopened; that works).
- **The trash is its own entry in the side rail.**
- **The trash is emptied only by the user**, never automatically.
- **Several tasks can be selected and deleted at once**: in the board list view, in All
  tasks, and on the Kanban board (⌘-click).

## Goals

- Delete one task, or many, in two clicks, with Undo right after.
- Everything deleted can be found in the trash and restored to where it was, until the
  user deletes it for good or empties the trash.
- Deleting for good really removes the task and its data from the database.

## Non-goals

- Bulk actions other than delete (complete, move, assign). With archive gone, delete is
  the only bulk action.
- Shift-click range selection, keyboard shortcuts for delete, dragging several cards at
  once.
- Automatic emptying, retention settings.
- A trash for boards, columns, people, properties or meetings.

## Anti-goals

- A task that is gone for good after one misclick: moving to the trash never asks, but
  always offers Undo; deleting for good always asks.
- A trashed task that still shows up: on a board, in a list, in All tasks, in search or
  the ⌘K palette, on a person, in a column count or WIP limit, or as a target for
  completion moves.
- Data from a deleted task left behind (comments, checklist, property values,
  placements, search index).

## The design

### Data

- `tasks.archived_at` is renamed `tasks.deleted_at` (new migration; SQLite
  `RENAME COLUMN`). The DTO field becomes `Task.deletedAt`. A task with `deleted_at`
  set is **in the trash**. Every place that hides archived tasks today hides trashed
  ones (`views.rs`, `search.rs`, `tasks::list`, the frontend's `archivedAt` checks).
- A trashed task keeps everything: its placements on boards (column and position), its
  properties, checklist, comments, assignee, source. Restoring clears `deleted_at` and
  it is back where it was.
- Deleting for good is `DELETE FROM tasks`. The existing `ON DELETE CASCADE` foreign
  keys remove placements, property values, checklist, comments and card fields; the FTS
  delete trigger removes the search row; a suggestion that created the task keeps its
  row with `task_id` set to NULL (existing `ON DELETE SET NULL`). The task's
  activity rows hold its title, comments and edits, so they are deleted too (the log has
  no foreign key to tasks, so this is explicit, as in `meetings::delete`); one bare
  `deleted` row stays.

### Commands (replace `task_set_archived`)

All take a list of task ids and run in one transaction: if one id is unknown, nothing
changes (`not_found`). Each changed task writes one activity row.

- `tasks_trash(ids)`: sets `deleted_at` (now) on tasks not already in the trash.
  Activity `trashed`.
- `tasks_restore(ids)`: clears `deleted_at`. Activity `restored`.
- `tasks_delete_forever(ids)`: only for tasks in the trash; a task not in the trash is
  an error (`not_in_trash`) and nothing changes. The task's activity rows
  are purged and one bare `deleted` row is written (payload `{}`, no title, no task id).
- `trash_list()`: the trashed tasks as `TaskSummary`, most recently trashed first.
- `trash_empty()`: deletes every trashed task for good, as `tasks_delete_forever`.
- `TaskFilter.include_archived` is removed (no caller uses it).

### Columns

A column is "not empty" for column delete only when it holds a task that is not in the
trash. When a column is deleted, trashed tasks in it move with the visible cards to the
target column; with no target (no visible cards), they move to the end of the board's
first remaining column. So a restored task always lands in a column that exists. Moving
a trashed task this way only changes its placement: the completion rules (§2
Completion) do not run for it, so a move into a "marks complete" column does not
complete it.

### UI

- **Task drawer** (`TaskPanel.tsx`): the ⋯ menu item "Archive" becomes **"Delete" /
  "Radera"** (trash icon). It moves the task to the trash, closes the drawer and shows
  the undo toast. A trashed task opened anyway (from the trash, or a link) shows a note
  "This task is in the trash" / "Uppgiften ligger i papperskorgen" with **Restore** and
  **Delete for good**, in place of today's archived note.
- **Undo toast** (the existing `useUndoToast`): "Moved to the trash" /
  "Flyttad till papperskorgen" for one, "{{count}} tasks moved to the trash" /
  "{{count}} uppgifter flyttade till papperskorgen" for several; Undo restores exactly
  those tasks.
- **Selecting several:**
  - Board list view and All tasks: a checkbox (house `Checkbox`) at the start of each
    row; the header has one that selects every row the current filter shows.
  - Kanban: ⌘-click on a card toggles its selection instead of opening it; a selected
    card shows a selected ring (a token). A plain click opens the card as today and
    clears the selection. Escape clears it. Dragging moves one card, as today.
  - The selection belongs to the view: switching board or view, or deleting, clears it.
  - While anything is selected a **selection bar** shows at the bottom of the view:
    "{{count}} selected" / "{{count}} markerade", **Delete** / **Radera**, and a clear
    button. Delete moves them all to the trash with one undo toast.
- **Trash page** (`/trash`, rail entry "Trash" / "Papperskorg", trash icon): every
  trashed task with title, the boards it is on and when it was deleted, most recent
  first. Rows have checkboxes like All tasks; the selection bar offers **Restore** and
  **Delete for good**. A **"Empty trash" / "Töm papperskorgen"** button. Clicking a row
  opens the drawer. Empty state when the trash is empty.
- **Confirmation** (house `Modal`, like deleting a meeting) for Delete for good and
  Empty trash: "Delete {{count}} tasks for good? This can't be undone." /
  "Radera {{count}} uppgifter för gott? Det går inte att ångra." with Cancel and
  Delete. Nothing else asks.

### Docs

- SPEC §2: a "Trash" subsection with the rules above; the schema line uses
  `deleted_at`; the archive sentence in Boards stays (it is about boards).
- HANDOVER: a manual check (delete one from the drawer and Undo; select three on
  Kanban and delete; restore one from the trash; empty the trash).

## Constraints

- CLAUDE.md: commands typed and mirrored in `clueless_commands.rs`, `CluelessCommands`
  and the browser mock in the same change; activity on every mutation; i18n en + sv;
  tokens only; house controls only (never native checkboxes).
- The migration is a rename; existing rows keep their values (no archived tasks exist
  on the maintainer's machine, but any would become trashed, which is what they were in
  practice).

## Left to the builder

- Command and file names beyond those above, the selection hook's shape, and where the
  selection bar component lives.
- The exact ring token for a selected card.
- Test shape, as long as each rule above has one.

## Calls made by Claude (not the maintainer)

- The rail entry sits in the bottom group, above Properties, without a count badge: a
  badge on the rail means "something waits for you" (the inbox); the trash does not.
  The count shows on the trash page.
- Moving to the trash never asks; Undo covers mistakes. Deleting for good always asks.
- Deleting for good is only possible from the trash (a task must be trashed first).
- A trashed task can still be edited when opened, as archived tasks could.
- The column rename (`deleted_at`) rather than keeping `archived_at` with a new
  meaning: boards and properties keep `archived_at`, and the same word must not mean
  two things.
