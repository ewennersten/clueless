# Network hosts

Clueless is local-only: **nothing leaves the computer** except model downloads that the
user starts explicitly. This file lists every host the code can contact and why.

Rules for contributors:
- Adding a host, or a new reason to contact an existing one, requires updating this
  file in the same change.
- Runtime traffic happens only in Rust. The webview's Content Security Policy
  (`frontend/src-tauri/tauri.conf.json`) allows no network origins besides Tauri's IPC.
- There is no telemetry, crash reporting, update check or license check.

## Runtime (the installed app)

### Model downloads — only when the user clicks "Download"
All downloads are pinned to an immutable commit revision, so the files cannot change
under the same URL.

| Host | What | Where in code |
|---|---|---|
| `huggingface.co` (redirects large files to its CDN, `*.cdn.hf.co`, e.g. `us.aws.cdn.hf.co`; older paths may use `cdn-lfs*.hf.co` or `cas-bridge.xethub.hf.co`) | Parakeet TDT 0.6B v2 / v3 ONNX (int8), from `istupakov/parakeet-tdt-0.6b-v{2,3}-onnx`. Every file is checked against its size and SHA-256 after download. | `parakeet_engine/parakeet_engine.rs` |
| same | Whisper GGML models from `ggerganov/whisper.cpp`, revision `5359861c739e955e79d9a303bcbc70fb988958b1`. Every file is checked against its SHA-256 after download. | `whisper_engine/whisper_engine.rs` (`WHISPER_DOWNLOADS`) |
| same | Pianissimo (Swedish live transcription, int8 ONNX) from `moonhouse/pianissimo-sv-onnx`, revision `72c38267654dadd538bceac7a851de00fb55f11a`: `encoder-model.int8.onnx` (904,177,058 B), `decoder_joint-model.int8.onnx` (18,300,628 B), `vocab.txt` (93,939 B). `nemo128.onnx` (139,764 B) comes from the v3 repo above. Checked against size and SHA-256. | `parakeet_engine/parakeet_engine.rs` (`PIANISSIMO_SV_ARTIFACTS`) |
| same | KB-Whisper (Swedish fine pass, GGML Q5_0, `ggml-model-q5_0.bin`) from `KBLab/kb-whisper-large` at `d5d5984b4d8f7c4847a8ea203f1976285fb28300` (1,081,140,203 B) and `KBLab/kb-whisper-medium` at `0abe10b9d7f75d0902656e5c06c5c4d549604dc5` (539,212,484 B). These are the `main` commits, whose weights are the default "standard" style; the GGML files exist only there. Checked against SHA-256. | `whisper_engine/whisper_engine.rs` (`WHISPER_DOWNLOADS`) |
| same | Speaker diarization (ONNX): pyannote segmentation-3.0 from `onnx-community/pyannote-segmentation-3.0`, revision `733a93b6473d019a773298e08cefa686894b1854`, `onnx/model.onnx` (5,986,908 B, MIT); WeSpeaker ResNet34-LM embeddings from `Wespeaker/wespeaker-voxceleb-resnet34-LM`, revision `f0c48c298fd835726c27956a5d617bad7115627e`, `voxceleb_resnet34_LM.onnx` (26,530,309 B, CC-BY-4.0). Written as `<file>.part` and moved into place only after the size and SHA-256 match. | `meetings/diarize/mod.rs` (`SEGMENTATION`, `EMBEDDING`) |
| same | Built-in summary models (GGUF) from `unsloth/Qwen3.5-{2B,4B}-GGUF` and `bartowski/google_gemma-3-{1b,4b}-it-GGUF`. Every file is pinned to a commit, written as `<file>.part` and moved into place only after its SHA-256 matches. | `summary/summary_engine/models.rs` |
| same | Larger summary models (GGUF, Apache-2.0): `unsloth/Qwen3.5-9B-GGUF` at `3885219b6810b007914f3a7950a8d1b469d598a5`, `Qwen3.5-9B-Q4_K_M.gguf` (5,680,522,464 B); `unsloth/Qwen3.6-35B-A3B-GGUF` at `a483e9e6cbd595906af30beda3187c2663a1118c`, `Qwen3.6-35B-A3B-UD-Q4_K_M.gguf` (22,134,528,992 B); `google/gemma-4-12B-it-qat-q4_0-gguf` at `29d097773436b69ff9feafd636ab4cf873786537`, `gemma-4-12b-it-qat-q4_0.gguf` (6,975,879,296 B). Same checks. | `summary/summary_engine/models.rs` |

Model licenses: Parakeet TDT (NVIDIA) is CC-BY-4.0; Pianissimo (Klang AI, ONNX by
moonhouse) is CC-BY-4.0 (attribution in `frontend/public/licenses/CC-BY-4.0-Models.txt`);
Whisper is MIT; KB-Whisper (KBLab) is Apache-2.0; pyannote segmentation-3.0 is MIT;
WeSpeaker ResNet34-LM is CC-BY-4.0 (attribution in the same file); Qwen3.5 and Qwen3.6 are Apache-2.0;
Gemma 4 is Apache-2.0; Gemma 3 is under the Gemma Terms of Use.

Meeting models are started from `meeting_model_download` (`meetings/models.rs`), which
calls the same downloaders (the diarization models use their own small downloader in
`meetings/diarize/mod.rs`); nothing downloads on its own.

### Ollama — optional summary provider
| Host | What |
|---|---|
| `localhost:11434` by default, or the endpoint the user configures | Listing, pulling and running local models through the Ollama server. Rust logs a warning, and the settings UI can show one (`ollama_is_local_endpoint`), when the endpoint is not loopback, because meeting text would then leave the computer. Pulling a model makes Ollama itself download from `registry.ollama.ai`; that traffic is Ollama's, started by the user. |

### Links opened in the user's browser
These are never fetched by the app; clicking them opens the system browser.
- `https://ollama.com/download` — install Ollama (model settings).
- `https://github.com/ewennersten/clueless/issues` — report a problem (onboarding).

## Build time (developers and CI only)

| Host | What |
|---|---|
| `index.crates.io`, `static.crates.io` | Rust crates |
| `github.com` | Git dependencies: `yury/cidre` (macOS audio), `emotechlab/silero-rs` (VAD) |
| `ffmpeg.org` | macOS: the official, PGP-signed ffmpeg source release (pinned version and SHA-256), compiled once by `frontend/src-tauri/build/ffmpeg.rs` into a minimal LGPL build and cached in `frontend/src-tauri/binaries/` |
| `github.com/BtbN/FFmpeg-Builds` | Windows/Linux only: the LGPL ffmpeg builds ffmpeg.org links to, pinned by release and SHA-256. BtbN prunes old dated releases; refresh the pin in `build/ffmpeg.rs` if it 404s |
| `github.com/microsoft/onnxruntime` | ONNX Runtime DLLs for Windows builds only (`build/onnxruntime.rs`) |
| `cdn.pyke.io` | Prebuilt ONNX Runtime for the `ort` crate (macOS/Linux) |
| `registry.npmjs.org` | npm packages (pnpm) |
| `huggingface.co` | None at build time |

Fonts are vendored in `frontend/src/app/fonts/` (Bricolage Grotesque and Instrument
Sans, SIL OFL 1.1), so neither the build nor the app contacts a font host.

ffmpeg is never downloaded at runtime: the app only uses the bundled sidecar, or a
system ffmpeg already on PATH.
