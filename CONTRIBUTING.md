# Contributing to Clueless

Thanks for your interest! Clueless is a small, local-only desktop app. Before you start:

1. Read [docs/SPEC.md](docs/SPEC.md) (product behavior) and
   [docs/ROADMAP.md](docs/ROADMAP.md) (what's planned and in progress).
2. Read [CLAUDE.md](CLAUDE.md) for the architecture rules, commands and conventions
   (it is written for both humans and coding agents).
3. For anything that changes product behavior and is not covered by SPEC.md, open an
   issue first.

## Ground rules

- **Privacy is a hard requirement.** No telemetry, no cloud services, no new network
  hosts. A change that needs network access must update
  [docs/NETWORK.md](docs/NETWORK.md) and be discussed in an issue first.
- **Rust owns persistence.** The frontend talks to Rust only through Tauri commands
  and events. Every mutation writes to the activity log in the same transaction.
- **No hard-coded UI strings** — use i18n (English and Swedish).
- **No raw colors in components** — use the semantic tokens.

## Workflow

1. Fork the repository and create a branch from `main`.
2. Make small, focused commits with clear messages.
3. Make sure these pass:
   ```bash
   cargo fmt --all --check
   cargo clippy --workspace --all-targets
   cargo test --workspace
   pnpm --dir frontend build
   ```
4. Open a pull request against `main` describing what changed and why.

## Reporting bugs

Open an issue at https://github.com/ewennersten/clueless/issues with steps to
reproduce, what you expected and what happened. Please do not attach recordings or
transcripts of real meetings.

## License

By contributing you agree that your contributions are licensed under the
[MIT License](LICENSE.md).
