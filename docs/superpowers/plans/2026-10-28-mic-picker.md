# Microphone Picker in the Meeting Views — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user choose which microphone records (e.g. headset vs. built-in) directly in the meeting views — before starting and while recording — without stopping the recording.

**Architecture:** Before a recording the picker saves the existing `preferred_mic_device` preference (the same one Settings → Recording uses). During a recording a new typed command `recording_switch_mic` asks the recorder to hot-swap the mic stream, reusing the legacy hot-swap path (`perform_mic_hot_swap_task` in `audio/recording_commands.rs`, built for Bluetooth disconnects); the pipeline, the meeting and the temp-audio writer stay the same. The UI is one shared `MicPicker` component.

**Tech Stack:** Rust (Tauri 2, cpal, tokio), clueless-core model types (ts-rs), Next.js 14 + React 18, Tailwind tokens, react-i18next, Playwright.

**Spec:** maintainer request 2026-10-28 (this conversation): "Man kanske har ett headset och datormikrofonen och vill välja vilken som ska användas … det borde gå att välja direkt i mötesvyn"; chosen option: before **and** during the meeting. Phase 2 design for context: `docs/superpowers/specs/2026-10-23-phase-2-meetings-design.md` §5 (flow), §8 (mic = "Me").

## Global Constraints

- CLAUDE.md rules: typed commands in `meetings/commands.rs` + `lib.rs` + `CluelessCommands`/`COMMAND_NAMES` + browser mock (drift test); ts-rs types in clueless-core; i18n en + sv for every string; tokens only.
- Audio still goes only to `<app cache>/recording-tmp/<meeting_id>/`; a switch keeps appending to the same `mic.f32` (`ChannelWriter::create` truncates — never re-create it).
- The mic channel stays "Me"; mic and system stay separate channels.
- Device values use the stored format of the preferences: `"<name> (input)"`; `None`/empty = system default.
- Working rules for agents: no `cd`, no command chains, one plain command per Bash call; check port 3118 before `pnpm build`.

## Review Focus

