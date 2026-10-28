# Clueless

**A local-only task manager with Kanban boards. Your meetings are transcribed and
summarized on your own computer and turned into suggested tasks.**

Clueless is a single-user desktop app for macOS (Windows later). There is no account,
no server and no sync: everything you create lives in a SQLite database on your
computer, and audio never leaves it.

> **Status:** early development. Phase 1A (data model and app foundation) is in
> progress; see [docs/ROADMAP.md](docs/ROADMAP.md).

## What it does

- **Boards and tasks.** Create boards with your own columns. One task can live on
  several boards at once — it is the same task, with its own column and position on
  each board.
- **Custom properties.** A global library of properties (select, tags, checkbox,
  slider, number, text, date, person, URL); each board picks which ones it shows.
- **People.** A small registry of the people you work with, including "Me".
- **Meetings → tasks** *(phase 2)*. Record a meeting, get a live transcript, then a
  high-accuracy pass with speaker separation. A local language model extracts
  everyone's tasks into an inbox, where you accept them onto your boards.
- **English and Swedish** user interface.

The full product specification is in [docs/SPEC.md](docs/SPEC.md).

## Privacy

Clueless is built so that **nothing leaves the computer**:

- No telemetry, no crash reporting, no auto-updater, no accounts.
- Transcription (Parakeet / Whisper) and summarization (a built-in llama.cpp engine,
  or Ollama on your own machine) run locally.
- The only network traffic is model downloads you start yourself, from Hugging Face,
  pinned to fixed revisions and checksummed. Every host is listed in
  [docs/NETWORK.md](docs/NETWORK.md).
- Audio is not saved by default.

See [PRIVACY_POLICY.md](PRIVACY_POLICY.md).

## Building from source

Requirements (macOS): Xcode command line tools, [Rust](https://rustup.rs) (stable),
`cmake`, Node.js 20+ and `pnpm`.

```bash
# 1. Build the local LLM sidecar and place it where Tauri expects it
cargo build -p llama-helper --release --features metal
mkdir -p frontend/src-tauri/binaries
cp target/release/llama-helper frontend/src-tauri/binaries/llama-helper-aarch64-apple-darwin

# 2. Install frontend dependencies
pnpm --dir frontend install

# 3. Run the app
pnpm --dir frontend tauri:dev

# UI only, in a browser, against seeded demo data (no Tauri needed)
pnpm --dir frontend dev        # http://localhost:3118
```

Tests and checks:

```bash
cargo test --workspace
cargo clippy --workspace --all-targets
pnpm --dir frontend build
```

Contributor notes are in [CONTRIBUTING.md](CONTRIBUTING.md) and [CLAUDE.md](CLAUDE.md).

## Credits

Clueless is **based on [Meetily](https://github.com/Zackriya-Solutions/meeting-minutes)
by Zackriya Solutions (MIT)**, whose Tauri app provided the audio capture,
transcription and summarization pipeline. Clueless is an independent project and is
not affiliated with or endorsed by Zackriya Solutions.

The bundled ffmpeg is built from the official FFmpeg source (LGPL-2.1, no GPL
components; on Windows/Linux the LGPL builds by BtbN).

Models are downloaded on demand and keep their own licenses: NVIDIA Parakeet TDT
(CC-BY-4.0, ONNX export by istupakov), Pianissimo (Klang AI, CC-BY-4.0, ONNX by
moonhouse), OpenAI Whisper via whisper.cpp (MIT), KB-Whisper (KBLab, Apache-2.0),
pyannote segmentation-3.0 (MIT), WeSpeaker ResNet34-LM (CC-BY-4.0), Qwen3.5 and
Gemma 4 (Apache-2.0). See [docs/NETWORK.md](docs/NETWORK.md).

## License

[MIT](LICENSE.md) — Copyright (c) 2024 Zackriya Solutions, Copyright (c) 2026
ewennersten.
