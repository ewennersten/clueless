# Transcript retention Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A setting deletes transcripts older than N days (and a button deletes one
meeting's transcript now), keeping summaries, decisions, questions, suggestions, tasks,
quotes and notes.

**Architecture:** `meetings.transcript_deleted_at` marks a deleted transcript. One
`clueless-core` repo function deletes a meeting's segments (the FTS triggers clean the
index) and clears the analysis' copy of the text; the manual command and the age sweep
both use it. The limit lives in `MeetingPrefs` (`ui.json`); the app crate runs the sweep
at start, after the setting is saved and hourly. The meeting page shows a note in place
of the transcript; Settings → Recording gets the choice with a confirm.

**Tech Stack:** Rust (sqlx, SQLite, chrono), Tauri 2 commands, ts-rs bindings, Next.js 14
/ React 18, Tailwind tokens, react-i18next, Playwright against the browser mock.

**Spec:** `docs/superpowers/specs/2026-11-10-transcript-retention-design.md`

## Global Constraints

- Read `CLAUDE.md` (repo root) first. SPEC is the source of truth for product behavior.
- Projects 1–4 of phase 3 (calendar view, reminders/recurrence, dependencies/time
  tracking, export/import) have landed before this plan runs. Re-read
  `crates/clueless-core/migrations/` and `frontend/src/mocks/engine.ts`
  (`MOCK_DB_VERSION`) before Task 1: name the migration after the newest one and bump the
  mock version by one from whatever it is then.
- Commands are typed and added to `frontend/src-tauri/src/clueless_commands.rs`, its
  registration in `frontend/src-tauri/src/lib.rs`, `CluelessCommands` + `COMMAND_NAMES` in
  `frontend/src/lib/api/clueless.ts` and the browser mock (`engine.ts` + `clueless-mock.ts`)
  in the same change (`commands_are_registered_and_exposed` fails otherwise). Errors are
  `CommandError { code, message }`; the UI translates `errors.<code>`.
- Every mutation writes `activity_log` in the same transaction; no activity payload may
  contain transcript text.
