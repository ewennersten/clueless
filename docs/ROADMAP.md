# Clueless — roadmap

Product behavior is specified in [SPEC.md](SPEC.md). Tick items as they land on `main`.

## Phase 1 — boards and tasks

### 1A — fork, data model, backend
- [x] Import Meetily v0.4.1 (MIT) as the base, with history starting from the untouched import
- [x] Toolchain and baseline build (cargo check/clippy/test, pnpm build)
- [x] Remove dead weight (legacy Python backend, old sources, unused templates)
- [x] Remove telemetry (PostHog module, consent UI, all tracking calls)
- [x] Remove the auto-updater
- [x] Remove cloud LLM providers and licensing; squash migrations into a clean baseline
- [x] Network hardening: Hugging Face model sources with pinned revisions and checksums, strict CSP, Ollama loopback warning, [NETWORK.md](NETWORK.md)
- [x] Rebrand to Clueless (product name, bundle id, tray, icons, README, privacy policy, license)
- [x] Audio is not saved by default (`auto_save = false`; replaced in phase 2 by temporary audio only)
- [x] Remove unused editor dependencies (Remirror, TipTap extras)
- [x] ffmpeg from the official source (minimal LGPL build on macOS, pinned BtbN builds elsewhere); no runtime download — removed entirely in phase 2, nothing called it
- [x] Docs: SPEC, ROADMAP, NETWORK, CLAUDE.md
- [x] `clueless-core` crate: migrations, repositories and services for boards, columns, tasks, board membership, properties and options, property values, checklist, comments, people, activity log
- [x] FTS5 search over tasks
- [x] Completion semantics with "marks complete" columns
- [x] Rust tests on in-memory SQLite for the core rules
- [x] Tauri commands for the data model; database opens at startup (onboarding no longer blocks)
- [x] Typed TS bindings (ts-rs) and the typed command client (`CluelessCommands`)
- [x] Semantic token layer and style check
- [x] i18n (English, Swedish)
- [x] Browser mock of the command layer with seed data
- [x] New app shell: All tasks, Boards, Inbox (placeholder), Meetings, People, Settings
- [x] Functional, unstyled Kanban and list views
- [x] Playwright smoke test against the mock

### 1B — board UI from the design
- [x] Design tokens from the handoff; locally bundled fonts with licenses
- [x] App shell and board folder tabs (tab shape, board color band)
- [x] Kanban: drag and drop within and across columns and onto other boards' tabs; column add/rename/recolor/reorder; inline add; "marks complete"; multi-board index tabs on cards. The dragged card always stays on top of everything (a `DragOverlay`, never clipped by a column), and a clear drop indicator shows where it will land, also across columns
- [x] List/table view: properties as columns, inline editing for every type, sort, filter, group-by, saved per-board view settings
- [x] Task drawer: all built-in fields, board memberships, nested checklist with cascade animation, comments, activity, source placeholder
- [x] Board settings and the global property library editor
- [x] People registry screens (list, detail, Me)
- [x] ⌘K palette and quick-add window on a configurable global shortcut
- [x] Keyboard navigation, "?" shortcut sheet, visible focus ring
- [x] Motion spec with Framer Motion, respecting prefers-reduced-motion
- [x] Playwright screenshots of every screen at 1440×900 and 1280×800, compared with the design
- [x] After the 1B manual test (2026-10-18 – 10-20): property default values, column drag by header, drawn completion strike and toast motion, drawer shows only the task's boards' properties, card fields per board and per task (incl. the whole checklist, checkable on the card), quick add `#board` suggestions
- [x] App-styled form controls (dropdowns, checkboxes, sliders, number and search fields, calendar): no native macOS popups

## Phase 2 — meetings
- [x] Fine pass, diarization and audio deletion (temporary audio, crash-safe cleanup, "never keep audio" option)
- [x] Meeting page (summary, decisions, open questions, transcript, notes, extracted tasks)
- [x] LLM extraction with structured output (chunk → extract → merge/dedupe → summarize; verbatim quote check)
- [x] Inbox (per meeting and global; accept onto boards, edit, dismiss, bulk, keyboard triage)
- [x] Menu bar status and recording shortcut
- [x] Swedish models (KB-Whisper) and per-meeting language
- [x] Transcripts in FTS5
- [x] Extraction evaluation harness with synthetic Swedish meetings
- [x] Default summary model chosen with the harness (Gemma 4 12B from 24 GB, Qwen 3.5 9B below)
- [x] Settings, the "Who's who?" speaker naming and the drawer's source link in the Clueless UI
- [x] Cleanup: unused Meetily commands, modules, catalog models and npm/Rust packages removed
- [x] Microphone picker in the meeting views
- [x] Transcript corrections on the meeting page (replace everywhere, undo, outdated-analysis banner) and a word list in Settings that primes the fine pass
- [x] Mic prompt: a banner asks to record when another app starts using the microphone (setting and per-app ignore list in Settings → Recording)
- [ ] Manual check on a real ~1-hour Swedish meeting (HANDOVER "Manual checks"): fine-pass time, Pianissimo vs Parakeet, diarization threshold, "Who's who?" time, no invented suggestions, no audio left, the mic switch mid-recording

## Phase 3 — the rest
- [ ] Calendar integration (EventKit) and "Record this meeting?" prompt
- [ ] My day
- [ ] Calendar view (month and week, drag to reschedule)
- [ ] Reminders, recurrence, dependencies, time tracking
- [ ] Transcript retention setting
- [ ] JSON export/import and Markdown export
- [ ] Light mode
- [ ] Windows readiness audit
