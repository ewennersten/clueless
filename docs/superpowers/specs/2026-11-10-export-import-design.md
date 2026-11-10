# JSON export/import and Markdown export (2026-11-10)

## Why

Everything in Clueless lives in one SQLite file in the app data folder. There is no way
to take a backup the user can see, move the data to a new Mac, or recover from a wrong
edit, and no way to share a board or a meeting outside the app. The roadmap item
closes both gaps: a full JSON export with an import that restores it, and a Markdown
export for reading and sharing.

## What the maintainer asked for

Only the ROADMAP line: "JSON export/import and Markdown export" (phase 3, project 4 of
six). The maintainer skipped the design questions and asked for plans, so every
product decision below is a call made by Claude, listed at the end, with the ones that
change what gets built repeated as questions.

## Goals

- One click saves **everything the user made** (boards, tasks, people, properties,
  meetings with transcripts, the word list, the trash, the history) into one JSON file
  at a place the user picks.
- Importing that file gives back exactly that data, with the same ids, on this Mac or
  another one. The import is all or nothing: a bad file changes nothing.
- A board or a meeting can be saved as a readable Markdown document.
- A file written by an older Clueless still imports into a newer one. A newer file is
  refused clearly by an older app.

## Non-goals

- Merging a file into existing data, or importing part of a file (one board).
- Importing Markdown, or JSON from other apps (Trello, Notion, Meetily).
- Automatic or scheduled backups. The only automatic file is the safety copy written
  right before an import (below).
- Exporting machine settings: the summary model, models, shortcuts, microphones,
  "Never keep audio", the UI language and theme (`settings`, `transcript_settings`,
  `ui.json`, `localStorage`). They belong to the Mac, not to the data.
- Encryption or a password on the file.
- Markdown of everything at once, of All tasks or of a single task.

## Anti-goals

- **Audio in any export.** Audio never exists outside the temporary path (SPEC §1), so
  no export can contain it; the design must never add a path that does.
- An import that half-happens: some tables replaced, others not.
- An import that silently drops what it doesn't understand (a column or table from a
  newer app).
- An imported database the UI can't render (a broken JSON value, an unknown color, a
  property value of the wrong type).
- Data lost to a wrong import with no way back.
- Unconfirmed meeting output spreading: pending suggestions never appear as tasks in a
  Markdown export (precision rule, SPEC §4).
- An in-app native control. The macOS save/open panel is the only native UI (below).

## The design

### What the JSON file contains

Every user-data table, every row, every column, as stored:

| Area | Tables |
|---|---|
| People | `people` (incl. the Me person) |
| Boards | `boards` (incl. archived), `board_columns`, `board_properties`, `board_view_settings`, `board_card_settings` |
| Properties | `property_defs` (incl. archived), `property_options` |
| Tasks | `tasks` (incl. the trash, with `deleted_at`), `board_tasks`, `task_property_values`, `task_card_fields`, `checklist_items`, `comments` |
| Meetings | `meetings` (title, notes, summary, `analyzed_transcript`, …), `meeting_speakers`, `transcript_segments`, `meeting_items`, `suggestions` (all statuses) |
| Dependencies and time (project 3) | `task_dependencies`, `time_entries` |
| Reminders and recurrence (project 2) | whatever project 2 adds, classified at build time |
| Word list | `vocabulary` |
| History | `activity_log` |

Not exported: `settings`, `transcript_settings` (machine settings), the FTS tables
(`tasks_fts`, `meetings_fts`, `segments_fts` and their shadow tables; the insert
triggers rebuild them on import), `_sqlx_migrations`.

**Projects 1–3 add data this export must carry** (from their plans, 2026-11-10):

- Project 1, calendar view: **no new tables or columns**. Its month/week choice is a
  `localStorage` key, a setting, so it is not exported.
- Project 2, reminders and recurrence: **not settled yet**; re-checked at build time.
  Expected: a reminder time per task and a recurrence rule (columns on `tasks` or
  tables such as `task_reminders`, `task_recurrence`), possibly a "fired" marker. Due
  times already exist (`tasks.due_has_time`) and are carried today.
- Project 3, dependencies and time tracking: two tables,
  `task_dependencies(blocker_id, blocked_id, created_at)` and
  `time_entries(id, task_id, started_at, ended_at, created_at, updated_at)`. Both are
  exported, after `tasks` (both refer to tasks). A time entry with `ended_at` NULL is a
  running timer.

