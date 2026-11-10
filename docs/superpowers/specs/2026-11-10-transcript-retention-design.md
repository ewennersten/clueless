# Transcript retention (2026-11-10)

## Why

A transcript is the most sensitive thing Clueless stores: every word said in a meeting,
by everyone, on the user's disk, for as long as the meeting exists. The analysis already
pulls out what is worth keeping: the summary, decisions, open questions and suggested
tasks, each with a verbatim quote. Months later the full transcript is rarely read, but
it is still there to leak (a stolen laptop, a backup, a shared screen). SPEC §4 "Later
(phase 3)" promises a way out: "transcripts are kept by default, with a setting to
delete those older than N days. Summaries, tasks and quotes are kept."

## What the maintainer asked for

Only the roadmap line: "Transcript retention setting" (ROADMAP phase 3), and SPEC §4's
sentence above. The maintainer skipped the design questions and asked for a plan; every
other decision below is a call by Claude, listed at the end, with the ones that change
what gets built repeated as questions.

## Goals

- A setting deletes transcripts older than a chosen age, automatically, without the
  user doing anything else.
- What the analysis produced survives: summary, decisions, open questions, suggestions
  of every status, accepted tasks, every quote (verbatim), the user's notes, the
  speakers' names.
- Once deleted, the transcript text is gone from the database: segments, the search
  index, the copy the analysis read (`analyzed_transcript`) and the activity log.
- The meeting page says plainly that the transcript was deleted and when.
- The user can also delete one meeting's transcript right away.

## Non-goals

- A per-meeting "keep this transcript" exception. With "Never" as the default and a
  manual delete, the user who wants to keep one transcript keeps the setting at Never.
- Deleting notes, summaries, decisions, suggestions or tasks by age.
- Retention for anything other than meetings (tasks, activity log).
- A "transcript deleted" marker in the meetings list.
- Scrubbing the database file itself (SQLite free pages, the FTS5 index's merge
  backlog): deleted rows are deleted the way meeting delete deletes them today
  (Questions, 5).