1. **The new mic has a different sample rate** (Bluetooth headset 16 kHz vs. built-in 48 kHz) → live transcription and `mic.f32` must stay correct 16 kHz audio. Test in Task 1 (`mic_channel_follows_a_new_sample_rate`) + manual check.
2. **The chosen device was unplugged since the list loaded** → `mic_unavailable`, the current mic keeps recording, the picker snaps back with a translated toast. Test in Task 1 (`failed_switch_keeps_the_current_mic`) and Task 2 (e2e).
3. **The user picks while the automatic disconnect fallback is running** (`MIC_SWAP_IN_PROGRESS`) → `mic_switch_busy`, no overlapping swap. Test in Task 1.
4. **Switching while paused** → allowed; the recording stays paused and resumes on the new mic. Test in Task 1.
5. **Choosing in Settings → Recording during a recording** → only saves the preference for the next recording (the recording view's picker is the one that switches now); the two pickers show the same saved value. Test in Task 2.

---

## File map

```
crates/clueless-core/src/model.rs                 RecordingStatus.mic_device (Task 1)
frontend/src-tauri/src/audio/recording_commands.rs  pub switch_mic() around the hot-swap (Task 1)
frontend/src-tauri/src/audio/pipeline.rs          mic resampler follows a new input rate, if needed (Task 1)
frontend/src-tauri/src/meetings/recorder.rs       Capture::switch_mic, Recorder::switch_mic (Task 1)
frontend/src-tauri/src/meetings/commands.rs       recording_switch_mic (Task 1)
frontend/src/lib/api/clueless.ts, mocks/*         command + mock (Task 1)
frontend/src/features/meetings/MicPicker.tsx      shared picker (Task 2)
frontend/src/features/meetings/useAudioDevices.ts shared device/prefs hook (Task 2)
frontend/src/features/settings/RecordingSettings.tsx  uses the hook (Task 2)
frontend/src/features/meetings/{MeetingsPage,RecordingView}.tsx  place the picker (Task 2)
```

### Task 1: Switch the microphone of a running recording

**Files:**
- Modify: `crates/clueless-core/src/model.rs:1135` (`RecordingStatus`), `frontend/src-tauri/src/audio/recording_commands.rs:455-660` (hot-swap section), `frontend/src-tauri/src/meetings/recorder.rs:39-49, 231-330, 540-570` (trait, recorder, fake), `frontend/src-tauri/src/meetings/commands.rs`, `frontend/src-tauri/src/lib.rs` (`generate_handler!`), `frontend/src/lib/api/clueless.ts`, `frontend/src/mocks/engine.ts`, `frontend/src/mocks/clueless-mock.ts`; possibly `frontend/src-tauri/src/audio/pipeline.rs` (see Step 3)
- Test: `meetings/recorder.rs` tests, `audio/pipeline.rs` tests

**Interfaces:**
- Produces (core): `RecordingStatus { meeting_id, paused, started_at, mic_device: Option<String> }` — the active mic in stored format, `None` = system default; regenerate bindings.
- Produces (audio): `pub async fn switch_mic<R: Runtime>(app: &AppHandle<R>, device: Option<String>) -> Result<String, CommandError>` in `recording_commands.rs` — resolves `None` to `default_input_device()`, strips the `" (input)"` suffix for the device lookup (check what `do_mic_swap` expects and match it), takes the `MIC_SWAP_IN_PROGRESS` guard (already set → `mic_switch_busy`), calls `perform_mic_hot_swap_task`, returns the active device in stored format. Errors: `not_recording`, `mic_unavailable`, `mic_switch_busy`.
- Produces (recorder): `Capture::switch_mic(&self, device: Option<String>) -> Result<String, CommandError>`; `Recorder::switch_mic(&self, device: Option<String>) -> Result<RecordingStatus, CommandError>` — idle → `not_recording`; on success saves `preferred_mic_device` (same store as Settings: `recording_preferences`), updates the status snapshot's `mic_device`, emits `clueless://recording-status`; on error leaves status and preference unchanged.
- Produces (command): `recording_switch_mic(device: Option<String>) -> RecordingStatus` in `meetings/commands.rs` (+ `COMMAND_NAMES`, `lib.rs`, `CluelessCommands`, `clueless.recording.switchMic`, mock with the same codes). `recording_start` fills `mic_device` with the mic actually opened.

- [ ] **Step 1: Write the failing tests** (fake capture in `recorder.rs`; it records switch calls and can be told to fail or report busy):
  - `switch_mic_keeps_the_meeting_and_writer` — start, `switch_mic(Some("Jabra Evolve2 65 (input)"))` → same `meeting_id`, status `Recording`, `mic_device == Some("Jabra Evolve2 65 (input)")`, the fake saw exactly one switch, `meetings_list().len() == 1`, the mic `ChannelWriter` was created once (count creates in the fake sink).
  - `switch_mic_when_idle_is_not_recording` → `code == "not_recording"`.
  - `failed_switch_keeps_the_current_mic` — fake fails with `mic_unavailable` → error returned, `mic_device` unchanged, preference unchanged.
  - `switch_while_fallback_runs_is_busy` — fake returns `mic_switch_busy` → error, no second switch call.
  - `switch_while_paused_stays_paused` → status `paused == true`, new `mic_device`.
  - `mic_channel_follows_a_new_sample_rate` (`pipeline.rs`) — feed mic chunks at 48 kHz, then at 16 kHz (as after a swap) → every chunk sent to transcription is 16 kHz and the sink got ≈ the right number of samples for each segment (±1 %).
- [ ] **Step 2: Run** `cargo test -p clueless --lib meetings::recorder audio::pipeline` → the new tests FAIL (missing methods / wrong rate).
- [ ] **Step 3: Implement.** Reuse `perform_mic_hot_swap_task` (don't copy its locking). If the pipeline's mic `ChannelProcessor` resampler is fixed to the start rate, rebuild only that channel's resampler when a chunk arrives with a different input rate (keep VAD state and the sink); if it already adapts, keep the test as the guard.
- [ ] **Step 4: Run** `cargo test -p clueless --lib` (drift test included), `cargo test -p clueless-core`, `cargo clippy -p clueless --all-targets` (no new warnings), `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend bindings` → PASS / no new warnings.
- [ ] **Step 5: Commit** `Switch the microphone of a running recording`.

### Task 2: Mic picker before and during a meeting

**Files:**
- Create: `frontend/src/features/meetings/MicPicker.tsx`, `frontend/src/features/meetings/useAudioDevices.ts`
- Modify: `frontend/src/features/settings/RecordingSettings.tsx:14-75` (use the hook; behaviour unchanged), `frontend/src/features/meetings/MeetingsPage.tsx` (next to "Spela in"), `frontend/src/features/meetings/RecordingView.tsx` (controls row), `frontend/src/i18n/locales/{en,sv}.json`, `frontend/src/mocks/tauri/core.ts` (device list), `frontend/tests/e2e/meetings.spec.ts`, `frontend/tests/screens/screens.spec.ts`

**Interfaces:**
- Consumes: `audioDevices.list/getPrefs/setPrefs` (`frontend/src/lib/desktop.ts:147-151`), `clueless.recording.switchMic` and `RecordingStatus.micDevice` (Task 1), `useRecording()`.
- Produces: `useAudioDevices(): { inputs: AudioDevice[]; prefs: DevicePrefs | undefined; failed: boolean; setMic(value: string | null): Promise<void>; reload(): void }` (stored format `"<name> (input)"`, the same `stored()` helper moved here); `MicPicker({ mode: 'before' | 'during' })` — `before`: `setMic`; `during`: `clueless.recording.switchMic(value)`, shows `status.micDevice`, disables itself while a switch runs, on error toasts `errors.<code>` and snaps back.
- Copy: label "Mikrofon"/"Microphone"; first option "Systemets standard"/"System default" (reuse `settings.recording.systemDefault`); new error keys `errors.mic_unavailable`, `errors.mic_switch_busy` if not present; an unplugged saved device keeps its place in the list (as Settings does today). The list reloads when the picker opens so a newly plugged headset appears.
- Mock: device list includes "MacBook Pro-mikrofon (input)" and "Jabra Evolve2 65 (input)"; `recording_switch_mic` returns `not_recording` when idle and `mic_unavailable` for a device not in the list (`window.__cluelessMockUnplugged`).

- [ ] **Step 1: Write the failing e2e tests:** `picks a microphone before recording` (choose Jabra on the meetings page → reload → still Jabra; Settings → Recording shows Jabra), `switches microphone during a recording` (start → choose Jabra in the recording view → status shows Jabra, timer still running, stop works), `an unplugged microphone shows an error and keeps the current one` (`__cluelessMockUnplugged`), `settings change during a recording only saves the preference` (Review Focus 5).
- [ ] **Step 2: Run** `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e` → new tests FAIL.
- [ ] **Step 3: Implement** the hook, the picker, the two placements (recording view: fits at 360–400 px, no horizontal scroll), and switch RecordingSettings to the hook.
- [ ] **Step 4: Run** `build` (check port 3118 first), `lint`, `check:style`, `check:i18n`, `test:e2e`, `test:screens` (update `12-meetings`, `13-recording`, the 400×800 shot; look at them) → all PASS.
- [ ] **Step 5: Commit** `Choose the microphone in the meeting views`.

### Manual check (maintainer, release app)
Start a recording on the built-in mic, switch to the headset mid-sentence and back; the live lines keep coming under "Jag", the fine transcript has no gap or chipmunk/slow audio at the switch, and nothing is written outside the temp dir. Unplug the headset while it's selected → the app falls back to the built-in mic with a toast.
