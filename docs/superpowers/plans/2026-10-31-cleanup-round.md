# Cleanup round before the first real meeting (2026-10-31)

Six follow-ups from docs/HANDOVER.md "Open items" that could show up in the
maintainer's meeting on 2026-11-02. No spec change: SPEC.md §4 already describes the
intended behavior; these are bugs against it. Work directly on `main`, one commit per
task, no push.

## Global Constraints

- Read CLAUDE.md (repo root) first; its architecture, i18n, token and privacy rules bind.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before anything that writes `frontend/.next` (`pnpm build`, `pnpm lint`, `next lint`)
  run `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if something listens, skip that command and
  run `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit`
  instead, and say so in the report. `pnpm test:e2e` is always safe.
- `cargo fmt -p clueless-core` only (never `--all`). No new clippy warnings.
- New domain rules get a test in `crates/clueless-core/tests/`. Any change to a ts-rs
  DTO: run `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend bindings` and
  update `clueless.ts` and the mock (`src/mocks/engine.ts`, `src/mocks/clueless-mock.ts`);
  bump `MOCK_DB_VERSION` if the mock DB shape changes.
- After adding a migration: `touch crates/clueless-core/src/lib.rs`. Never edit an
  applied migration.
- Commit message: English, small, ends with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- In `docs/HANDOVER.md` "Open items", delete the bullet(s) the task fixes in the same
  commit.

## Task 1: Small fixes (toast dedupe, input-only mic switch, Replace guard)

Four small independent edits, one commit.

1. **Toast dedupe.** `frontend/src/components/shell/AppShell.tsx` shows a toast per
   `CAPTURE_ERROR_EVENTS` / `CAPTURE_WARNING_EVENTS` event. `transcription-error` is
   emitted once per failed chunk, so a run of failures stacks toasts. Pass sonner's
   `{ id: event }` (the event name) to both `toast.error` and `toast` there, so a
   repeat replaces the visible toast instead of stacking.
2. **`switch_mic` accepts outputs.** In
   `frontend/src-tauri/src/audio/recording_commands.rs` `switch_mic`, after
   `parse_audio_device`, reject a device whose `device_type` is not
   `DeviceType::Input` (`crate::audio::devices::configuration::DeviceType` or however it
   is imported there) with the existing `mic_unavailable` error, before the
   `input_device_enumerated` check. Add a unit test if `switch_mic`'s parsing can be
   tested without a running recording; otherwise factor the parse+check into a small
   fn and test that.
3. **Replace/Done double click.** `frontend/src/features/meetings/CorrectionPrompt.tsx`:
   while `replace()` or `finish()` is in flight, a second click must do nothing. Add a
   `busy` state, return early when busy, and disable both buttons while busy. Extend
   `frontend/tests/e2e/corrections.spec.ts` with a test that double-clicks Replace
   (use `window.__cluelessMockLatency` so the first call is still in flight) and
   asserts the toast says the replacement count once, not "Replaced in 0 lines".
4. **No-op apply_word writes activity.** In
   `crates/clueless-core/src/repo/corrections.rs` `apply_word`, when no segment changed
   and nothing was added to the word list, do not write the `transcript_corrected`
   activity row. Test in `crates/clueless-core/tests/corrections.rs`.

Verify: `cargo test -p clueless-core`, `cargo clippy -p clueless --lib`,
`cargo test -p clueless --lib` (filter to the new test is fine), the corrections e2e.

## Task 2: Refetch storm while recording

Every stored live segment emits `clueless://meeting-changed`, and AppShell calls
`notifyDataChanged()`, so every open query (lists, counts, the meeting page) refetches
once per segment while recording.

Fix (frontend only):
- `MeetingRoute.tsx` listens to `MEETING_CHANGED_EVENT` itself (only `inDesktop()`), and
  reloads its own query immediately when `payload.meetingId` is its `id`. The live
  transcript stays as live as today.
- AppShell's `MEETING_CHANGED_EVENT` listener no longer calls `notifyDataChanged()` per
  event: it throttles it to at most once per 2000 ms with a trailing call, so the last
  change always lands (lists and counts still update, at most 2 s late). Clear the
  pending timer on unmount.
