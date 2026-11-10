# JSON export/import and Markdown export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Save all Clueless data to one JSON file and restore it (replace everything, all or
nothing, ids kept), and save a board or a meeting as Markdown.

**Architecture:** `clueless-core` gets a `backup` module: a generic dump of a fixed list of
SQL tables into a versioned JSON envelope, and an import that empties and refills those tables
in one transaction with deferred foreign keys, then validates. A new app-crate module
`data_commands.rs` adds the macOS save/open panels (`tauri-plugin-dialog`, from Rust), the
safety copy and file I/O. Markdown is rendered in the frontend from existing read commands
and saved through one save-panel command. The browser mock mirrors the four commands with
window-held "files".

**Tech Stack:** Rust (sqlx, SQLite, serde_json), Tauri 2 + tauri-plugin-dialog 2 (already a
dependency), ts-rs, Next.js 14 / React 18, react-i18next, Playwright against the browser mock.

**Spec:** `docs/superpowers/specs/2026-11-10-export-import-design.md`

**Depends on:** projects 1–3 landed. Project 1 adds no data. Project 3 adds
`task_dependencies(blocker_id, blocked_id, created_at)` and
`time_entries(id, task_id, started_at, ended_at, created_at, updated_at)`. Project 2
(reminders, recurrence) is re-checked in Task 1 Step 1.

## Global Constraints

- Read `CLAUDE.md` (repo root) and the spec first. SPEC is the source of truth for product
  behavior.
- Commands are typed. The four new ones go in `frontend/src-tauri/src/data_commands.rs`
  (registered in `frontend/src-tauri/src/lib.rs`), `CluelessCommands` + `COMMAND_NAMES` in
  `frontend/src/lib/api/clueless.ts` and the browser mock, in the same change; the drift test
  in `clueless_commands.rs` covers the new module. Errors are `CommandError { code, message }`.
- Every mutation writes `activity_log` in the same transaction (the import: entity `data`,
  action `imported`). Export and Markdown write none.
- `clueless-core` has no Tauri dependency: panels, files and the safety copy live in the app
  crate. No new dependency in any crate or in npm. No webview capability change.
- No network; NETWORK.md does not change. Audio is never read or written.
- i18n en + sv for every string; no literal strings in `src/features/**`; tokens only; house
  controls only (`Button`, `IconButton`, `Modal` from `@/features/ui`, the Radix popover menu
  pattern of `TaskPanel.tsx`). The macOS save/open panel is the only native UI (spec call).
- IDs UUID v4 (`util::new_id`), time `util::now_iso`; imported ids, timestamps and positions
  are kept as in the file.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;` chains,
  no pipes into `head`/`tail`.
- Before `pnpm lint` / `pnpm build` (they write `frontend/.next`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if something listens, do not stop it: skip them, run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit` instead
  and say so. `pnpm test:e2e` is always safe.
- `cargo fmt -p clueless-core` only (never `--all`). No new clippy warnings (`clueless-core`
  is `-D warnings`). After adding a migration (none planned) `touch crates/clueless-core/src/lib.rs`.
- Never delete or touch files in `~/Library/Application Support/io.github.ewennersten.clueless/`
  (model files above all); tests use in-memory databases and temp dirs.
- Work on `main`. Commit messages in English, ending with exactly
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- File format (exact): `{ "format": "clueless", "version": 1, "schema": <newest migration
  version, integer>, "exportedAt": <now_iso>, "tables": { <table>: [ { <column>: <value> } ] } }`,
  rows in `rowid` order, SQL column names, JSON columns kept as strings,
  `serde_json::to_string_pretty`. Default names `clueless-YYYY-MM-DD.json` (local date),
  `<board name>.md`, `<meeting title>.md`; safety copy `<app data dir>/before-import.json`.
