# Clueless — product specification

Clueless is an open-source, local-only task manager with Kanban boards. Meetings you
record are transcribed and summarized on your own computer, and turned into suggested
tasks that you triage into your boards.

This document is the source of truth for product behavior. If something is not
answered here, ask the maintainer before implementing it — do not guess. Progress is
tracked in [ROADMAP.md](ROADMAP.md); network hosts are listed in [NETWORK.md](NETWORK.md).

Clueless is based on [Meetily](https://github.com/Zackriya-Solutions/meeting-minutes)
by Zackriya Solutions (MIT). It is an independent project, not a fork that contributes
back.

---

## 1. Product principles

### Distribution and scope
- Single-user desktop app, published open source on GitHub. Everyone runs their own
  copy with their own data. There is **no sync, no accounts and no server**.
- **macOS first.** Windows comes later: platform-specific code lives behind traits or
  `#[cfg]` modules, and Meetily's Windows audio code is kept. Linux is not a goal.
- The UI is available in **English (default) and Swedish**. Every UI string goes
  through i18n; none are hard-coded.

### Privacy (hard requirement)
- **Nothing leaves the computer.** The only network traffic allowed is model downloads
  that the user starts explicitly, from Hugging Face.
- Ollama counts as local. Its endpoint defaults to `localhost`, and the app warns if a
  non-loopback host is configured.
- There is no telemetry, no auto-updater, no cloud LLM provider and no licensing code.
- Audio is never kept beyond processing. It is written only to
  `<app cache dir>/recording-tmp/<meeting_id>/` for the high-accuracy pass and deleted
  when that pass ends, fails or is cancelled (and at the next start after a crash).
  With "Never keep audio" on, nothing is written at all (§4).
- Every new network host must be added to [NETWORK.md](NETWORK.md) with a reason.

---

## 2. Boards and tasks

### Boards and columns
- The hierarchy is free: the user creates boards, and each board has its own
  user-created, named, reorderable columns. Columns are reordered by dragging their
  header on the board, in board settings, or with Move left/right in the column menu.
  Boards are reordered by dragging their folder tab, or with ⌥←/⌥→ on a focused tab.
- A column may be flagged **"marks complete"** and may have an optional WIP limit and
  color.
- Archiving a board never deletes its tasks. Tasks that end up on no board remain
  reachable in **All tasks**.
- A column with cards can only be deleted by naming a target column on the same board;
  its cards move there. Tasks in the trash do not count as cards (see Trash).

### One task, many boards
- A task can live on several boards. It is **the same task, not a copy**.
- **Per board:** the column and the position within the column.
- **Global (shared across boards):** title, description, property values, checklist,
  comments, assignee, due date, completion and source.
- Removing a task from one board leaves it on the others.

### Trash
- Tasks are not archived; they are **moved to the trash**. (Boards and properties keep
  their archive.) A trashed task is hidden everywhere: boards, lists, All tasks,
  search and the command palette, people, column counts and WIP limits, and as a target
  for completion moves.
- A trashed task keeps everything: its place on each board (column and position),
  properties, checklist, comments, assignee and source. **Restoring** puts it back
  where it was.
- Moving to the trash never asks and always offers Undo. **Deleting for good** removes
  the task and its data (placements, property values, checklist, comments, card
  fields, search entry) from the database and only works on trashed tasks. A suggestion
  that created the task and its meeting stay. The task's history in the activity log
  is removed too (it holds titles, comments and edits); only a bare `deleted` entry
  remains. **Empty trash** deletes every trashed task for good. Nothing is ever deleted
  automatically.
- The commands take a list of tasks, so several can be handled at once. Each runs as one
  transaction: an unknown task (`not_found`) or, for deleting for good, a task that is
  not in the trash (`not_in_trash`) fails the whole batch and changes nothing. Repeating
  a command is harmless: a task already in the wanted state is left as it is and writes
  no activity. The trash lists the most recently trashed first.
- Deleting a column whose only cards are trashed needs no target. Trashed tasks in a
  deleted column move, by placement only (no completion rules, so a "marks complete"
  column does not complete them), to the end of the target column, or with no target to
  the end of the board's first remaining column. If the board has no column left, the
  task loses its place on that board.

### Built-in task fields
| Field | Notes |
|---|---|
| title | required, plain text |
| description | Markdown, edited as plain text (no rich-text editor yet) |
| checklist | nested; items can have children |
| comments | Markdown bodies, editable |
| activity log | every change, append-only |
| assignee | a person from the people registry |
| due date | date only, or date and time (`due_has_time`) |
| completed_at | set when the task is completed |
| source | meeting id, a verbatim quote, start/end timestamps in ms (set when a suggestion is accepted, §4) |

### Completion (global, symmetric)
- **Completing** a task — via its checkbox, or by moving its card into a
  "marks complete" column — sets `completed_at` and moves the card to the **top of the
  first** "marks complete" column on **every other board** where one exists (unless it
  is already in a "marks complete" column there). On the board where the user dropped
  it, it stays where they dropped it.
- **Un-completing** a task — unchecking it, or moving its card out of a
  "marks complete" column into a normal column — clears `completed_at`. On every other
  board where the card sits in a "marks complete" column, it moves to the **top of
  that board's first normal column**.
- Boards with no "marks complete" column never move cards because of completion.
- Adding an already-completed task to a board places it in that board's first
  "marks complete" column if one exists.
- Toggling the "marks complete" flag on an existing column never changes the
  completion state of tasks already in it.

### Checklist
- Toggling a parent item sets **all of its descendants** to the same state.
- Unchecking a child unchecks all of its ancestors.
- Checking the last unchecked child does **not** auto-check the parent (decided with
  the maintainer, 2026-10-18, although the design's motion table says it does).
- Items can be reordered and re-parented.

### Custom properties
- Properties live in **one global library**. Each board chooses which properties it
  shows, and in what order, on cards and in the list view (`show_on_card`,
  `show_in_list`).
- Property values belong to the **task**, so they survive when a board stops showing
  that property, and are the same on every board.
- The task drawer shows the properties the task's boards have chosen (the current
  board's first) and any property the task has a value for; the rest of the library
  is added from "Add property" (decided 2026-10-20).
- Types and their values:

| Type | Config | Value |
|---|---|---|
| `select` | options | one option id |
| `multi_select` (tags) | options | array of option ids |
| `checkbox` | — | boolean |
| `slider` | `min`, `max`, `step`, `unit` | number within range, snapped to step |
| `number` | optional `unit` | number |
| `text` | — | string |
| `date` | — | ISO date, or date-time |
| `person` | — | a person id |
| `url` | — | an absolute URL |

- Select and tag options have a label, a color key from the board palette and a
  position.
- Deleting an option removes it from every task value in the same transaction.
- Archiving a property hides it everywhere but keeps its values.
- Deleting a property removes it and its values for good, after a confirmation that
  says how many tasks (outside the trash) lose a value. It leaves every board, card
  setting and list setting (a board grouped by it goes back to grouping by column);
  its history goes with it, leaving one bare "deleted" entry (decided 2026-11-10).
- A property's **type is fixed** when it is created; to change it, create a new
  property (decided 2026-10-18).
- A property may have a **default value** (same shape as a task value). A task
  **created** on a board that shows the property starts with it; existing tasks, and
  tasks later added to such a board, are not changed. With several boards at
  creation, the first board that gives a value wins. Deleting the option or person a
  default refers to clears it, and a config change that no longer allows it (a
  narrower slider) drops it.

### People
- A registry of people: display name, organization, email, aliases and notes.
- There is exactly one built-in **"Me"** person, the user. Its label is localized from
  the `is_me` flag.

### Views
- **Per board:** Kanban and list/table (phase 1), calendar (phase 3).
- **List view settings are saved per board** (`board_view_settings`): sort keys (in
  order, empty values last), filters (all must match; `is`, `is not`, `contains`,
  `is empty`, `is not empty`, `before`, `after`), grouping (column, assignee,
  completed, or a select, person or checkbox property; default: column) and hidden
  fields. Fields are `title`, `column`, `due`, `assignee`, `completed`, `boards` or
  `property:<id>`; unknown fields are rejected. Every cell edits its value inline.
- **Card fields** (decided 2026-10-20): each board chooses which fields its cards
  show: the built-in assignee, due date, description and checklist progress
  (`board_card_settings`; default all but the description) and its properties
  (`show_on_card`). A task can show or hide any field, a property not on the board
  included, from the eye on each field in the drawer; that choice holds on every
  board the task is on (`task_card_fields`) until it is reset to follow the boards.
  A shown field without a value keeps a dashed empty place; the description shows
  in full, and the checklist shows every item, nested, checked from the card with
  the same cascade as in the drawer. Completed cards keep only the due date and assignee they have.
- **Global:** All tasks (every task, including ones on no board) and My day (phase 3).

### Phase 3 extras
Reminders, recurrence, dependencies (blocked by / blocks) and time tracking — see the
roadmap.

---

## 3. Input
- ⌘K command palette for everything (search tasks, boards and people, plus every
  command).
- Full keyboard navigation: moving between cards and columns, moving cards, opening,
  editing and creating.
- A global shortcut for quick-add task (phase 1) and for start/stop recording
  (phase 2).
- Quick add (default ⌥⌘Space, changeable in Settings; stored in `ui.json`) opens a
  small window over any app. It recognizes `#board`, `!option` (a select property,
  Priority first), `@person` (name or alias, `@me`) and a date (today, tomorrow,
  weekdays, `21/10`, `21 okt`, ISO), shows them as chips and removes them from the
  title when the task is added. `#board` matches a whole board name, spaces
  included (`#Test 2`), before a name prefix; typing `#` suggests boards (arrows
  pick, Tab or Enter completes the name). Without `#board` the task goes to the last
  board used; the chip can drop it. Esc closes the suggestions, then the window, and
  keeps the draft.
- A menu bar icon (the tray), extended in phase 2 with recording status and the inbox
  count.

---

## 4. Meetings (phase 2)
The goal: right after a meeting, the user gets a notification, names the speakers in a
couple of minutes and triages the suggested tasks onto boards. **An invented task or
decision is the worst failure, worse than a missed one: precision beats recall
everywhere.** The full design and its reasoning are in
`docs/superpowers/specs/2026-10-23-phase-2-meetings-design.md`.

### Flow
1. **Start** from the global shortcut (default ⌥⌘R, changeable in Settings, stored in
   `ui.json`), the tray, or "Record" on the Meetings page. A meeting is created with
   an editable default title (date and time); the tray icon and tooltip show that it
   is recording. The Meetings page has a microphone picker: when idle it saves the
   preference for the next recording; while a recording runs it switches that
   recording's microphone live. (Settings → Recording only saves the preference for
   the next recording.)
   - **Ask to record:** when another app (not Clueless) has used the microphone for 2 s
     and nothing is recording, a banner at the top of the screen asks to record
     (Record / Not now / `Don't ask for <app>`); it never takes focus, hides after 20 s,
     asks once per call (a call ends 5 s after the app releases the mic) and can be
     turned off or un-ignored in Settings → Recording (decided 2026-11-17).
2. **During** the meeting the main window shows a recording view that works at
   360 px wide (next to Teams/Zoom): elapsed time (wall clock, pauses included),
   pause/resume, stop, a language picker, a **Meeting** choice (Remote or Hybrid,
   Remote preselected, changeable until stop; see Speakers), a microphone picker that
   switches the microphone without stopping the recording, a notes field that saves
   continuously, and the last live lines.
3. **Live transcription** runs on the microphone and system audio as **separate
   channels**. Mic segments are "Me" in a Remote meeting and "Room" (Swedish "Rummet")
   in a Hybrid one; system segments have no speaker yet. Segments
   are stored as they arrive, so a crash loses at most the chunk in flight.
4. **Temporary audio:** both channels are written as 16 kHz mono files under
   `<app cache dir>/recording-tmp/<meeting_id>/` and **nowhere else**. With "Never
   keep audio" on, nothing is written and the meeting keeps its live transcript.
5. **On stop:** the fine pass transcribes both channels with the fine model, after
   diarizing the system channel into speakers (in a Hybrid meeting the mic too, into
   room voices). The fine transcript replaces the live
   one, and then **the audio is deleted**.
6. **Failures:** if the fine pass fails or is cancelled, the audio is deleted, the live
   transcript is kept and the meeting is marked **rough transcript**. At app start any
   leftover `recording-tmp` directory is deleted and its meeting marked the same way;
   no retry keeps audio around. A one-time cleanup removes the legacy
   `~/Movies/clueless-recordings/` folder.
7. **Back-to-back meetings:** while a recording runs, the fine pass and analysis of
   earlier meetings pause (also between analysis chunks). Waiting meetings are then
   processed oldest first; each keeps its temporary audio until its own fine pass ends.
8. **Analysis** (below) runs on the final transcript plus the notes, then a
   notification says "“Title” is ready" (Settings can turn it off; Do Not Disturb is
   left to macOS).

Meeting statuses: recording, waiting, processing, ready; the transcript is live, fine
or rough.

### Models and languages
- Each meeting has a language (default **Swedish**, changeable in the recording view).
  Settings map languages to a live and a fine model:

  | Language | Live model | Fine model |
  |---|---|---|
  | Swedish | Pianissimo (Swedish Parakeet TDT, int8 ONNX) | KB-Whisper large (Q5_0) |
  | every other language | Parakeet TDT 0.6B v3 (int8) | Whisper large-v3-turbo |

  KB-Whisper medium is a selectable, faster fine model. The live model is fixed for
  the recording, so a language change mid-meeting affects only the fine pass and the
  analysis; after stop it affects only a re-run of the analysis.
- Whisper runs with the language forced to the meeting's language.
- Every model is downloaded only when the user clicks Download, from Hugging Face,
  pinned to a revision and checked by size and SHA-256 (see NETWORK.md). CC BY models
  are attributed in the bundled licenses file linked from Settings.
- Recording refuses to start (`model_missing`) when the meeting's models aren't
  downloaded, with a link to Settings → Models.
- **Summary model** (built-in llama.cpp engine by default; Ollama optional). Defaults
  for a new install, chosen with the evaluation harness: **Gemma 4 12B** with 24 GB of
  memory or more, **Qwen 3.5 9B** below (decided 2026-10-28). Settings offers these
  two, which passed the precision gate, and Qwen 3.5 4B (small, did not pass the
  gate). A model or prompt becomes a default only at precision ≥ 0.9 for tasks and
  for decisions on the synthetic set.

### Speakers
- Each meeting is **Remote** (default) or **Hybrid** (people in the room with the user).
  The choice is made in the recording view and can change only while recording.
- In a **Remote** meeting the mic channel is "Me" (the `is_me` person). In a **Hybrid**
  meeting the mic is diarized like the system channel into room voices "Room 1…n"
  ("Rummet 1…n"); none is Me until the user names it, and Me can be any of them. "Me" is
  a person, not a channel. Mic speech outside every diarized voice (short lines the
  diarizer leaves out) is kept as "Room" ("Rummet"), with no person.
- The system channel is diarized on-device (pyannote segmentation-3.0 + WeSpeaker
  ResNet34-LM embeddings, ONNX) into "Speaker 1…n" ("Talare 1…n"). No voiceprints are
  stored across meetings.
- Without headphones the mic hears the speakers. When the mic has speech during at least
  60 % of the system channel's speech (speaker mode), the fine pass transcribes the mic
  only outside the system channel's speech (from where it starts until 0.5 s after it
  ends), so what the user says over someone else is lost; headphones work best. Speaker
  mode is decided once per meeting. In both modes a mic line that repeats a
  system line at the same time is dropped, but only for lines of four words or more, so
  short commitments ("jag tar det") survive.