- Exporting a transcript before it is deleted (project 4's export covers that).

## Anti-goals

- A transcript deleted by surprise: the default is Never, and choosing a limit that
  would delete existing transcripts asks first, with the count.
- A meeting still being recorded, waiting or processed losing its transcript: the
  pipeline would write it back or analyse nothing. Only **ready** meetings are touched.
- A quote that changes or disappears because its line is gone.
- Transcript text that survives deletion anywhere in the database, including search
  results and activity payloads.
- A "Run analysis again" that silently replaces the summary and decisions with a
  notes-only analysis.

## The design

### Behavior

- **The setting**, Settings → Recording, "Delete transcripts" / "Radera transkript": a
  house `Select` with **Never** (default), **After 7 days**, **After 30 days**, **After
  90 days**, **After a year** (365 days). Stored in `ui.json` with the other meeting
  preferences, as `MeetingPrefs.transcriptRetentionDays: number | null` (`null` =
  never).
- **What "older" means:** the meeting's end (`ended_at`), or its start when it has no
  end (a meeting swept after a crash). A transcript is deleted once that moment is more
  than N × 24 hours ago. Only meetings whose status is `ready` and whose transcript is
  still there count.
- **When it runs:** at app start (after the database and the startup sweep), right after
  the setting is saved with a limit, and every hour while the app runs. Each run is one
  transaction. A deleted transcript emits `meeting-changed` for its meeting so an open
  meeting page refetches.
- **Choosing a limit asks first** when it would delete something now: the UI asks Rust
  how many transcripts the new limit would delete (`transcripts_expiring`); with one or
  more it shows a confirm, "Delete 3 transcripts now?", and saves only on Delete. Cancel
  keeps the old choice. With none, or when choosing Never, it saves without asking.
  Raising or removing the limit never brings anything back.
- **Delete transcript now** (manual): on a ready meeting's page, a "Delete transcript"
  button in the transcript column opens a confirm; Delete runs the same deletion for that
  one meeting. Not offered while the meeting is recording, waiting or processing, nor
  once the transcript is gone.
- **What deletion does** (the same for the sweep and the manual delete):
  - Deletes the meeting's `transcript_segments` (live and fine). The existing triggers
    remove their `segments_fts` rows, so meeting search no longer finds that text;
    title and notes stay searchable.
  - Quotes keep their text, speaker and start/end; their `quote_segment_id` becomes
    NULL (existing `ON DELETE SET NULL`). Accepted tasks keep `source_quote` and their
    meeting link.
  - Sets `meetings.transcript_deleted_at` (now), and clears `analyzed_transcript`
    (it is a full copy of the transcript), `analysis_outdated` and `analysis_error` (its
    warning offers a re-run, which is no longer possible).
  - Keeps the speakers (`meeting_speakers`: names only, no text). Who's who lists only
    speakers with lines, so it no longer appears; a pending suggestion that waits for a
    speaker's name keeps its empty assignee, which the user can set in the inbox.
  - Writes one activity row `transcript_deleted` on the meeting, payload
    `{ "segments": n, "reason": "manual" | "retention" }`, no text. No existing activity
    row holds segment text (corrections log counts and ids only), and a test keeps it
    that way.
  - Deleting a transcript that is already gone changes nothing and writes no activity.
- **After deletion:**
  - **Meeting page:** the transcript column shows a note in its place: "Transcript
    deleted {date}" and "The summary, decisions, open questions, notes and tasks are
    kept." No filter, no Replace bar, no line editing. The quotes of decisions and
    questions still show with their `mm:ss`, as plain text (nothing to jump to). A link
    with `?t=` (the inbox, a task's source) opens the page normally, with the note.
  - **Run analysis again** is hidden and refused by Rust (`transcript_deleted`): a run
    on the notes alone would replace the summary, decisions and pending suggestions
    with less.
  - **Corrections** are refused: Replace and undo with `transcript_deleted`, a line edit
    with `not_found` (the line is gone); the UI no longer offers them. An undo toast
    still on screen fails with that error and restores nothing.
  - Notes stay editable (they are the user's own).
- Importing or restoring data (project 4) that contains old meetings with transcripts
  is subject to the same rule at the next run.

### Data

- Migration (dated after every existing one): `ALTER TABLE meetings ADD COLUMN
  transcript_deleted_at TEXT;` (NULL = the transcript is there).
- `Meeting.transcriptDeletedAt: string | null` (ts-rs). `MeetingSummary` is unchanged.
- `MeetingPrefs.transcriptRetentionDays: number | null` (Rust `Option<u32>`, serde
  default `None`, so existing `ui.json` files keep everything). `meeting_prefs_set`
  rejects 0.

### Commands

In `clueless_commands.rs`, `CluelessCommands`, `COMMAND_NAMES` and the mock:

- `meeting_transcript_delete(id) -> MeetingDetail` — the manual delete. Errors:
  `not_found`, `busy` (not ready). Already deleted: returns the meeting unchanged.
- `transcripts_expiring(olderThanDays) -> number` — how many transcripts a limit would
  delete now (ready, transcript present, older than the limit). Error:
  `invalid_retention` (0).

Rust-only (`Store`, not a command): `transcripts_expire(older_than_days) ->
Vec<String>`, the meeting ids whose transcripts it deleted; called by the app's sweep.
The settings themselves go through the existing desktop commands
`meeting_prefs_get/set`; `meeting_prefs_set` starts a sweep after saving a limit.

New error code `transcript_deleted` (re-run, corrections), translated in en and sv.

### UI

- `features/settings/RecordingSettings.tsx`: the "Delete transcripts" field after
  "Never keep audio", with the hint "Older transcripts are deleted automatically.
  Summaries, decisions, open questions, notes, quotes and tasks are kept." and the
  confirm (house `Modal`).
- `features/meetings/MeetingPage.tsx`: the deleted note in place of `Transcript`; the
  "Delete transcript" button and its confirm; `Analysis` gets no jump and no re-run
  after deletion.
- Copy, en / sv, is fixed in the plan's Global Constraints.

### Docs

- SPEC §4: a "Transcript retention" subsection with the rules above (replacing the line
  under "Later (phase 3)"); "Re-runs" and "Transcript corrections" say they are not
  available once the transcript is deleted; the Settings bullet lists the setting; the
  meeting page bullet mentions the note and "Delete transcript"; the schema line gets
  `transcript_deleted_at`; the `ui.json` list gets the retention.
- ROADMAP: tick "Transcript retention setting".
- HANDOVER: a manual check (set 30 days with an old meeting, confirm, check the page,
  the search and that a new meeting is untouched; delete one transcript by hand) and
  the known limit that SQLite may keep deleted bytes in free pages until a VACUUM.

## Constraints

- CLAUDE.md: commands typed and mirrored in `clueless_commands.rs`, `CluelessCommands`
  and the browser mock in the same change; every mutation writes `activity_log` in the
  same transaction; i18n en + sv; tokens only; house controls only.
- No network, no new dependency; audio rules are untouched (audio is already gone by
  the time a meeting is ready).
- `clueless-core` stays free of Tauri: the timer, the prefs and the `meeting-changed`
  emit live in the app crate; the core takes the number of days.
- Projects 1–4 have landed before this one. Project 4's JSON export/import and Markdown
  export: the build re-checks whether they cover `meetings`; if so they carry
  `transcript_deleted_at`, and the Markdown export prints "Transcript deleted {date}"
  where it would print the transcript. If project 2 added a shared periodic timer in the
  app crate, the hourly sweep may hang off it instead of its own interval.

## Left to the builder

- The repo function names and where the sweep module lives in the app crate.
- The exact place of the "Delete transcript" button in the transcript column and of
  the deleted note, within the existing layout and tokens.
- Test shape, as long as each rule above has one.

## Calls made by Claude (not the maintainer)

- Choices Never / 7 / 30 / 90 days / a year; default Never (SPEC: "kept by default").
- Age is measured from the meeting's end (its start without an end), in whole 24-hour
  days, not calendar days.
- Only ready meetings are touched; recording, waiting and processing ones wait for a
  later run.
- The sweep runs at start, after the setting is saved, and hourly (hourly rather than
  daily, so a Mac that slept through a timer still catches up soon; the query is cheap).
- Choosing a limit that deletes something now asks first, with the count; nothing else
  asks except the manual delete.
- A manual "Delete transcript" per meeting is included: same code path, one button.
- No per-meeting "keep" exception.
- Re-analysis and corrections are refused after deletion; notes stay editable.
- `analyzed_transcript`, `analysis_outdated` and `analysis_error` are cleared on
  deletion.
- Speakers are kept (names, no text); Who's who disappears with the lines.
- The setting lives in `ui.json` (`MeetingPrefs`), like the other meeting preferences,
  not in the database.
- No marker in the meetings list; no database scrubbing (VACUUM, secure delete).

## Questions for the maintainer

1. **Which choices?** Recommended (assumed): Never (default), 7 days, 30 days, 90 days,
   a year.
2. **A manual "Delete transcript" on the meeting page too?** Recommended (assumed): yes,
   for a sensitive meeting you want to keep the tasks of but not the words.
3. **After deletion, no "Run analysis again" and no corrections?** Recommended
   (assumed): yes; a re-run on the notes alone would replace the summary and decisions
   with less.
4. **Ask before a new limit deletes existing transcripts?** Recommended (assumed): yes,
   a confirm with the count ("Delete 3 transcripts now?"); Cancel keeps the old choice.
5. **Also scrub the database file** (SQLite `secure_delete`, an FTS5 optimize, a VACUUM
   after a sweep), so deleted text can't be recovered from free pages? It would apply to
   meeting and task deletion too. Recommended (assumed): no for now, documented as a
   known limit in HANDOVER; disk encryption (FileVault) covers a stolen laptop.