The export is a generic dump of a fixed table list, so new **columns** on exported
tables are carried with no code change. New **tables** must be classified: a test
lists every table in the migrated schema and fails unless each is either exported or
explicitly not exported. The plan's first step re-reads the migrations at build time
and classifies what projects 1–3 actually added. Two rules for their data on import:

- A reminder due before the moment of import must not fire as a burst of
  notifications: if project 2 catches up on missed reminders at start, the import
  marks imported reminders that are already due as handled, using project 2's own
  "handled" state.
- A time entry still running in the file (`ended_at` NULL) gets `ended_at` =
  the file's `exportedAt` (and `updated_at` the same), so an old backup does not add
  days to a task.

If projects 1–3 keep something outside SQLite (`ui.json`, `localStorage`), it is a
setting and is not exported.

### The file format

```json
{
  "format": "clueless",
  "version": 1,
  "schema": 20261106000000,
  "exportedAt": "2026-11-10T09:12:33.418Z",
  "tables": {
    "people": [{ "id": "…", "display_name": "Me", "aliases_json": "[]", "is_me": 1, … }],
    "boards": [ … ],
    …
  }
}
```

- `format` is always `"clueless"`. `version` is the envelope's version (1); it changes
  only if the outer shape changes. `schema` is the newest migration version of the app
  that wrote the file. `exportedAt` uses the house ISO format.
- `tables` maps a table name to its rows in `rowid` order (the activity log keeps its
  order). A row is an object of column name → value with the SQL column names as they
  are (snake_case). Values are what SQLite holds: text, integer, real or null. JSON
  columns (`config_json`, `value_json`, `aliases_json`, `list_json`, `card_json`,
  `payload_json`, `default_json`) stay strings, so the round trip is exact.
- Pretty-printed UTF-8. Default file name `clueless-YYYY-MM-DD.json` (local date).

**Compatibility rules.**

- A file is refused (`import_too_new`) when its `version` is above 1 or its `schema` is
  above the app's newest migration: an older app never guesses at a newer file.
- An older file imports into a newer app. A column the file doesn't have gets the
  column's default (SQLite requires one for every column added later); a table the file
  doesn't have stays empty.