- **"Who's who?"** sits on top of the meeting page until every listed speaker has a
  person or the user skips it. It lists the system speakers and, in a Hybrid meeting,
  the room voices (first); a Remote meeting's mic is not listed, and "Rummet" is never
  offered nor waited for. Each speaker shows up
  to three of their longest lines as text (the audio is gone) and a person picker that
  can also create a person. The picker offers Me for a room voice, never for a system
  speaker.
- Naming a speaker fills the assignee of that meeting's pending suggestions where the
  speaker committed. Accepted tasks are left alone.

### Analysis
- Pipeline: chunk (about 12,000 characters) → extract per chunk with schema-constrained
  JSON (a GBNF grammar in llama-helper, `format` for Ollama) → merge and dedupe →
  summarize. Output: a short summary, decisions, open questions and suggested tasks,
  all in the meeting's language. Everyone's tasks are suggested, not only Me's.
- **Evidence rule:** every decision, open question and task carries a quote that is
  found **verbatim** in the transcript or in the user's notes (case, whitespace and
  punctuation normalized; it may span adjacent segments). A quote needs at least three
  words, one of them not a stopword. Anything that fails is dropped before it reaches
  the database. A transcript quote keeps its segment, start/end and speaker; a notes
  quote keeps "from your notes" and the line.
