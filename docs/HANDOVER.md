# Handover — phase 1B done and manually tested (2026-10-20)

Start here, then read CLAUDE.md, docs/SPEC.md and docs/ROADMAP.md. This note covers
what those don't: state, deviations, open items and gotchas. Replace it at the end of
each phase.

## State
- Phase 1B is built, manually tested by the user in `tauri:dev` and pushed
  (`origin/main`). After the test, the fixes and additions listed under "Since the
  manual test" were made; they're in ROADMAP too.
- **Next:** the two manual checks below, then phase 2 (meetings). Phase 2 doesn't
  start until the user says go.
- Repo: `~/Developer/clueless` (moved out of iCloud-synced Documents; never put it
  back — iCloud created "name 2.ext" conflict copies, even inside `.git`).
- The design handoff is the Claude Design canvas
  https://claude.ai/artifact/EHfHXovwbeuk3M52n8bDzy (read it with the Artifact tool;
  `Handoff.dc.html` has the tokens, tab path and motion spec).
- Green at `529f23d`: `cargo test -p clueless-core` (79), `cargo test -p clueless --lib`
  (247), clippy (core `-D warnings`; the app crate has the same warnings as at the end
  of 1A), `pnpm build`, `pnpm lint`, `pnpm check:style`, `pnpm check:i18n` (466 keys),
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
- List view (`ListView.tsx`, `ListCells.tsx`, `ListToolbar.tsx`, `listFields.ts`) with
  `ListSettings` saved per board in `board_view_settings`.
- Task drawer (`TaskPanel.tsx`), checklist with cascade (`Checklist.tsx`), people
  screens.
- ⌘K palette (`features/palette`), quick add (`features/quickadd`) as an in-app dialog
  and as its own Tauri window on a global shortcut (`src-tauri/src/quick_add.rs`,
  `tauri-plugin-global-shortcut`, stored in `ui.json`, changeable in Settings).
- Shortcut sheet (`?`), motion (CSS keyframes in `globals.css` + Framer Motion for the
  band; `MotionConfig reducedMotion="user"`), undo toast on completion.

## Since the manual test (2026-10-18 – 10-20)
- **Property default values** (`property_defs.default_json`, `property_update
  { defaultValue }`, applied in `properties::apply_defaults` when a task is created on
  a board that shows the property); edited in the library with the list view's cells.
- **Column drag** by the header; the **completion strike draws** left to right
  (`StrikeText`, `justCompleted`); **toasts** slide up as pills (`--ease-toast`).
- **Fixes:** stale band/workspace copies on a board switch (duplicate React keys in
  `BoardPage.tsx`); cards drop into empty columns (pointer-based collision in
  `KanbanDnd.tsx`); a dropped card stays where it was dropped while the move saves
  (`settling` keeps the dropped layout until the new `view` arrives); smoother drag
  motion (`SETTLE` easing, `MeasuringStrategy.Always`).
- **Quick add:** `#board` matches a whole name with spaces (`#Test 2`) before a
  prefix; typing `#` suggests boards (arrows, Tab/Enter completes); the quick add
  window reloads its data each time it is shown (`notifyDataChanged`).
- **Drawer properties:** only those the task's boards chose, plus ones with a value,
  plus "Add property" for the rest of the library.
- **Card fields:** boards choose the built-in fields on their cards (assignee, due,
  description, checklist; `board_card_settings`, `board_card_field_set`), next to the
  properties' `show_on_card`. A task overrides any field on every board it is on
  (`task_card_fields`, `task_card_field_set`; the eyes in the drawer, ↺ resets).
  Shown fields without a value keep a dashed place; the description shows in full;
  the checklist shows every item, nested, checkable on the card (shared
  `useChecklistToggle`; `TaskSummary.checklist` carries the items). Resolution lives
  in `features/tasks/cardFields.ts`.

## Decisions taken with the user (also in SPEC/memory)
- 1B design: contrast variant A, horizontal folder tabs, the design's ten colors for
  boards and options; drag feedback (overlay on top, visible drop slot).
- 2026-10-18: property types stay fixed; defaults apply to new tasks only; checking
  the last checklist child does not check the parent; build column header drag, the
  drawn strike and the design's toast motion.
- 2026-10-20 (card fields): per-task settings apply on **all** boards the task is on;
  a shown empty field shows an **empty place**; the description shows **in full**;
  per-task settings are made **in the drawer** (eye per field). The checklist on a
  card lists **every item** and can be checked there.
