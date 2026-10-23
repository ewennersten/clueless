# Phase 2 — Meetings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record a digital meeting on-device (mic = Me, system audio = others), transcribe it live and then accurately in Swedish, name the speakers, and turn it into a summary, decisions, open questions and quote-backed task suggestions in an inbox.

**Architecture:** Domain data (meetings, speakers, segments, items, suggestions) and every pure rule (quote check, dates, owners, merge, scoring) live in `crates/clueless-core`, tested against in-memory SQLite. The app crate gets one `meetings` module that owns recording, temporary audio, the processing queue, the fine pass, diarization and the LLM calls, and writes only through `clueless_core::Store`. The frontend gets new `features/meetings`, `features/inbox` and `features/settings` screens; the legacy Meetily meeting UI and its persistence are removed first.

**Tech Stack:** Rust (sqlx/SQLite, FTS5, tokio, ort 2.0.0-rc.10, whisper-rs 0.13, llama-cpp-2 0.1.146), Tauri 2 (global-shortcut, store, notification plugins), Next.js 14 static export, React 18, Tailwind tokens, react-i18next, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-23-phase-2-meetings-design.md` (approved 2026-10-23). Read it before any task; where it and SPEC §4 differ, the spec wins.

## Global Constraints

- All CLAUDE.md rules: Rust owns persistence; typed commands (Rust + `CluelessCommands`/`COMMAND_NAMES` + mock + `lib.rs` handler list); `activity_log` in the same transaction for every `Store` mutation (add a `logged!` step to `tests/activity.rs`); `util::new_id()` / `util::now_iso()`; tokens only; i18n keys in `en` and `sv`.
- Audio is written **only** under `<app cache dir>/recording-tmp/<meeting_id>/`, and deleted when the fine pass ends, fails or is cancelled. With "never keep audio" on, nothing is written.
- No network host other than Hugging Face; every model is pinned to a revision and checked by **size and SHA-256**; each new model is listed in `docs/NETWORK.md` with its license; CC BY 4.0 models (Pianissimo) are attributed on the licenses page.
- Defaults: language `sv`; live model `pianissimo-sv-int8`; fine model `kb-whisper-large-q5_0`; other languages → live `parakeet-tdt-0.6b-v3-int8`, fine `large-v3-turbo`; recording shortcut `Alt+Super+KeyR` (⌥⌘R).
- Every decision, open question and suggestion carries a quote found verbatim (after normalization) in the transcript or the notes; anything else is dropped before it reaches the DB.
- Unsure fields stay empty: assignee only for a self-commitment by the speaker or a name matching a person's name/alias; due only for an explicit date or weekday, resolved against the meeting date; date-only (`due_has_time = false`).
- Precision gate: precision ≥ 0.9 for tasks and for decisions on the synthetic set before a model or prompt becomes the default.
- CI never downloads a model: real-model runs are local commands.
- Commits: small, English, build green; `cargo fmt -p clueless-core` (never `--all`); `clueless-core` is `-D warnings`.
- Before `pnpm build`/`lint`, check `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if the maintainer's `tauri:dev` runs, build in a scratchpad worktree (HANDOVER gotchas).

## Review Focus

1. **The app quits or crashes mid-recording or mid-processing.** Next start: leftover temp audio is deleted, the meeting is marked rough and analysed from its live transcript; nothing stays in `recording-tmp`. Test in Task 8.
2. **A recording with no speech, or stopped after a few seconds.** The meeting ends `ready` with an empty transcript, extraction is skipped, no error toast. Tests in Tasks 8 and 19.
3. **Start pressed while already recording** (shortcut twice, tray + UI). No second meeting; the shortcut toggles to stop; `recording_start` returns `already_recording`. Test in Task 7.
4. **A meeting deleted while waiting or processing.** Its job is skipped, its temp audio deleted, no error. Test in Task 8.
5. **A required model is not downloaded when recording starts.** `recording_start` fails with `model_missing` naming the model, before any audio is captured; the UI links to Settings. Tests in Tasks 6 and 9.

---

## File map

```
crates/clueless-core/
  migrations/20261023000000_drop_legacy_meetings.sql   Task 1
  migrations/20261023000100_meetings.sql          Task 2
  migrations/20261023000200_suggestions.sql       Task 16
  src/model.rs                                     DTOs (A2, B3, C2) — ts-rs exported
  src/repo/meetings.rs                             meetings, speakers, segments (A2, B3)
  src/repo/suggestions.rs                          items + suggestions (C2)
  src/repo/search.rs                               + meetings_search (A2)
  src/extract/{mod,normalize,quote,dates,owner,merge,chunk,eval}.rs   C1, C5
  src/store.rs                                     + meeting/suggestion methods
  tests/meetings.rs, tests/suggestions.rs, tests/extract.rs, tests/eval.rs
  tests/fixtures/meetings/*.json                   C5
frontend/src-tauri/src/meetings/
  mod.rs          MeetingsState, setup()           A7
  commands.rs     recording_* + meeting_reanalyze  A7, C4
  prefs.rs        MeetingPrefs in ui.json          A6
  models.rs       language → models, readiness     A6
  temp_audio.rs   paths, channel writers, cleanup  A4
  recorder.rs     start/stop/pause, live segments  A7
  queue.rs        processing queue + pause gate    A8
  fine_pass.rs    fine transcription               A8, B2
  diarize/        segmentation, embeddings, clustering   B1
  analysis/{mod,llm,prompts}.rs, extract.gbnf, extract.schema.json, summary.gbnf   C4
frontend/src-tauri/examples/eval_extraction.rs     C5
frontend/src/features/meetings/*                   A9, A10, B3, C7
frontend/src/features/inbox/*                      C6
frontend/src/features/settings/*                   A11
```

---

# Part A — meetings, recording and transcripts

### Task 1: Remove the legacy Meetily meeting UI and persistence

**Files:**
- Delete (frontend): `src/app/meeting-details/`, `src/app/notes/`, `src/app/_components/{SettingsModal,StatusOverlays,TranscriptPanel}.tsx`; `src/components/` files `RecordingControls, RecordingStatusBar, TranscriptView, VirtualizedTranscriptView, AudioLevelMeter, AudioPlayer, ChunkProgressDisplay, ConfidenceIndicator, EditableTitle, EmptyStateSummary` and dirs `MeetingDetails/, AISummary/, BlockNoteEditor/, ImportAudio/, TranscriptRecovery/, Sidebar/, MainContent/, MainNav/`; `src/hooks/*` except hooks still imported by `/settings`; `src/contexts/{TranscriptContext,RecordingStateContext,RecordingPostProcessingProvider,ImportDialogContext}.tsx`; `src/services/{indexedDBService,recordingService,storageService,transcriptService}.ts`; `src/lib/{recordingNotification.tsx,summary-content.ts,blocknote-markdown.ts}`; `tests/hooks/*`, `tests/lib/*` that import deleted files.
- Rewrite: `src/app/meetings/page.tsx` → renders `<MeetingsPlaceholder />` (`PageHeader` + `Empty`, key `meetings.comingSoon`); `src/app/layout.tsx` (drop the deleted providers and the `request-recording-toggle` listener); `src/components/shell/AreaRouter.tsx` (remove `MEETING_PATHS` and the Meetily `Sidebar`/`MainContent`; keep `OnboardingFlow` only if `/settings` still needs it, else remove `onboarding/**` here); `src/mocks/tauri/core.ts` (remove `MEETINGS` and the meeting stubs); `scripts/style-baseline.json` (`node scripts/check-style.mjs --update`).
- Delete (Rust, `frontend/src-tauri/src/`): `database/repositories/{meeting,transcript,summary,transcript_chunk}.rs`, `audio/import.rs`, the retranscription module, the meeting functions in `api/api.rs` (`api_get_meetings, api_search_transcripts, api_delete_meeting, api_get_meeting, api_get_meeting_metadata, api_get_meeting_transcripts, api_save_meeting_title, api_save_transcript`) and the summary-process commands that read `summary_processes`/`transcript_chunks`; `read_audio_file` and `save_transcript` in `lib.rs:276-302`; their `generate_handler!` entries.
- Modify: `src/tray.rs` — `check_can_record` returns `false` until Task 7 (start item disabled), and the start handler no longer navigates to `/meetings`.
- Create: `crates/clueless-core/migrations/20261023000000_drop_legacy_meetings.sql`.