- **Unsure fields stay empty.** The assignee is filled only when the quoted speaker
  commits ("jag tar det", or the model names the quoted speaker's own label) or when a
  person is clearly named and matches the people registry by name or alias. The due
  date is filled only from an explicit date or weekday, resolved against the meeting
  date, date only.
- **Suggested board:** the model picks one of the board names or none; the user always
  confirms.
- Duplicates are merged; a merge fills empty fields from the duplicate only when the
  normalized titles are equal.
- **Re-runs:** the analysis runs once, automatically, after the fine pass. Editing notes
  doesn't re-run it. "Run analysis again" on the meeting page (disabled while the
  meeting is waiting or processing) uses the current transcript, notes, speaker names
  and summary model, and **replaces** the summary, decisions, questions and **pending**
  suggestions. Accepted and dismissed suggestions stay; a new suggestion whose quote
  overlaps one of them (normalized, word boundaries) is not shown again. A failed
  analysis shows a warning with the re-run button.
- **Transcript corrections:** a line of the transcript can be edited on the meeting
  page, only when the meeting is **ready** (not while it is waiting or processing, since
  the fine pass would overwrite the edit). When one word changed, a prompt offers
  "replace everywhere" (whole words, case-insensitive; a replacement with an upper-case
  letter after its first — "SAP", "iPhone", "KB-Whisper" — is used as typed everywhere;
  otherwise its first letter takes each occurrence's case — "Exporten"→"Exportjobbet"
  also turns "exporten" into "exportjobbet" — unless the edit itself raised it:
  "ana"→"Anna" gives "Anna" everywhere) and a per-correction choice, unchecked by default, to add the new word to
  the word list. The quotes of items and of suggestions of **every** status follow the
  transcript and stay verbatim in the edited line (an edit that drops words turns a
  broken quote into the whole new line), so a re-run still recognises dismissed and
  accepted suggestions. A quote that spans two segments is rewritten only via the
  segment it starts in. Accepted tasks' own fields are never changed. A correction
  marks the analysis outdated (a banner with "Run analysis again"); the analysis never
  starts by itself. **Undo is toast-only** (it also reverts a word-list addition made
  with "replace everywhere"); it brings back the earlier banner state only if nothing
  changed the meeting since (another correction, a re-run), otherwise the banner stays.
  "Done" alone has no undo, so remove the word in Settings. The transcript's filter also
  has a **Replace bar** ("Replace…", same ready-only rule) that replaces the filtered
  word everywhere (whole words, case-insensitive, same case rules, with undo and an
  optional word-list addition).