- A later migration that renames or drops a column or table, or changes what a value
  means, must add a step that rewrites older files (keyed by the file's `schema`) and a
  test for it. Nothing like that exists today, so no upgrade code is written now. The
  rule goes in the export module's doc comment.

### Import

**Import replaces everything.** There is no merge. Ids are kept as they are in the
file, so links (a task's source meeting, deep links, the last board) keep working.

Flow:

1. Settings → Export and import → **Import…** opens the macOS open panel (JSON files).
   Cancel does nothing.
2. The app reads the file and checks the envelope (`format`, `version`, `schema`) and
   that `tables` is an object of arrays. A failure shows an error toast and stops.
   Otherwise a confirmation (house `Modal`) shows what is in the file (exported date;
   boards, tasks outside the trash, meetings, people) next to what is in Clueless now,
   and says that everything is replaced and that the current data is saved first.
   **Cancel** has focus; **Replace** is the danger button.
3. **Replace**: the app writes a **safety copy** of the current data (the same export)
   to `<app data dir>/before-import.json`, overwriting the previous one. If that write
   fails, the import does not run. Then the import runs in **one transaction**:
   - It is refused (`import_busy`) while a meeting is recording, waiting or processing
     (the recorder and the queue hold meeting ids that the import would replace).
   - Foreign keys are deferred to the end of the transaction; every exported table is
     emptied; the file's rows are inserted.
   - Validation (any failure rolls everything back, `import_invalid`, with the table and
     row index in the message, which goes to the log):
     - every table name is an exported table and every column exists in it;
     - SQLite's own NOT NULL, CHECK, UNIQUE and primary-key constraints;
     - `PRAGMA foreign_key_check` is empty;
     - every `*_json` column is valid JSON;
     - every `color_key` is in the palette;
     - every fractional `position` key is a valid key;
     - exactly one person has `is_me = 1`;
     - every task property value passes the same check as `property_value_set`.
   - Meetings that were not `ready` in the file (exported mid-recording or mid-process)
     become `ready`, and a `live` transcript becomes `rough`: their audio is gone, as
     after a crash (SPEC §4, Failures).
   - The import writes one activity row: entity `data`, action `imported`, payload the
     counts and `exportedAt`. The file's own activity log comes in with the rest.
4. On success the app refreshes the tray's inbox count and every open view, goes to the
   start page and shows "Imported. Your earlier data is saved in {{path}}". On failure
   an error toast says nothing was changed.

### Export

Settings → Export and import → **Export…** opens the macOS save panel with
`clueless-YYYY-MM-DD.json`. The export reads everything in one read transaction (a
consistent snapshot, also while a meeting is processing) and writes the file. A toast
says "Exported to {{path}}". Cancel does nothing. Export writes no activity (it changes
nothing).

### Markdown export

Markdown is rendered in the frontend from the existing read commands (so labels and
dates follow the UI language through i18n), then saved through a save-panel command.

**A board** (board settings, next to Archive: **Export as Markdown**), file
`<board name>.md`:

```markdown
# Product launch

Exported from Clueless on 10 November 2026.

## To do

- [ ] **Write the budget**
  Assignee: Anna · Due: 12 Nov 2026 14:00 · Priority: High · Tags: Finance, Q4

  The description, as written (Markdown), indented under the task.

  - [ ] Collect numbers
    - [x] Sales
- [x] **Book the venue**
  Completed: 9 Nov 2026
```

- Columns in board order, cards in column order (what `board_view` returns: the trash
  is not there). Every column is listed, an empty one with only its heading.
- The fields line lists the assignee, the due date (and time when set), then the
  board's properties in board order that have a value, formatted as the list view shows
  them; completed tasks show the completion date. Nothing is printed for empty values.
- The description follows, indented two spaces; then the nested checklist as GFM task
  items. Comments are not included (the JSON file has them).
- Titles and field values escape Markdown's inline characters; descriptions are
  written as they are.

**A meeting** (meeting page header: an **Export** icon button with a menu of
**Markdown** and **Markdown with transcript**), file `<meeting title>.md`:

```markdown
# Weekly sync

10 November 2026 14:00 · 52 min

## Summary
…
## Decisions
- We ship on Friday.
  > "vi släpper på fredag" (Anna, 12:04)
## Open questions
- …
## Tasks
- [ ] **Send the agenda** · Anna · Due: 12 Nov 2026
## My notes
…
## Transcript
**12:04 Anna:** vi släpper på fredag
```

- Sections without content are left out. A rough transcript adds the meeting page's
  rough note under the date line.
- **Tasks** are the tasks accepted from this meeting that still exist and are not in
  the trash, with their current title, assignee, due date and completion. Pending and
  dismissed suggestions are never exported.
- Speaker names, the Me label and timestamps are the ones the meeting page shows.
- The transcript is only in "Markdown with transcript".

Toast "Saved to {{path}}"; cancel does nothing.

### The system file panels (a call)

Save and open use the macOS NSSavePanel/NSOpenPanel through `tauri-plugin-dialog`,
which is already a dependency and registered, **called from Rust**. This is not an
in-app form control, there is no house equivalent (the webview has no file system
access, by design: its capability says "no file system"), and it is what users expect
for choosing where a file goes. No webview permission and no npm package are added.
Manual check (h) ("no macOS popup anywhere") gets this one exception.

### Commands

In the app crate, a new module `data_commands.rs` (it needs the `AppHandle` for the
panels and the data folder), part of the drift test like `meetings::commands`:

- `data_export() -> Option<String>`: save panel, write the file, return its path
  (`None` = cancelled).
- `data_import_pick() -> Option<ImportPreview>`: open panel, read and check the file,
  remember its path in the app for `data_import`; return what the confirmation shows.
- `data_import() -> ImportResult`: safety copy, then the import of the picked file.
- `markdown_save(file_name, markdown) -> Option<String>`: save panel with `.md`, write.

Core (`clueless-core`, `Store`): `data_export() -> String`,
`data_import_preview(text) -> ImportPreview`, `data_import(text) -> DataCounts`.
DTOs (ts-rs): `DataCounts { boards, tasks, meetings, people }`,
`ImportPreview { exportedAt, file: DataCounts, current: DataCounts }`,
`ImportResult { imported: DataCounts, safetyCopy: string }`.

Error codes: `import_invalid`, `import_too_new`, `import_busy`, `file_error` (a file
that can't be read or written, or no picked file).

The browser mock implements all four against its in-memory database. It has no files:
saves are pushed to `window.__cluelessMockSaved` (`{ name, text }`), and the open
panel returns `window.__cluelessMockOpenFile` (text; unset = cancelled). The mock's
file has the same envelope, but its `tables` hold the mock database, so a desktop file
does not import into the browser mock and vice versa.

### UI (Settings)

A new section **Export and import** (`/settings#data`), last on the page, with a hint
that says what the file holds, that it is plain text with transcripts and notes, and
that audio is never in it; buttons **Export…** and **Import…** (house `Button`).

### Privacy

- No network. NETWORK.md does not change.
- The JSON file holds transcripts, notes and the activity history in plain text; the
  Settings hint says so before the user exports. It is written only where the user
  chooses, plus the one safety copy in the app data folder (which already holds the
  same data in the database).
- Project 5 (transcript retention) runs after this: transcripts older than its limit
  that come in with an import are deleted by its next sweep, as any other transcript.

### Docs

- SPEC: a §2 subsection "Export and import" with the rules above in product terms;
  §1 Privacy: exports go only where the user chooses, plus `before-import.json`;
  §4 Screens → Settings gains "export and import".
- ROADMAP: tick "JSON export/import and Markdown export".
- HANDOVER: a manual check (export, import into the same app, the safety copy, a
  Markdown board and meeting opened in another app, the save panel the only native UI).

## Constraints

- CLAUDE.md: Rust owns persistence; commands typed and mirrored in the command module,
  `CluelessCommands` and the mock in the same change; activity on every mutation (the
  import); i18n en + sv; tokens only; house controls only; no network.
- `clueless-core` stays free of Tauri: panels, files and the safety copy live in the
  app crate.
- No new dependency in either crate or in npm.

## Left to the builder

- How a SQLite row becomes a JSON object (runtime column types or SQLite's
  `json_object`), as long as the round-trip test passes.
- Blocking vs callback form of the dialog API (it must not run on the main thread).
- File-name sanitizing for board and meeting names (`/`, `:`).
- The Markdown value formatter: reuse the list view's display code if it has one.
- Exact layout of the confirmation modal, within the copy given in the plan.

## Calls made by Claude (not the maintainer)

- Import **replaces** all data; there is no merge (merging needs id conflicts, two Me
  persons and positions resolved, for a single-user app whose main need is restore and
  moving Macs).
- A **safety copy** `before-import.json` is written before every import, overwriting
  the previous one; the import doesn't run if it can't be written.
- The JSON file holds **everything** the user made, with no options: the trash,
  archived boards and properties, all suggestion statuses, transcripts, notes,
  `analyzed_transcript`, the word list and the **activity log**.
- **Machine settings are not exported** (summary model, models, shortcuts, devices,
  audio and notification switches, language, theme).
- The format is a generic dump of SQL tables with snake_case column names and JSON
  columns kept as strings, with `format`, `version` and `schema`; newer files are
  refused, older ones import; no upgrade code until a migration needs it.
- Ids, timestamps and positions are kept exactly as in the file.
- Imported meetings that weren't ready become ready, `live` → `rough`.
- Imported due reminders don't fire as a burst (project 2, if it catches up on missed
  reminders); running time entries end at `exportedAt` (project 3).
- Import is refused while a meeting records, waits or processes.
- The confirmation shows counts for the file and for the current data; Cancel has focus.
- After an import the app goes to the start page.
- Markdown export exists for **one board** (board settings) and **one meeting** (meeting
  page, with or without the transcript); no "everything" Markdown.
- Board Markdown has no comments; meeting Markdown lists only accepted tasks that still
  exist, never pending or dismissed suggestions.
- Markdown is rendered in the frontend (i18n, the UI's date formats, existing read
  commands); Rust only saves it.
- The macOS save/open panel is used, from Rust (not a house control; none can replace
  it). No webview file permission is added.
- The section lives in Settings as "Export and import", last on the page.

## Questions for the maintainer

1. **Should import replace everything, or merge into what is there?** Recommended (the
   spec assumes it): replace everything after a confirmation; no merge.
2. **Should the app save the current data to `before-import.json` before every
   import?** Recommended (assumed): yes, one file in the app data folder, overwritten
   each time.
3. **Should the JSON export always include meeting transcripts and notes, or offer to
   leave them out?** Recommended (assumed): always include them; it is a full backup,
   and the Settings text says the file holds them in plain text.
4. **Is Markdown per board (from board settings) and per meeting (from the meeting
   page, with or without the transcript) the right scope?** Recommended (assumed):
   yes; no "export everything as Markdown", and no comments in board Markdown.
5. **Should settings (summary model, shortcuts, language, microphones) travel in the
   JSON file?** Recommended (assumed): no; only data, so a file from another Mac
   doesn't change this Mac's setup.