**Interfaces:**
- Produces: a build with no legacy meeting tables, no `~/Movies` writer reachable from the UI, and `/meetings` as a placeholder.

- [ ] **Step 1: Migration test.** In `crates/clueless-core/tests/meetings.rs`:
```rust
#[tokio::test]
async fn legacy_meeting_tables_are_gone() {
    let s = store().await;
    for t in ["transcripts", "summary_processes", "transcript_chunks", "meeting_notes"] {
        let n: i64 = sqlx::query_scalar("SELECT count(*) FROM sqlite_master WHERE name = ?")
            .bind(t).fetch_one(s.pool()).await.unwrap();
        assert_eq!(n, 0, "{t} still exists");
    }
}
```
- [ ] **Step 2:** `cargo test -p clueless-core --test meetings` → FAIL (tables exist).
- [ ] **Step 3:** Write the migration: `DROP TABLE` for `transcripts, summary_processes, transcript_chunks, meeting_notes, meetings` (in that order; `tasks.source_meeting_id` is set NULL by the FK; the maintainer approved deleting the four test meetings). Keep `settings` and `transcript_settings`. Task 2 re-creates `meetings`.
- [ ] **Step 4:** Delete the files above; fix every compile error by deleting the caller, not by stubbing. `cargo build -p clueless`, `pnpm --dir frontend build`, `lint`, `check:style`, `check:i18n`, `test:e2e`, `cargo test -p clueless --lib` → all green.
- [ ] **Step 5:** Commit `Remove the legacy Meetily meeting screens and tables`.

### Task 2: Meetings, speakers and segments in clueless-core

**Files:**
- Create: `crates/clueless-core/migrations/20261023000100_meetings.sql`; Modify: `src/model.rs`, `src/repo/mod.rs`, `src/repo/search.rs`, `src/store.rs`, `tests/activity.rs`
- Create: `src/repo/meetings.rs`; Test: `tests/meetings.rs`

**Interfaces:**
- Produces (model.rs, all `#[ts(export)]`, `camelCase`, enums `snake_case`):
```rust
pub enum MeetingStatus { Recording, Waiting, Processing, Ready }
pub enum TranscriptQuality { Live, Fine, Rough }
pub enum Channel { Mic, System }
pub enum Pass { Live, Fine }
pub struct Meeting { id, title: Option<String>, language: String, status: MeetingStatus,
    transcript: TranscriptQuality, started_at: String, ended_at: Option<String>,
    notes_md: String, summary: Option<String>, analysis_error: Option<String>, created_at, updated_at }
pub struct MeetingSummary { id, title: Option<String>, status, transcript, started_at, ended_at: Option<String>,
    pending_suggestions: i64 }               // 0 until Task 16
pub struct MeetingSpeaker { id, meeting_id, channel: Channel, ordinal: i64, person_id: Option<String>,
    #[sqlx(skip)] lines: Vec<String> }      // ordinal 0 = mic; system 1..n → "Talare n"
pub struct Segment { id, meeting_id, speaker_id: Option<String>, channel: Channel, pass: Pass,
    start_ms: i64, end_ms: i64, text: String }
pub struct MeetingDetail { meeting: Meeting, speakers: Vec<MeetingSpeaker>, segments: Vec<Segment> }
                                            // C2 adds items + pending_suggestions
pub struct CreateMeetingInput { title: Option<String>, language: String }
pub struct UpdateMeetingInput { title: Option<Option<String>> /*double_option*/, language: Option<String>, notes_md: Option<String> }
pub struct NewSegment { channel: Channel, pass: Pass, start_ms: i64, end_ms: i64, text: String }
pub struct FineSegment { channel: Channel, speaker: Option<i64> /*system ordinal*/, start_ms: i64, end_ms: i64, text: String }
pub struct MeetingHit { meeting_id: String, title: Option<String>, snippet: String }
```
- Produces (Store):
```rust
meeting_create(input: CreateMeetingInput) -> Result<Meeting>          // status recording, transcript live, mic speaker → Me
meetings_list() -> Result<Vec<MeetingSummary>>                          // newest started_at first
meeting_get(id: String) -> Result<MeetingDetail>                        // segments of the current pass, by start_ms
meeting_update(id: String, input: UpdateMeetingInput) -> Result<Meeting>
meeting_delete(id: String) -> Result<()>
meeting_set_state(id: String, status: MeetingStatus, transcript: Option<TranscriptQuality>) -> Result<Meeting>
meeting_end(id: String) -> Result<Meeting>                              // sets ended_at
meetings_unfinished() -> Result<Vec<Meeting>>                           // status != ready, oldest first
segment_append(meeting_id: String, segment: NewSegment) -> Result<Segment>   // mic → mic speaker
transcript_replace(meeting_id: String, segments: Vec<FineSegment>) -> Result<()>  // deletes live, creates system speakers per ordinal, sets transcript = fine
meetings_search(query: String, limit: Option<i64>) -> Result<Vec<MeetingHit>>
```

- [ ] **Step 1: Tests** in `tests/meetings.rs`:
  - `create_sets_recording_and_mic_speaker_is_me` — `meeting_create({title: None, language: "sv"})` → `status == Recording`, `transcript == Live`; `meeting_get` has one speaker `{channel: Mic, ordinal: 0, person_id: Some(me.id)}`.
  - `segments_append_in_order_and_mic_gets_me` — append system (1000–2000) then mic (0–900) → `meeting_get.segments` ordered `[mic, system]`; mic `speaker_id` = mic speaker; system `speaker_id == None`.
  - `transcript_replace_swaps_live_for_fine_with_speakers` — two live segments, then replace with `[mic 0–1000 "hej", system speaker 1, system speaker 2]` → only `Pass::Fine` segments remain, speakers ordinals `[0,1,2]`, `meeting.transcript == Fine`.
  - `update_notes_and_title` and `update_rejects_blank_language` (`code == "language_required"`).
  - `delete_cascades_and_unlinks_tasks` — task created with `source.meeting_id = m.id` → after `meeting_delete`, `task.source_meeting_id == None`; `count(*) FROM transcript_segments == 0`.
  - `search_finds_title_notes_and_transcript` — "offerten" in a segment, "Region" in notes, "Veckomöte" in title → three hits; Swedish `ö` matches (`"möte"`).
  - `unfinished_lists_non_ready_oldest_first`.
  - `activity.rs`: one `logged!` per mutating method above, entity `"meeting"` (segment and transcript steps log `"meeting"` with actions `segment_added`, `transcript_replaced`).
- [ ] **Step 2:** `cargo test -p clueless-core --test meetings` → FAIL (no such methods).
- [ ] **Step 3: Schema:** `meetings` (columns as `Meeting`, `status`/`transcript` with `CHECK`), `meeting_speakers` (`meeting_id` FK CASCADE, `person_id` FK people SET NULL, `UNIQUE(meeting_id, channel, ordinal)`), `transcript_segments` (`meeting_id` FK CASCADE, `speaker_id` FK meeting_speakers SET NULL, index `(meeting_id, start_ms)`), and FTS5 tables `meetings_fts(meeting_id UNINDEXED, title, notes_md)` and `segments_fts(segment_id UNINDEXED, meeting_id UNINDEXED, text)` with insert/update/delete triggers, tokenizer exactly as `tasks_fts` (`unicode61 remove_diacritics 0`, `prefix = '2 3'`).
- [ ] **Step 4:** Implement `repo/meetings.rs` (pattern of `repo/boards.rs`: `&mut SqliteConnection`, `activity::record(conn, None, "meeting", id, action, payload)`, `Changes` for updates, no log on no-op) and `search::search_meetings` reusing `fts_query`, one row per meeting (best rank), snippet from whichever table matched.
- [ ] **Step 5:** `cargo test -p clueless-core` → PASS; `cargo clippy -p clueless-core --all-targets -- -D warnings`; `cargo fmt -p clueless-core`.
- [ ] **Step 6:** Commit `Meetings, speakers and transcript segments in clueless-core`.

### Task 3: Meeting commands, client and mock

**Files:**
- Modify: `frontend/src-tauri/src/clueless_commands.rs`, `src/lib.rs`, `frontend/src/lib/api/clueless.ts`, `src/mocks/engine.ts` (`MOCK_DB_VERSION = 6`), `src/mocks/clueless-mock.ts`, `src/mocks/seed.ts`; regenerate `src/bindings` with `pnpm --dir frontend bindings`.