- **Word list** (Settings → Word list): one global list of names and terms. It is given
  to the fine pass as Whisper's initial prompt, **word list first, then the names from
  People** (Me's name only once renamed from the seed "Me"; aliases always), capped at
  400 characters (entries that don't fit are listed in Settings as
  left out). It applies to the final transcript of **future** meetings only.

### Screens
- **Meetings list:** title, date, length, status (recording / waiting / processing /
  ready / rough transcript), pending suggestion count; search over title, notes and
  transcript (FTS5).
- **Meeting page** (split view): "Who's who?" on top; left: summary, decisions and open
  questions, each with its quote as a visible line and a timestamp that jumps to the
  transcript, then "My notes" (editable), then "N suggestions waiting → Review"; right:
  the searchable transcript with speaker names. Rename and delete. **Deleting a
  meeting deletes** its transcript, notes, speakers, items, pending suggestions and FTS
  rows; accepted tasks stay and lose their source link.
- **Inbox** (global, and per meeting with `?meeting=`): suggestions grouped by meeting,
  newest first. A row shows the title, assignee, due date and suggested board chips
  (dashed when empty) and the quote with a timestamp that opens the meeting at that
  line. Keys: `Enter` accepts onto the suggested board (no board → the board picker
  opens), `B` changes the board with the quick-add `#board` picker, `E` edits the title,
  `⌫` dismisses, `↑↓` move, `X` marks several (Enter/⌫ then act on all marked);
  "Accept all" per meeting skips suggestions without a board. **Every dismiss shows
  an "Undo" toast** (`suggestion_restore`), because a dismissed suggestion never
  returns on a re-run. Held keys don't repeat the action.
- Accepting creates a task with its source (meeting, quote, start/end ms) in the first
  column of the chosen board; more boards can be added from the drawer. The task
  drawer's source links to the meeting at the quote.
- **Settings:** language, quick add, recording (shortcut, default meeting language,
  devices, "Never keep audio", "Notify when a meeting is ready"), models (live and fine
  per language, with size, license and download), summary model (provider, model with
  download, Ollama endpoint with a warning when it is not on this computer, because
  meeting text would then leave the machine).
- **Tray:** recording state on the icon and tooltip, the inbox count, start / pause /
  resume / stop.

### Later (phase 3)
- Calendar: read the current event's title and attendees locally, and notify at event
  start: "Record this meeting?".
- Transcript retention: transcripts are kept by default, with a setting to delete those
  older than N days. Summaries, tasks and quotes are kept.

---

## 5. Architecture

### Stack
Tauri 2 + a Rust core, Next.js 14 (static export) + React 18 + Tailwind 3 + Radix
primitives (dialog, popover).

### Persistence
- **All persistence goes through Rust**, in SQLite via sqlx migrations. The frontend
  talks to Rust only through Tauri commands and events.
- The domain lives in the `crates/clueless-core` crate (no Tauri or audio
  dependencies), with one repository per aggregate: boards, columns, tasks, board
  membership, properties, options, property values, checklist, comments, people,
  activity, search. Tauri commands in the app crate are thin wrappers.
- **Every mutation writes to `activity_log` in the same transaction.**
- IDs are TEXT UUIDs (v4, no prefix). Timestamps are ISO-8601 UTC strings with
  milliseconds and a `Z` suffix.
- Ordering uses **fractional index keys** (base-62 strings), so a reorder updates a
  single row. Callers pass neighbour ids; Rust computes the key.
- Full-text search uses SQLite **FTS5** over task title and description
  (`unicode61`, diacritics preserved so å/ä/ö stay distinct), and with the same
  tokenizer over meeting titles and notes (`meetings_fts`) and transcript segments
  (`segments_fts`).
- The database opens at app start; meeting onboarding (permissions, model download) is
  only required for the Meetings area and never blocks the task manager.

### Schema (phase 1)
- `boards(id, name, color_key, position, archived_at, created_at, updated_at)`
- `board_columns(id, board_id, name, color_key, position, marks_complete, wip_limit, created_at, updated_at)`
- `tasks(id, title, description_md, assignee_person_id, due_at, due_has_time, completed_at, source_meeting_id, source_quote, source_start_ms, source_end_ms, deleted_at, created_at, updated_at)`
- `board_tasks(board_id, task_id, column_id, position, added_at)`, PK `(board_id, task_id)`
- `property_defs(id, name, type, config_json, default_json, position, archived_at, created_at, updated_at)`
- `property_options(id, property_id, label, color_key, position)`
- `board_properties(board_id, property_id, position, show_on_card, show_in_list)`
- `task_property_values(task_id, property_id, value_json, updated_at)`, PK `(task_id, property_id)`
- `board_view_settings(board_id, list_json, updated_at)`
- `board_card_settings(board_id, card_json, updated_at)`
- `task_card_fields(task_id, field, show, updated_at)`, PK `(task_id, field)`
- `checklist_items(id, task_id, parent_id, text, done, position, created_at, updated_at)`
- `comments(id, task_id, body_md, created_at, updated_at)`
- `activity_log(id, task_id, entity_type, entity_id, action, payload_json, created_at)`
- `people(id, display_name, organization, email, aliases_json, notes, is_me, created_at, updated_at)`
- `tasks_fts` — FTS5 external-content index over `tasks(title, description_md)`

### Schema (phase 2)
- `meetings(id, title, language, status, transcript, started_at, ended_at, notes_md, summary, analysis_error, speakers_done, hybrid, created_at, updated_at)` — status `recording|waiting|processing|ready`, transcript `live|fine|rough`; `hybrid` (0/1) can change only while `recording`
- `meeting_speakers(id, meeting_id, channel, ordinal, person_id)` — ordinals count per channel: mic 0 is the live mic speaker (the Me person in a Remote meeting; no person in a Hybrid one, where it also holds the fine pass's mic speech outside every room voice, and it is never named), mic 1..n are room voices of a Hybrid meeting (no person until named), system 1..n are the call's speakers
- `transcript_segments(id, meeting_id, speaker_id, channel, pass, start_ms, end_ms, text)`
- `meeting_items(id, meeting_id, kind, text, quote_*, position)` — kind `decision|question`
- `suggestions(id, meeting_id, title, description_md, assignee_person_id, assignee_speaker_id, due_at, board_id, quote_*, status, task_id, created_at, updated_at)` — status `pending|accepted|dismissed`
- `quote_*` = `quote_text, quote_source (transcript|notes), quote_segment_id, quote_speaker_id, quote_start_ms, quote_end_ms, quote_note_line`
- `meetings_fts` (title, notes) and `segments_fts` (segment text), kept by triggers
- `settings(provider, model, …)` holds the summary model; meeting preferences (language, models, shortcut, never keep audio, notify) live in `ui.json`

### Type-safe boundary
- DTOs are generated to TypeScript with **ts-rs** into `frontend/src/bindings/`.
- One hand-written typed client (`frontend/src/lib/api/clueless.ts`) exposes every
  command through the `CluelessCommands` map. The browser mock implements the same
  interface, so the compiler catches drift.
- Command errors are structured (`{ code, message }`) so the UI can translate them.

### Frontend
- Drag and drop: `@dnd-kit`.
- i18n: `react-i18next` with bundled JSON resources (`en`, `sv`).
- Rich text: no editor library is bundled; descriptions, comments and notes are plain
  text areas holding Markdown. (BlockNote came with Meetily and was removed unused in
  phase 2.)
- **Theming:** a semantic token layer of CSS variables in `globals.css`, mapped in
  `tailwind.config.js` and onto shadcn's variable names. Components never use raw
  colors; `scripts/check-style.mjs` enforces this (legacy Meetily files are listed in
  a baseline that may only shrink). **Dark is the default theme**; light mode is a
  token swap (phase 3).
- **Design (phase 1B, from the Claude Design handoff):** contrast variant A: black
  canvas, three solid surface steps, saturated board colors and a lemon focus ring.
  Boards are horizontal folder tabs above a band in the board's color. Board color
  appears only on tabs, the band, card index tabs, the drag shadow, toasts and option
  chips; cards and columns stay neutral. Fonts are Bricolage Grotesque (display) and
  Instrument Sans (UI), bundled offline.
- **Palette:** `color_key` of boards, columns and options is one of ten keys: `plum`,
  `tangerine`, `pine`, `signal`, `grape`, `cobalt`, `orchid`, `lemon`, `indigo`,
  `lime` (anything else is `invalid_color`). Each has a solid fill, an on-color for its
  label and a lighter "mark" for small marks on dark surfaces. New boards default to
  `cobalt`.
- **Browser mock:** in development, `pnpm dev` in a plain browser runs the UI against
  an in-memory implementation of the command layer with seeded demo data. Inside Tauri
  the real commands are used.