- 2026-10-20: the drawer shows the properties of the task's boards (my proposal,
  accepted when the user tested it).

## Where the build deviates from the design (ask before changing)
- **Property type changes** are not offered (decided): the type is shown read-only.
- **"Checking the last child checks the parent"** is not done (decided).
- The toast spring (500/30) is approximated with a cubic-bezier (`--ease-toast`); the
  lime "Done" chip that slides in on completion is not built.
- All tasks has no artboard; it follows the list view's look.
- Card fields, empty places and the checklist on cards have no artboard; they follow
  the card's chips and the drawer's checklist.
- Quick add without `#board` uses the last board opened (`clueless.ui.lastBoard`).

## Manual checks still open
1. Quick add in the real window after the fixes: `#` suggestions, `Test #Test 2
   imorgon` lands on "Test 2", a board created meanwhile is suggested, Esc closes the
   suggestions first.
2. Release build: it builds (2026-10-20, after aligning `@tauri-apps/api` with the
   `tauri` crate — `tauri build` refuses mismatched minors, `tauri dev` doesn't).
   `pnpm tauri build --bundles app -- --features metal` →
   `target/release/bundle/macos/Clueless.app`. Still to look at by hand: fonts render
   (no fallback), menus animate, no blank window. Quit `tauri:dev` first (same bundle
   id and DB).

## Open items / follow-ups
- Offered, not decided: `@person` and `!priority` suggestions in quick add like `#`;
  showing only the first few checklist items on a card (`+n more`).
- The description on cards is plain text: Markdown shows as typed (`**bold**`).
- A dropped card covers its new place for the 200 ms drop animation, so it can't be
  picked up again until it ends.
- Ollama non-loopback warning not shown in the settings UI (from 1A).
- Whisper/GGUF downloads are revision-pinned but only size-checked (from 1A).
- Swedish transcription with Parakeet is weak; KB-Whisper is phase 2.
- Legacy Meetily screens (Meetings, Settings) still render light; rebuilt in phase 2.

## Gotchas
- **The user often has `pnpm tauri:dev` running** (Next dev on port 3118). Check
  `lsof -nP -iTCP:3118 -sTCP:LISTEN` before anything that writes or deletes
  `frontend/.next` (`pnpm build`, `rm -rf .next`, `next lint`): doing that under the
  running server makes it serve 404s and the user has to restart. `pnpm test:e2e` and
  `pnpm test:screens` reuse a server on 3118 and are safe. To build while it runs,
  build in a detached `git worktree` in the scratchpad (`pnpm install
  --frozen-lockfile --offline` takes seconds), then remove the worktree.
- Run `cargo fmt -p clueless-core`, not `--all` (the legacy crate is unformatted).
- e2e timing: dnd-kit swallows clicks for 50 ms after a drop and the drop animation
  covers the card for 200 ms, so the `drag` helper waits 250 ms; keys are handled on
  the next frame, so tests pause between drag keys.
- The mock answers instantly; set `window.__cluelessMockLatency` (ms) in a test to
  stand in for the IPC round trip (used by the "stays where it was dropped" test).
- New commands go in four places: `clueless_commands.rs` (+ `lib.rs` handler list),
  `CluelessCommands` + `COMMAND_NAMES` in `clueless.ts`, the mock (`engine.ts` +
  `clueless-mock.ts`); a Rust test catches drift. New mutations also get a step in
  `tests/activity.rs`. Bump `MOCK_DB_VERSION` when the mock DB shape changes.
- i18n edits: targeted inserts keep the JSON layout; re-dumping the whole file reflows
  short objects. Literal strings in JSX (even field keys) trip `i18next/no-literal-string`;
  use constants.
- pnpm 11: settings/overrides live in `frontend/pnpm-workspace.yaml`.
- Next 14 ignores flat ESLint configs; use `.eslintrc.json`.
- ts-rs: run `pnpm bindings` (from the repo), never cargo from elsewhere.
- Rust comes from Homebrew's keg-only rustup, linked with `brew link --force rustup`.
- The user's real DB is `~/Library/Application Support/io.github.ewennersten.clueless/clueless.sqlite`;
  read it with `sqlite3 -readonly` when a bug report needs the actual data.
- Claude Code: `.claude/settings.local.json` uses `bypassPermissions`; only
  `git push`/`sudo` ask. Use single commands with absolute paths. Ask before pushing.
