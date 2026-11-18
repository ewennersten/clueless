# Handover — phase 2 (meetings) plus follow-ups; mic prompt built, manual check pending (2026-11-18)

Start here, then read CLAUDE.md, docs/SPEC.md (§4 is the meetings behavior) and
docs/ROADMAP.md. This note covers what those don't: state, deviations, open items and
gotchas. Replace it at the end of each phase.

## State
- **Session 2026-11-17/18** (newest first):
  - **Mic prompt** built (e2140c9…2312e0c, see "Mic prompt" below). The release app in
    `/Applications` is built from 2312e0c. Its 7 manual checks are still open; the
    maintainer tests in a real meeting on 2026-11-18. **Not pushed.**
  - **Phase 3 designs and plans** for six projects (b7e8c19, not pushed):
    calendar view, dependencies + time tracking, export/import, light mode,
    reminders + recurrence, transcript retention
    (`docs/superpowers/{specs,plans}/2026-11-10-*`). None is built. The calendar view
    goes first; the maintainer has not yet OK'd its recommendations.
  - **Delete a property for good** (965f954, pushed). A Delete button next to Archive
    asks first and says how many tasks (outside the trash) lose a value. Deleting
    removes options, board choices, values, card overrides and list settings that name
    the property (a board grouped by it goes back to grouping by column), and its
    history except one bare "deleted" row. SPEC §2 covers it; tests in
    `crates/clueless-core/tests/property_delete.rs` and `properties.spec.ts`.
  - Green at 2312e0c: `cargo test -p clueless-core`, `cargo test -p clueless --lib`
    (213 passed, 5 ignored), clippy, lint, tsc, `check:i18n`, `check:style`,
    `pnpm test:e2e` 135.
  - Next: the mic prompt's manual checks, then push (ask first), then phase 3 starting
    with the calendar view. The untracked `temp/` folder is the maintainer's; never
    commit it.
- **2026-10-31: the cleanup round (the six follow-ups) is done and pushed to
  `origin/main`.** The installed release app
  (`target/release/bundle/macos/Clueless.app`) is still c3fdfd5, so **rebuild and
  reinstall it before Monday's meeting (2026-11-02)** or none of the round is in it.
- Phase 2 is built: recording with a shortcut and the tray,
  separate mic/system channels, temporary audio, the fine pass with KB-Whisper and
  on-device diarization, "Who's who?", structured extraction with the verbatim-quote
  rule, the inbox, the meeting page, Settings, and the default summary model chosen
  with the evaluation harness. The last commit before the docs removed the legacy code
  nothing used (see "Cleanup done").
- Built after phase 2, each with its own section below: the microphone picker, the
  app-styled form controls (no native macOS controls), and transcript corrections with
  the word list.