- Error codes: `import_invalid`, `import_too_new`, `import_busy`, `file_error`.
- Copy (en / sv), used verbatim:
  - `dataSettings.title` "Export and import" / "Export och import"
  - `dataSettings.hint` "Save all your boards, tasks, people and meetings in one JSON file, or bring a saved file back. The file is plain text and contains your meeting transcripts and notes. Audio is never in it." / "Spara alla tavlor, uppgifter, personer och möten i en JSON-fil, eller läs tillbaka en sparad fil. Filen är vanlig text och innehåller dina mötesutskrifter och anteckningar. Ljud finns aldrig med."
  - `dataSettings.export` "Export…" / "Exportera…"; `dataSettings.import` "Import…" / "Importera…"
  - `dataSettings.exported` "Exported to {{path}}" / "Exporterat till {{path}}"
  - `dataSettings.confirmTitle` "Replace all data with this file?" / "Ersätta all data med den här filen?"
  - `dataSettings.inFile` "In the file (exported {{date}})" / "I filen (exporterad {{date}})"
  - `dataSettings.now` "In Clueless now" / "I Clueless nu"
  - `dataSettings.counts` "Boards {{boards}} · Tasks {{tasks}} · Meetings {{meetings}} · People {{people}}" / "Tavlor {{boards}} · Uppgifter {{tasks}} · Möten {{meetings}} · Personer {{people}}"
  - `dataSettings.confirmBody` "Everything in Clueless is replaced by the file. Your current data is saved first in before-import.json in the app's data folder." / "Allt i Clueless ersätts av filen. Din nuvarande data sparas först i before-import.json i appens datamapp."
  - `dataSettings.replace` "Replace" / "Ersätt"
  - `dataSettings.imported` "Imported. Your earlier data is saved in {{path}}" / "Importerat. Din tidigare data finns i {{path}}"
  - `errors.import_invalid` "This file can't be imported: it isn't a Clueless export, or it is damaged. Nothing was changed." / "Filen går inte att importera: den är ingen export från Clueless, eller så är den skadad. Inget ändrades."
  - `errors.import_too_new` "This file is from a newer version of Clueless. Update the app to import it." / "Filen kommer från en nyare version av Clueless. Uppdatera appen för att importera den."
  - `errors.import_busy` "Wait until no meeting is recording or being processed, then import again." / "Vänta tills inget möte spelas in eller bearbetas och importera sedan igen."
  - `errors.file_error` "The file couldn't be read or saved." / "Filen gick inte att läsa eller spara."
  - `exportMd.board` "Export as Markdown" / "Exportera som Markdown"
  - `exportMd.meeting` "Export" / "Exportera"; `exportMd.plain` "Markdown" / "Markdown";
    `exportMd.withTranscript` "Markdown with transcript" / "Markdown med utskrift"
  - `exportMd.saved` "Saved to {{path}}" / "Sparat i {{path}}"
  - `exportMd.exportedOn` "Exported from Clueless on {{date}}." / "Exporterat från Clueless {{date}}."
  - `exportMd.tasks` "Tasks" / "Uppgifter"; `exportMd.yes` "Yes" / "Ja"; `exportMd.no` "No" / "Nej"
  - Reused as they are: `task.assignee`, `task.due`, `task.completed`,
    `meetings.analysis.summary`, `meetings.analysis.decisions`, `meetings.analysis.questions`,
    `meetings.page.notes`, `meetings.transcript.title`, `meetings.page.rough`, `people.me`,
    `common.cancel`, `common.close`.

## Review Focus

1. An import that fails on its last check (a dangling foreign key) leaves the database
   exactly as it was: same rows, same activity count, search still finds the old tasks.
   Test in Task 1.
2. The safety copy can't be written (its folder is a file): the import does not run and the
   data is unchanged. Test in Task 2.
3. A double click on Replace imports once and the app lands on `/` showing the imported
   boards; a remembered last board (`clueless.ui.lastBoard`) the import removed falls back to
   the first board without a page error. Test in Task 3.
4. Text with å/ä/ö, an emoji, quotes and newlines survives the JSON round trip byte for byte;
   a task title with `*` and `[` doesn't break the board Markdown. Tests in Task 1 and Task 4.
5. A meeting Markdown export never lists pending or dismissed suggestions, nor an accepted
   task that is now in the trash. Test in Task 4.

---

### Task 1: Export and import in the core

