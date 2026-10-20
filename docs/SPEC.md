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
- Audio is never kept beyond processing. Recording preferences default to *not* saving
  audio (`auto_save = false`). Phase 2 introduces short-lived temporary audio for the
  high-accuracy pass, which is deleted afterwards.
- Every new network host must be added to [NETWORK.md](NETWORK.md) with a reason.

---

## 2. Boards and tasks

### Boards and columns
- The hierarchy is free: the user creates boards, and each board has its own
  user-created, named, reorderable columns. Columns are reordered by dragging their
  header on the board, in board settings, or with Move left/right in the column menu.
- A column may be flagged **"marks complete"** and may have an optional WIP limit and
  color.
- Archiving a board never deletes its tasks. Tasks that end up on no board remain
  reachable in **All tasks**.
- A non-empty column can only be deleted by naming a target column on the same board;
  its cards move there.

### One task, many boards
- A task can live on several boards. It is **the same task, not a copy**.
- **Per board:** the column and the position within the column.
- **Global (shared across boards):** title, description, property values, checklist,
  comments, assignee, due date, completion and source.
- Removing a task from one board leaves it on the others.

### Built-in task fields
| Field | Notes |
|---|---|
| title | required, plain text |
| description | rich text, stored as Markdown (edited with BlockNote) |
| checklist | nested; items can have children |
| comments | Markdown bodies, editable |
| activity log | every change, append-only |
| assignee | a person from the people registry |
| due date | date only, or date and time (`due_has_time`) |
| completed_at | set when the task is completed |
| source | meeting id, a verbatim quote, start/end timestamps in ms (phase 2) |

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

## 4. Meetings (phase 2 — summarized so the architecture accounts for it)
- Live transcription during the meeting. Afterwards a high-accuracy pass with a better
  model plus speaker diarization runs on temporary audio, which is then deleted.
- The microphone channel is "Me". System audio is diarized into speakers that the user
  maps to people. No voiceprints are stored across meetings.
- The meeting page has a summary, decisions, open questions, a searchable transcript,
  the user's own notes and the extracted tasks.
- Extraction covers **everyone's** tasks in the meeting. They land in an **inbox**,
  where the user accepts each onto one or more boards, edits it or dismisses it. There
  is no automatic meeting → board mapping.
- The language model runs in the built-in engine by default (the `llama-helper`
  sidecar). Ollama is an optional provider.
- Calendar (phase 3): read the current event's title and attendees locally, and notify
  at event start: "Record this meeting?".
- Transcript retention (phase 3): transcripts are kept by default, with a setting to
  delete those older than N days. Summaries, tasks and quotes are kept.

---

## 5. Architecture

### Stack
Tauri 2 + a Rust core, Next.js 14 (static export) + React 18 + Tailwind 3 +
shadcn/ui + Radix.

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
  (`unicode61`, diacritics preserved so å/ä/ö stay distinct). Transcripts are added in
  phase 2.
- The database opens at app start; meeting onboarding (permissions, model download) is
  only required for the Meetings area and never blocks the task manager.

### Schema (phase 1)
- `boards(id, name, color_key, position, archived_at, created_at, updated_at)`
- `board_columns(id, board_id, name, color_key, position, marks_complete, wip_limit, created_at, updated_at)`
- `tasks(id, title, description_md, assignee_person_id, due_at, due_has_time, completed_at, source_meeting_id, source_quote, source_start_ms, source_end_ms, archived_at, created_at, updated_at)`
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

### Type-safe boundary
- DTOs are generated to TypeScript with **ts-rs** into `frontend/src/bindings/`.
- One hand-written typed client (`frontend/src/lib/api/clueless.ts`) exposes every
  command through the `CluelessCommands` map. The browser mock implements the same
  interface, so the compiler catches drift.
- Command errors are structured (`{ code, message }`) so the UI can translate them.

### Frontend
- Drag and drop: `@dnd-kit`. Long lists: `@tanstack/react-virtual`.
- i18n: `react-i18next` with bundled JSON resources (`en`, `sv`).
- Rich text: BlockNote is the only editor.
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