- Last green run (the cleanup round's final fix wave, 2026-10-31): `cargo test -p
  clueless-core` 208, `cargo test -p clueless --lib` (186 passed, 4 ignored), clippy on
  the app lib 60 warnings (unchanged), lint, tsc, `pnpm test:e2e` 96. `pnpm build`,
  `check:style`, `check:i18n` and `pnpm test:screens` were not re-run (last full
  `test:screens` run: fb07f16, 47).
- **The maintainer's next real meeting is Monday 2026-11-02.** The options offered:
  1. ~~A cleanup round of follow-ups~~ — **done** (the refetch storm, the mic timeline
     gap on a swap, the `transcription-error` toast dedupe, the Replace double-click
     guard, `switch_mic` accepting outputs, the banner after undo back to the original).
  2. A dress rehearsal: record a ~1-hour Swedish podcast played through the speakers
     and run the manual checks below (switch the summary model to Gemma 4 12B first).
     Rebuild and reinstall the release app first.
  3. Phase 3 (ROADMAP), which starts only when the maintainer says go.
  The maintainer hasn't picked between 2 and 3. The four "For the maintainer to decide"
  items under "Open items" are also open.
- **Next:** the maintainer's manual check on a real ~1-hour Swedish meeting (below).
  Its results may change two defaults (fine model, diarization threshold). Phase 3
  doesn't start until the maintainer says go.
- How the maintainer works: reply in Swedish; build via subagent-driven development
  directly on `main`; ask before every push; one plain Bash command per call with
  absolute paths (no `cd`, no `&&` chains — subagent prompts must say so too); never
  delete model files in the app data dir without approval; house controls only.
- The full design with its reasoning, the model table and the maintainer's decisions:
  `docs/superpowers/specs/2026-10-23-phase-2-meetings-design.md`; the plan:
  `docs/superpowers/plans/2026-10-23-phase-2-meetings.md`.
- Green after the final-review fix wave: `cargo test -p clueless-core` (181: 82 unit +
  99 integration), `cargo test -p clueless --lib` (171 passed, 4 ignored: they need
  real models or audio hardware), `cargo clippy --workspace --all-targets` (core clean
  under `-D warnings`; the app crate has 60 lib warnings, all pre-existing kinds, none
  in the files the wave touched), `pnpm build`, `pnpm lint`, `pnpm check:style`,
  `pnpm check:i18n` (629 keys), `pnpm test:e2e` (61), `pnpm test:screens` (35).

## Final-review fix wave (2026-10-28)
- **Assignees from speakers:** `apply_analysis` fills `assignee_person_id` from
  `meeting_speakers` for pending suggestions that only have a speaker (a speaker named
  while the analysis ran). A suggestion filled from a named system speaker keeps
  `assignee_speaker_id`, so `speaker_assign` re-fills (or, unnamed, clears) every
  pending suggestion of that speaker. Picking an assignee by hand clears the speaker id,
  so naming the speaker later leaves it alone.
- **Named owners need evidence:** the person's display name, first name or an alias
  must occur as a whole word (a) in the quote itself — accepted whoever said it, so
  "Anna, kan du…" said by Me gives Anna — or (b) only in the quote's segments ±2 (or
  its notes line) — then accepted only when the quote's speaker is not a certain,
  differently named person (the mic counts as Me); (c) otherwise Unknown.
- **Privacy in `activity_log`:** notes edits log `{"notesMd": {"chars": n}}`; deleting a
  meeting deletes its own and its suggestions' activity rows and logs a bare
  `deleted` (`{}`).
- **Recording failures are visible:** AppShell toasts `recording-error`,
  `mic-unavailable`, `transcription-error`, `mic-recovery-exhausted` (errors) and
  `mic-swap-failed`, `transcription-warning` (warnings); names live in `lib/desktop.ts`
  and a Rust test checks them against the emit sites. A tray/shortcut start that fails
  opens `/settings#models` on `model_missing`, otherwise emits
  `clueless://recording-start-failed` (`CommandError`), toasted as `errors.<code>`.
- **Queue:** quit (`RunEvent::Exit` → `queue::quit`) ends a running recording, marks
  meetings whose audio still waits rough and deletes `recording-tmp`. The startup
  sweep marks a live transcript rough only when its audio directory was left, so
  never-keep-audio meetings stay `live` (decided from the directory, no migration).
  A pause point before diarization. An analysis the store can't save is recorded as
  failed (`analysis_not_stored: …`), and the ready notification says "— analysis
  failed" / "– analysen misslyckades".
- **UI:** the recording view warns when the summary model is missing
  (`summary_model_ready` desktop command; link to `/settings#summary`); the summary has
  a "check against the transcript" hint. `accept_all` skips boards without columns.
- **Cleanup:** the unused ffmpeg sidecar is gone (module, build step, `externalBin`,
  CI cache, NETWORK hosts). `LANGUAGE_PREFERENCE` stays: the live Whisper/provider
  path in `audio/transcription/worker.rs` still reads it (always "sv").
- The browser mock now throws for a command without a stub (was `null`).

## Microphone picker (2026-10-28/29)
- `recording_switch_mic` (`device`: "Name (input)" or blank/`null` = system default)
  hot-swaps the mic of the running recording in the same session and pipeline and
  saves the choice as the preference; it returns `RecordingStatus`, which now carries
  `micDevice` (the open mic). Errors: `not_recording`, `mic_switch_busy`,
  `mic_unavailable`. A failed switch reopens the previous mic; if that fails too it
  emits `mic-unavailable` (the "No microphone" toast). A successful switch resets the
  disconnect-fallback budget.
- **Mic timeline** (`audio/pipeline.rs`): chunks are stamped with the recording time
  without pauses (they are dropped while paused). Both channels start at recording
  time 0, so mic ms and system ms match in the fine pass: the time before a channel's
  first chunk (stream setup, or a mic that joins late) is padded with silence and
  logged once per channel as `Microphone|System channel starts …s into the recording;
  padded with silence`. Later, the mic channel is padded with silence for a gap > 0.5 s
  before a chunk (the mic closed for a swap, or a stall), so later "Me" lines keep
  their place in the live segments and the fine pass; each such pad logs `Mic gap of
  …s padded with silence`. The system channel is not padded mid-recording.
- UI: `features/meetings/MicPicker.tsx` (`before`: the saved preference; `during`: the
  open mic, a change switches live and shows the new choice disabled until it settles)
  and `useAudioDevices.ts` (shared with Settings → Recording; reloads when a picker
  opens, so a newly plugged headset appears in that same open list).
- The disconnect fallback updates `RecordingStatus.micDevice` (`recorder::follow_mic`)
  and emits its own `mic-fell-back` (`{ device_name }`), toasted as "The microphone was
  disconnected — recording continues with …". Capture toasts now get the event payload
  as i18n params.
- **Deviation:** the Meetings-page picker also switches live while a recording runs
  (the plan had it before-only). Settings → Recording stays save-only.

## App-styled form controls (2026-10-29/30)
Maintainer: "no macOS-native controls anywhere; every control matches the app's look".
Plan: `docs/superpowers/plans/2026-10-29-app-controls.md`.
- **House controls in `features/ui.tsx`:** `Select` (Radix Select: a field with a
  chevron and a menu like the popover menus; `""` options go through a sentinel value),
  `Checkbox` (a native checkbox with `appearance: none`, so labels and forms work),
  `Slider` (the native range restyled by `.slider` in `globals.css`). Number fields lose
  their spin buttons and search fields WebKit's grey clear button via global rules in
  `globals.css`. Every former native `<select>` uses `Select`.
- **`@radix-ui/react-select` is pinned exactly to `2.2.6`** while the sibling Radix
  packages use `^`: its `dismissable-layer`/`popper` versions match those of
  `react-popover` 1.1.15, so a Select inside a popover or dialog shares one layer stack
  (choosing doesn't close the popover). Bump them together.
- **Dates:** `features/Calendar.tsx` (a month grid, Monday first, arrows/PageUp/PageDown,
  values `YYYY-MM-DD` built from local parts) opened by `DateCell`
  (`boards/ListCells.tsx`) in the list, the drawer, the inbox and the list filter. No
  `<input type="date">` is left.
- `isTypingTarget` (`features/keyboard.ts`) also counts a combobox, an open popper
  listbox and `[data-date-picker]`, so single-key shortcuts stay out of them.
- The recording view's "Live transcript" `<details>` has its own rotating chevron
  instead of the browser's triangle.

## Transcript corrections and word list (2026-10-30)
Plan: `docs/superpowers/plans/2026-10-30-transcript-corrections.md`; behaviour in SPEC
("Transcript corrections", "Word list").
- Commands `segment_correct`, `transcript_apply_word`, `transcript_correction_undo`,
  `vocabulary_list/add/delete`; `meetings.analysis_outdated`; table `vocabulary`.
  `vocabulary_list` also returns `leftOut` (entries that didn't fit the prompt).
- Decided behaviour: a per-correction choice to add the word to the word list (unchecked
  by default); undo is toast-only (including a word-list addition made with "replace
  everywhere"; "Done" alone has no undo, remove the word in Settings); one global list;
  it applies to the final transcript of future meetings only; the prompt is capped at 400
  characters with the word list before the People names (Me's display name is left out only
  while it is still the seed "Me"; a renamed Me and all aliases are kept); the
  capitalisation rule is "a `to` with an upper-case letter after its first ("SAP",
  "iPhone") is used as typed everywhere; otherwise the replacement's first letter takes
  each occurrence's case, unless the edit raised it (`from` lower-case, `to` upper-case),
  then `to` as typed"; editing only when the meeting is ready.
- Quotes of every suggestion status follow a correction (that keeps dismissed ones from
  returning on a re-run); after a line edit a quote of that line that no longer matches
  (normalized) becomes the whole new line. `meetings.analysis_outdated`
  means "the transcript differs from what the analysis read": `apply_analysis` stores the
  text in `meetings.analyzed_transcript` (segment texts joined with `\n`), and every
  correction and undo recompares. NULL (analysed before the column) always counts as
  outdated.
- UI: `meetings/Transcript.tsx` + `CorrectionPrompt.tsx` (editing),
  `settings/VocabularySettings.tsx` (Settings → Word list). The transcript no longer
  collapses in narrow windows (`lg:min-h-0` in `Transcript.tsx`).

## What exists (phase 2)
- **clueless-core:** migrations `20261023000000…000200` (drop the legacy meeting
  tables; `meetings`, `meeting_speakers`, `transcript_segments`, `meetings_fts`,
  `segments_fts`; `speakers_done`; `meeting_items`, `suggestions`). Repos and `Store`
  methods for meetings, speakers, segments, items and suggestions, each logging
  activity. `extract/` holds the pure rules: `normalize`, `drop_echo`, the quote check,
  date and owner resolution, merge/dedupe, chunking, and `eval` (the harness scoring)
  with eight synthetic meetings (seven Swedish, one English) under
  `tests/fixtures/meetings/`.
- **App crate `src/meetings/`:** `recorder.rs` (start/stop/pause, live segments into the
  DB, temp audio writers, the ⌥⌘R shortcut), `temp_audio.rs`
  (`<cache>/recording-tmp/<id>/{mic,system}.f32`, the startup sweep, the legacy
  `~/Movies` cleanup), `queue.rs` (one worker, oldest first, paused while recording),
  `fine_pass.rs` (mic: VAD → in speaker mode only outside the system's speech →
  Whisper; system: diarize → slices per turn → Whisper; then `drop_echo` →
  `transcript_replace` → delete audio), `diarize/` (pyannote segmentation + WeSpeaker
  embeddings via `ort`, Kaldi fbank in Rust, agglomerative clustering at 0.7 where
  clusters under 3 embeddings join the nearest speaker; `fine_pass` renumbers the
  surviving speakers 1..n),
  `analysis/` (prompts, GBNF/JSON schema, `run_extraction`, the built-in and Ollama
  LLM behind one trait), `prefs.rs` (`MeetingPrefs` in `ui.json`), `models.rs`
  (status and downloads of the meeting models), `commands.rs` (recording, reanalyze,
  delete, suggestion accept/dismiss/restore/accept-all).
- **llama-helper:** grammar-constrained generation (GBNF), and full GPU offload when the
  whole model fits.
- **Harness:** `cargo run -p clueless --example eval_extraction -- --help` runs the
  real model over the fixtures and prints precision/recall per item type. CI never
  downloads a model.
- **Frontend `src/features/`:** `meetings/` (list, recording view, meeting page,
  transcript, notes, "Who's who?", analysis column), `inbox/` (rows, keys, undo),
  `settings/` (recording, word list, models, summary model), the drawer's source link. The mock
  implements every new command (`mocks/engine.ts`, `clueless-mock.ts`, seed meetings);
  desktop-only commands are stubbed in `mocks/tauri/core.ts`.
- **Tray:** recording icon and tooltip, the inbox count, start/pause/resume/stop.

## Cleanup done (2026-10-28, maintainer: "rensa upp allt som inte används")
- **Code:** every command nothing invokes was removed with the modules only it used:
  the Whisper/Parakeet query commands (init and download stay), parallel processing
  and system monitor, the Meetily notification manager (`notifications::meeting_ready`
  stays; on desktop the plugin needs no permission call), console utils, level
  monitoring, system-audio detection, permission and audio-backend commands, the
  playback monitor, transcript-config commands (the `transcript_settings` table stays),
  summary templates and the old summary processor, the audio file decoder, the post
  processor, Ollama pull/delete/context, `open_external_url`,
  `set_language_preference`, `utils.rs`, and the never-compiled `audio_v2/`,
  `system_audio_stream.rs`, `_stderr_suppressor.rs`.
- **Rust crates:** `symphonia`, `bytemuck`, `dashmap`, `rand`, `rayon`, `whatlang`,
  `dasp`, `tauri-plugin-fs` (with the `fs:*` capability permissions, never used);
  dev-only `criterion`, `infer`, `memory-stats`, `strsim`, `futures`,
  `tracing-subscriber`.
- **npm:** BlockNote, TipTap (and the ProseMirror overrides/aliases), eleven unused
  Radix packages, `radix-ui`, form/markdown/date/class helpers,
  `@tauri-apps/plugin-fs`/`-notification`, `react-test-renderer`, `concurrently`,
  `wait-on`, `@types/bun`; the orphan `components.json`.
- **Summary catalog:** keeps Gemma 4 12B, Qwen 3.5 9B and Qwen 3.5 4B; removed Qwen 3.5
  2B, Qwen 3.6 35B-A3B and Gemma 3 1B/4B.
- **Model files deleted** (maintainer approved) from
  `~/Library/Application Support/io.github.ewennersten.clueless/models/summary/`:
  `Qwen3.8-27B-UD-Q4_K_M.gguf` (15.3 GiB), `Qwen3.6-35B-A3B-UD-Q4_K_M.gguf` (20.6 GiB),
  `Qwen3.5-9B-Q4_K_M.gguf` (5.3 GiB), `Qwen3.5-4B-Q4_K_M.gguf` (2.6 GiB) — 43.8 GiB.
  Only `gemma-4-12b-it-qat-q4_0.gguf` remains. The build's scratch copies of models,
  test audio and harness runs were deleted too.


## Deviations from the design, with the rulings behind them
- **R5** the recording timer counts wall-clock time, pauses included ("Paused" is shown).
- **R7** "Notify when a meeting is ready" is one toggle (`notify_ready`, default on)
  instead of the legacy consent/DND UI; macOS enforces Do Not Disturb.
- **R8** fbank uses a Hamming window (what WeSpeaker uses), not the plan's povey.
- **R9** echo removal only drops mic lines of ≥ 4 words, so "jag tar det" survives.
- **R10** turn slices under 300 ms are merged into a neighbour or dropped (Whisper
  hallucinates on slivers).
- **R11** dedupe fills empty fields from a duplicate only when the normalized titles
  are equal.
- **R12** a quote needs ≥ 3 words and at least one non-stopword.
- **R13** an owner equal to the quoted speaker's own label ("Talare n") counts as a
  self-commitment.
- **R14** owner/due accuracy in the harness counts an expected empty value as correct
  only if the prediction is empty too.
- **R15** dismiss has an "Undo" toast (`suggestion_restore`); the design had no undo.
- **R16** decisions and questions show their quote as a visible line, not a tooltip.
- **R17** the model candidates were refreshed to Qwen 3.5 9B, Qwen 3.8 27B, Qwen 3.6
  35B-A3B and Gemma 4 12B; no llama-cpp-2 upgrade. Qwen 3.8 27B doesn't load in the
  bundled llama.cpp.
- **Default summary model:** Gemma 4 12B from 24 GB (maintainer's choice over the 9B,
  which ranked slightly higher on mean recall; reasons in the design §7), Qwen 3.5 9B
  below 24 GB, untested on 8 GB Macs.
- KB-Whisper style: the harness works on text and can't rank the styles, so it stays
  "standard" until the manual check.
- Process rulings (R1–R4, R6, R18) only affected how tasks were split and reviewed.

## Manual checks (maintainer, on a real ~1-hour Swedish meeting)
**Before you start:** open Settings → Summary model and switch to **Gemma 4 12B**. The
configured model is still `qwen3.5:4b`, whose file was deleted, so **every analysis
fails until you switch**.

Already installed in `~/Library/Application Support/io.github.ewennersten.clueless/models/`:
Pianissimo, KB-Whisper large, both diarization models and Gemma 4 12B.

0. Rebuild and copy the sidecar first (it changed in phase 2, see Gotchas), then
   `pnpm --dir frontend tauri:dev`.
1. Settings → Summary model shows Gemma 4 12B as selected and downloaded; Settings →
   Models shows the Swedish live and fine models as downloaded.
2. Use headphones if you can. Record with **⌥⌘R** (or the tray, or "Record" on
   Meetings), write a few notes during the meeting, stop with ⌥⌘R. Note the stop time.
3. Check:
   - **(a) Time:** the "is ready" notification arrives ≤ 30 min after stop (the
     meeting list shows waiting → processing → ready). If it's slower, switch
     Settings → Models → Swedish fine model to **KB-Whisper medium** (514 MB download)
     and measure the next meeting; if that is the fix, the default in
     `crates/clueless-core/src/model.rs` (`MeetingPrefs::default`) changes too.
   - **(b) Pianissimo vs Parakeet v3:** save three ~30 s clips of the meeting yourself
     (any recorder; these are your files, delete them afterwards), convert each with
     `afconvert -f WAVE -d LEI16@16000 -c 1 clip.m4a clip.wav`, and run
     `CLUELESS_PIANISSIMO_DIR=<models>/parakeet/pianissimo-sv-int8 CLUELESS_SV_AUDIO=clip.wav cargo test -p clueless --lib pianissimo_loads_and_transcribes -- --ignored --nocapture`,
     then the same with `parakeet-tdt-0.6b-v3-int8`. Compare by eye.
   - **(c) Diarization:** "Who's who?" shows as many speakers as there were people on
     the other end. Too many → raise `THRESHOLD` (cosine distance with average linkage,
     now 0.7; 0.6 split the 2026-11-02 meeting's ~6 people into 30) in
     `frontend/src-tauri/src/meetings/diarize/mod.rs`; people merged → lower it.
     Clusters under 3 window embeddings join the nearest speaker. The same WAV clips
     work with `diarize_smoke` (see its doc comment) to try values without a new meeting.
   - **(d) "Who's who?"** takes at most about 2 minutes.
   - **(e) Suggestions:** go through the inbox. **Any suggestion, decision or question
     that nobody said or wrote is a bug** — report it with its quote. Missed ones are
     less serious; note them too.
   - **(f) No audio left:** `ls ~/Library/Caches/io.github.ewennersten.clueless/recording-tmp`
     is empty (or missing) after the meeting is ready, and nothing new is in `~/Movies`.
   - **(g) Mic switch** (in the release app): start on the built-in mic, switch to the
     headset mid-sentence and back. "Jag" lines keep coming within seconds, and the
     fine transcript has no chipmunk/slow audio at the switch. A headset plugged in
     during the recording shows up in the list the moment the picker is opened (the
     house Select reloads the devices on open). Unplug the headset while it is
     selected: the recording falls back to another mic with a toast. After the
     meeting, grep the app log for `Mic gap of`: expect one line per switch and none
     otherwise (more means mic clock drift). "Me" lines after a switch sit at the right
     time in the fine transcript.
     Without headphones, the fine transcript has no duplicated lines and "Me" has only
     what the user said. Still without headphones, answer a question at once ("ja, jag tar
     det") and check it appears as a Me line; under `pnpm tauri:dev` the log shows both
     channels' start offsets and the Speaker/Headset mode share.
   - **(h) No native controls** (rebuild the release app first): open every dropdown —
     Meetings mic, the recording view's language and mic, Settings, board settings, the
     list's sort and filter (including the date filter), the drawer's and the inbox's
     dates — and click a checkbox. No macOS popup, menu or calendar appears anywhere,
     and the search fields show no grey "x".
   - **(i) Corrections** (release app, rebuilt): in a ready meeting fix a misheard name
     in one line, replace it everywhere, tick "add to word list", undo once and redo,
     run the analysis again and check the summary uses the corrected name.
   - **(j) Word list:** in Settings → Word list add two unusual names, record a short
     meeting saying them, and compare the fine transcript with and without the list.
     Silent stretches must not produce the list's words (prompt echo is only checked
     manually; there is no automatic test).
   - **(k) Hybrid meeting** (design: `docs/superpowers/specs/2026-11-03-hybrid-meetings-design.md`;
     rebuild the release app first): record with two colleagues in the room, choose
     "Hybrid" in the recording view (live mic lines read "Rummet"), and run it twice if
     you can: once with the call through the room equipment (the laptop mic hears the
     remote voices) and once through the laptop. After stop, "Who's who?" lists
     "Rummet 1…n" before "Talare 1…n"; name a room voice Me via its picker (Me is not
     offered for "Talare"), and check that "jag tar det" from that voice becomes a
     suggestion for Me and that a colleague's commitment does not land on you. Also flip
     Hybrid on and off during one recording: the mic is "Me" again in the Remote case.
     A normal (Remote) meeting must read exactly as before.
   - **(l) Task trash** (design: `docs/superpowers/specs/2026-11-06-task-trash-design.md`;
     browser mock and Tauri app): open a task, ⋯ → Delete, then Undo in the toast (back
     where it was). ⌘-click three cards on a Kanban board and Delete: one toast, Undo
     brings all three back to their own columns. Open Trash in the rail: restore one task
     (it is back on its boards and in All tasks); select another and Delete for good
     (the dialog asks, Cancel keeps it, Delete removes it). Empty trash asks once and
     leaves "The trash is empty." with the button disabled.
   - **(m) Reorder boards** (design: `docs/superpowers/specs/2026-11-10-board-tab-reorder-design.md`;
     browser mock and Tauri app): drag a board's folder tab to another place, in Kanban
     and in list view; the order sticks after a reload and a plain click still selects the
     board. Drop a card on a tab: it is added to that board as before. Esc during a drag,
     or dropping below the tab row, cancels. Focus a tab and press ⌥→ / ⌥←: it moves one
     place, keeps focus and is announced. With reduced motion on, tabs move without
     sliding.

## Mic prompt (2026-11-17)
Design: `docs/superpowers/specs/2026-11-17-mic-prompt-design.md`. Built; the manual
checks below are still to be done with the maintainer in a release build (run
`cargo test -p clueless --lib lists_mic_users -- --ignored --nocapture` during a Teams
call to see the real bundle ids and names).

Manual checks:
- [ ] 1. Start a Teams or Zoom call while typing in its chat. The banner shows within
  about 3 s, and keystrokes keep going to Teams.
- [ ] 2. Click Spela in. Recording starts, the tray shows it, and Teams keeps focus.
- [ ] 3. Mute and unmute in Teams. No second banner appears.
- [ ] 4. Use a full-screen Zoom window. The banner is visible.
- [ ] 5. Use Google Meet in Chrome and in Safari. Check which name shows, if any, and
  that "Don't ask" silences only that browser.
- [ ] 6. Use dictation (fn fn). The banner shows. "Don't ask" silences it next time.
- [ ] 7. Start recording with ⌥⌘R while the banner shows. The banner hides.

Known limits:
- A browser counts as one app: Meet in Chrome cannot be told from other mic use there,
  and "Don't ask" silences the whole browser.
- Helper processes (a browser's "…Helper", `com.apple.WebKit.GPU`) may show no name
  ("The microphone is in use"; the button reads "Don't ask for this app"). Names are never guessed from
  bundle ids; when an ignored app's name is unknown, Settings shows its bundle id.
- After an answer, focus is handed back to the meeting app with `[NSApp deactivate]`.
  Unverified until manual check 2.
- Needs macOS 14 or later (the CoreAudio process list); older systems log once and
  never ask.
- Settings reloads the preferences when the window regains focus, so an app ignored
  from the banner shows up in the list without reopening Settings.

## Open items / follow-ups
- Known limit of Hybrid meetings: with the link through the laptop but speaker mode not
  triggered (mic overlap under 60 %), short echo lines of remote voices can survive as
  an extra "Rummet n"; the user names or ignores it. Several room voices that are really
  one person can each be named that person; there is no merge.
- Hybrid needs both diarization models downloaded. Without them the room is one voice
  "Rummet 1": don't name it Me.
- With "Never keep audio" on, or when the fine pass fails, Hybrid has no effect: room
  lines stay "Rummet" and "Who's who?" does not appear.
- Short mic speech outside the diarized voices lands in "Rummet" (no person, never
  offered in "Who's who?").
- The manual check above; the KB-Whisper style is revisited after it.
- The live transcript still shows the echo as "Me" lines while recording without
  headphones; the fine pass replaces it.
- Speaker mode is decided once per meeting; a meeting that switches from speakers to a
  headset (or back) may get the duplicated Me lines back for the speaker part if it is
  under 60 % of the system speech.
- The release app writes no log file (`env_logger` to stderr, lost when started from
  Finder), so manual check (g)'s `Mic gap of` grep and the `Speaker mode`/`Headset mode` line can
  only be checked under `pnpm tauri:dev`.
- **Language change after stop:** changing the meeting language once recording has
  stopped does not re-run the fine pass in the new language; the transcript keeps the
  language it was transcribed in. Known, not fixed.
- **Windows was not compiled** after the cleanup (macOS only). The deleted modules had
  no `cfg(windows)` users left that grep could find, but a Windows build is unverified.
- Crates kept although no code names them: `tauri-plugin-log` and `objc`,
  `core-graphics` (macOS target deps from Meetily; possibly needed transitively or by
  macro use, not checked), and `esaxx-rs` (a direct dependency so the
  `[patch.crates-io]` fork with the dynamic MSVC link applies on Windows). Worth one
  careful pass with a Windows build.
- An install whose saved summary model was removed from the catalog (`gemma3:1b`,
  `gemma3:4b`, `qwen3.5:2b`, `qwen3.6:35b-a3b`) gets "Unknown model" from the analysis,
  with no fallback to an available model; the user must pick a model in Settings.
- Deferred minors worth knowing (the notable ones from the build's review ledger):
  - Ollama: `num_ctx` is not set for the ~12k-character chunks, so a small Ollama
    context may truncate; Ollama's `format` was never tried against a real server.
  - A partial chunk failure silently replaces the previous analysis; only a full
    failure shows the warning.
  - Free-text titles of items are not checked against the quote; the UI shows the
    quote beside every item for that reason.
  - Quote matching misses NFD text and some date forms ("den 4:e", "i fredag",
    "imorn"); overlapping speakers are interleaved by start time.
  - A swept meeting (crash while recording) keeps `ended_at` empty, so its length is
    unknown (a normal quit ends it); `speakers_done` is not reset by a later fine pass.
  - Diarization: overlapping speech feeds both embeddings; downloads of the
    diarization models emit no progress.
  - The model size is stored only in MiB (±10 %); the partial-offload layer estimate
    is a guess for models that don't fully fit.
  - The shortcut can't cancel a start that is still loading the live model.
  - Mock: `person_delete` doesn't clear speakers' person ids; ranking only
    approximates bm25.
  - `LANGUAGE_PREFERENCE` is never set any more, so the live Whisper fallback always
    transcribes "sv" (Pianissimo/Parakeet ignore it); pass the meeting language instead.
  - Quitting while a job runs: `queue::quit` writes a status read a moment earlier, so
    in a millisecond window at exit it can write back a stale status (no panic).
- Older, still open: `@person`/`!priority` suggestions in quick add; the card
  description is plain text (Markdown shows as typed); a dropped card covers its new
  place for the 200 ms drop animation; there is no rich-text editor (BlockNote was
  removed unused).
- Word list follow-ups: a very long entry blocks later entries (the prompt trims by
  prefix); prompt echo on silence is only checked manually (manual check (j)); Add in
  Settings silently ignores empty input; whisper-rs `set_initial_prompt` leaks ~400 B
  per transcribed piece (its `CString::into_raw`).
- Correction follow-ups:
  - A quote spanning two segments is rewritten only via its start segment; an edit of
    the second segment leaves it as it was.
  - A failed save on blur pulls focus back into the editor until Escape.
  - Blur on line A then click on line B can race; fix with `setEditing(cur => cur ?? …)`.
  - No `aria-describedby` hint for Enter / Shift+Enter / Esc in the line editor.
- Qwen 3.8 27B: retry after a llama.cpp upgrade (multi-token-prediction layer).
- **For the maintainer to decide** (left native by the form-controls work):
  - Textarea resize grips (RecordingView notes, NotesEditor, PeoplePage, TaskPanel).
  - The webview's default right-click menu (there is no `contextmenu` handler).
  - macOS overlay scrollbars (unstyled).
  - UX: `record()` pushes to the recording view once `start()` resolves, even if the
    user navigated elsewhere meanwhile.
- Microphone picker follow-ups:
  - The system channel is not padded mid-recording (a stalled tap or an output-device
    switch can still shift it).
  - The recording view's elapsed timer counts wall time including pauses, while live
    line times now exclude pauses (cosmetic; see R5).
  - The cpal enumeration in `switch_mic` blocks while `MIC_SWAP_IN_PROGRESS` is held.
  - `SwapGuard::take()` has no unit test.
  - A stale open-reload (the picker reloads the devices each time it opens) can
    overwrite a fresh `before` choice in the display; the race remains.
  - A recording with no mic at all shows "System default" in the `during` picker.
  - The user switch skips the macOS pre-swap audio wake the fallback does; if a
    switched-to mic stays silent for a while, that is the likely fix.

## Gotchas
- **The maintainer often has `pnpm tauri:dev` running** (Next dev on port 3118). Check
  `lsof -nP -iTCP:3118 -sTCP:LISTEN` before anything that writes or deletes
  `frontend/.next` (`pnpm build`, `next lint`, `rm -rf .next`). `pnpm test:e2e` and
  `test:screens` reuse a running server and are safe.
- **The llama-helper sidecar binary is untracked.** After any change in `llama-helper/`
  (phase 2 added grammars and full offload), rebuild and copy it, or the app runs the
  old one: `cargo build -p llama-helper --release --features metal` and
  `cp target/release/llama-helper frontend/src-tauri/binaries/llama-helper-aarch64-apple-darwin`.
  `CLUELESS_LLAMA_HELPER=<path>` overrides the path for the harness.
- **sqlx caches migrations:** after adding a migration file, `touch
  crates/clueless-core/src/lib.rs` or the new file isn't picked up.
- Never edit an applied migration; add one (R2).
- New commands go in four places: `clueless_commands.rs` or `meetings/commands.rs`
  (+ the `lib.rs` handler list), `CluelessCommands` + `COMMAND_NAMES` in
  `clueless.ts`, and the mock (`engine.ts` + `clueless-mock.ts`); a Rust test catches
  drift for both modules. Desktop-only commands (Settings, devices) live in
  `src/lib/desktop.ts` with stubs in `mocks/tauri/core.ts` (a missing stub throws in
  the browser, so e2e fails). New mutations get a step
  in `tests/activity.rs`. Bump `MOCK_DB_VERSION` when the mock DB shape changes.
- Real-model checks are `#[ignore]` tests or the `eval_extraction` example, never CI.
- Run `cargo fmt -p clueless-core`, not `--all` (the legacy crate is unformatted).
- ts-rs: `pnpm --dir frontend bindings`.
- e2e timing: dnd-kit swallows clicks for 50 ms after a drop and the drop animation
  covers the card for 200 ms (the `drag` helper waits 250 ms). Read values that change
  during a board switch with `expect.poll`, not a one-off `textContent()`.
- The mock answers instantly; `window.__cluelessMockLatency` (ms) adds a delay,
  `__cluelessMockMissingModel`, `__cluelessMockStopStatus` and
  `__cluelessMockAnalysisError` drive the error paths; `__cluelessMockUnplugged =
  "<stored device>"` makes that microphone fail to open in `recording_switch_mic`;
  `__cluelessMockPlugged = [device…]` adds devices to the next device list (a headset
  plugged in after the page loaded); `__cluelessMockLeftOut = ["word", …]` makes
  `vocabulary_list` report those as left out of the prompt.
- i18n edits: targeted inserts keep the JSON layout. Literal strings in JSX trip
  `i18next/no-literal-string`; use constants.
- pnpm 11: settings live in `frontend/pnpm-workspace.yaml`. Next 14 ignores flat
  ESLint configs; use `.eslintrc.json`.
- Rust comes from Homebrew's keg-only rustup (`brew link --force rustup`).
- The real DB is `~/Library/Application Support/io.github.ewennersten.clueless/clueless.sqlite`;
  read it with `sqlite3 'file:///…/clueless.sqlite?immutable=1'` (or `-readonly`).
  The app cache (temporary audio) is `~/Library/Caches/io.github.ewennersten.clueless/`.
- Claude Code: single commands with absolute paths, no `cd`, no `&&`; ask before
  pushing.