**Files:**
- Create: `crates/clueless-core/src/backup.rs`
- Modify: `crates/clueless-core/src/lib.rs` (`pub mod backup;`)
- Modify: `crates/clueless-core/src/model.rs` (DTOs below)
- Modify: `crates/clueless-core/src/store.rs` (three methods, a "data" section at the end)
- Modify: `crates/clueless-core/src/repo/properties.rs:763` (`validate_value` becomes
  `pub(crate)`), and `order.rs` only if a key check helper is needed (see Step 4)
- Modify: `docs/SPEC.md` (§1 Privacy bullet, §2 "Export and import" subsection, §4 Settings line)
- Regenerate: `frontend/src/bindings/*` (`pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend bindings`)
- Test: `crates/clueless-core/tests/backup.rs` (new), `crates/clueless-core/tests/activity.rs`

**Interfaces:**
- Produces (model.rs, ts-rs `#[ts(export)]`, camelCase, counts `#[ts(type = "number")]`):
  - `DataCounts { boards: i64, tasks: i64, meetings: i64, people: i64 }` — boards incl.
    archived, tasks with `deleted_at` NULL only, all meetings, all people.
  - `ImportPreview { exported_at: String, file: DataCounts, current: DataCounts }`
  - `ImportResult { imported: DataCounts, safety_copy: String }` (filled by the app crate)
- Produces (backup.rs): `pub const FORMAT: &str = "clueless"`, `pub const VERSION: i64 = 1`,
  `pub const TABLES: &[&str]` (insert order), `pub const NOT_EXPORTED: &[&str]`,
  `pub fn schema() -> i64` (max `MIGRATOR` version).
- Produces (Store):
  - `data_export(&self) -> Result<String>`
  - `data_import_preview(&self, text: &str) -> Result<ImportPreview>` (changes nothing)
  - `data_import(&self, text: &str) -> Result<DataCounts>`

- [ ] **Step 1: Re-check the schema.** Run
  `ls /Users/eliaswennersten/Developer/clueless/crates/clueless-core/migrations` and read every
  migration newer than `20261106000000_task_trash.sql`. Classify each new table as exported
  or not, and note new columns on exported tables (carried automatically). Expected:
  `task_dependencies`, `time_entries` (project 3) exported after `tasks`; project 2's tables or
  columns (reminders, recurrence) exported. If project 2 catches up on missed reminders at
  start, find its "handled/fired" state and add the import rule in Step 4; if it stores
  anything in `ui.json`/`localStorage`, it is a setting and is not exported. Update the
  spec's "What the JSON file contains" table and the TABLES list below if reality differs.
  Base list (insert order): `people, boards, board_columns, property_defs, property_options,
  board_properties, board_view_settings, board_card_settings, meetings, meeting_speakers,
  transcript_segments, meeting_items, tasks, board_tasks, task_property_values,
  task_card_fields, checklist_items, comments, suggestions, task_dependencies, time_entries,
  <project 2 tables>, vocabulary, activity_log`. `NOT_EXPORTED = ["settings", "transcript_settings"]`.

