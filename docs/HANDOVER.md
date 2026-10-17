# Handover — end of phase 1A (2026-10-16)

Start here, then read CLAUDE.md, docs/SPEC.md and docs/ROADMAP.md. This note covers
what those don't: state, deviations, open items and gotchas. Replace it at the end of
each phase.

## State
- Phase 1A is done, pushed (`main`) and manually tested. Next: phase 1B (board UI from the Claude
  Design handoff — "prompt 2").
- Repo: `~/Developer/clueless` (moved out of iCloud-synced Documents; never put it
  back — iCloud created "name 2.ext" conflict copies, even inside `.git`).
- Green: `cargo test --workspace` (313), `cargo clippy` (clueless-core is
  `-D warnings`; the app crate has 117 legacy warnings, baseline was 159),
  `pnpm build`, `pnpm lint`, `pnpm check:style`, `pnpm check:i18n`,
  `pnpm test:e2e` (5 Playwright tests against the browser mock).

## What exists
- `crates/clueless-core`: domain + persistence (single sqlx migrator incl. the
  squashed Meetily baseline), `Store` = one transaction per command, activity log
  on every mutation, FTS5, fractional ordering, ts-rs bindings.
- 47 Tauri commands (`src-tauri/src/clueless_commands.rs`), typed client
  (`frontend/src/lib/api/clueless.ts`), browser mock (`frontend/src/mocks/`) —
  a Rust test fails if these three drift apart.
- Unstyled but functional UI (`frontend/src/features/`): shell/nav, All tasks,
  Boards, Kanban (dnd-kit, keyboard: Space to lift), list view, board settings,
  task panel, People, property library, Inbox placeholder, language setting.
- Token layer (`globals.css`, `tailwind.config.js`; dark is the default, light via
  `data-theme="light"`), style ratchet (`scripts/style-baseline.json`).
- Legacy Meetily screens (Meetings, Settings, onboarding) are untouched except
  for removals; they render with the light tokens and are rebuilt in phase 2.
- ffmpeg: macOS builds a minimal LGPL ffmpeg from the signed official source at
  build time (`src-tauri/build/ffmpeg.rs`); Windows/Linux use pinned BtbN builds.
  No runtime download.

## Decisions taken with the user (also in SPEC/memory)
Symmetric global completion; onboarding never blocks the task manager; legacy UI
ratchet; clean migration baseline; dark default; ffmpeg from official sources.

## Manual tests (all passed 2026-10-17)
Run in a normal terminal from `~/Developer/clueless/frontend`. Report results back
into this file (or ROADMAP) and fix anything that fails.

1. **Real app basics** — `pnpm tauri:dev` (first build takes a few minutes).
   - Create a board, add tasks, drag cards between columns; dragging into Done
     must complete the task, dragging out must re-open it.
   - Quit from the menu bar (Quit, not just closing the window), start again:
     everything must still be there. Data:
     `~/Library/Application Support/io.github.ewennersten.clueless/clueless.sqlite`.
   - Settings → General → switch to Svenska: UI and the menu-bar menu change.
   - **Result 2026-10-17: passed.** Feedback: while dragging, the card disappears
     behind the column until dropped (no `DragOverlay`; the column list clips it)
     and there is no drop indicator. Works but clumsy; fix in 1B (added to the
     Kanban item in ROADMAP).
2. **Recording and transcription** — in the real app, go to **Meetings**.
   - Onboarding: grant microphone + system audio, download Parakeet (~670 MB from
     huggingface.co; the download fails if a checksum doesn't match).
   - Record ~30 s, stop: a transcript must appear, and no audio file may be saved
     (auto_save is off by default).
   - **Result 2026-10-17: passed.** Microphone and system audio record and transcribe; no audio
     file was found on disk afterwards. Swedish transcription quality with Parakeet
     (`parakeet-tdt-0.6b-v3-int8`) is poor — expected; KB-Whisper and per-meeting
     language are in phase 2.
3. **Release build / CSP** — `pnpm tauri build`, then open the `.app` under
   `~/Developer/clueless/target/release/bundle/macos/`.
   - All tasks must render. A blank white window means the strict CSP blocks
     Next's inline scripts: check the webview console, then adjust `script-src`
     handling in `src-tauri/tauri.conf.json` (prefer hashes over 'unsafe-inline').
   - **Result 2026-10-17: passed.** `pnpm tauri build` succeeds and the release app
     starts and renders; the CSP blocks nothing.
4. **Optional quick check without Rust** — `pnpm dev`, open http://localhost:3118
   (browser mock with demo data; `?mock=reset` restores it).

## Open items / follow-ups
- Ollama non-loopback warning: Rust logs it and `ollama_is_local_endpoint` exists,
  but the settings UI doesn't show it yet.
- Whisper/GGUF downloads are revision-pinned but only size-checked (Parakeet has
  SHA-256).
- BtbN dated releases get pruned; refresh the pin in `build/ffmpeg.rs` when
  Windows is picked up (phase 3 audit).
- Windows/macOS GitHub workflows are kept but untested; `ci.yml` is the one that
  matters (Linux: core tests + frontend checks).

## Gotchas
- pnpm 11: settings/overrides live in `frontend/pnpm-workspace.yaml`, not
  package.json; `packageManager` pins pnpm 11.
- Next 14 ignores flat ESLint configs; use `.eslintrc.json`. Lint scope is the
  Clueless code only (`next.config.js` → `eslint.dirs`).
- ts-rs finds `.cargo/config.toml` from the current directory: run
  `pnpm bindings` (or cargo from inside the repo), otherwise bindings land in
  `crates/clueless-core/bindings/` — delete that.
- Run `cargo fmt -p clueless-core`, not `cargo fmt --all`: the legacy app crate and
  llama-helper were never formatted, and `--all` rewrites ~120 Meetily files.
- Rust comes from Homebrew's keg-only rustup, linked with `brew link --force rustup`.
- Claude Code: `.claude/settings.local.json` uses `bypassPermissions`; only
  `git push`/`sudo` ask. Use single commands with absolute paths, never `cd … &&`.
