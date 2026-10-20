# Handover — end of phase 1B (2026-10-18)

Start here, then read CLAUDE.md, docs/SPEC.md and docs/ROADMAP.md. This note covers
what those don't: state, deviations, open items and gotchas. Replace it at the end of
each phase.

## State
- Phase 1B is done on `main` (not pushed yet): every 1B item in ROADMAP is ticked.
  Next: the manual tests below, then phase 2 (meetings).
- Repo: `~/Developer/clueless` (moved out of iCloud-synced Documents; never put it
  back — iCloud created "name 2.ext" conflict copies, even inside `.git`).
- The design handoff is the Claude Design canvas
  https://claude.ai/artifact/EHfHXovwbeuk3M52n8bDzy (read it with the Artifact tool;
  `Handoff.dc.html` has the tokens, tab path and motion spec).
- Green: `cargo test -p clueless-core` (79), `cargo test -p clueless --lib` (247),
  clippy (core `-D warnings`; the app crate has the same warnings as at the end of 1A),
  `pnpm build`, `pnpm lint`, `pnpm check:style`, `pnpm check:i18n`,
  `pnpm test:e2e` (18 tests), `pnpm test:screens` (22 screenshots).

## What exists (1B)
- Tokens from the handoff (contrast A) in `globals.css`, mapped in Tailwind; fonts
  vendored in `frontend/src/app/fonts/` with OFL texts in `public/licenses/`.
- The board palette is ten keys (`plum` … `lime`), validated in clueless-core
  (`invalid_color`); a migration mapped the old keys. Scope a color with
  `data-color="<key>"` and use `bg-board`, `text-board-on`, `bg-board-mark`.
- Shell: 64 px rail, title bar (date, New task N, Me), macOS overlay title bar.
- Boards: folder tabs (`FolderTab.tsx`, `BoardTabs.tsx`), band, first run, new board
  dialog, board settings inside the folder, property library (`PropertyLibrary.tsx`,
  also on `/properties`).
- Kanban (`KanbanView.tsx`, `KanbanDnd.tsx`): DragOverlay + dashed drop slot, drop on
  another board's tab, column reorder by dragging the header (ids `lane:<id>`; cards
  and lanes never collide with each other), column menu, composer, keyboard moves.
- Property default values (`property_defs.default_json`, set via
  `property_update { defaultValue }`, applied in `properties::apply_defaults` when a
  task is created); edited in the library with the list view's cells.
- Card fields: built-in fields per board (`board_card_settings`, command
  `board_card_field_set`) and per-task overrides on every board (`task_card_fields`,
  `task_card_field_set`); resolved in `features/tasks/cardFields.ts`, edited in board
  settings and with the eyes in the drawer.
- List view (`ListView.tsx`, `ListCells.tsx`, `ListToolbar.tsx`, `listFields.ts`) with
  `ListSettings` saved per board in `board_view_settings` (new command
  `board_list_settings_set`).
- Task drawer (`TaskPanel.tsx`), checklist cascade (`Checklist.tsx`), people screens.
- ⌘K palette (`features/palette`), quick add (`features/quickadd`) as an in-app dialog
  and as its own Tauri window on a global shortcut (`src-tauri/src/quick_add.rs`,
  `tauri-plugin-global-shortcut`, stored in `ui.json`, changeable in Settings).
- Shortcut sheet (`?`), motion (CSS keyframes in `globals.css` + Framer Motion for the
  band; `MotionConfig reducedMotion="user"`), undo toast on completion.

## Decisions taken with the user (also in SPEC/memory)
Contrast variant A, horizontal folder tabs, the design's ten colors for boards and
options; drag feedback (overlay on top, visible drop slot) from the 1A manual test.
2026-10-18: property types stay fixed; properties get a default value for new tasks
only; checking the last checklist child does not check the parent; column header drag,
the drawn title strike and the design's toast motion are built.

## Where the build deviates from the design (ask before changing)
- **Property type changes** are not offered (decided): the type is shown read-only.
- **"Checking the last child checks the parent"** (design motion table) is not done
  (decided): the cascade only runs downward.
- The toast spring (500/30) is approximated with a cubic-bezier (`--ease-toast`); the
  lime "Done" chip that slides in on completion is not built.
- All tasks has no artboard; it follows the list view's look.
- Quick add without `#board` uses the last board opened (`clueless.ui.lastBoard`).

## Manual tests the user still needs to run
Run in a normal terminal from `~/Developer/clueless/frontend`.
1. `pnpm tauri:dev`: the window opens at 1440×900 with the traffic lights inside the
   rail; dragging the rail top or the title bar moves the window.
2. Kanban drag in the real window: the card stays on top, the dashed slot shows where it
   lands, dropping on another tab adds the task there (toast, tab bumps). Drag a column
   by its header to reorder; Space on a focused header + arrows does the same.
   Completing a card draws the strike left to right; toasts slide up as pills.
   Set a default on a property in the library, then add a task on a board showing it.
3. Quick add: press ⌥⌘Space from another app; type `Test #<board> tomorrow`, Enter.
   The window hides, the main window shows "Added to …" and the card is there. Change
   the shortcut in Settings → General and try the new one. (Never run in Tauri yet:
   only the browser path is tested.)
4. Release build (`pnpm tauri build`): fonts render (no fallback), menus animate, no
   blank window.

## Open items / follow-ups
- Ollama non-loopback warning not shown in the settings UI (from 1A).
- Whisper/GGUF downloads are revision-pinned but only size-checked (from 1A).
- Swedish transcription with Parakeet is weak; KB-Whisper is phase 2.
- Legacy Meetily screens (Meetings, Settings) still render light; rebuilt in phase 2.

## Gotchas
- Run `cargo fmt -p clueless-core`, not `--all` (the legacy crate is unformatted).
- `pnpm build` writes `.next` and breaks a running `pnpm dev`; delete `.next` and
  restart dev afterwards. Never delete `.next` while `pnpm tauri:dev` runs: that dev
  server (port 3118) then serves 404s for its chunks. `pnpm test:e2e` reuses a server
  already on 3118, so run e2e with tauri:dev stopped (or after restarting it).
- e2e timing: dnd-kit swallows clicks for 50 ms after a drop and handles keys on the
  next frame, so tests pause briefly after drops and between drag keys.
- i18n edits: targeted inserts keep the JSON layout; re-dumping the whole file reflows
  short objects.
- pnpm 11: settings/overrides live in `frontend/pnpm-workspace.yaml`.
- Next 14 ignores flat ESLint configs; use `.eslintrc.json`.
- ts-rs: run `pnpm bindings` (from the repo), never cargo from elsewhere.
- Rust comes from Homebrew's keg-only rustup, linked with `brew link --force rustup`.
- Claude Code: `.claude/settings.local.json` uses `bypassPermissions`; only
  `git push`/`sudo` ask. Use single commands with absolute paths.
