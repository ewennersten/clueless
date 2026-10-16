# Clueless frontend

The Next.js UI and the Tauri/Rust desktop core (`src-tauri/`) for Clueless.
See the [root README](../README.md) for what Clueless is, prerequisites and full build instructions.

## Development

```sh
pnpm install          # install dependencies
pnpm dev              # browser-only UI on http://localhost:3118
pnpm tauri:dev        # full desktop app (UI + Rust core, auto-detects GPU features)
pnpm build            # static Next.js build into ./out
```

`pnpm dev` runs the UI without the Rust core, so Tauri commands are unavailable there.
Use `pnpm tauri:dev` for anything that touches recording, transcription or the database.