**Interfaces:**
- Consumes: Task 2 Store methods.
- Produces commands: `meetings_list() -> Vec<MeetingSummary>`, `meeting_get(id) -> MeetingDetail`, `meeting_update(id, input) -> Meeting`, `meeting_delete(id) -> ()`, `meetings_search(query, limit: Option<i64>) -> Vec<MeetingHit>`. Client: `clueless.meetings = { list, get, update, remove, search }`.
- Seed: two meetings — "Veckomöte produkt" (ready, fine, 48 min, 3 speakers incl. Anna L, ~20 Swedish segments, notes) and an untitled rough one (ready, rough, live segments only). Task 17 adds items and suggestions to the first.

- [ ] **Step 1:** Add the five lines to the `commands!` block; run `cargo test -p clueless --lib commands_are_registered_and_exposed` → FAIL listing the missing names.
- [ ] **Step 2:** Add handler entries, `CluelessCommands` entries (camelCase args), `COMMAND_NAMES`, mock tables (`meetings, meetingSpeakers, segments`), engine commands (same validation codes as Rust, `e.record(...)`), handlers (`query` for reads, `mutate` for writes), seed.
- [ ] **Step 3:** The drift test passes; `pnpm --dir frontend build` (type check) passes; `runMockSelfTest` passes.
- [ ] **Step 4:** Commit `Meeting commands in the client and the browser mock`.

### Task 4: Temporary audio

**Files:**
- Create: `frontend/src-tauri/src/meetings/{mod.rs,temp_audio.rs}`; Modify: `src/lib.rs` (`mod meetings;`)

**Interfaces:**
- Produces:
```rust
pub fn root(cache_dir: &Path) -> PathBuf                          // <cache>/recording-tmp
pub fn meeting_dir(root: &Path, meeting_id: &str) -> PathBuf
pub struct ChannelWriter;                                          // raw f32 LE, 16 kHz mono
impl ChannelWriter { pub fn create(dir: &Path, channel: Channel) -> io::Result<Self>;   // mic.f32 / system.f32
                     pub fn write(&mut self, samples: &[f32]) -> io::Result<()>;
                     pub fn finish(self) -> io::Result<PathBuf>; }
pub fn read_channel(dir: &Path, channel: Channel) -> io::Result<Option<Vec<f32>>>
pub fn delete(root: &Path, meeting_id: &str) -> io::Result<()>     // ok if missing
pub fn leftovers(root: &Path) -> io::Result<Vec<String>>           // meeting ids with a dir
pub fn remove_legacy_recordings_folder() -> io::Result<bool>        // dirs::video_dir()/clueless-recordings
```

- [ ] **Step 1: Tests** (`#[cfg(test)]` in `temp_audio.rs`, `tempfile` dir): `writes_and_reads_back_samples` (1.5 s of a sine → equal `Vec<f32>`), `delete_removes_the_meeting_dir`, `delete_missing_is_ok`, `leftovers_lists_meeting_dirs_only` (a stray file in root is ignored), `meeting_dir_rejects_path_tricks` (`meeting_dir(root, "../x")` panics or errors — ids are UUIDs; validate with `uuid::Uuid::parse_str`).
- [ ] **Step 2:** `cargo test -p clueless --lib meetings::temp_audio` → FAIL.
- [ ] **Step 3:** Implement; `remove_legacy_recordings_folder` is called once from `meetings::setup` (Task 7) and logs what it removed.
- [ ] **Step 4:** Tests PASS. Commit `Temporary meeting audio under the app cache dir`.

### Task 5: Keep mic and system apart in the audio pipeline

**Files:**
- Modify: `frontend/src-tauri/src/audio/pipeline.rs:713-990`, `audio/recording_manager.rs:237`, `audio/transcription/worker.rs` (pass `device_type` through as `source`)

**Interfaces:**
- Produces: `AudioPipeline::new(..)` gains `audio_sink: Option<Box<dyn FnMut(Channel, &[f32]) + Send>>`; each `AudioChunk` sent to transcription has `device_type` `Microphone` or `System` and a per-channel `timestamp` (seconds since recording start). The mixer and `recording_sender_for_mixed` are removed.

- [ ] **Step 1: Test** in `pipeline.rs`: `channels_are_vad_segmented_separately` — feed 2 s speech-like noise on mic only, then 2 s on system only, through a pipeline with a test sink → transcription receives ≥1 `Microphone` chunk whose `timestamp < 2.0` and ≥1 `System` chunk with `timestamp >= 2.0`; the sink received both channels' samples, each ≈ 2 s × 16 000.
- [ ] **Step 2:** FAIL. **Step 3:** One `ContinuousVadProcessor` per channel (same `VAD_REDEMPTION_TIME_MS = 500`), resample each channel to 16 kHz before the sink and VAD; flush both on stop (`flush_remaining_audio`). **Step 4:** PASS; `cargo test -p clueless --lib` green.
- [ ] **Step 5:** Commit `Transcribe and store mic and system audio as separate channels`.

### Task 6: Swedish models, language → model map and meeting preferences

**Files:**
- Modify: `parakeet_engine/parakeet_engine.rs:85-180` (new `ModelSpec`), `whisper_engine/commands.rs:1073-1088` and `config.rs:18` (KB-Whisper entries + SHA-256 check for every Whisper download), `docs/NETWORK.md`, `frontend/public/licenses/` (+ the licenses page list)
- Create: `src/meetings/{prefs.rs,models.rs}`; Modify: `crates/clueless-core/src/model.rs`

**Interfaces:**
- Produces (core model.rs, ts-exported):
```rust
pub struct ModelPair { live: String, fine: String }
pub struct MeetingPrefs { default_language: String, shortcut: String, never_keep_audio: bool,
    swedish: ModelPair, other: ModelPair }     // Default = Global Constraints values
pub struct ModelStatus { name: String, kind: String /*"live"|"fine"|"diarization"*/, size_mb: i64, downloaded: bool, license: String }
```
- Produces (app): `prefs::load<R: Runtime>(app: &AppHandle<R>) -> MeetingPrefs` (ui.json key `meetingPrefs`, missing → default), `prefs::save<R>(app, &MeetingPrefs) -> Result<(), String>`; `models::for_language(prefs: &MeetingPrefs, language: &str) -> ModelPair` (`"sv"` → swedish, else other); `models::missing<R>(app, &ModelPair) -> Vec<String>`; commands (registered in `lib.rs`, wrapped in `src/lib/desktop.ts` as `meetingPrefs.get/set`, `meetingModels.status/download`; mock stubs in `mocks/tauri/core.ts`): `meeting_prefs_get`, `meeting_prefs_set(prefs)`, `meeting_models_status() -> Vec<ModelStatus>`, `meeting_model_download(name)` (dispatches to the Parakeet or Whisper downloader; progress on the existing events).
- Model specs (fill revision, sizes and SHA-256 from `curl -s https://huggingface.co/api/models/<repo>/tree/<rev>` — `lfs.oid` is the SHA-256):
  - `pianissimo-sv-int8`: `moonhouse/pianissimo-sv-onnx`, files `encoder-model.int8.onnx`, `decoder_joint-model.int8.onnx`, `vocab.txt`; if the repo has no `nemo128.onnx`, take that artifact from the v3 spec's URL (same 128-bin preprocessor) — `ArtifactSpec` gets an optional `base_url` override. License CC BY 4.0, attribution "Pianissimo by Klang AI; ONNX by moonhouse".
  - `kb-whisper-large-q5_0` and `kb-whisper-medium-q5_0`: `KBLab/kb-whisper-large` / `-medium`, file `ggml-model-q5_0.bin`, revision of the "standard" style, Apache-2.0.

- [ ] **Step 1: Tests:** `models::tests::swedish_maps_to_pianissimo_and_kb_whisper`, `other_languages_map_to_parakeet_and_turbo`; `prefs::tests::missing_key_gives_defaults` (deserialize `{}` → `MeetingPrefs::default()`); `whisper_engine` `sha_mismatch_rejects_download` (verify function on a temp file with a wrong digest → `Err`); Review Focus 5: `models::tests::missing_reports_undownloaded_models` (empty models dir → both names).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. Load Pianissimo once by hand (`parakeet_load_model("pianissimo-sv-int8")` after download in `tauri:dev`) — if it fails to load in the Parakeet engine, set the Swedish live default to `kb-whisper-small-q5_0` (add that spec) and note it in HANDOVER.
- [ ] **Step 5:** NETWORK.md rows (repo, revision, file, size, license), licenses page entry. Commit `Pinned Swedish models and per-language model preferences`.