- [ ] **Step 2: Write the failing tests** in `crates/clueless-core/tests/backup.rs` (helpers in
  `tests/common`; a `rich(&Store)` setup: archived board and a second board, columns, a select
  property with options and a value, a tags property, a task on two boards, a nested
  checklist, a comment, a card-field override, list settings, a person "Åsa 🙂" with aliases,
  a meeting (see `tests/meetings.rs`) with speakers, segments, items and an accepted and a
  pending suggestion, a vocabulary word, a trashed task, a description `"rad 1\n\"citat\" å/ä/ö"`,
  a dependency and a finished and a running time entry, made through project 3's `Store`
  methods, or with plain `INSERT`s if it has none for a running entry):
  - `every_table_is_exported_or_excluded`: names from
    `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name <> '_sqlx_migrations' AND name NOT LIKE '%_fts%'`;
    each is in exactly one of `TABLES`, `NOT_EXPORTED`; every `TABLES` entry exists.
  - `export_has_the_envelope`: parsed JSON has `format == "clueless"`, `version == 1`,
    `schema == backup::schema()`, an `exportedAt` ending in `Z`, and an array for every table
    in `TABLES`; it contains no key `settings` even after inserting a `settings` row.
  - `round_trip_keeps_everything`: `rich(s1)`, `t1 = s1.data_export()`, fresh `s2`,
    `s2.data_import(&t1)`, `t2 = s2.data_export()`; `tables` of t1 and t2 are equal for every
    table except `activity_log` and `time_entries`; t2's `activity_log` is t1's plus one last
    row with `entity_type = "data"`, `action = "imported"`; `s2.person_get_me().id` equals s1's;
    `s2.search_tasks("budget")` and `s2.meetings_search(<a transcript word>)` find the rows
    (FTS rebuilt); the description and "Åsa 🙂" are byte-equal.
  - `running_time_entry_ends_at_export_time`: after the round trip the running entry's
    `ended_at` equals t1's `exportedAt`; the finished entry is unchanged.
  - `import_replaces_existing_data`: `s2` has its own board "Other" with a task; after
    importing t1, "Other" is gone from `boards_list(true)`, s1's board ids are present, and
    exactly one person has `is_me = 1`.
  - `failed_import_changes_nothing` (Review Focus 1): tamper t1 so one `board_tasks` row has an
    unknown `column_id`; `s2.data_import` errs `import_invalid`; s2's `boards_list`, the
    `activity_log` count and `search_tasks` on its own task are as before.
  - `import_rejects_bad_content` (table-driven, each `import_invalid`, each leaving s2 as it
    was): unknown table `"nope"`; unknown column on `boards`; `boards[0].color_key = "beige"`;
    a `task_property_values.value_json` of `"{"`; a select value with an unknown option id;
    `position = "!!"` on a column; a `tasks` row without `title`; two `is_me = 1` people; no
    `is_me` person; a row that is not an object; a JSON array/object as a column value.
  - `import_refuses_other_files`: `"not json"` and `{"format":"x",…}` → `import_invalid`;
    `version: 2` → `import_too_new`; `schema: backup::schema() + 1` → `import_too_new`; the
    same four through `data_import_preview`.
  - `older_file_gets_column_defaults`: remove `hybrid` and `analysis_outdated` from every
    `meetings` row and the whole `vocabulary` table from t1; import succeeds; the meeting has
    `hybrid == false`; `vocabulary_list()` is empty.
  - `unfinished_meetings_become_ready`: in t1 set one meeting to `status "processing"`,
    `transcript "live"` and another to `"waiting"`, `"fine"`; after import both are `ready`,
    transcripts `rough` and `fine`.
  - `import_refused_while_busy`: s2 has a meeting with status `recording`
    (`meeting_create`); `data_import(t1)` errs `import_busy`; nothing changed.
  - `preview_counts_and_changes_nothing`: `s2.data_import_preview(&t1)` returns `exported_at`
    from the file, `file` = s1's counts (the trashed task not counted), `current` = s2's;
    s2's activity count is unchanged.
  - In `tests/activity.rs`, last: `let fresh = store().await;` then
    `logged!(fresh, "data", "data_import", fresh.data_import(&s.data_export().await.unwrap()))`
    (a fresh store, because `s` may hold a meeting that isn't ready, which is `import_busy`).
- [ ] **Step 3: Run them to verify they fail.**
  Run: `cargo test -p clueless-core --test backup`
  Expected: compile errors (`backup`, the Store methods and DTOs don't exist).
- [ ] **Step 4: Implement** `backup.rs` and the Store methods.
  - Module doc: the format, the compatibility rules, and "a migration that renames or drops a
    column or table, or changes a value's meaning, must add a step here that rewrites older
    files (keyed by `schema`) and a test".
  - Export: one transaction; per table `SELECT * FROM "<t>" ORDER BY rowid`; SQLite NULL →
    `null`, INTEGER → number, REAL → number, TEXT → string; any other type is an error.
  - Parse: `serde_json::from_str`, check `format`, `version` (> 1 → `import_too_new`),
    `schema` (> `schema()` → `import_too_new`), `exportedAt` a string, `tables` an object of
    arrays of objects; everything else `import_invalid`.
  - Import (one `tx!`): `busy` check (`SELECT COUNT(*) FROM meetings WHERE status <> 'ready'`
    → `import_busy`); `PRAGMA defer_foreign_keys = ON`; `DELETE FROM` every `TABLES` entry in
    reverse order; for each file table (must be in `TABLES`) check its columns against
    `PRAGMA table_info`, then `INSERT` with bound values (string/number/null only; quote
    identifiers only after the whitelist check). Then: meetings `status <> 'ready'` →
    `ready`, `transcript = 'live'` → `rough`; `time_entries` with `ended_at` NULL → `ended_at`
    = `updated_at` = `exportedAt`; project 2's due-reminder rule if Step 1 found one; checks in
    this order, each failing `import_invalid` with `"<table>[<index>]: <reason>"`:
    `PRAGMA foreign_key_check` empty, `json_valid` on every `*_json` column, `color_key` via
    `repo::color`/`optional_color` on boards, columns, options, positions (TEXT `position`
    columns) via `order::key_between(Some(p), None).is_ok()`, exactly one `is_me`, every
    `task_property_values` row via `properties::validate_value` against `properties::get`.
    Map SQLite constraint errors on insert to `import_invalid` with the table and index.
    Finally `activity::record(conn, None, "data", &new_id(), "imported", json!({ counts…, "exportedAt": … }))`.
  - Counts: one helper `counts(conn) -> Result<DataCounts>` for the database and one over the
    parsed file (tasks with `deleted_at` null).
- [ ] **Step 5: Run the core tests.**
  Run: `cargo test -p clueless-core`
  Expected: all pass. Then `cargo fmt -p clueless-core` and
  `cargo clippy -p clueless-core --all-targets -- -D warnings` (clean).
- [ ] **Step 6: Regenerate bindings** (`pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend bindings`;
  expect `DataCounts.ts`, `ImportPreview.ts`, `ImportResult.ts`) and **update `docs/SPEC.md`**:
  §1 Privacy: "Exports are written only where the user chooses in the save panel; an import
  first saves the current data to `<app data dir>/before-import.json`."; §2 a subsection
  "Export and import" after "Views" with the spec's contents, format, compatibility and import
  rules in product terms; §4 Settings: add "export and import".
- [ ] **Step 7: Commit** — "Export and import: the JSON format, all-or-nothing import (core)".

### Task 2: Commands, the typed client and the mock

**Files:**
- Create: `frontend/src-tauri/src/data_commands.rs`
- Modify: `frontend/src-tauri/src/lib.rs` (`pub mod data_commands;`, the four handlers as
  `data_commands::<name>,`)
- Modify: `frontend/src-tauri/src/clueless_commands.rs:138` (add
  `("data_commands", crate::data_commands::COMMAND_NAMES)` to the drift test's modules)
- Modify: `frontend/src/lib/api/clueless.ts` (types, `COMMAND_NAMES`, group `data`)
- Modify: `frontend/src/mocks/engine.ts`, `frontend/src/mocks/clueless-mock.ts` (handlers,
  window file knobs, self-check)

**Interfaces:**
- Consumes: Task 1's Store methods and DTOs.
- Produces (Tauri commands, `AppHandle`, store via `meetings::recorder::store(&app)`):
  - `data_export(app) -> Result<Option<String>, CommandError>`: save panel (filter JSON,
    default name), `Store::data_export`, write; returns the path, `None` on cancel.
  - `data_import_pick(app) -> Result<Option<ImportPreview>, CommandError>`: open panel (JSON),
    read, `Store::data_import_preview`; on success keeps the path in a module
    `static PICKED: Mutex<Option<PathBuf>>`.
  - `data_import(app) -> Result<ImportResult, CommandError>`: takes `PICKED` (none →
    `file_error`), reads it, calls `import_picked`, then `crate::tray::refresh_inbox(&app)`.
  - `markdown_save(app, file_name: String, markdown: String) -> Result<Option<String>, CommandError>`:
    save panel (filter Markdown `md`), write.
  - `async fn import_picked(store: &Store, data_dir: &Path, text: &str) -> Result<ImportResult, CommandError>`:
    writes `data_dir/before-import.json` from `store.data_export()` (failure → `file_error`,
    no import), then `store.data_import(text)`.
  - `#[cfg(test)] pub const COMMAND_NAMES: &[&str] = &["data_export", "data_import_pick", "data_import", "markdown_save"];`
  - File I/O errors → `CommandError { code: "file_error", message }`. Dialogs via
    `tauri_plugin_dialog::DialogExt`, never on the main thread.
- Produces (TS): `data_export: Cmd<Record<string, never>, string | null>`,
  `data_import_pick: Cmd<Record<string, never>, ImportPreview | null>`,
  `data_import: Cmd<Record<string, never>, ImportResult>`,
  `markdown_save: Cmd<{ fileName: string; markdown: string }, string | null>`; client
  `clueless.data.export()`, `clueless.data.importPick()`, `clueless.data.import()`,
  `clueless.data.saveMarkdown(fileName, markdown)`.
- Produces (mock knobs, declared on `Window` in `clueless-mock.ts`):
  `__cluelessMockSaved: { name: string; text: string }[]` (every save appends; the returned
  path is `~/Downloads/<name>`), `__cluelessMockOpenFile?: string` (the open panel's file;
  unset = cancelled). The mock's safety copy is `{ name: 'before-import.json', … }` in the
  same list, and `ImportResult.safetyCopy` is `~/Library/Application Support/Clueless/before-import.json`.

- [ ] **Step 1: Write the failing tests.**
  - App crate (`#[cfg(test)] mod tests` in `data_commands.rs`, store from
    `clueless_core::db::in_memory()`, dirs under `std::env::temp_dir()`):
    `safety_copy_comes_first` — `import_picked` with a good file writes `before-import.json`
    holding the old data (it parses and has the old board's id) and returns its path;
    `no_import_without_a_safety_copy` (Review Focus 2) — `data_dir` is an existing *file*;
    the result is `file_error` and the store's `boards_list(true)` is unchanged.
  - Mock self-check in `runMockSelfTest` (`clueless-mock.ts`): export text parses with
    `format 'clueless'`, `version 1`; after deleting a board, importing that text brings it
    back with the same id; `version: 2` → `import_too_new`; `'{'` → `import_invalid`; a meeting
    in `processing` → `import_busy`; preview counts match `boards_list(true)`.
- [ ] **Step 2: Run them to verify they fail.**
  Run: `cargo test -p clueless --lib data_commands` — Expected: compile errors.
- [ ] **Step 3: Implement** the module, registration, drift-test entry, client and mock. The
  mock's engine side (`engine.ts`): `exportText(): string` (envelope with
  `tables: <the MockDb>`; shortcut comment: the mock's tables are the mock database, so desktop
  files don't import into the browser and vice versa), `importPreview(text): ImportPreview`,
  `importText(text): DataCounts` (same envelope checks and busy rule; requires every MockDb
  array key and exactly one `isMe` person; `Engine.db` is `readonly`, so replace its fields in
  place; meetings not ready → ready/rough as in Rust; one `imported` activity entry). The
  handlers in `clueless-mock.ts` do the window file parts; `data_import` and `data_import_pick`
  run through `mutate`/`query`. `MOCK_DB_VERSION` stays (the DB shape doesn't change).
- [ ] **Step 4: Verify.**
  Run: `cargo test -p clueless --lib` (the drift test and the two new tests pass),
  `cargo test -p clueless-core`, and the tsc/lint step per Global Constraints. Expected: all
  pass. (The mock self-check runs in e2e in Task 3.)
- [ ] **Step 5: Commit** — "Export and import: commands with the save/open panels, safety copy, mock".

### Task 3: Settings → Export and import

**Files:**
- Create: `frontend/src/features/settings/DataSettings.tsx`
- Modify: `frontend/src/features/settings/SettingsPage.tsx` (`<DataSettings />` last)
- Modify: `frontend/src/i18n/locales/en.json`, `frontend/src/i18n/locales/sv.json`
  (`dataSettings.*`, the four `errors.*`)
- Test: `frontend/tests/e2e/export.spec.ts` (new; same `beforeEach`/`afterEach` page-error
  pattern as `settings.spec.ts`)

**Interfaces:**
- Consumes: `clueless.data.export/importPick/import` (Task 2); `Section` (`id="data"`),
  `Button`, `Modal`, `useMutate`, `useErrorMessage`, `toast` (sonner).
- Produces: `DataSettings()`. Export → toast `dataSettings.exported` on a path, nothing on
  `null`. Import → `importPick()`; `null` → nothing; a preview opens the `Modal`
  (`dataSettings.confirmTitle`; two blocks `dataSettings.inFile` + `counts` and
  `dataSettings.now` + `counts`; `dataSettings.confirmBody`; Cancel `common.cancel` with initial
  focus, Replace `dataSettings.replace` danger). Replace has a busy guard; on success closes,
  `router.push('/')`, toast `dataSettings.imported` with `safetyCopy`. Dates formatted like the
  meeting list (`formatWhen`). Errors toast `errors.<code>`.

- [ ] **Step 1: Write the failing e2e tests** in `export.spec.ts` (go to Settings, region
  "Export and import"):
  - `exports everything as JSON`: click "Export…"; toast "Exported to ~/Downloads/clueless-";
    the last `__cluelessMockSaved` entry parses with `format 'clueless'`, `version 1`, a
    `tables` object.
  - `imports after a confirmation and replaces the data`: export; create a board "Temporary"
    (rail → new board); set `__cluelessMockOpenFile` to the exported text; "Import…" → the
    dialog shows both count lines, the current Boards count one higher; Cancel → "Temporary"
    still in the tabs; "Import…" again → double-click "Replace" → URL is `/`, "Temporary" is
    gone, the seeded boards are there, one toast `Imported.`, and `__cluelessMockSaved` has a
    `before-import.json` (Review Focus 3).
  - `falls back when the last board is gone`: open "Temporary" (it becomes
    `clueless.ui.lastBoard`), import the earlier export, open Boards → the first board shows,
    no page error (Review Focus 3).
  - `cancelling the open panel does nothing`: `__cluelessMockOpenFile` unset → no dialog, no toast.
  - `a damaged file changes nothing`: `'{"format":"clueless"'` → toast `errors.import_invalid`
    text, no dialog, the board count unchanged.
  - `a newer file is refused`: version 2 → toast `errors.import_too_new` text.
  - `the mock self-test passes`: `window.__cluelessMock.selfTest()` returns `ok: true`.
- [ ] **Step 2: Run** `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e -- export.spec.ts`
  Expected: FAIL (the section doesn't exist).
- [ ] **Step 3: Implement** the section, the modal and the i18n keys.
- [ ] **Step 4: Verify**: the e2e file passes; the lint/build or tsc step, `check:i18n`,
  `check:style`, the full `test:e2e`.
- [ ] **Step 5: Commit** — "Settings: export all data as JSON and import it back".

### Task 4: Markdown export of a board and a meeting

**Files:**
- Create: `frontend/src/features/export/markdown.ts`
- Create: `frontend/src/features/export/useSaveMarkdown.ts`
- Modify: `frontend/src/features/boards/BoardSettings.tsx` (a ghost `Button` with a
  `FileDown` icon next to Archive, ~line 287)
- Modify: `frontend/src/features/meetings/MeetingPage.tsx` (an `IconButton` `exportMd.meeting`
  before Delete in the header, ~line 94, opening a popover menu like `TaskPanel.tsx:457`)
- Modify: i18n en/sv (`exportMd.*`)
- Modify: `docs/ROADMAP.md` (tick "JSON export/import and Markdown export"),
  `docs/HANDOVER.md` (manual check (n), and an exception note on (h) for the save/open panel)
- Test: `frontend/tests/e2e/export.spec.ts`

**Interfaces:**
- Consumes: `clueless.boards.view`, `clueless.meetings.get`, `clueless.suggestions.list`,
  `clueless.tasks.get`, `clueless.people.list`, `clueless.data.saveMarkdown` (Task 2);
  `speakerLabel`, `stampLabel`, `formatWhen`, `durationLabel`, `meetingTitle` from
  `meetings/format.ts`; `personName` from `@/features/ui`.
- Produces:
  - `boardMarkdown(view: BoardView, people: Person[], t: TFunction, locale: string, now: Date): string`
  - `meetingMarkdown(detail: MeetingDetail, tasks: TaskDetail[], people: Person[], withTranscript: boolean, t: TFunction, locale: string): string`
    — `tasks` are already filtered by the caller: accepted suggestions of this meeting whose
    `taskId` resolves and whose task has `deletedAt` null.
  - `escapeInline(text: string): string` — backslash-escapes `\ * _ [ ] < > #` and a leading
    `-`/`+`/digit-dot.
  - `useSaveMarkdown(): (fileName: string, build: () => Promise<string>) => Promise<void>` —
    runs `build`, `saveMarkdown`, toast `exportMd.saved` on a path, error toast on failure.
- Layout (exact, see the spec's examples): `# <name>`, blank, the `exportMd.exportedOn` line
  (board) or `formatWhen · durationLabel` (meeting, plus `meetings.page.rough` when rough);
  board: `## <column>` per column; card `- [ ]`/`- [x] **<title>**`, then a two-space indented
  fields line `<task.assignee>: … · <task.due>: … · <property>: …` (only set values;
  completed adds `<task.completed>: <date>`), a blank line, the indented description, the
  checklist as `- [ ]`/`- [x]` indented two more spaces per level. Values: select → option
  label, tags → labels joined `, `, checkbox → `exportMd.yes`/`no`, number/slider with unit,
  date/due via the list view's date formatting, person → `personName`, url/text as is.
  Meeting sections in order Summary, Decisions, Open questions (each item `- text` then
  `  > "<quote>" (<speaker>, <stamp>)`, notes quotes without speaker), `exportMd.tasks`,
  My notes, and with the transcript `## <meetings.transcript.title>` with
  `**<stamp> <speaker>:** <text>` per segment; empty sections left out.

- [ ] **Step 1: Write the failing e2e tests** in `export.spec.ts`:
  - `exports a board as Markdown`: rename a seeded task to `Plan *Q4* [draft]`, open board
    settings → "Export as Markdown"; the saved name is `<board name>.md`; the text starts with
    `# <board name>`, has `## ` for every seeded column, contains `- [ ] **Plan \*Q4\* \[draft\]**`,
    a completed seeded task as `- [x] **`, and a seeded checklist child indented four spaces
    (Review Focus 4); a trashed seeded task's title is absent.
  - `exports a meeting with and without the transcript`: open the seeded ready meeting;
    Export → "Markdown": `## Summary` and `## Decisions` present, `## Transcript` absent;
    Export → "Markdown with transcript": `## Transcript` and a seeded line as
    `**<stamp> <speaker>:**` present.
  - `meeting Markdown lists only accepted, existing tasks` (Review Focus 5): accept one seeded
    suggestion and dismiss another (inbox), trash a second accepted task; the export's Tasks
    section has exactly the first title; the dismissed and pending titles and the trashed
    task's title appear nowhere.
- [ ] **Step 2: Run** the e2e file. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `markdown.ts`, the hook, the two entry points and the i18n keys.
- [ ] **Step 4: Update docs.** ROADMAP: tick the item. HANDOVER: manual check (n) — in the
  Tauri app, Export… (the save panel opens, the file opens in a text editor and has
  transcripts, no audio); Import… the same file (the dialog's counts match; Replace; the data
  is the same; `before-import.json` is in the app data folder); export a board and a meeting
  as Markdown and open them in a Markdown viewer; import a damaged copy (nothing changes).
  Add to (h): "The macOS save/open panel for export and import is the one allowed native UI."
- [ ] **Step 5: Verify**: the full `test:e2e`, the lint/build or tsc step, `check:i18n`,
  `check:style`, `cargo test -p clueless --lib`, `cargo test -p clueless-core`.
- [ ] **Step 6: Commit** — "Markdown export of a board and a meeting".