- i18n en + sv for every string (`frontend/src/i18n/locales/{en,sv}.json`, targeted
  inserts); no literal strings in `src/features/**`. Tokens only. House controls only
  (`Select`, `Button`, `Modal` from `@/features/ui`); never a native select or dialog.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before `pnpm lint` / `pnpm build` (they write `frontend/.next`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if something listens, do not stop it: skip them, run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit` instead
  and say so. `pnpm test:e2e` reuses a running server and is safe.
- After adding a migration, `touch /Users/eliaswennersten/Developer/clueless/crates/clueless-core/src/lib.rs`
  (sqlx caches migrations).
- `cargo fmt -p clueless-core` only (never `--all`). No new clippy warnings
  (`clueless-core` is `-D warnings`).
- Never delete or touch files in `~/Library/Application Support/io.github.ewennersten.clueless/`
  (models, the real database).
- No network, no new dependency.
- Work on `main`. Commit messages in English, ending with exactly
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- Copy (en / sv), used verbatim:
  - `settings.recording.retention` "Delete transcripts" / "Radera transkript";
    `settings.recording.retentionHint` "Older transcripts are deleted automatically. Summaries, decisions, open questions, notes, quotes and tasks are kept." /
    "Äldre transkript raderas automatiskt. Sammanfattningar, beslut, öppna frågor, anteckningar, citat och uppgifter sparas.";
    `settings.recording.retentionNever` "Never" / "Aldrig";
    `settings.recording.retentionDays` (plural) other "After {{count}} days" / "Efter {{count}} dagar" (used for 7, 30, 90);
    `settings.recording.retentionYear` "After a year" / "Efter ett år".
  - `settings.recording.retentionConfirmTitle` (plural) one "Delete 1 transcript now?" / "Radera 1 transkript nu?",
    other "Delete {{count}} transcripts now?" / "Radera {{count}} transkript nu?";
    `settings.recording.retentionConfirmBody` "These meetings are older than the new limit. Their transcripts can't be brought back; summaries, notes and tasks stay." /
    "De här mötena är äldre än den nya gränsen. Transkripten går inte att få tillbaka; sammanfattningar, anteckningar och uppgifter sparas."
  - `meetings.page.deleteTranscript` "Delete transcript" / "Radera transkript";
    `meetings.page.deleteTranscriptTitle` "Delete the transcript?" / "Radera transkriptet?";
    `meetings.page.deleteTranscriptBody` "The summary, decisions, open questions, your notes and tasks stay. The transcript can't be brought back, and the analysis can't be run again." /
    "Sammanfattningen, besluten, de öppna frågorna, dina anteckningar och uppgifterna sparas. Transkriptet går inte att få tillbaka, och analysen kan inte köras igen."
  - `meetings.transcript.deleted` "Transcript deleted {{date}}" / "Transkriptet raderades {{date}}";
    `meetings.transcript.deletedHint` "The summary, decisions, open questions, notes and tasks are kept." /
    "Sammanfattning, beslut, öppna frågor, anteckningar och uppgifter finns kvar."
  - `errors.transcript_deleted` "The transcript of this meeting was deleted." / "Mötets transkript är raderat."
  - Buttons reuse `common.cancel` and `common.delete`.

## Review Focus

1. A link with `?t=` into a meeting whose transcript is gone (the inbox quote, a task's
   source link) opens the page with the deleted note; no blank column, no error. Test in
   Task 3.
2. A meeting that is recording, waiting or processing and older than the limit (a long
   queue, or a crash-swept meeting that is still waiting) is never touched; it is deleted
   by a later run once ready. Test in Task 1.
3. A crash-swept meeting has no `ended_at`: its age counts from `started_at`, and it is
   neither skipped forever nor deleted early. Test in Task 1.
4. An undo toast of a correction clicked after the transcript was deleted fails with
   `transcript_deleted` and restores nothing (no quote rewritten, no word-list entry
   removed). Test in Task 1.
5. Cancel in the "Delete N transcripts now?" confirm leaves the Select on the old choice
   and deletes nothing. Test in Task 4.

---

### Task 1: Delete a transcript in the domain, by hand or by age

**Files:**
- Create: `crates/clueless-core/migrations/<YYYYMMDDHHMMSS>_transcript_retention.sql` (after the newest existing one)
- Modify: `crates/clueless-core/src/model.rs` (`Meeting.transcript_deleted_at`)
- Modify: `crates/clueless-core/src/repo/meetings.rs` (deletion, expiry)
- Modify: `crates/clueless-core/src/repo/corrections.rs:28` (`editable`)
- Modify: `crates/clueless-core/src/store.rs` (three methods, meetings section)
- Test: `crates/clueless-core/tests/retention.rs` (new), `crates/clueless-core/tests/activity.rs` (`every_mutation_writes_activity`, meetings part)

**Interfaces:**
- Produces (Rust `Store`):
  - `meeting_transcript_delete(&self, id: String) -> Result<MeetingDetail>` — errors `not_found`, `busy` (status not `ready`); already deleted → the detail, no change, no activity.
  - `transcripts_expiring(&self, older_than_days: u32) -> Result<u32>` — error `invalid_retention` for 0.
  - `transcripts_expire(&self, older_than_days: u32) -> Result<Vec<String>>` — ids deleted, oldest first; error `invalid_retention` for 0.
- Produces (DTO): `Meeting.transcript_deleted_at: Option<String>` (`transcriptDeletedAt`).
- Produces (error code): `transcript_deleted` from `segment_correct`, `transcript_apply_word`, `transcript_correction_undo` once the transcript is gone (checked in `editable`, after the `busy` check).

Rules (also for the mock in Task 2):
- Migration: `ALTER TABLE meetings ADD COLUMN transcript_deleted_at TEXT;`
- Expiring = `status = 'ready' AND transcript_deleted_at IS NULL AND COALESCE(ended_at, started_at) < cutoff`,
  cutoff = `(Utc::now() - Duration::days(n))` formatted like `util::now_iso` (millis, `Z`), so text comparison works.
- Deleting one: `DELETE FROM transcript_segments WHERE meeting_id = ?` (triggers drop the
  `segments_fts` rows; FKs null `quote_segment_id`), then `UPDATE meetings SET
  transcript_deleted_at = now, analyzed_transcript = NULL, analysis_outdated = 0,
  analysis_error = NULL, updated_at = now`; activity `meeting` / `transcript_deleted`,
  payload `{ "segments": n, "reason": "manual" | "retention" }`. Speakers, items,
  suggestions, notes, summary, tasks untouched.
- `transcripts_expire` runs `expiring` then the deletion for each, in the Store's one transaction.

- [ ] **Step 1: Write the failing tests** in `tests/retention.rs` (helpers from `tests/common`; meeting/analysis setup as in `tests/suggestions.rs`; age a meeting with
  `UPDATE meetings SET started_at = ?, ended_at = ? WHERE id = ?` and a chrono timestamp N days ago):
  - `delete_removes_the_text_and_keeps_the_analysis`: a ready meeting with fine segments, notes "anteckningar", a summary, a decision and three suggestions quoting a segment (one accepted into a task, one dismissed, one pending). After `meeting_transcript_delete`: `meeting_get(..).segments` is empty; `transcript_deleted_at.is_some()`; summary and notes unchanged; the item's and every suggestion's `quote.text`, `start_ms`, `speaker_id` unchanged and `quote.segment_id == None`; the task's `source_quote` and `source_meeting_id` unchanged; `SELECT COUNT(*)` of `transcript_segments` and `segments_fts` for the meeting is 0; `analyzed_transcript IS NULL`, `analysis_outdated` false, `analysis_error` NULL; the `meeting_speakers` rows still exist.
  - `search_no_longer_finds_deleted_text`: `meetings_search("loggarna")` (a word only in a segment) finds the meeting before and nothing after; a title word and a notes word still find it.
  - `no_transcript_text_in_the_activity_log`: segments containing "hemligtord"; `segment_correct` one line to contain "hemligtord2"; delete; every `activity_log.payload_json` lacks both words; exactly one row with `action = 'transcript_deleted'` for the meeting, payload `{"segments": <n>, "reason": "manual"}`.
  - `delete_needs_a_ready_meeting`: status `recording` and `processing` → `busy`, segments still there.
  - `delete_twice_is_harmless`: the second call returns Ok with the same `transcript_deleted_at` and writes no activity row.
  - `corrections_are_refused_after_deletion`: keep the `undo` of a `transcript_apply_word(.., true)` (it adds a word-list entry) before deleting; afterwards `transcript_apply_word` and `transcript_correction_undo(undo)` err `transcript_deleted`, `segment_correct` on a former segment id errs `not_found`, and the word-list entry still exists (Review Focus 4).
  - `expiry_counts_ready_meetings_older_than_the_limit`: A ready, ended 40 days ago; B ready, ended 10 days ago; C ready, started 45 days ago with `ended_at` NULL; D `waiting`, ended 40 days ago; E ready, ended 40 days ago, already deleted; F ready, started 20 days ago with `ended_at` NULL. `transcripts_expiring(30) == 2`; `transcripts_expire(30) == [C, A]`; afterwards `transcripts_expiring(30) == 0`; B, D and F keep their segments; C's activity row has `"reason": "retention"` (Review Focus 2, 3).
  - `zero_days_is_invalid`: `transcripts_expiring(0)` and `transcripts_expire(0)` err `invalid_retention`.
  - In `tests/activity.rs`, before the meeting is deleted: `logged!(s, "meeting", "meeting_transcript_delete", s.meeting_transcript_delete(<a ready meeting>))` and, on a second ready meeting aged 40 days, `logged!(s, "meeting", "transcripts_expire", s.transcripts_expire(30))`.
- [ ] **Step 2: Run** `cargo test -p clueless-core --test retention`. Expected: compile errors (methods and field missing).
- [ ] **Step 3: Implement** the migration (then touch `src/lib.rs`), the field, the repo functions in `meetings.rs` (one deletion function taking the reason, one listing expiring ids, a cutoff helper that rejects 0), the three `Store` methods via `tx!`, and the `transcript_deleted` check in `corrections::editable`. The deletion function's doc comment says that `analyzed_transcript` is cleared because it is a full copy of the text.
- [ ] **Step 4: Run** `cargo test -p clueless-core`, then `cargo fmt -p clueless-core` and `cargo clippy -p clueless-core --all-targets -- -D warnings`. Expected: all pass, clean.
- [ ] **Step 5: Commit** — "Meetings: delete a transcript by hand or by age (domain)".

### Task 2: Commands, the retention preference, the sweep and the mock

**Files:**
- Modify: `crates/clueless-core/src/model.rs` (`MeetingPrefs.transcript_retention_days`)
- Modify: `frontend/src-tauri/src/clueless_commands.rs` (meetings section), `frontend/src-tauri/src/lib.rs` (handler list)
- Create: `frontend/src-tauri/src/meetings/retention.rs`; Modify: `frontend/src-tauri/src/meetings/mod.rs` (`pub mod retention;`, start it in `setup`)
- Modify: `frontend/src-tauri/src/meetings/prefs.rs` (`meeting_prefs_set`: reject 0, sweep after saving)
- Modify: `frontend/src-tauri/src/meetings/recorder.rs:365` (`Recorder::reanalyze`)
- Modify: `frontend/src/lib/api/clueless.ts`, `frontend/src/mocks/engine.ts`, `frontend/src/mocks/clueless-mock.ts` (dispatch, self-check, an exported sweep), `frontend/src/mocks/tauri/core.ts` (`meeting_prefs_set` stub), `frontend/src/mocks/meeting-prefs.ts` (default)
- Regenerate: `frontend/src/bindings/*` (`pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend bindings`)
- Modify (if they cover meetings): project 4's JSON export/import and Markdown export
- Modify: `docs/SPEC.md`
- Test: `meetings/retention.rs` (unit tests), `meetings/prefs.rs` tests, `meetings/recorder.rs` tests, the mock self-check

**Interfaces:**
- Consumes: Task 1's `Store` methods and `Meeting.transcript_deleted_at`.
- Produces (commands, same names and shapes as the Store): `meeting_transcript_delete(id: String) -> MeetingDetail`, `transcripts_expiring(older_than_days: u32) -> u32`. `transcripts_expire` is not a command.
- Produces (TS client): `clueless.meetings.deleteTranscript(id: string): Promise<MeetingDetail>`, `clueless.meetings.expiringTranscripts(olderThanDays: number): Promise<number>`; `Meeting.transcriptDeletedAt: string | null`; `MeetingPrefs.transcriptRetentionDays: number | null`.
- Produces (app crate): `retention::sweep(store: &Store, days: Option<u32>) -> Vec<String>` (None → nothing; errors logged, empty result) and `retention::spawn<R: Runtime>(app: AppHandle<R>)` — runs `sweep` with `prefs::load(&app).transcript_retention_days` now and every hour (`tokio::time::interval`, `MissedTickBehavior::Skip`), emitting `Notice::MeetingChanged(id)` through `recorder::notifier(&app)` for every id. `meeting_prefs_set` calls the same one-shot run (spawned) after a successful save with `Some(days)`.
- Produces (mock): `export function mockExpireTranscripts(days: number): void` in `clueless-mock.ts` (runs the engine's expiry inside `mutate`, so it persists); `meeting_prefs_set` in `mocks/tauri/core.ts` calls it after storing prefs with a limit.

- [ ] **Step 1: Write the failing tests**:
  - `meetings/prefs.rs`: `missing_key_gives_defaults` also asserts `prefs.transcript_retention_days == None`; new `retention_round_trips`: `{"transcriptRetentionDays":30}` deserializes to `Some(30)` and keeps the other defaults.
  - `meetings/retention.rs`: `no_limit_deletes_nothing` (`sweep(&store, None)` on a ready meeting aged 400 days → empty, segments kept); `a_limit_deletes_old_transcripts` (`sweep(&store, Some(30))` → that meeting's id; `meeting_get` shows `transcript_deleted_at`). Store from `clueless_core::db::in_memory()`.
  - `meetings/recorder.rs`: `reanalyze_refuses_a_deleted_transcript` (next to `reanalyze_rejects_recording_meeting`): a ready meeting, `store.meeting_transcript_delete`, then `recorder.reanalyze` errs with code `transcript_deleted`, the status stays `ready` and no job is queued.
  - Mock self-check in `clueless-mock.ts`: on a seeded ready meeting, `meeting_transcript_delete` empties `segments`, sets `transcriptDeletedAt`, keeps `summary`, `items[*].quote.text` and suggestion quotes; `meetings_search` no longer finds a transcript-only word but finds the title; `meeting_reanalyze` and `transcript_apply_word` fail `transcript_deleted`; a recording meeting → `busy`; `transcripts_expiring({ olderThanDays: 0 })` → `invalid_retention`; with a meeting aged 40 days, `transcripts_expiring({ olderThanDays: 30 })` is 1 and `mockExpireTranscripts(30)` deletes only it.
- [ ] **Step 2: Run** `cargo test -p clueless --lib` — expected: compile failure / FAIL (field, module and commands missing).
- [ ] **Step 3: Implement**:
  - `MeetingPrefs.transcript_retention_days: Option<u32>` (doc comment: "Delete transcripts of ready meetings older than this many days; `None` keeps them"), default `None`.
  - The two commands in the macro list under `// meetings`, their `lib.rs` lines, `CluelessCommands` entries (`meeting_transcript_delete: Cmd<Id, MeetingDetail>`, `transcripts_expiring: Cmd<{ olderThanDays: number }, number>`), `COMMAND_NAMES`, the client wrappers with their error codes in the doc comment.
  - `meeting_prefs_set`: `Some(0)` → `Err("transcript retention must be at least one day")`; after `save` succeeds with `Some(days)`, spawn the one-shot run.
  - `meetings::setup`: call `retention::spawn(app.clone())` after the startup sweep (`queue::sweep`), inside the branch that has a store.
  - `Recorder::reanalyze`: after the status check, `transcript_deleted_at.is_some()` → `error("transcript_deleted", …)`.
  - Mock: `transcriptDeletedAt: null` in `seedMeeting` and `recording_start`; engine methods mirroring Task 1's rules (deletion drops the meeting's `db.segments`, nulls `quote.segmentId` on its items and suggestions, deletes `db.analyzedTranscripts[id]`, clears `analysisOutdated`/`analysisError`, records `transcript_deleted`); `editable()` and `meeting_reanalyze` throw `transcript_deleted`; the two commands in `engine.ts` and `clueless-mock.ts`; `mockExpireTranscripts`; `mockMeetingPrefs` default `transcriptRetentionDays: null`; `MOCK_DB_VERSION` + 1.
  - Run the bindings script.
  - Project 4 (re-check at build time): if its JSON export/import includes `meetings`, add `transcript_deleted_at` to both; if its Markdown export prints a transcript, print `meetings.transcript.deleted` with the date instead when it is set. Extend its tests by one assertion each. If project 4 does not export meetings, change nothing and say so in the commit message.
- [ ] **Step 4: Update `docs/SPEC.md`**: §4 a "Transcript retention" subsection (after "Word list") with the spec's Behavior rules in product terms; remove the retention line from "Later (phase 3)"; "Re-runs" and "Transcript corrections" each get "not once the transcript is deleted"; the Settings bullet adds "delete transcripts (never, after 7, 30 or 90 days, after a year)"; the meeting-page bullet mentions "Delete transcript" and the note; schema `meetings(… transcript_deleted_at …)`; the `ui.json` list adds the retention.
- [ ] **Step 5: Verify**: `cargo test -p clueless --lib` (incl. `commands_are_registered_and_exposed`), `cargo test -p clueless-core`, `cargo clippy --workspace --all-targets` (no new warnings in the touched files), the lint/build or tsc step per Global Constraints, `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e` (all still pass). Expected: all pass.
- [ ] **Step 6: Commit** — "Transcript retention: commands, preference, sweep and mock".

### Task 3: The meeting page without a transcript, and "Delete transcript"

**Files:**
- Modify: `frontend/src/features/meetings/MeetingPage.tsx`
- Modify: `frontend/src/features/meetings/Transcript.tsx` (an `onDelete` prop)
- Modify: `frontend/src/features/meetings/Analysis.tsx` (optional `onJump`, re-run hidden)
- Modify: i18n en/sv (`meetings.page.deleteTranscript*`, `meetings.transcript.deleted*`, `errors.transcript_deleted`)
- Test: `frontend/tests/e2e/retention.spec.ts` (new; same helpers and style as `meetings.spec.ts`)

**Interfaces:**
- Consumes: `clueless.meetings.deleteTranscript`, `Meeting.transcriptDeletedAt` (Task 2).
- Produces: `Transcript` prop `onDelete?: () => void` — when set, a `Button size="sm"` labelled `meetings.page.deleteTranscript` at the end of the filter row. `Analysis` prop `onJump?: (ms: number) => void` — when absent, the `mm:ss` of a transcript quote renders as plain text, not a button.

Rules:
- `transcriptDeletedAt` set: in place of `Transcript`, a `section` (`aria-label` = `meetings.transcript.title`, `bg-surface-1`, rounded like the transcript list) with `meetings.transcript.deleted` (date via `formatWhen`) and `meetings.transcript.deletedHint`. `Analysis` gets no `onJump`; its re-run button (all three places) is not rendered. `?t=` is ignored.
- Transcript present and `status === 'ready'`: `Transcript` gets `onDelete`, which opens a house `Modal` titled `meetings.page.deleteTranscriptTitle` with the body, `common.cancel` and a danger `common.delete`; confirm → `mutate(() => clueless.meetings.deleteTranscript(id))` (the page refetches through `useMutate`), with a busy guard so a double click deletes once.

- [ ] **Step 1: Write the failing e2e tests** in `retention.spec.ts`:
  - `delete one meeting's transcript`: open "Veckomöte produkt"; click `Delete transcript`; the dialog shows "Delete the transcript?"; Cancel → the transcript still has 21 lines; again and Delete → the transcript list is gone, "Transcript deleted" and the hint show; the summary, the decision "Två prisalternativ i offerten" and its quote are still there; no `Run analysis again` button and no "Edit line" buttons; the notes field is still editable.
  - `search forgets the deleted text`: after deleting as above, on Meetings search "loggarna" → no rows; search "Skåne" (notes) → the meeting is listed.
  - `a quote link opens the meeting with the note`: delete the transcript, go to the inbox, click a suggestion's quote timestamp → the meeting page shows the note, the URL has `t=`, no error toast (Review Focus 1).
  - `a meeting that is processing offers no delete`: with `__cluelessMockStopStatus = 'processing'`, record and stop (as in `meetings.spec.ts`); the meeting page has no `Delete transcript` button.
- [ ] **Step 2: Run** `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e -- retention.spec.ts`. Expected: FAIL (no button, no note).
- [ ] **Step 3: Implement** the rules above and the i18n keys.
- [ ] **Step 4: Verify**: the e2e file passes; the lint/build or tsc step; `check:i18n`; `check:style`; the full `test:e2e`.
- [ ] **Step 5: Commit** — "Meetings: delete a transcript from the meeting page; the page without one".

### Task 4: The setting in Settings → Recording, and docs

**Files:**
- Modify: `frontend/src/features/settings/RecordingSettings.tsx`
- Modify: i18n en/sv (`settings.recording.retention*`)
- Modify: `docs/HANDOVER.md` (manual check, known limit), `docs/ROADMAP.md` (tick "Transcript retention setting")
- Test: `frontend/tests/e2e/retention.spec.ts`

**Interfaces:**
- Consumes: `clueless.meetings.expiringTranscripts`, `MeetingPrefs.transcriptRetentionDays`, the mock's sweep in `meeting_prefs_set` (Task 2); `useMeetingPrefs().update`.

Rules:
- A `Field` labelled `settings.recording.retention` (hint `retentionHint`) after the "Never keep audio" row, with a house `Select` (`id="recording-retention"`): values `never`, `7`, `30`, `90`, `365`; labels `retentionNever`, `retentionDays` (count 7, 30, 90), `retentionYear`. Its value is `prefs.transcriptRetentionDays?.toString() ?? 'never'`.
- On change to `never`: save `null` at once. To a number: `expiringTranscripts(days)`; 0 → save at once; more → a house `Modal` titled `retentionConfirmTitle` (count) with `retentionConfirmBody`, `common.cancel` and a danger `common.delete`. Delete → save (Rust and the mock sweep after saving); Cancel or closing → nothing saved, the Select shows the old value. A failed count or save shows the existing `settings.saveFailed` line.

- [ ] **Step 1: Write the failing e2e tests** in `retention.spec.ts`:
  - `a new limit asks before deleting old transcripts`: in `page.evaluate` set the untitled seeded meeting's (the rough one) `startedAt` and `endedAt` 40 days back in `localStorage['clueless.mock.v1']` (as `meetings.spec.ts` edits the mock DB), reload; Settings → Recording → `Delete transcripts` → `After 30 days`; the dialog says "Delete 1 transcript now?"; Cancel → the Select still reads `Never` and that meeting still has 5 transcript lines (Review Focus 5); again → Delete → the Select reads `After 30 days`; that meeting shows "Transcript deleted"; "Veckomöte produkt" still has 21 lines.
  - `a limit with nothing to delete saves without asking`: without aging anything choose `After 7 days` → no dialog, the Select reads `After 7 days`; choose `Never` → no dialog.
- [ ] **Step 2: Run** the e2e file. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the field, the confirm and the i18n keys.
- [ ] **Step 4: Update docs**: HANDOVER "Manual checks" gets (n) Transcript retention — in the Tauri app with an old meeting: choose 30 days, confirm the count, open the meeting (note, summary and quotes kept, no re-run, no editing), search a transcript-only word (nothing), check that a new meeting keeps its transcript, restart the app (nothing else deleted), delete one transcript by hand. Under "Open items": deleted text may remain in SQLite free pages and the FTS5 index until a VACUUM/merge (spec Question 5). ROADMAP: tick "Transcript retention setting".
- [ ] **Step 5: Verify**: the full `test:e2e`, the lint/build or tsc step, `check:i18n`, `check:style`, `cargo test -p clueless --lib`, `cargo test -p clueless-core`.
- [ ] **Step 6: Commit** — "Settings: delete transcripts after N days; docs".
