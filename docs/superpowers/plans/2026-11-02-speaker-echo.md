# Speaker echo in the fine pass (2026-11-02)

The maintainer's first real meeting (2026-11-02, laptop speakers, no headphones) came
out with almost every line twice: the mic heard the speakers, so the mic channel was
45 pieces of 30 s covering the whole meeting, all labelled "Me". `drop_echo`
(`crates/clueless-core/src/extract/echo.rs`) removed nothing: it needs one system line
that covers half of a mic line, and system lines are 2–10 s while the mic pieces are
30 s. Two of five suggestions were attributed to "Me" although others said them.

Maintainer's decision (2026-11-02): in speaker mode, transcribe the mic only where the
system channel is silent. What the user says over someone else is lost; that is
accepted. With headphones nothing changes.

## Global Constraints

- Read CLAUDE.md (repo root) first; its rules bind.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Never run anything that writes `frontend/.next`. This task is Rust and docs only.
- `cargo fmt -p clueless-core` only (never `--all`); this task does not touch
  clueless-core code, so do not run it. No new clippy warnings: `cargo clippy -p
  clueless --lib` reports 60 warnings before this task and must report 60 after.
- Commit message: English, small, ends with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One commit. No push.

## Task 1: Speaker mode in the fine pass

All code changes are in `frontend/src-tauri/src/meetings/fine_pass.rs`.

1. **Regions once.** Split `split_speech` so the VAD regions of a channel can be
   computed once and reused: a fn that returns a channel's speech regions
   (`Vec<(i64, i64)>` in ms, with today's VAD-failure fallback of the whole channel and
   its `log::warn!`), and a fn that makes pieces from samples + regions (today's
   `spans` + slicing). `split_speech` keeps its signature and behavior (tests use it).
2. **Speaker mode.** Constants, each with a one-line doc comment like the existing ones:
   - `SPEAKER_MODE_OVERLAP: f64 = 0.6` — the mic has speech during at least this share
     of the system channel's speech time.
   - `ECHO_MARGIN_MS: i64 = 500` — system speech regions are widened by this much on
     both sides before the mic is cut (echo delay and room tail).
   A pure fn decides speaker mode from the two region lists: total system speech time
   0 → not speaker mode; otherwise (time where mic and system regions overlap) /
   (system speech time) ≥ `SPEAKER_MODE_OVERLAP`. Regions within one list may touch
   but do not overlap (VAD output, already de-overlapped by `spans`' rule — if they can
   overlap, merge them first).
   A pure fn returns the mic regions minus the system regions widened by
   `ECHO_MARGIN_MS`; parts shorter than `MIN_SLICE_MS` are dropped.
3. **`run`.** Read the system channel first (if its file exists) and compute its
   regions. Then the mic: compute its regions; if both channels exist and speaker mode
   holds, replace the mic regions with the gated ones and log once at info level:
   `Speaker mode: mic speech overlaps {:.0}% of system speech; the mic is transcribed only where the system channel is silent`.
   Build the mic pieces from the (possibly gated) regions, transcribe them as today,
   then drop the mic samples before the system channel's pieces are built. The system
   channel uses its already computed regions (no second VAD run) and the existing
   `system_pieces` diarization path — change `system_pieces` to take the speech pieces
   or regions instead of calling `split_speech` itself. Keep the `pause.wait()` calls
   where they are today (before the system channel's diarization and before every
   piece). `drop_echo` stays as the last step, unchanged.
   Update the doc comment of `run` to say what speaker mode does.
4. **Tests** in `fine_pass.rs`'s test module, on the pure fns (no audio):
   - speaker mode: mic regions covering most of the system speech → true; mic regions
     only in the system's silences (headset) → false; no system speech → false.
   - gating: mic `(0, 30_000)`, system `[(2_000, 8_000), (12_000, 20_000)]` → mic
     regions `[(0, 1_500), (8_500, 11_500), (20_500, 30_000)]`; a gap shorter than
     `MIN_SLICE_MS` after widening is dropped; mic speech entirely inside system speech
     → nothing.
   Existing tests (`fine_pass` and `meetings::queue`, including
   `fine_pass_labels_system_speakers_and_drops_mic_echo`) must still pass.
5. **Docs.**
   - `docs/SPEC.md` §Speakers, the bullet "A mic line that repeats a system line…":
     replace it with: "Without headphones the mic hears the speakers. When the mic has
     speech during at least 60 % of the system channel's speech (speaker mode), the
     fine pass transcribes the mic only where the system channel is silent (with 0.5 s
     margin), so what the user says over someone else is lost; headphones work best. In
     both modes a mic line that repeats a system line at the same time is dropped, but
     only for lines of four words or more, so short commitments ("jag tar det")
     survive."
   - `docs/HANDOVER.md`: under "Open items / follow-ups" add two bullets: (1) the live
     transcript still shows the echo as "Me" lines while recording without headphones
     (the fine pass replaces it); (2) the release app writes no log file (env_logger to
     stderr, lost when started from Finder), so manual check (g)'s `Mic gap of` grep and
     the new `Speaker mode` line can only be checked under `pnpm tauri:dev`. In "Manual
     checks" (g), add one sentence: without headphones, the fine transcript has no
     duplicated lines and "Me" has only what the user said.

Verify: `cargo test -p clueless --lib` (all pass; report the count),
`cargo clippy -p clueless --lib` (60 warnings, unchanged).