### Task 7: Recorder service, recording commands, shortcut and tray

**Files:**
- Create: `src/meetings/{recorder.rs,commands.rs}`; Modify: `src/meetings/mod.rs`, `audio/recording_commands.rs` (one `start(app, RecordingOptions)` replaces the four start functions; delete `RecordingSaver`, `recording_saver.rs`, `incremental_saver.rs` if unused, `get_meeting_folder_path`, the `~/Movies` folder code and `auto_save` in `recording_preferences.rs`), `src/lib.rs` (remove the legacy start/stop wrappers and `set_language_preference` default `"auto-translate"` → `"sv"`), `src/tray.rs`, `src/clueless_commands.rs` (drift test also checks `meetings::commands::COMMAND_NAMES` against `meetings::commands::{name},` in lib.rs, clueless.ts and the mock), `crates/clueless-core/src/model.rs`

**Interfaces:**
- Produces (core): `pub struct RecordingStatus { meeting_id: Option<String>, paused: bool, started_at: Option<String> }`.
- Produces (app commands, in `CluelessCommands` + mock): `recording_start(language: Option<String>) -> Meeting` (errors `already_recording`, `model_missing`, `mic_unavailable`), `recording_stop() -> ()`, `recording_pause() -> ()`, `recording_resume() -> ()`, `recording_status() -> RecordingStatus`.
- Produces (app): `MeetingsState` (managed) holding the active recording; events `clueless://meeting-changed` `{ meetingId }` (after each stored segment and every status change) and `clueless://recording-status` (`RecordingStatus`); `meetings::setup(app)` registers the recording shortcut from `MeetingPrefs.shortcut` (pattern of `quick_add::register`; pressed → start if idle, stop if recording), removes the legacy folder (Task 4), and runs the startup sweep (Task 8). `meeting_prefs_set` re-registers a changed shortcut like `quick_add_shortcut_set`.
- Tray: `tray::set_recording_indicator<R>(app, recording: bool)` swaps the icon (template icon with a dot, new asset under `icons/tray-recording.png`) and tooltip (`TrayLabels.recording` "Spelar in…"/"Recording…"); menu start/pause/resume/stop call the recorder directly and show the main window on `/meeting?id=`.
- Live segments: the `transcript-update` listener maps `source` → `Channel`, `audio_start_time`/`audio_end_time` (s) → ms, and calls `Store::segment_append` (`Pass::Live`); partial results are not stored.
- Temp audio: unless `never_keep_audio`, the pipeline's `audio_sink` writes to `ChannelWriter`s in `meeting_dir`.

- [ ] **Step 1: Tests** (`recorder.rs`, with the capture layer behind a `trait Capture { fn start(..); fn stop(..) }` and a fake in tests):
  - `start_creates_a_recording_meeting` → `Meeting.status == Recording`, `language == "sv"` when `None` given.
  - `second_start_is_rejected` → `code == "already_recording"`, `meetings_list().len() == 1` (Review Focus 3).
  - `start_with_missing_model_fails_before_capture` → `code == "model_missing"`, fake capture never started, no meeting row (Review Focus 5).
  - `stop_ends_meeting_and_enqueues` → `ended_at.is_some()`, status `Waiting`, queue received `Job::Full(id)`.
  - `never_keep_audio_writes_nothing` → `meeting_dir` absent after stop; job is `Job::AnalysisOnly(id)`.
  - `live_update_is_stored_with_channel` (call the listener fn with a `TranscriptUpdate { source: "system", is_partial: false, .. }` → one `System` segment; partial → none).
- [ ] **Step 2:** FAIL. **Step 3:** Implement; delete the replaced code. **Step 4:** `cargo test -p clueless --lib` PASS; `cargo clippy -p clueless --all-targets` adds no warnings.
- [ ] **Step 5:** Manual in `tauri:dev`: ⌥⌘R starts, tray icon/tooltip change, ⌥⌘R stops; nothing appears in `~/Movies`.
- [ ] **Step 6:** Commit `Record meetings into the database with a shortcut and the tray`.

### Task 8: Processing queue and fine pass

**Files:**
- Create: `src/meetings/{queue.rs,fine_pass.rs}`; Modify: `src/meetings/{mod.rs,recorder.rs}`, `notifications/` (one helper)

**Interfaces:**
- Produces:
```rust
pub enum Job { Full(String), AnalysisOnly(String) }
pub struct ProcessingQueue { /* mpsc sender + watch::Sender<bool> recording */ }
impl ProcessingQueue { pub fn spawn<R: Runtime>(app: AppHandle<R>) -> Self;
    pub fn enqueue(&self, job: Job);                   // FIFO = oldest first
    pub fn set_recording(&self, active: bool); }
pub struct Gate(watch::Receiver<bool>);
impl Gate { pub async fn wait_idle(&mut self); }      // returns at once when not recording
pub struct Piece { pub start_ms: i64, pub end_ms: i64, pub samples: Vec<f32> }
pub fn split_speech(samples: &[f32], max_ms: i64) -> Vec<Piece>     // VAD regions, merged up to 30 000 ms
pub async fn run<R>(app: &AppHandle<R>, meeting: &Meeting, dir: &Path, gate: &mut Gate)
    -> Result<Vec<FineSegment>, String>               // Whisper with language forced to meeting.language
async fn after_transcript<R: Runtime>(app: &AppHandle<R>, meeting_id: &str)   // in queue.rs; no-op until Task 19 calls analysis::analyze
```
- Job flow: `Full` → status `Processing` → for each channel, for each `Piece`: `gate.wait_idle().await`, transcribe → `transcript_replace` → **delete temp audio** → `after_transcript` → status `Ready` → notification "“{title}” är klart" / "“{title}” is ready". On error/cancel: delete temp audio, `meeting_set_state(id, Processing, Some(Rough))`, then `after_transcript`, then `Ready`. `AnalysisOnly` skips the fine pass. A job whose meeting no longer exists is skipped and its dir deleted. A meeting with no segments after the pass is `Ready` without analysis.
- Startup sweep (`meetings::setup`): for each `meetings_unfinished()`: delete its temp dir, set transcript `Rough` if it was not `Fine`, enqueue `AnalysisOnly`; delete any `leftovers()` dir whose meeting is gone.

