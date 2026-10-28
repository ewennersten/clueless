# CLAUDE.md — working on Clueless

**Read [docs/HANDOVER.md](docs/HANDOVER.md), [docs/SPEC.md](docs/SPEC.md) and
[docs/ROADMAP.md](docs/ROADMAP.md) first.**
SPEC is the source of truth for product behavior; if it doesn't answer a product
question, ask the maintainer — don't guess. Tick ROADMAP items as they land.

Clueless is a local-only desktop task manager (Kanban boards) whose meetings are
transcribed and summarized on-device and turned into suggested tasks. It is an
independent project based on Meetily (MIT); never add Meetily as a remote or open
PRs/issues against it.

## Stack and layout

Tauri 2 + Rust, Next.js 14 (static export) + React 18 + Tailwind 3 + Radix primitives
(dialog, popover).

```
crates/clueless-core/     Domain model + persistence (no Tauri/audio deps)
  migrations/             All sqlx migrations for the app database (single migrator)
  src/repo/               One repository per aggregate; every mutation logs activity
  src/store.rs            Transaction boundary: one method per command
frontend/                 Next.js app (pnpm)
  src/app/                Routes (static export → no dynamic segments; use ?id=)
  src/features/           New Clueless UI (strict i18n + tokens)
  src/bindings/           Generated TS types from Rust (ts-rs) — do not edit
  src/lib/api/clueless.ts Typed client: CluelessCommands maps every command to its types
  src/mocks/              Browser mock of the command layer + seed data
  src/i18n/               react-i18next resources (en, sv)
  src-tauri/              Tauri app crate `clueless` (audio, transcription, summary,
                          tray, commands). Clueless commands: src/clueless_commands/
llama-helper/             Built-in LLM sidecar (llama.cpp)
docs/                     SPEC, ROADMAP, NETWORK
```

## Commands

```bash
# one-time: build the LLM sidecar Tauri expects next to the app
cargo build -p llama-helper --release --features metal
cp target/release/llama-helper frontend/src-tauri/binaries/llama-helper-aarch64-apple-darwin

pnpm --dir frontend install
pnpm --dir frontend dev            # UI in a browser on :3118 with the mock + seed data
pnpm --dir frontend tauri:dev      # full app
pnpm --dir frontend build          # type check + lint + static export
pnpm --dir frontend lint
pnpm --dir frontend check:style    # raw-color / token check (legacy baseline may only shrink)
pnpm --dir frontend check:i18n     # every key exists in en and sv
pnpm --dir frontend bindings       # regenerate src/bindings from Rust (ts-rs)
pnpm --dir frontend test:e2e       # Playwright against the browser mock

cargo test -p clueless-core        # fast domain tests (in-memory SQLite)
cargo test --workspace             # everything (slow first build: whisper/Metal)
cargo clippy --workspace --all-targets
cargo fmt -p clueless-core       # not --all: the legacy app crate is unformatted
```

pnpm 11 is required (`packageManager`); pnpm settings (and any overrides) live in
`frontend/pnpm-workspace.yaml`.

## Architecture rules

- **Rust owns persistence.** SQLite via sqlx migrations in `crates/clueless-core`.
  The frontend never stores domain data; it talks to Rust only through Tauri
  commands and events.
- **Commands only, typed.** New commands take/return ts-rs DTOs and are added to
  `clueless_commands.rs`, `CluelessCommands` and the browser mock in the same change
  (a Rust test fails if the three drift apart). Errors are
  `CommandError { code, message }`; the UI translates `code`.
- **Activity log.** Every mutation writes `activity_log` in the same transaction.
- **IDs and time.** UUID v4 text ids (`util::new_id`), ISO-8601 UTC with ms and `Z`
  (`util::now_iso`). Ordering uses fractional index keys (`order::place`).
- **Token-only styling.** Components use semantic tokens (CSS variables in
  `globals.css`, mapped in `tailwind.config.js`), never raw palette classes or hex.
- **i18n for all strings.** New UI uses `react-i18next`; add keys to both `en` and
  `sv`. No literal strings in `src/features/**`.
- Keep platform-specific code behind `#[cfg]` modules or traits (Windows comes later).

## Privacy rules

- No telemetry, analytics, crash reporting, auto-update or license checks — ever.
- No new network host without updating [docs/NETWORK.md](docs/NETWORK.md) in the
  same change. Model downloads come from Hugging Face, pinned to a revision.
- The webview CSP allows no network origins; do networking in Rust.
- Never write audio to disk outside the documented temporary path.

## Conventions

- Rust: `cargo fmt`; no new clippy warnings (`clueless-core` is `-D warnings`).
  Repos return `Result<_, CoreError>`; legacy Meetily modules return
  `Result<_, String>` from commands.
- TS: strict mode, `@/*` alias, functional components, hooks for data access.
- Commits: small, logical, English messages; keep the build green.
- Tests for domain rules live in `crates/clueless-core/tests/`.
