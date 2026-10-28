# Phase 2 — meetings: design

Status: draft for the maintainer's review (2026-10-23). Product decisions here are
copied into [SPEC.md](../../SPEC.md) when the plan lands; until then this document wins
over SPEC §4 where they differ.

Mockups chosen with the maintainer: [inbox (option A)](2026-10-23-phase-2-mockups/inbox.html),
[meeting page (option A)](2026-10-23-phase-2-mockups/meeting.html). They are wireframes
for layout and content, not visual design; build with the existing tokens and components.

Markers: **(user)** = decided by the maintainer in the 2026-10-23 conversation;
**(SPEC)** = already in SPEC; **(builder's call)** = decided by me while writing
this, open to change.

## 1. Intent

The maintainer has digital meetings (Teams/Zoom), almost all in Swedish, and loses track
of what was decided and who was to do what. Phase 2 makes Clueless record the meeting
on-device, transcribe it well in Swedish, and turn it into a summary, decisions, open
questions and suggested tasks that land in an inbox, ready to accept onto boards while
the meeting is still fresh. **(user)**

Success: right after a meeting, within about 30 minutes, the maintainer gets a
notification, spends at most a couple of minutes naming the speakers, then goes through
the suggestions and accepts them onto boards. Nothing that was decided is forgotten.

## 2. Goals, non-goals, anti-goals

Goals
- Record mic and system audio as separate channels; mic = "Me". **(SPEC)**
- Live transcription in Swedish during the meeting; a high-accuracy pass plus
  diarization of the system channel afterwards. **(SPEC)**
- Summary, decisions, open questions and **everyone's** tasks, each backed by a verbatim
  quote. **(SPEC, user)**
- An inbox per meeting and a global one, triaged by keyboard. **(SPEC)**
- The user's own meeting notes, written during the meeting, also feed extraction. **(user)**
- Start/stop recording from a global shortcut and from the menu bar. **(user, SPEC §3)**
- Transcripts searchable through FTS5. **(SPEC)**

Non-goals (phase 3 or never)
- Calendar integration and "Record this meeting?" prompts (phase 3).
- Transcript retention setting (phase 3).
- Windows support (phase 3 audit), though new code stays behind `#[cfg]`/traits.
- Remembering voices across meetings: no voiceprints are stored. **(SPEC)**
- Importing audio files and re-transcribing old meetings: dropped, because audio is
  never kept. **(builder's call)** Meetily's import and retranscribe UI are removed.
- Automatic meeting → board mapping without confirmation. **(SPEC)**

Anti-goals: these would be failures even if everything else works
- **Invented tasks or decisions.** A suggestion that nobody said, or wrote in the notes,
  is the worst failure, worse than a missed task. Precision beats recall
  everywhere. **(user)**
- Audio left on disk outside the temporary path, or after processing. **(SPEC, CLAUDE.md)**
- Any network traffic other than user-started model downloads from Hugging Face. **(SPEC)**
- Speaker naming that takes more than a couple of minutes per meeting. **(user)**

## 3. Constraints

- All CLAUDE.md rules apply. In particular: Rust owns persistence (no IndexedDB, no
  frontend-side saving of transcripts); typed commands in the four places; activity log
  for every mutation; UUID v4 ids and ISO ms+`Z` time; tokens and i18n in all new UI.
- Model downloads are revision-pinned, checked by size **and SHA-256**, listed in
  NETWORK.md with license, and attributed in the app's licenses page when the license
  requires it (CC BY 4.0).
- The maintainer's machine: Apple M4 Pro, 48 GB. The app is open source for others too,
  so models must be selectable, with sensible defaults for smaller Macs.
- Time budget: suggestions ready ≤ 30 min after stop for a 1-hour meeting on the
  maintainer's machine. **(user)**
- Meetings are ~99 % Swedish. Default language is Swedish. **(user)**

## 4. What exists (from a survey of the legacy Meetily code)

Reusable as is: cpal mic capture, the Core Audio process tap for system audio, device
fallback, VAD (`audio/vad.rs`), the Whisper and Parakeet engines behind
`TranscriptionProvider`, pinned HF model downloads with progress events, pause/resume,
stop-and-drain, the llama-helper sidecar and Ollama client, transcript chunking,
reasoning stripping, Swedish language detection, cancellation, `tasks.source_*` and
`TaskSource` in clueless-core, the tray menu states (with sv/en labels), the
global-shortcut pattern from `quick_add.rs`.

Must change
- `AudioPipeline::run` (`audio/pipeline.rs`) **mixes mic and system into one stream**
  before VAD. The two channels must stay separate through VAD, transcription and the
  temporary audio.
- No structured output: llama-helper has no grammar/JSON-schema option and Ollama is
  called without `format`. Extraction needs schema-constrained JSON.
- The transcript is saved by the frontend after `recording-stopped`
  (`useRecordingStop.ts` → `api_save_transcript`) and mirrored to IndexedDB. Move all of
  it into Rust; segments are written as they arrive.
- **Privacy bug:** every recording creates `~/Movies/clueless-recordings/<name>/` with
  `metadata.json` even with `auto_save = false`; with it on, audio stays there forever;
  deleting a meeting leaves the folder. All of this goes. The per-meeting summary
  language moves from `metadata.json` into the DB.
- Live language defaults to `"auto-translate"` (Swedish → English) if the frontend never
  syncs. Default becomes `sv`, stored in Rust.
- Legacy repos use `meeting-<uuid>` ids, chrono binds, no activity log, `LIKE` search.
- Tray icon/tooltip never change; there is no recording shortcut.
- Two near-duplicate start functions in `recording_commands.rs`; consolidate.
- `read_audio_file` / `save_transcript` accept arbitrary paths from the webview; remove
  or confine them.

Missing entirely: diarization, speaker → person mapping, temporary audio with guaranteed
deletion, suggestions/inbox, structured extraction, a meetings repo in clueless-core,
transcript FTS, the link from a task's source to its meeting, notes in the new UI.

## 5. The flow

1. **Start** from the global shortcut (default ⌥⌘R, changeable in Settings and stored in
   `ui.json` like quick add **(builder's call)**) or the tray. A meeting is created with a
   default title (date and time) that can be edited. The tray icon and tooltip show that
   it is recording, and the tray shows the inbox count. **(user, SPEC §3)**
2. **During** the meeting, the main window shows a recording view that works at
   narrow widths, so it can sit next to Teams/Zoom. It has a notes field that saves
   continuously to the DB, the elapsed time, pause and stop, and a collapsible
   live-transcript line. **(user; layout is the builder's call)**
3. **Live transcription** runs Pianissimo on both channels. Mic segments are "Me" and
   system segments are unlabelled. Segments are stored in the DB as they arrive, so a
   crash loses at most the in-flight chunk.
4. **Temporary audio:** both channels are written as 16 kHz mono files under one
   documented path (proposal: `<app cache dir>/recording-tmp/<meeting_id>/`) and
   nowhere else. With the "never keep audio" setting on, nothing is written and the
   meeting keeps the live transcript. **(SPEC; path is the builder's call)**
5. **On stop:** the high-accuracy pass runs KB-Whisper large on both channels, then
   diarizes the system channel into speakers. The fine transcript replaces the live one.
   **Then the audio is deleted.**
6. **Failure handling** (builder's call): if the fine pass fails or is cancelled, the
   audio is deleted, the live transcript is kept, and the meeting is marked "rough
   transcript". At app start, any leftover `recording-tmp` directory is deleted and its
   meeting is marked the same way. No retries that keep audio around.
   **Back-to-back meetings (user):** if a new recording starts while an earlier meeting
   is still in the fine pass or extraction, that work pauses until the new recording
   stops, so live transcription gets the machine to itself. Paused and waiting meetings
   are then processed oldest first. Their temporary audio stays until their own fine
   pass ends, and the meetings list shows them as "waiting".
7. **Extraction** (section 7) runs on the final transcript plus the notes.
8. A **notification** says the meeting is ready. The meeting page opens with
   "Who's who?" on top, and the inbox shows the suggestions.

## 6. Transcription models

Proposed by me and accepted in principle by the maintainer. The builder verifies both
before committing to them:

| Role | Model | Engine in the app | License |
|---|---|---|---|
| Live | Pianissimo: Klang AI's Swedish fine-tune of Parakeet TDT 0.6B v3, ONNX int8 repack `moonhouse/pianissimo-sv-onnx` (`encoder-model.int8.onnx`, `decoder_joint-model.int8.onnx`, `vocab.txt`; reported 6.1 % Swedish WER) | existing Parakeet engine; the file layout looks the same as `istupakov/parakeet-tdt-0.6b-v3-onnx` | CC BY 4.0 → attribution in the app |
| Fine pass | KB-Whisper large, `KBLab/kb-whisper-large`, GGML `ggml-model-q5_0.bin` (Swedish WER about half of whisper-large-v3) | existing whisper.cpp engine, language forced to `sv` | Apache-2.0 |

- The Pianissimo repack is by an individual with few downloads. Pin it to a revision and
  SHA-256. If it doesn't load or run in the Parakeet engine, live falls back to a small
  KB-Whisper (small/medium) in the Whisper engine.
- **Build first, measure after (user):** the builder builds on these two models without
  waiting for a real recording, keeping the fallbacks selectable in Settings. Once the
  flow works end to end, the maintainer records a real Swedish meeting (about an hour).
  That recording decides three things, as a manual check at the end of the phase:
  the fine-pass time (if it is too slow, KB-Whisper medium becomes the default),
  the Pianissimo output, and the diarization quality.
- KB-Whisper comes in "standard", "strict" and "subtitle" styles, chosen by revision.
  The builder chooses with the evaluation harness (section 10). The default is
  "standard".
  **Result (2026-10-28):** the harness works on text and cannot rank the styles, so
  the default stays "standard". The style is revisited after the manual check on the
  maintainer's recording (end of the phase).
- Other engines and languages stay selectable for other users. Swedish is only the
  default.
- **Language per meeting** (builder's call): the recording view has a language picker,
  set to the default language (Swedish). Settings map each language to a
  live model and a fine model: Swedish → Pianissimo / KB-Whisper, every other language
  → Parakeet v3 / whisper large-v3-turbo. The live model is fixed for the
  recording, so changing the language mid-meeting only affects the fine pass and
  extraction. After stop, a change can only affect extraction (a re-run), because
  the audio is gone.
- Pianissimo is checked by transcribing clips from that recording with it and with the
  current Parakeet v3, and comparing the output by eye. This needs no NeMo/Python
  setup.

## 7. Extraction

Pipeline: chunk → extract per chunk → merge/dedupe → summarize. Output is
**schema-constrained JSON**: add JSON-schema/GBNF support to llama-helper (llama.cpp
supports both) and use Ollama's `format` with the same schema **(builder's call)**. No
Markdown parsing.

Output per meeting:
- summary (short prose, meeting language)
- decisions: text + quote
- open questions: text + quote
- suggested tasks: title, optional description, assignee, due date, suggested board,
  quote, source

Evidence rules. This is the anti-goal turned into code:
- Every decision, open question and task must carry a quote that appears
  **verbatim** in the transcript or in the user's notes. The check normalizes case,
  whitespace and punctuation only, and a quote may span adjacent segments.
  Anything that fails the check is dropped and never shown. **(SPEC, user)**
- A quote from the transcript records its segment, start/end ms and speaker. A quote
  from the notes records "from your notes" and the line. **(user)**
- If the model is unsure of a field, it leaves it empty:
  - the assignee, unless it is the speaker committing ("jag tar det") or a person
    clearly named who matches the people registry by name or alias;
  - the due date, unless an explicit date or weekday was said, resolved against the
    meeting date. **(builder's call, from "precision first")**
- Tasks are extracted for everyone in the meeting, not only "Me". **(SPEC)**
- **Suggested board:** the model gets the list of board names and picks one or none.
  The user always confirms. **(user)**
- The summary model: the current 2B/4B defaults are likely too weak for Swedish
  extraction. Choose the default by the evaluation harness among larger permissive
  instruction models (around 8–14B, Q4), with a smaller default for small Macs.
  Downloads follow the same pinning rules. **(builder's call)**
- **Result (2026-10-28, Apple M4 Pro 48 GB, built-in engine, 8 synthetic meetings,
  same prompt for all):** a model qualifies only if both runs reach precision ≥ 0.9 for
  tasks and for decisions. Gemma 4 12B and Qwen 3.5 9B qualify.
  **Defaults for new installs (maintainer's decision, 2026-10-28):**
  - **Gemma 4 12B** on Macs with 24 GB of memory or more.
  - **Qwen 3.5 9B** below 24 GB. This is untested on 8 GB Macs, where the 9B only
    partly fits on the GPU and will be slower.

  Qwen 3.5 4B did not pass the gate. It stays selectable but is no longer a default.

  | Model (Q4 GGUF) | Revision | Run 1 tasks P/R · decisions P/R | Run 2 tasks P/R · decisions P/R | s/fixture | Qualifies |
  |---|---|---|---|---|---|
  | Gemma 4 12B (`google/gemma-4-12B-it-qat-q4_0-gguf`) | `29d0977` | 1.00/0.90 · 0.92/0.86 | 1.00/0.90 · 0.92/0.86 | 50–53 (33 of 49 layers on the GPU); 43 with all layers | yes |
  | Qwen 3.5 9B (`unsloth/Qwen3.5-9B-GGUF`) | `3885219` | 0.97/0.97 · 0.92/0.79 | 0.94/0.97 · 1.00/0.86 | 34 | yes |
  | Qwen 3.6 35B-A3B (`unsloth/Qwen3.6-35B-A3B-GGUF`) | `a483e9e` | 0.95/0.95 · 0.82/0.82 | 0.96/0.96 · 0.85/0.85 | 74–98 | no |
  | Qwen 3.5 4B (`unsloth/Qwen3.5-4B-GGUF`) | `e87f176` | 0.93/0.87 · 0.83/0.71 | 0.93/0.87 · 0.77/0.71 | 38–41 | no |
  | Qwen 3.8 27B (`unsloth/Qwen3.8-27B-GGUF`) | `4ca7207` | does not load | — | — | skipped |

  - **Why Gemma over the 9B at ≥ 24 GB.** The agreed ranking (mean recall of tasks and
    decisions) puts the 9B first: 0.89 against 0.88. The maintainer chose Gemma for
    these reasons:
    - Gemma's totals were identical in both runs, and in a third timing run.
    - Gemma found 9–10 of 10 open questions; the 9B found 1 of 10 in both runs.
    - The 9B kept a task that was cancelled later in the meeting ("Jag beställer
      trycket av affischerna …") in both runs.

    Against Gemma: it has one false positive, the same in every run. It keeps the
    launch date "första december", which the meeting later replaced with January, and
    misses the replacing decision. The 9B's run 2 handled that reversal correctly.
  - Earlier exploratory runs on a prompt that differed only in its English examples
    were not saved and are not counted here.
  - Qwen 3.6 35B-A3B: in every run, one or two meetings failed because a chunk answer
    was not valid JSON, and its totals count only the rest. It kept reversed decisions.
    It did not fit the sidecar's GPU budget, so only 32 of its 41 layers ran on the GPU.
  - Qwen 3.8 27B carries a multi-token-prediction layer (`nextn_predict_layers = 1`)
    that the bundled llama.cpp (llama-cpp-2 0.1.146) cannot load
    (`missing tensor 'blk.64.ssm_conv1d.weight'`). It is not in the catalog. Retry
    after a llama.cpp upgrade.
  - The sidecar used to pass a guessed layer count (33) even when the whole model fit
    on the GPU. It now offloads every layer in that case, which is what makes Gemma 4
    12B run fully on the GPU.
  - Time: Gemma 4 12B takes about 50 s per 12,000-character chunk. A one-hour meeting
    (about 5 chunks) takes about 5 minutes plus the fine pass, well inside the
    30-minute budget.
  - The prompts were not tuned. The English prompt's example phrases are now English,
    and none of them appears in a fixture.
- The summary and extraction are in the meeting's language, which defaults to Swedish.
  The legacy "generate in English, then translate" step is not used for Swedish
  meetings **(builder's call)**.

Re-runs (builder's call)
- Extraction runs once automatically, after the fine pass. Editing notes afterwards
  does not trigger it. The meeting page has a manual "Run analysis again" action. It
  uses the current transcript, notes, speaker names and summary model.
- A re-run **replaces** the summary, decisions, open questions and **pending**
  suggestions. Accepted and dismissed suggestions stay. A new suggestion whose quote
  (normalized, same source) overlaps an accepted or dismissed one is not shown again.

## 8. Speakers

- The mic channel is always "Me", meaning the `is_me` person. The system channel is
  diarized into `Talare 1…n`. **(SPEC)**
- "Who's who?" shows each unknown speaker with two or three of their lines as text.
  There are no audio clips, because the audio is already deleted. Each speaker gets a
  person picker that can also create a new person, and there is a "Skip" button.
  **(user: at most a couple of minutes; text lines are the builder's call)**
- An unnamed speaker stays `Talare n`. Suggestions where that speaker commits get no
  assignee until the speaker is named. Naming a speaker fills in the assignee on
  pending suggestions. Accepted tasks are left alone.
- Diarization runs on-device through ONNX Runtime, which is already a dependency through
  Parakeet. Models come from Hugging Face only, pinned. A candidate is pyannote
  segmentation-3.0 plus a WeSpeaker/3D-Speaker embedding model in ONNX. The builder
  picks after checking licenses, HF availability and accuracy. No new host.
- Risk: if the maintainer uses speakers instead of headphones, the mic picks up the other
  participants and attributes them to "Me". This is handled in section 12.

## 9. Screens

All of them are new code in `src/features/`, use tokens and i18n, and get e2e and
screenshot tests against the mock. The legacy Meetily screens (`/meetings`,
`/meeting-details`, `app/notes/[id]`, the Meetily `Sidebar`, `RetranscribeDialog`,
import) are removed, and with them their entries in the style and i18n baselines.

- **Meetings list:** title, date, length, status (recording / waiting / processing /
  ready / rough transcript), pending suggestion count. Searchable through FTS5, which covers the
  transcript, notes and title.
- **Recording view** (section 5, step 2).
- **Meeting page, option A, split view (user):**
  - "Who's who?" box on top, shown until done or skipped.
  - Left column: summary, decisions and open questions, each with a timestamp; then
    "My notes", which stay editable; then "N suggestions waiting → Review".
  - Right column: the searchable transcript with speaker names. Clicking a timestamp
    scrolls to and highlights the line.
  - Rename and delete. **Deleting a meeting deletes** its transcript, notes, speakers,
    pending suggestions and FTS rows. Accepted tasks remain, and their
    `source_meeting_id` becomes NULL (existing FK) **(builder's call)**.
- **Inbox, option A, list per meeting (user):**
  - Suggestions are grouped by meeting, newest first. The global inbox shows every
    meeting, and the meeting page links to its own group.
  - Each row has the title, the assignee chip, the due chip, and the suggested board
    chip in the board's color. An empty field shows a dashed chip. Below them is the
    quote with a timestamp that opens the meeting at that line.
  - Keys: `Enter` accepts onto the suggested board, `B` changes the board with the
    quick-add `#board` picker, `E` edits inline, `⌫` dismisses, `↑↓` moves, `x` marks
    several, and "Accept all" works per meeting.
  - Accepting creates a task through `tasks::create` with `TaskSource` (meeting, quote,
    start/end ms), on the chosen board's first column. A task can be put on more boards
    from the edit state or later in the drawer. **(SPEC: one or more boards)**
  - Dismissed suggestions disappear and are kept only as status, so they don't come
    back on a re-run.
- **Task drawer source:** the quote links to the meeting at that timestamp
  (replacing today's placeholder).
- **Settings:** recording shortcut, default meeting language, live/fine models,
  summary model, "never keep audio", and the Ollama non-loopback warning (open since 1A;
  now relevant because meeting text would leave the machine).
- **Tray:** recording state on the icon and tooltip, inbox count, start/pause/stop.

## 10. Evaluation harness

A small set of **synthetic Swedish meetings**, written as transcripts with speaker turns
and some notes, each with hand-labelled decisions, open questions and tasks (owner and
date included). They cover:
- commitments by Me and by others;
- vague talk that must **not** become a task;
- relative dates;
- names that are in the people registry and names that are not.

A harness runs the extraction pipeline against them and reports precision and recall per
item type, plus the quote-check drop rate. **Precision is the gate.** It is used to pick
the summary model, the KB-Whisper style and the prompts (builder's call):
- **Target:** precision of at least 0.9 for tasks and for decisions on the synthetic
  set. A model or prompt below it is not made the default. Recall is reported and
  used to break ties.
- **CI vs local:** the deterministic parts run in `cargo test`: the quote check,
  merge/dedupe, date resolution and assignee matching, with fixed model outputs as
  fixtures. Real-model runs of the harness are a local command on the maintainer's
  machine, so CI never downloads a model and NETWORK.md is unchanged. Audio-level checks of transcription and diarization are a manual script
on the maintainer's own recordings, which are never committed.

## 11. Data (shape, not final schema)

All of this lives in clueless-core migrations, follows the id, time and activity
conventions, and has one repo per aggregate. The builder owns the exact schema:

- **meetings:** title, started/ended, language, status, transcript quality
  (live / fine / rough), notes, summary.
- **meeting speakers:** meeting, channel (mic / system), label, person.
- **transcript segments:** meeting, speaker, start/end ms, text, pass. Indexed in FTS5,
  with the same tokenizer as tasks.
- **meeting items:** decisions and open questions, each with its quote and source.
- **suggestions:** meeting, title, description, assignee, due, suggested board, quote,
  source and offsets, status (pending / accepted / dismissed), accepted task.
- Legacy Meetily tables and rows **(user)**: the maintainer's DB holds only four test
  meetings from 2026-10-17 (seven transcript rows, no linked tasks), and they may be
  deleted. The migration drops the legacy meeting tables (`meetings`, `transcripts`,
  `meeting_notes`, `transcript_chunks`, …) instead of migrating them, and creates the
  new ones.
- The legacy `~/Movies/clueless-recordings/` folder (the privacy bug in section 4)
  is removed by a one-time cleanup at startup **(user)**. On the maintainer's machine it
  holds four folders with metadata only (28 KB, no audio). The code that wrote it is
  removed.

## 12. Left to the builder

- The exact schema, command names, event names and the module layout. This includes
  where the pipeline runs: an app-crate service that calls clueless-core repos.
- The diarization models and the clustering approach, within the constraints in
  section 8.
- The temporary path, the file format, and how the "never keep audio" setting is wired.
- The recording view layout at narrow widths, and the live-transcript affordance.
- The prompt design and chunk sizes. The default summary model, by the harness.
- How to detect and handle mic echo without headphones. At a minimum, document that
  headphones work best. If it is cheap, drop mic segments whose text duplicates a
  system segment at the same time.
- Ordering of the work into small, green commits. The ROADMAP phase 2 items are the
  checklist.
