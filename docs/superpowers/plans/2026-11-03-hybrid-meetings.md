# Hybrid meetings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-meeting Remote/Hybrid choice; in a Hybrid meeting the mic is diarized into
"Rummet 1…n" and no line or suggestion is the user's until the user names that voice Me.

**Architecture:** "Me" becomes a property of a speaker's person, not of the mic channel:
the mic ordinal-0 speaker carries the Me person in Remote meetings and none in Hybrid
ones, and every `channel == Mic ⇒ Me` shortcut reads the person instead. The fine pass
diarizes the mic like the system channel when the meeting is Hybrid; mic speakers get
ordinals 1..n. The UI adds the choice to the recording view and lists room voices in
"Who's who?".

**Tech Stack:** Rust (sqlx/SQLite in `clueless-core`, Tauri app crate `clueless`),
Next.js/React, ts-rs bindings, browser mock, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-03-hybrid-meetings-design.md` (read it first).

## Global Constraints

- Read `CLAUDE.md` (repo root) first; its rules bind (typed commands mirrored in the
  browser mock, activity log on every mutation, i18n en + sv with no literal strings in
  `src/features/**`, token-only styling, house controls from `@/features/ui` — never
  native controls).
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before `pnpm lint`/`pnpm build` (they write `frontend/.next`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if something listens, skip them and run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit`
  instead, and say so. `pnpm test:e2e` is always safe.
- `cargo fmt -p clueless-core` only (never `--all`). `clueless-core` is `-D warnings`;
  the app crate has 60 clippy warnings (`cargo clippy -p clueless --lib`), no new ones.
- Labels, exactly: unnamed mic speaker n ≥ 1 → sv "Rummet {n}", en "Room {n}"; unnamed
  mic ordinal 0 → sv "Rummet", en "Room"; the extraction transcript always uses the
  Swedish "Rummet n" (as it uses "Talare n"). Choice labels: sv "Möte" / "Distans" /
  "Hybrid", en "Meeting" / "Remote" / "Hybrid".
- Remote meetings must behave exactly as today; existing tests stay green unless a task
  says which fixture changes and why.
- Commit messages in English, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One commit per task. No push.

## Review Focus

- Switching Hybrid on and back off during one recording: the mic ordinal-0 speaker ends
  with the Me person again and the live lines read "Me" (Task 1 test).
- A Hybrid meeting whose fine pass fails keeps the live transcript: its mic lines are
  "Rummet" and a "jag tar det" there gets no person (Task 2 test on the rough path via an
  ordinal-0 speaker without person).
- Naming a room voice Me fills that voice's pending suggestions with the Me person
  (Task 1 test).
- A Hybrid meeting without a diarizer: the mic is one speaker, ordinal 1 (Task 3 test).
- A Remote meeting where nobody spoke on the mic still lists its mic speaker, as today
  (Task 1 test).

---

### Task 1: Hybrid in the data model and speaker naming (`clueless-core`)

**Files:**
- Create: `crates/clueless-core/migrations/20261103000000_hybrid.sql`
- Modify: `crates/clueless-core/src/model.rs` (`Meeting`, `UpdateMeetingInput`),
  `crates/clueless-core/src/repo/meetings.rs` (`update`, `detail`, `replace_transcript`,
  `assign_speaker`)
- Regenerate: `frontend/src/bindings/` (`pnpm --dir … bindings`)
- Modify: `frontend/src/mocks/engine.ts` (mirror every rule below)
- Test: `crates/clueless-core/tests/meetings.rs`

**Interfaces:**
- Produces: `Meeting.hybrid: bool` (TS `hybrid: boolean`);
  `UpdateMeetingInput.hybrid: Option<bool>` (TS `hybrid?: boolean`); mic speakers with
  ordinal ≥ 1 created by `replace_transcript` for `FineSegment { channel: Mic, speaker: Some(n) }`.
  Changing `hybrid` outside `recording` → `CoreError::invalid("hybrid_locked", …)`
  (the UI only offers the choice while recording, so no translated message is needed).

- [ ] **Step 1: Write the failing tests** in `tests/meetings.rs`:
  - `hybrid_defaults_to_false_and_toggles_the_mic_person`: a new meeting has
    `hybrid == false` and its mic speaker has the Me person; `meeting_update { hybrid: Some(true) }`
    → `hybrid == true`, the mic ordinal-0 speaker's `person_id` is `None`, and the
    activity payload tracks `hybrid`; `Some(false)` again → the mic speaker has the Me
    person again.
  - `hybrid_is_locked_after_recording`: after `s.meeting_end(id)` (status leaves
    `recording`), updating
    `hybrid` fails with code `hybrid_locked`; updating the title still works.
  - `hybrid_transcript_creates_room_speakers`: on a Hybrid meeting,
    `replace_transcript` with mic segments `Some(1)`, `Some(2)`, `Some(1)` and a system
    `Some(1)` → `detail.speakers` holds mic ordinals 1 and 2 (no person), system 1, and
    **no** mic ordinal-0 speaker (it has no segment); mic `Some(0)` is rejected with
    `invalid_speaker`.
  - `remote_mic_speaker_is_listed_without_lines` : a Remote meeting with only system
    fine segments still lists the mic ordinal-0 speaker (today's behavior).
  - `room_voice_can_be_named_me_and_fills_suggestions`: Hybrid meeting, room voice 1
    with a pending suggestion whose `assignee_speaker_id` is that voice (insert it the
    way `tests/suggestions.rs` does) → `speaker_assign(voice, Some(me))` succeeds and the
    suggestion's `assignee_person_id` is Me; once every room and system voice with
    segments is named, `speakers_done` is true.
  - Replace `mic_speaker_cannot_be_assigned` with
    `remote_mic_speaker_cannot_be_assigned` (same assertions; it is a Remote meeting).
- [ ] **Step 2: Run** `cargo test -p clueless-core --test meetings` — the new tests fail.
- [ ] **Step 3: Implement.**
  - Migration: `ALTER TABLE meetings ADD COLUMN hybrid INTEGER NOT NULL DEFAULT 0;`
  - `update`: `hybrid` tracked in `Changes`; changing it on a meeting whose status is not
    `recording` → `CoreError::invalid("hybrid_locked", "…")`; on change, set the mic
    ordinal-0 speaker's `person_id` to `NULL` (Hybrid) or the Me person (Remote) in the
    same transaction.
  - `replace_transcript`: `(Mic, Some(n))` with n ≥ 1 → mic speaker n (created without
    person when missing); `(Mic, None)` → ordinal 0 as today; mic `Some(n < 1)` →
    `invalid_speaker`.
  - `detail`: keep a speaker when it has a segment in the current pass, or when it is
    the mic ordinal-0 speaker of a Remote meeting.
  - `assign_speaker`: a mic speaker may be named only when the meeting is Hybrid
    (otherwise `invalid_speaker` as today); the "done" query counts unnamed speakers of
    both channels that have segments in the current pass.
  - Mock (`engine.ts`): the same field, default, lock, mic-person toggle, `detail`
    filter and naming rule. The `speakerOf` helper and the `recording_stop` canned
    transcript are not changed in this task.
- [ ] **Step 4: Run** `cargo test -p clueless-core` (all green), `cargo clippy -p clueless-core --all-targets`,
  `cargo fmt -p clueless-core`, `pnpm --dir … bindings`, `pnpm --dir … exec tsc --noEmit`,
  `pnpm --dir … test:e2e` (all green).
- [ ] **Step 5: Commit** — "Meetings: hybrid flag; the mic is Me only in remote meetings; room voices can be named".

### Task 2: Extraction reads Me from the speaker's person (`clueless-core`)

**Files:**
- Modify: `crates/clueless-core/src/extract/owner.rs`, `crates/clueless-core/src/extract/chunk.rs`,
  `crates/clueless-core/src/extract/eval.rs` (fixture: mic speaker gets the Me person)
- Test: `crates/clueless-core/tests/extract.rs`

**Interfaces:**
- Consumes: mic speakers with ordinal ≥ 1 and mic ordinal 0 without person (Task 1).
- Produces: nothing new; `resolve_owner` and `speaker_name` behave per the rules below.

- [ ] **Step 1: Write the failing tests** in `tests/extract.rs`. First change the
  `ctx()` fixture's `speaker("sp-mic", Channel::Mic, 0, None)` to
  `Some("p-me")` (production gives the mic ordinal-0 speaker the Me person; the fixture
  never did). Add room speakers `sp-room1` (Mic, 1, None) and `sp-room2` (Mic, 2, Some(<a non-Me person in the fixture>))
  where a test needs them. Tests:
  - `room_voice_commitment_goes_to_the_room_speaker`: quote by `sp-room1`, owner
    `"speaker"` → `Owner::Speaker("sp-room1")`; owner `"Rummet 1"` → the same; owner
    `"Room 1"` → the same.
  - `named_room_voice_commitment_goes_to_its_person`: quote by `sp-room2`, owner
    `"speaker"` → `Owner::Person(<that person>)`.
  - `unnamed_live_mic_is_not_me`: a mic ordinal-0 speaker without person (Hybrid live
    transcript), owner `"speaker"` → `Owner::Speaker(<its id>)`, never `p-me`.
  - `room_label_of_another_voice_is_unknown`: quote by `sp-room1`, owner `"Rummet 2"`
    → `Owner::Unknown`; owner `"Talare 1"` → `Owner::Unknown`.
  - `chunks_name_room_voices`: the chunk transcript names `sp-room1` lines
    "Rummet 1", an unnamed mic ordinal-0 line "Rummet", `sp-mic` (Me) lines by the Me
    person's display name (as today).
- [ ] **Step 2: Run** `cargo test -p clueless-core --test extract` — the new tests fail.
- [ ] **Step 3: Implement.** `owner.rs`: the speaker's person decides (`Some(p)` →
  `Person(p)`, `None` → `Speaker(id)`) for both channels, and `speaker_person` is the
  speaker's `person_id` for both; `speaker_label` returns `(Channel, i64)` and accepts
  "talare|speaker n" → System, "rummet|room n" → Mic; `own_label` compares channel and
  ordinal. `chunk.rs` `speaker_name`: person name if any, else "Rummet {n}" / "Rummet"
  (mic, n ≥ 1 / 0) or "Talare {n}" (system). `eval.rs`: the mic speaker carries
  `me_person_id` so the eval set keeps mic = Me.
- [ ] **Step 4: Run** `cargo test -p clueless-core` (all green — the eval gate test
  included), clippy, `cargo fmt -p clueless-core`, then `cargo test -p clueless --lib`
  (the analysis tests in `frontend/src-tauri/src/meetings/analysis/mod.rs` must stay
  green; report the count).
- [ ] **Step 5: Commit** — "Extraction: Me comes from the speaker's person; room voices are Rummet n".

### Task 3: The fine pass diarizes the mic in Hybrid meetings (app crate)

**Files:**
- Modify: `frontend/src-tauri/src/meetings/fine_pass.rs` (`run`, `system_pieces` →
  a channel-neutral name, `renumber_speakers`)
- Test: `frontend/src-tauri/src/meetings/fine_pass.rs` (unit), `frontend/src-tauri/src/meetings/queue.rs` (one end-to-end test)

**Interfaces:**
- Consumes: `meeting.hybrid` (Task 1), `FineSegment { channel: Mic, speaker: Some(n) }` accepted by `replace_transcript` (Task 1).
- Produces: in Hybrid, mic `FineSegment`s with `speaker: Some(1..n)`; in Remote, `None` as today.

- [ ] **Step 1: Write the failing tests.**
  - `fine_pass.rs` `speakers_are_renumbered_per_channel`: segments mic `Some(3)`, system
    `Some(5)`, mic `Some(7)`, system `Some(2)`, mic `None` in time order →
    mic `Some(1)`, system `Some(1)`, mic `Some(2)`, system `Some(2)`, mic `None`. The
    existing `speakers_are_renumbered_without_gaps` stays green.
  - `queue.rs` `hybrid_meeting_diarizes_the_mic`: with the existing `TwoTurns` test
    diarizer and a mic channel written by the existing helpers (system channel absent,
    i.e. link through room equipment), a Hybrid meeting's fine transcript has mic
    segments from two room speakers (ordinals 1 and 2) and no ordinal-0 mic speaker in
    `detail`; the same audio in a Remote meeting gives mic segments on ordinal 0 (today).
  - `queue.rs` `hybrid_without_diarizer_is_one_room_voice`: the default test loader
    (no models) → every mic segment is ordinal 1.
- [ ] **Step 2: Run** `cargo test -p clueless --lib fine_pass` and `… queue` — the new tests fail.
- [ ] **Step 3: Implement.** Load nothing new: `run` already receives the diarizer once.
  In Hybrid, the mic's pieces (after the speaker-mode gate, unchanged) are cut at the
  diarizer's turns over the whole mic audio, exactly as the system channel's are; pass
  `Some(speaker)` into `transcribe_pieces`. The log lines of the diarization fallback
  name the channel. `renumber_speakers` numbers mic and system separately, each in
  order of first appearance. Confirm the `Meeting` that `ProcessingQueue::fine_pass`
  passes in is read after Stop (so it carries the final `hybrid`); if not, read it.
- [ ] **Step 4: Run** `cargo test -p clueless --lib` (all green; report the count),
  `cargo clippy -p clueless --lib` (60).
- [ ] **Step 5: Commit** — "Fine pass: the mic is diarized into room voices in hybrid meetings".

### Task 4: Remote/Hybrid choice, room labels, "Who's who?", docs (frontend + docs)

**Files:**
- Modify: `frontend/src/features/meetings/RecordingView.tsx`,
  `frontend/src/features/meetings/Transcript.tsx` (speaker names),
  `frontend/src/features/meetings/WhoIsWho.tsx`,
  `frontend/src/features/inbox/InboxPage.tsx` + `SuggestionRow.tsx` (speaker chip),
  `frontend/src/mocks/engine.ts` (`recording_stop` canned transcript in Hybrid),
  `frontend/src/i18n/` (en + sv), `docs/SPEC.md`, `docs/HANDOVER.md`
- Test: `frontend/tests/e2e/meetings.spec.ts`

**Interfaces:**
- Consumes: `Meeting.hybrid`, `meetings.update(id, { hybrid })` (Task 1); room speakers
  are `MeetingSpeaker` with `channel: 'mic'`, `ordinal ≥ 1`.

- [ ] **Step 1: Write the failing e2e test** `hybrid meeting names room voices` in
  `meetings.spec.ts`: start a recording, the "Meeting"/"Möte" choice shows Remote
  selected; choose Hybrid; the live mic line (if the mock shows one) reads "Room"; stop
  → the meeting page's "Who's who?" lists "Room 1" and "Room 2" (before "Speaker 1"),
  the transcript shows "Room 1"; the picker for "Room 1" offers Me; picking Me makes
  that line read as Me. And: a Remote recording (default) shows no Room speakers and
  its mic line reads Me (today's behavior).
- [ ] **Step 2: Run** `pnpm --dir … test:e2e -g "hybrid"` — fails.
- [ ] **Step 3: Implement.**
  - `RecordingView`: next to the language field a house-control choice
    (`meetings.recording.mode` "Meeting"/"Möte"; options `meetings.recording.remote`
    "Remote"/"Distans", `meetings.recording.hybrid` "Hybrid"/"Hybrid"), saved like the
    language (optimistic, reverted on failure).
  - One shared label rule (used by `Transcript`, `WhoIsWho`, the inbox chip): person →
    name; mic without person → `meetings.transcript.room` "Room {{n}}"/"Rummet {{n}}"
    for n ≥ 1, `meetings.transcript.roomLive` "Room"/"Rummet" for 0; system →
    `meetings.transcript.speaker` as today.
  - `WhoIsWho`: lists unnamed-or-named speakers of both channels except the Remote mic
    ordinal 0, room voices first; Me is offered in the picker for mic speakers only;
    `needsWhoIsWho` true while any listed speaker lacks a person.
  - Inbox chip: room voice → the room label instead of "Talare n" (pass the channel
    along with the ordinal).
  - Mock `recording_stop`: when the meeting is Hybrid, the canned mic line(s) go to mic
    speakers ordinal 1 and 2 (created without person) instead of ordinal 0.
  - Docs: SPEC §Speakers, data model (`meetings.hybrid`; `meeting_speakers` ordinals per
    channel: mic 0 = live/Me, mic 1..n = room voices), recording view (the choice),
    "Who's who?" (room voices, Me offered). HANDOVER: manual check for a Hybrid meeting
    (link via room equipment and via the laptop), and the known limit from the spec
    (short echo lines can survive as an extra "Rummet n" when speaker mode does not
    trigger).
- [ ] **Step 4: Run** tsc/lint per the Global Constraints, `pnpm --dir … check:i18n`,
  `pnpm --dir … check:style`, `pnpm --dir … test:e2e` (all green).
- [ ] **Step 5: Commit** — "Meetings: Remote/Hybrid choice while recording; room voices in Who's who and the transcript".