- [ ] **Step 1: Tests** (fake transcriber behind `trait FineTranscriber { async fn transcribe(&self, piece: &Piece, language: &str) -> Result<String, String> }`):
  - `gate_waits_while_recording` (tokio paused time: `set_recording(true)`, spawn `wait_idle`, advance 1 s → still pending; `set_recording(false)` → resolves).
  - `pieces_are_at_most_30_s` and `silence_gives_no_pieces`.
  - `full_job_replaces_transcript_and_deletes_audio` → transcript `Fine`, dir gone, status `Ready`.
  - `failed_fine_pass_marks_rough_and_deletes_audio`.
  - `jobs_run_oldest_first` (enqueue A, B → transcriber saw A's pieces first).
  - `deleted_meeting_job_is_skipped` (Review Focus 4).
  - `startup_sweep_cleans_leftovers_and_marks_rough` (Review Focus 1: a `Recording` meeting with a temp dir → dir gone, transcript `Rough`, `AnalysisOnly` enqueued).
  - `empty_meeting_ends_ready` (Review Focus 2).
- [ ] **Step 2:** FAIL. **Step 3:** Implement; `recorder::start` calls `set_recording(true)`, stop calls `set_recording(false)` after `enqueue`. **Step 4:** PASS.
- [ ] **Step 5:** Commit `Fine pass after each meeting, paused while recording`.

### Task 9: Meetings list and recording view

**Files:**
- Create: `frontend/src/features/meetings/{MeetingsPage.tsx,RecordingView.tsx,MeetingRoute.tsx,useRecording.ts,format.ts}`, `src/app/meeting/page.tsx`
- Modify: `src/app/meetings/page.tsx`, `src/components/shell/AppShell.tsx` (NAV `match: ['/meeting']`; listen to `clueless://meeting-changed` → `notifyDataChanged()`; on `clueless://recording-status` with a new `meetingId` → `router.push('/meeting?id=…')`), `src/lib/desktop.ts` (event names), `src/i18n/locales/{en,sv}.json` (group `meetings`), `tests/e2e/meetings.spec.ts`, `tests/screens/screens.spec.ts`

**Interfaces:**
- Consumes: `clueless.meetings.list/get/update/search`, `recording_*` commands.
- Produces: `useRecording(): { status: RecordingStatus; start(language?: string): Promise<Meeting | undefined>; stop(); pause(); resume() }`; `meetingTitle(m: { title: string | null; startedAt: string }, locale): string` (untitled → formatted date and time, e.g. "Möte tis 23 okt 10:00"); `durationLabel(startedAt, endedAt)`.
- MeetingsPage: header with "Spela in" (shows ⌥⌘R) and search field (FTS via `meetings.search`), rows with title, date, length, status chip (`recording` / `waiting` / `processing` / `ready`; ready+rough → "grovt transkript"), pending count (0 for now).
- RecordingView (shown by `MeetingRoute` when `status === 'recording'`): works at 360 px; elapsed time, pause/resume, stop, language select (changes `meeting.language`), notes textarea saved 600 ms after typing stops via `meetings.update({ notesMd })`, collapsible last three live lines. Errors from `recording_start`: `model_missing` → message + link to `/settings#models`.

- [ ] **Step 1: e2e tests** (mock): `starts a recording and writes notes` (Meetings → "Spela in" → recording view → type notes → reload → notes kept → Stop → meeting page), `lists meetings and searches the transcript` ("offerten" → one row), `shows the model-missing error` (set `window.__cluelessMockMissingModel = true`, start → the error and a Settings link). Mock `recording_start` creates a `Recording` meeting; `recording_stop` makes it `Ready`/`Fine` with three canned segments.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** `pnpm --dir frontend test:e2e`, `build`, `lint`, `check:style`, `check:i18n` PASS; screens `12-meetings`, `13-recording` at 1440×900 and a 400×800 crop of the recording view.
- [ ] **Step 5:** Commit `Meetings list and recording view`.

### Task 10: Meeting page (transcript and notes)

**Files:**
- Create: `frontend/src/features/meetings/{MeetingPage.tsx,Transcript.tsx,NotesEditor.tsx}`; Modify: `MeetingRoute.tsx`, i18n, `tests/e2e/meetings.spec.ts`, screens

**Interfaces:**
- Produces: `Transcript({ segments, speakers, people, highlight?: { startMs } })` — rows "mm:ss Name text", a filter field, `scrollTo(startMs)` via `ref`; speaker name = person name, mic = Me's name, unnamed system = "Talare n", live system = "—". `NotesEditor({ meeting })` (same debounce as the recording view, shared).
- MeetingPage layout = mockup option A: header (editable title, date · length · model), left column (summary/decisions/questions placeholders hidden while empty; "Mina anteckningar"), right column transcript. `status` waiting/processing shows a progress line instead of the left column's analysis. Rename inline; delete with confirm modal → back to `/meetings`. Rough → a muted note "Grovt transkript — den noggranna körningen misslyckades".

- [ ] **Step 1: e2e:** `renames and deletes a meeting`, `filters the transcript`, `rough meeting shows the note`.
- [ ] **Step 2–4:** FAIL → implement → PASS (+ screen `14-meeting`).
- [ ] **Step 5:** Commit `Meeting page with transcript and notes`.

### Task 11: Settings rebuilt in the Clueless UI

**Files:**
- Create: `frontend/src/features/settings/{SettingsPage.tsx,RecordingSettings.tsx,ModelSettings.tsx,SummarySettings.tsx}`; Rewrite `src/app/settings/page.tsx`; Delete the legacy settings components (`RecordingSettings, TranscriptSettings, PreferenceSettings, SummaryModelSettings, SummaryLanguageSettings, BetaSettings, BuiltInModelManager, ParakeetModelManager, WhisperModelManager`, `onboarding/**`, remaining `contexts/*`, `hooks/*`, `lib/{whisper,parakeet,builtin-ai,summary-language*,transcription-model-readiness,onboarding-summary-model}.ts`, `types/*`, `constants/*`, `config/api.ts`), `AreaRouter` `LEGACY_PATHS`; style baseline `--update`.
- Modify: `src/lib/desktop.ts` (`summaryModel.get/set`, `ollama.isLocal`)

**Interfaces:**
- Consumes: `meetingPrefs`, `meetingModels` (Task 6), `quickAdd` (existing), `api_get_model_config`/`api_save_model_config`, `builtin_ai_list_models`/`builtin_ai_download_model`, `get_ollama_models`, `ollama_is_local_endpoint`.
- Sections in order: Language (existing), Quick add (existing), Recording (shortcut recorder like QuickAddSettings, default meeting language, "Spara aldrig ljud"), Models (`id="models"`: Swedish live/fine and other live/fine selects, each with size, license, download button + progress, Pianissimo attribution), Summary model (provider built-in/Ollama, model select with download, Ollama endpoint; **warning when `ollama_is_local_endpoint` is false**: "Mötestext skickas till {host}").

- [ ] **Step 1: e2e:** `changes the recording shortcut`, `downloads a model` (mock progress then "Hämtad"), `warns about a non-local Ollama endpoint`.
- [ ] **Step 2–4:** FAIL → implement → PASS; `grep -rn "components/\(Sidebar\|onboarding\)\|contexts/" frontend/src` empty; `check:style` baseline only shrank.
- [ ] **Step 5:** Commit `Settings for recording, models and summaries; remove the legacy settings`.

# Part B — speakers

### Task 12: On-device diarization

**Files:**
- Create: `frontend/src-tauri/src/meetings/diarize/{mod.rs,segmentation.rs,embedding.rs,cluster.rs}`; Modify: `meetings/models.rs` (diarization `ModelStatus` entries), NETWORK.md

**Interfaces:**
- Produces:
```rust
pub struct Turn { pub start_ms: i64, pub end_ms: i64, pub speaker: u32 }   // speaker 1..n by first appearance
pub trait Diarizer: Send + Sync { fn diarize(&self, samples: &[f32]) -> Result<Vec<Turn>, String>; }
pub struct OnnxDiarizer;  impl OnnxDiarizer { pub fn load(models_dir: &Path) -> Result<Self, String>; }
pub fn cluster(embeddings: &[Vec<f32>], threshold: f32) -> Vec<u32>      // agglomerative, cosine, average linkage
pub fn merge_turns(raw: Vec<Turn>, min_gap_ms: i64) -> Vec<Turn>          // joins same-speaker turns < 500 ms apart
```
- Models (step 1 decides, criteria: on Hugging Face without a gate, license permissive or CC BY, ONNX, runs in `ort` 2.0.0-rc.10): segmentation `pyannote segmentation-3.0` ONNX (e.g. `onnx-community/pyannote-segmentation-3.0`, MIT); embedding a WeSpeaker ResNet34 or 3D-Speaker CAM++ ONNX. If the embedding model needs Kaldi fbank input, compute 80-bin fbank in `embedding.rs` (25 ms window, 10 ms hop, povey window, dither 0) — no new dependency unless a pure-Rust fbank crate is already in the lockfile.
- Pipeline: 10 s windows, 5 s hop → powerset decode → local speaker masks → one embedding per (window, local speaker) with ≥ 1 s of speech → `cluster` (threshold 0.6, tuned in the manual check) → turns → `merge_turns`.

- [ ] **Step 1:** Pick and pin the two models (revision, size, SHA-256 from the HF tree API), add `ModelSpec`s and NETWORK.md rows.
- [ ] **Step 2: Tests:** `cluster_separates_two_groups` (6 vectors around two orthogonal directions → two labels, stable order), `cluster_single_speaker` (all near one direction → all `1`), `merge_turns_joins_short_gaps`, `speakers_numbered_by_first_appearance`, `fbank_shape` (1 s → 98 × 80 frames) if fbank is implemented.
- [ ] **Step 3:** FAIL → implement → PASS. `diarize_smoke` `#[ignore]` test runs the real models on a WAV path from `CLUELESS_DIARIZE_WAV` and prints the turns (local only).
- [ ] **Step 4:** Commit `On-device speaker diarization with pinned ONNX models`.

### Task 13: Speakers in the fine pass, and mic echo

**Files:**
- Modify: `src/meetings/fine_pass.rs`; Create: `crates/clueless-core/src/extract/{mod.rs,normalize.rs}` (only `normalize` here; Task 15 adds the rest); Test: `crates/clueless-core/tests/extract.rs`

**Interfaces:**
- Produces (core): `pub fn normalize(text: &str) -> String` (Unicode lowercase, every non-alphanumeric char → space, collapse whitespace, trim — keeps å/ä/ö); `pub fn drop_echo(segments: Vec<FineSegment>) -> Vec<FineSegment>` (removes a mic segment when a system segment overlaps it in time by ≥ 50 % and the normalized mic text is contained in, or shares ≥ 80 % of its words with, that system text).
- Fine pass: the system channel is diarized first; pieces are cut at turn boundaries (each ≤ 30 s) and carry `speaker: Some(turn.speaker)`; mic pieces carry `None`; result goes through `drop_echo` before `transcript_replace`. Diarization failure → system pieces without speakers (one `Talare 1`), not a failed pass.

- [ ] **Step 1: Tests:** `normalize_keeps_swedish_letters` (`"Öppna Frågor, nu!"` → `"öppna frågor nu"`), `drop_echo_removes_duplicated_mic_line`, `drop_echo_keeps_real_mic_speech`, and in the app: `system_pieces_follow_turns` (fake diarizer with turns 0–4 s spk1, 4–9 s spk2 → two pieces with speakers 1, 2).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `Label system speakers in the fine pass and drop mic echo`.

### Task 14: "Who's who?"

**Files:**
- Modify: `crates/clueless-core/src/{repo/meetings.rs,store.rs,model.rs}`, `tests/meetings.rs`, `tests/activity.rs`, commands/client/mock (as Task 3)
- Create: `frontend/src/features/meetings/WhoIsWho.tsx`; Modify: `MeetingPage.tsx`, i18n, e2e

**Interfaces:**
- Produces (Store + command): `speaker_assign(id: String, person_id: Option<String>) -> MeetingSpeaker` (Task 16 extends it to fill pending suggestions); `meeting_get` fills `MeetingSpeaker.lines` with up to 3 of the speaker's longest fine segments of ≥ 4 words; `Meeting` gains `speakers_done: bool` and `UpdateMeetingInput.speakers_done: Option<bool>` (set by "Hoppa över" and when every system speaker has a person).
- WhoIsWho: shown on top of the meeting page while `!speakersDone` and there is ≥ 1 unnamed system speaker; one row per speaker: chip "Talare n", the lines in italics, a person picker (people list + "Ny person…" creating via `people.create`); "Hoppa över".

- [ ] **Step 1: Tests:** core `assign_sets_person_and_lines_are_longest` and `assigning_last_speaker_marks_done`; e2e `names a speaker and the transcript shows the name`, `skip hides the box`.
- [ ] **Step 2–4:** FAIL → implement → PASS (+ screen `15-who-is-who`).
- [ ] **Step 5:** Commit `Name meeting speakers from their lines`.

# Part C — extraction and inbox

### Task 15: Pure extraction rules in clueless-core

**Files:**
- Create: `crates/clueless-core/src/extract/{quote.rs,dates.rs,owner.rs,merge.rs,chunk.rs,raw.rs}`; Test: `tests/extract.rs`

**Interfaces:**
- Produces:
```rust
// raw.rs — what the model returns per chunk (serde, deny_unknown_fields)
pub struct RawItem { pub text: String, pub quote: String }
pub struct RawTask { pub title: String, pub description: String, pub owner: String /* "" | "speaker" | a name */,
                     pub due: String /* "" or as said */, pub board: String /* "" or a board name */, pub quote: String }
pub struct ChunkExtraction { pub summary: String, pub decisions: Vec<RawItem>, pub questions: Vec<RawItem>, pub tasks: Vec<RawTask> }
// mod.rs
pub struct ExtractContext { pub segments: Vec<Segment>, pub speakers: Vec<MeetingSpeaker>, pub notes_md: String,
    pub people: Vec<Person>, pub boards: Vec<Board>, pub meeting_date: chrono::NaiveDate, pub me_person_id: String }
pub fn postprocess(chunks: &[ChunkExtraction], ctx: &ExtractContext) -> (Vec<NewItem>, Vec<NewSuggestion>, Dropped)
pub struct Dropped { pub quote_not_found: usize, pub duplicates: usize }
// quote.rs
pub fn locate(quote: &str, ctx: &ExtractContext) -> Option<Quote>   // transcript first, then notes lines; ≥ 3 words
// dates.rs
pub fn resolve_due(said: &str, meeting_date: NaiveDate, language: &str) -> Option<String>   // "YYYY-MM-DD"
// owner.rs
pub enum Owner { Person(String), Speaker(String) /*meeting_speakers.id*/, Unknown }
pub fn resolve_owner(owner: &str, quote: &Quote, ctx: &ExtractContext) -> Owner
// merge.rs
pub fn dedupe_items(items: Vec<NewItem>) -> Vec<NewItem>; pub fn dedupe_tasks(tasks: Vec<NewSuggestion>) -> Vec<NewSuggestion>
// chunk.rs
pub fn chunks(ctx: &ExtractContext, max_chars: usize /*12_000*/, overlap: usize /*3 segments*/) -> Vec<String>  // "[mm:ss] Name: text" lines; notes appended to the last chunk under "Anteckningar:"
```
- This task also adds to `model.rs` the structs `QuoteSource`, `Quote`, `ItemKind`, `NewItem`, `NewSuggestion` and `Analysis` exactly as listed in Task 16's Interfaces (data only; Task 16 adds the tables and repo).
- Rules: quote match on `normalize`d text across adjacent segments (concatenate in time order, map char offsets to segments → first segment's id/speaker/start, last segment's end); notes matched per line. `resolve_due`: ISO dates; "4 nov", "4 november", "4/11"; weekdays → next occurrence after the meeting date (same weekday → +7); "idag", "imorgon"/"i morgon", "i övermorgon" (and en equivalents when `language != "sv"`); anything else (e.g. "nästa vecka", "snart") → `None`. `resolve_owner`: `"speaker"` → the quote's speaker (mic → `Person(me)`, named system speaker → `Person`, unnamed → `Speaker(id)`), notes quote → `Unknown`; a name → unique case-insensitive match on display name, first name or alias, else `Unknown`. Board: case-insensitive exact name among non-archived boards, else none. Dedupe: same normalized title or one normalized quote containing the other → keep the earliest, filling empty fields from the later one.

- [ ] **Step 1: Tests** (table-driven where possible):
  - `invented_quote_is_dropped` (quote not in transcript or notes → not in output, `Dropped.quote_not_found == 1`) — the anti-goal.
  - `quote_spanning_two_segments_is_found`, `quote_with_different_punctuation_and_case_is_found`, `two_word_quote_is_rejected`, `notes_quote_records_line`.
  - `due_weekday_resolves_to_next_occurrence` (meeting Tue 2026-10-20, "fredag" → 2026-10-23; "tisdag" → 2026-10-27), `due_explicit_date` ("4 nov" → 2026-11-04), `vague_due_is_empty` ("nästa vecka" → `None`).
  - `self_commitment_goes_to_speaker` (mic → Me; unnamed system → `Speaker`), `named_owner_matches_alias`, `ambiguous_first_name_is_unknown`.
  - `unknown_board_is_empty`, `duplicate_tasks_merge`.
  - `chunks_overlap_and_fit` (every chunk ≤ 12 000 chars; consecutive chunks share 3 lines).
- [ ] **Step 2–4:** FAIL → implement → PASS; clippy `-D warnings`.
- [ ] **Step 5:** Commit `Extraction rules: verbatim quotes, dates, owners, merge`.

### Task 16: Decisions, questions and suggestions in clueless-core

**Files:**
- Create: `crates/clueless-core/migrations/20261023000200_suggestions.sql`, `src/repo/suggestions.rs`, `tests/suggestions.rs`; Modify: `model.rs`, `store.rs`, `repo/meetings.rs`, `tests/activity.rs`

**Interfaces:**
- Produces (model.rs; the first six structs already exist from Task 15):
```rust
pub enum QuoteSource { Transcript, Notes }
pub struct Quote { text: String, source: QuoteSource, segment_id: Option<String>, speaker_id: Option<String>,
                   start_ms: Option<i64>, end_ms: Option<i64>, note_line: Option<i64> }
pub enum ItemKind { Decision, Question }
pub struct MeetingItem { id, meeting_id, kind: ItemKind, text: String, quote: Quote, position: i64 }
pub enum SuggestionStatus { Pending, Accepted, Dismissed }
pub struct Suggestion { id, meeting_id, title, description_md: Option<String>, assignee_person_id: Option<String>,
    assignee_speaker_id: Option<String>, due_at: Option<String>, board_id: Option<String>, quote: Quote,
    status: SuggestionStatus, task_id: Option<String>, created_at, updated_at }
pub struct NewItem { kind: ItemKind, text: String, quote: Quote }
pub struct NewSuggestion { title, description_md: Option<String>, assignee_person_id: Option<String>,
    assignee_speaker_id: Option<String>, due_at: Option<String>, board_id: Option<String>, quote: Quote }
pub struct Analysis { summary: String, items: Vec<NewItem>, suggestions: Vec<NewSuggestion> }
pub struct UpdateSuggestionInput { title: Option<String>, description_md: Option<Option<String>>,
    assignee_person_id: Option<Option<String>>, due_at: Option<Option<String>>, board_id: Option<Option<String>> }
// MeetingDetail gains: items: Vec<MeetingItem>, pending_suggestions: i64; MeetingSummary.pending_suggestions is real
```
- Produces (Store; quote columns flattened as `quote_text, quote_source, quote_segment_id, quote_speaker_id, quote_start_ms, quote_end_ms, quote_note_line`):
```rust
meeting_apply_analysis(meeting_id: String, analysis: Analysis) -> Result<()>   // replaces summary, items, pending; clears analysis_error
meeting_analysis_failed(meeting_id: String, message: String) -> Result<()>
suggestions_list(meeting_id: Option<String>) -> Result<Vec<Suggestion>>        // pending; newest meeting first, then quote time
suggestion_update(id: String, input: UpdateSuggestionInput) -> Result<Suggestion>
suggestion_accept(id: String) -> Result<TaskDetail>   // tasks::create on board's first column, source {meetingId, quote, startMs, endMs}; error "board_required"
suggestion_dismiss(id: String) -> Result<()>
suggestions_accept_all(meeting_id: String) -> Result<Vec<TaskDetail>>          // pending with a board; others stay
inbox_count() -> Result<i64>
// speaker_assign additionally sets assignee_person_id on pending suggestions whose assignee_speaker_id = id and assignee_person_id IS NULL
```

- [ ] **Step 1: Tests** (`tests/suggestions.rs`):
  - `apply_replaces_pending_but_keeps_handled` — apply A(s1,s2) → accept s1, dismiss s2 → apply B(s1', s3) where s1' has a quote containing s1's → pending = [s3] only; accepted/dismissed rows still there.
  - `accept_creates_task_with_source` → task on the board's first column, `source_quote`, `source_start_ms`, `source_meeting_id`; suggestion `Accepted`, `task_id` set.
  - `accept_without_board_fails` (`code == "board_required"`), `accept_all_skips_boardless`.
  - `naming_speaker_fills_pending_assignee_only` (pending gets the person; accepted task untouched).
  - `delete_meeting_keeps_accepted_tasks` (task remains, `source_meeting_id == None`).
  - `inbox_count_counts_pending`.
  - `activity.rs` steps for every new mutation.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `Meeting decisions, questions and suggestions with accept and dismiss`.

### Task 17: Suggestion commands, client, mock and seed

**Files:** as Task 3.

**Interfaces:**
- Produces commands: `suggestions_list(meetingId?)`, `suggestion_update(id, input)`, `suggestion_accept(id)`, `suggestion_dismiss(id)`, `suggestions_accept_all(meetingId)`, `inbox_count()`; `meeting_get` now includes items. Client: `clueless.suggestions = { list, update, accept, dismiss, acceptAll, count }`.
- Seed: the first meeting gets a summary, 2 decisions, 1 open question and 5 suggestions as in the inbox mockup (one without assignee, one without due, all with boards from the seed); the mock `recording_stop` adds two canned suggestions.

- [ ] Steps: drift test FAIL → add → `cargo test -p clueless --lib`, `pnpm build`, mock self-test PASS → commit `Suggestion commands in the client and the browser mock`.

### Task 18: Structured LLM output

**Files:**
- Modify: `llama-helper/src/main.rs` (`Request::Generate { .., grammar: Option<String> }` → `LlamaSampler::grammar(&model, &grammar, "root")` chained before the dist sampler; invalid grammar → `Response::Error`), `src/summary/summary_engine/client.rs:133` (`generate_with_builtin(.., grammar: Option<&str>)`; existing callers pass `None`), `src/summary/llm_client.rs:44,187` (`ChatRequest.response_format: Option<serde_json::Value>`, `generate_summary(.., response_format: Option<Value>)`)
- Create: `src/meetings/analysis/{mod.rs,llm.rs,prompts.rs}`, `extract.gbnf`, `extract.schema.json`, `summary.gbnf`, `summary.schema.json`

**Interfaces:**
- Produces:
```rust
pub enum Shape { Chunk, Summary }
#[async_trait] pub trait Llm: Send + Sync {
    async fn complete_json(&self, system: &str, user: &str, shape: Shape) -> Result<String, String>; }
pub struct ConfiguredLlm;  impl ConfiguredLlm { pub fn from_settings<R: Runtime>(app: &AppHandle<R>) -> Result<Self, String>; }
// built-in → grammar = include_str!("extract.gbnf"|"summary.gbnf"); Ollama → response_format
//   {"type":"json_schema","json_schema":{"name":"extraction","schema": <schema json>}}
```
- Grammars and schemas describe exactly `ChunkExtraction` and `{ "summary": string }`; temperature 0.1.

- [ ] **Step 1: Tests:** `schemas_match_raw_structs` (a JSON sample generated from each schema's required keys deserializes into `ChunkExtraction` and back with no extra keys; `serde_json::from_str::<ChunkExtraction>` on `{"summary":"","decisions":[],"questions":[],"tasks":[],"x":1}` fails), llama-helper `grammar_field_is_optional` (old request JSON without `grammar` still parses), `llm_client` `response_format_is_serialized_only_when_set`.
- [ ] **Step 2–4:** FAIL → implement → PASS. Rebuild the sidecar (`cargo build -p llama-helper --release --features metal`, copy per CLAUDE.md) and generate once with the grammar by hand to see valid JSON.
- [ ] **Step 5:** Commit `Schema-constrained JSON from llama-helper and Ollama`.

### Task 19: Run extraction after the fine pass, and "Run analysis again"

**Files:**
- Modify: `src/meetings/analysis/mod.rs`, `src/meetings/queue.rs` (analysis hook), `src/meetings/commands.rs` (+ client/mock), `src/tray.rs` (inbox count)

**Interfaces:**
- Produces:
```rust
pub async fn run_extraction(llm: &dyn Llm, ctx: &ExtractContext, language: &str)
    -> Result<(Analysis, Dropped, usize /*chunks that failed to parse*/), String>
// per chunk: prompts::extract(language, people names, board names) + chunk text → parse ChunkExtraction (bad JSON → skip, count)
// → extract::postprocess → prompts::summarize(chunk summaries) → Analysis
pub async fn analyze<R: Runtime>(app: &AppHandle<R>, meeting_id: &str) -> Result<(), String>
// builds ExtractContext from meeting_get + people_list + boards_list(false) + person_get_me; meeting_apply_analysis;
// on error meeting_analysis_failed; zero segments and empty notes → no LLM call
```
- Command `meeting_reanalyze(id) -> ()` enqueues `Job::AnalysisOnly(id)` (status `Waiting`); errors `not_found`, `busy` if the meeting is recording.
- Prompts (English instructions, answer in the meeting's language): copy quotes character for character from the transcript or notes; only what was said or written; leave owner/due/board empty unless explicit; "speaker" when the speaker commits; tasks for everyone; nothing for vague talk ("vi borde kanske…" without a commitment). The Swedish path never translates.
- Tray: `TrayLabels.inbox` "Inkorg ({n})"; refreshed on `meeting-changed`; opens `/inbox`.

- [ ] **Step 1: Tests** (app, `FakeLlm` returning canned strings in order): `pipeline_drops_invented_and_keeps_quoted`, `bad_json_chunk_is_skipped_and_counted`, `empty_meeting_makes_no_llm_call` (Review Focus 2), `reanalyze_rejects_recording_meeting`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `Extract decisions, questions and tasks after each meeting`.

### Task 20: Evaluation harness

**Files:**
- Create: `crates/clueless-core/src/extract/eval.rs`, `tests/eval.rs`, `tests/fixtures/meetings/{01..08}-*.meeting.json` and `tests/fixtures/meetings/outputs/{01,02}.outputs.json`, `frontend/src-tauri/examples/eval_extraction.rs`

**Interfaces:**
- Produces:
```rust
pub struct EvalMeeting { name: String, meeting_date: NaiveDate, language: String, people: Vec<EvalPerson>,
    boards: Vec<String>, speakers: Vec<EvalSpeaker>, segments: Vec<EvalSegment>, notes_md: String, expected: Expected }
pub struct Expected { decisions: Vec<ExpectedItem>, questions: Vec<ExpectedItem>, tasks: Vec<ExpectedTask> }
pub struct ExpectedTask { quote: String, owner: Option<String> /*display name*/, due: Option<String>, board: Option<String> }
impl EvalMeeting { pub fn context(&self) -> ExtractContext; }
pub struct Scores { pub precision: f64, pub recall: f64, pub predicted: usize, pub expected: usize }
pub struct Report { pub tasks: Scores, pub decisions: Scores, pub questions: Scores,
                    pub owner_accuracy: f64, pub due_accuracy: f64, pub dropped: Dropped }
pub fn score(meeting: &EvalMeeting, items: &[NewItem], suggestions: &[NewSuggestion], dropped: Dropped) -> Report
// match = normalized quotes where one contains the other; each expected matches at most one prediction
```
- Fixtures (Swedish, written by the implementer, 15–40 turns each): 01 product meeting with Me and two others committing; 02 vague brainstorm that must yield no tasks; 03 relative dates (weekday, "imorgon", explicit date, "nästa vecka"); 04 names in and not in the registry, plus an alias; 05 decisions reversed later in the meeting; 06 notes-only task; 07 an English meeting; 08 long meeting (≥ 3 chunks).
- Example: `cargo run -p clueless --release --features metal --example eval_extraction -- --provider builtin|ollama --model <name> [--endpoint URL] [--fixtures DIR]` prints one table row per fixture and totals, exits non-zero when tasks or decisions precision < 0.9.

- [ ] **Step 1: Tests** (`tests/eval.rs`, no model): `score_counts_exact_matches` (hand-built predictions → precision 2/3, recall 2/2), `canned_outputs_meet_gate` (fixture 01/02 + canned `ChunkExtraction`s, including one invented task → `postprocess` drops it → tasks precision == 1.0, `dropped.quote_not_found == 1`), `every_fixture_parses_and_quotes_exist` (every expected quote is found by `quote::locate` — catches broken fixtures).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `Extraction evaluation harness with synthetic Swedish meetings`.

### Task 21: Inbox

**Files:**
- Rewrite: `frontend/src/features/inbox/InboxPage.tsx`; Create: `SuggestionRow.tsx`, `useInboxKeys.ts`; Modify: i18n, `tests/e2e/inbox.spec.ts`, screens

**Interfaces:**
- Consumes: `clueless.suggestions.*`, `meetings.list`, `boards.list`, `people.list`; `Avatar`, `DueChip` (`tasks/TaskCard.tsx`), `Picker` (`boards/ListCells.tsx`) for board/assignee/due editing; board color via `data-color` + `bg-board`.
- Layout = mockup option A: groups per meeting (newest first, header with title, date, length, count, "Godkänn alla"); `/inbox?meeting=<id>` shows one group. Row: checkbox, title, assignee chip, due chip, board chip in its color; empty fields as dashed chips; quote with "mm:ss ↗" linking `/meeting?id=…&t=<startMs>` (notes quotes: "från dina anteckningar").
- Keys (`useWindowKeydown`, ignored while typing or with a dialog open): `↑/↓` move focus, `Enter` accept, `B` board picker, `E` inline edit (title, description; Enter saves, Esc cancels), `Backspace` dismiss, `x` toggle mark; with marks, `Enter`/`Backspace` act on all marked.
- Empty state: "Inga förslag att gå igenom".

- [ ] **Step 1: e2e:** `accepts with Enter onto the suggested board` (task appears on that board with the quote in the drawer), `changes board with B then accepts`, `dismisses with Backspace and it stays gone after re-analysis` (mock `meeting_reanalyze` re-applies the canned analysis), `accept all skips suggestions without a board`, `edits the title with E`.
- [ ] **Step 2–4:** FAIL → implement → PASS (+ screen `16-inbox`).
- [ ] **Step 5:** Commit `Inbox: triage meeting suggestions from the keyboard`.

### Task 22: Analysis on the meeting page, and the drawer's source link

**Files:**
- Modify: `features/meetings/MeetingPage.tsx`, `MeetingsPage.tsx` (pending count), `features/tasks/TaskPanel.tsx:256,568`, i18n, e2e, screens

**Interfaces:**
- Meeting page left column: "Sammanfattning", "Beslut" and "Öppna frågor" lists with `mm:ss` buttons that scroll and highlight the transcript line; "{n} förslag väntar i inkorgen → Gå igenom" (`/inbox?meeting=`); "Kör analysen igen" (confirm text: "Ersätter sammanfattning, beslut och väntande förslag"); `analysisError` → message + the same button. `?t=<ms>` on load scrolls to that line.
- `Source({ quote, meetingId, startMs })`: with a meeting → "Från mötet {title}" linking `/meeting?id=…&t=…`; deleted meeting (`meetingId` null, quote kept) → current text without a link.

- [ ] **Step 1: e2e:** `timestamp highlights the transcript line`, `drawer source opens the meeting at the quote`, `re-run analysis replaces pending suggestions`.
- [ ] **Step 2–4:** FAIL → implement → PASS (+ screen `14-meeting` updated).
- [ ] **Step 5:** Commit `Summary, decisions and questions on the meeting page; link task sources`.

### Task 23: Choose the default summary model with the harness

**Files:**
- Modify: the built-in model catalog behind `builtin_ai_list_models` (`src/summary/summary_engine/`), `meetings/prefs.rs` / summary defaults, NETWORK.md, `docs/superpowers/specs/…-design.md` §7 (record the result)

**Interfaces:**
- Candidates (permissive, Q4_K_M GGUF, from the publisher's own HF repo, pinned + SHA-256): Qwen3-8B, Qwen3-14B, Mistral-Nemo-Instruct-2407 (12B); keep the current small default as the "small Mac" option.

- [ ] **Step 1:** Add the catalog entries; `cargo test -p clueless --lib` green.
- [ ] **Step 2:** Run `eval_extraction` for each candidate (and for the current defaults) on the maintainer's machine; paste the totals table into the spec §7 with date and versions. The harness works on text, so it cannot rank KB-Whisper styles: keep "standard" and note in the spec §6 that the style is revisited after the manual check (Task 24).
- [ ] **Step 3:** Make the best model with tasks and decisions precision ≥ 0.9 the default (ties → recall, then speed). If none reaches 0.9, change prompts (Task 19) and rerun; do not ship a default below the gate — report to the maintainer instead.
- [ ] **Step 4:** Commit `Default summary model chosen by the extraction harness`.

### Task 24: Docs, handover and the manual check

**Files:** `docs/SPEC.md` (§4 from the spec's decisions), `docs/ROADMAP.md` (tick phase 2 items), `docs/HANDOVER.md` (replace for phase 2), `docs/NETWORK.md` (final check)

- [ ] **Step 1:** Copy the product decisions into SPEC; tick ROADMAP; write HANDOVER (state, deviations, gotchas, green test counts).
- [ ] **Step 2:** Full verification: `cargo test -p clueless-core`, `cargo test -p clueless --lib`, `cargo clippy --workspace --all-targets`, `pnpm --dir frontend build`, `lint`, `check:style`, `check:i18n`, `test:e2e`, `test:screens`.
- [ ] **Step 3:** HANDOVER "Manual checks" for the maintainer's real ~1-hour Swedish meeting: (a) fine-pass + analysis time ≤ 30 min (else switch the default to KB-Whisper medium and re-measure); (b) Pianissimo vs Parakeet v3 on three clips, by eye; (c) diarization speaker count and the clustering threshold; (d) "Who's who?" ≤ 2 min; (e) suggestions: any invented one is a bug to report; (f) `ls "$(app cache dir)/recording-tmp"` empty and nothing in `~/Movies`.
- [ ] **Step 4:** Commit `Docs: phase 2 handover, SPEC and ROADMAP`.