- `RECORDING_STATUS_EVENT` keeps calling `notifyDataChanged()` directly (rare event).

Verify: tsc/lint per the Global Constraints and `pnpm test:e2e` (meetings + smoke).
The mock has no desktop events, so add no e2e test; describe a manual check in the
report instead.

## Task 3: Banner stays after undoing back to the original text

Today `analysis_outdated` is a flag: any correction sets it, and `undo` restores the old
value only if the meeting is untouched since (`updated_at == corrected_at`). Undoing
several corrections in turn leaves the banner on although the transcript is back to
what was analyzed.

Fix: make the flag mean "the transcript differs from what the analysis read".
- New migration (next timestamp in `crates/clueless-core/migrations/`):
  `ALTER TABLE meetings ADD COLUMN analyzed_transcript TEXT;` (NULL = unknown).
- When the analysis result is saved (`repo/suggestions.rs`, the `UPDATE meetings SET
  summary = …, analysis_outdated = 0` statement), also store the meeting's current
  transcript text as one string: the `text` of `meetings::current_segments` in order,
  joined with `\n`. Read it in the same transaction.
- In `repo/corrections.rs`, after `correct_segment`, `apply_word` (when it changed
  something) and `undo`, set `analysis_outdated` to
  `analyzed_transcript IS NULL || analyzed_transcript != <current transcript text>`
  through one helper that replaces `set_outdated(…, bool)` (it still bumps
  `updated_at`). NULL keeps today's behavior for meetings analyzed before this change
  (any correction marks them outdated, undo never clears it).
- Remove `was_outdated` and `corrected_at` from `CorrectionUndo` (no longer needed),
  regenerate the bindings, and update the mock so it follows the same rule (the mock
  keeps the analyzed text per meeting when its analysis "runs").
- Tests in `crates/clueless-core/tests/corrections.rs`: two corrections then two undos
  → not outdated; a correction, then a manual edit back to the original text → not
  outdated; a NULL `analyzed_transcript` stays outdated after undo. Update existing
  tests that relied on `was_outdated`/`corrected_at`. Extend
  `frontend/tests/e2e/corrections.spec.ts`: two corrections, undo both, the banner is
  gone.
- Check `tests/activity.rs` still passes; the new helper writes no extra activity.

## Task 4: Mic timeline gap during a swap

While the mic is closed for a swap (user switch or disconnect fallback), no mic audio
arrives. Nothing is padded, and the fine pass places mic samples by index in the
temporary mic file, so every later "Me" line sits earlier by the swap time. Live
segment times have the same drift (VAD time counts samples).

Fix in `frontend/src-tauri/src/audio/pipeline.rs`, mic channel only:
- Track, per `ChannelProcessor`, how many 16 kHz samples it has emitted since its first
  chunk. When a mic chunk arrives whose recording time is more than 0.5 s ahead of
  `offset_s + emitted / 16000`, first feed zeros covering the difference (through the
  same path as real audio, so both the sink and the VAD see them), then the chunk.
- Recording time must exclude pauses: chunks are dropped while paused
  (`RecordingState::send_audio_chunk`), and both temp files skip the pause, so a pause
  must not produce padding. Today `AudioChunk.timestamp` is
  `get_recording_duration()` (wall clock incl. pauses). Either stamp chunks with
  `get_active_recording_duration()` (check every reader of `AudioChunk.timestamp` and
  `offset_s` first, and say in the report what changes for live segment times), or
  subtract pause time some other way. Choose the smaller correct change and justify it
  in the report.
- Never pad backwards or drop audio when the mic runs ahead.
- Unit tests in `pipeline.rs`'s test module: a 3 s mic gap is padded with ~3 s of zeros
  in the sink output (±10 ms); small jitter (< 0.5 s) pads nothing; a pause-sized gap
  does not pad (per the chosen pause handling).

Verify: `cargo test -p clueless --lib` (pipeline tests), `cargo clippy -p clueless --lib`.
