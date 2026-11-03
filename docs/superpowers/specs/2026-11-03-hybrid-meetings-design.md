# Hybrid meetings: people in the room on the mic (2026-11-03)

## Why

Today the mic channel is always "Me" (SPEC §Speakers). In a hybrid meeting the
maintainer's laptop sits on the conference table and its mic hears everyone in the room
(this afternoon: 3 in the room, 2 on a link). Every in-room line becomes "Me", and an
in-room colleague's "jag tar det" becomes the maintainer's task. That is the failure
this change removes. Wrong attribution is worse than none: "unsure fields stay empty"
(SPEC §Analysis) applies here too.

How the link is heard in the room varies between meetings: through the room's
conference equipment (the system channel is then silent and all five voices are on the
mic), or through the laptop (the remote people are on the system channel and the mic
also hears their echo). Both must work with the same mode.

## What the maintainer decided

- **A per-meeting choice: Remote or Hybrid** ("Distans" / "Hybrid"). Remote is the
  default and behaves exactly as today. The choice can be changed until Stop.
- **In a Hybrid meeting the mic channel is diarized** like the system channel, into
  "Room 1…n" ("Rummet 1…n").
- **The app does not guess which room voice is the user.** Not by loudness, not by talk
  time. Every room voice, the user's included, is named in "Who's who?", where the user
  can pick themselves ("Me") for a room voice.
- Until a room voice is named, a suggestion where it commits has no person (the same as
  an unnamed system speaker today: assignee is the speaker; naming fills the person).
- **No voiceprints**, as today. Recognising the user's own voice from a stored sample
  was discussed and deferred: it would change the SPEC privacy decision and is the
  maintainer's call later.

## Goals

- In a Hybrid meeting no line, quote or suggestion is attributed to Me unless the user
  named that room voice Me.
- In-room colleagues can be named and get their own commitments, as remote speakers do.
- Both link setups (room equipment, laptop) give sensible speakers.
- Remote meetings are unchanged, bit for bit.

## Non-goals

- Guessing the user's voice; voiceprints; enrollment.
- Re-diarizing a finished meeting (the audio is deleted after the fine pass).
- Telling room voices from link voices that come out of the room's loudspeaker: with
  the link through room equipment, the remote people are "Room n" too. That is fine;
  the user names them.
- Live (during recording) speaker separation: live mic lines stay one speaker.
- The extraction eval set (`extract/eval.rs`) stays remote-only.

## Anti-goals

- A Hybrid meeting where a colleague's commitment silently lands on the user.
- Remote meetings getting extra "speakers" from diarizing a one-person mic (the
  over-splitting seen on 2026-11-02): the mic is diarized only in Hybrid.

## The design

### Data

- `meetings.hybrid INTEGER NOT NULL DEFAULT 0` (new migration in `clueless-core`),
  `Meeting.hybrid: bool` in the DTO, `UpdateMeetingInput.hybrid: Option<bool>`.
- Mic speakers: ordinal 0 stays the meeting's live mic speaker, created at meeting start
  with the Me person as today. Hybrid room voices are mic speakers with ordinals 1..n
  (the `meeting_speakers(channel, ordinal)` table already allows it).
- **"Me" is a person, not a channel.** Setting `hybrid` on a meeting clears the
  `person_id` of its mic ordinal-0 speaker; setting it back to Remote restores the Me
  person. Every place that today treats `channel == Mic` as Me instead uses the
  speaker's `person_id` (see "Places that assume mic = Me"). In a Remote meeting
  nothing changes, because ordinal 0 carries the Me person.
- `hybrid` can only be changed while the meeting's status is `recording` (afterwards the
  fine pass has already read it, or is about to). Other statuses: an invalid-input
  error. The change writes activity like any meeting update.

### Fine pass (`frontend/src-tauri/src/meetings/fine_pass.rs`)

- Remote: unchanged.
- Hybrid: the mic channel goes through the same diarization as the system channel. The
  diarizer runs over the whole mic audio; the mic's speech pieces (after the
  speaker-mode gate, when speaker mode applies) are cut at its turns like
  `system_pieces` does. Mic segments carry `speaker: Some(n)`.
- Without a diarizer, or when it fails or finds nobody, the mic is one speaker,
  "Room 1" (the same fallback as the system channel).
- Speaker mode and the echo filter work as today: with the link through the laptop the
  mic is still gated where the system channel speaks, so the echo of remote voices is
  not transcribed again. Any diarizer cluster that only held echo gets no pieces and
  disappears in renumbering. Known limit: with the link through the laptop but speaker
  mode not triggered (mic overlap under 60 %), short echo lines can survive as an extra
  "Room n"; the user names or ignores it. Several room voices that are really one person
  can all be named that person; there is no merge.
- `renumber_speakers` numbers each channel separately (mic 1..n, system 1..n).
- The diarizer is loaded once per fine pass and used for both channels.

### Storage (`repo/meetings.rs`)

- `replace_transcript`: a mic segment with `speaker: Some(n)` (n ≥ 1) goes to mic speaker
  n (created when missing, no person); `None` goes to ordinal 0 as today. Mic ordinals
  below 1 in `Some` are invalid, like system ones.
- `detail`: speakers without a segment in the current pass are left out, the mic
  ordinal-0 speaker included, except that a Remote meeting keeps its ordinal-0 speaker
  as today.

### Labels

- Mic speaker with a person: the person's name. Mic speaker without a person: "Room n"
  / "Rummet n" (ordinal ≥ 1), "Room" / "Rummet" for ordinal 0 (the live transcript of a
  Hybrid meeting, and the live/rough fallback when the fine pass fails). System
  speakers as today ("Speaker n" / "Talare n").
- The extraction transcript (`extract/chunk.rs`) labels unnamed room voices "Rummet n"
  (Swedish, like "Talare n" today), and `extract/owner.rs` accepts "rummet n" / "room n"
  as a speaker label for the quote's own mic speaker, like "talare n" for the system
  channel.
- The inbox's "only the speaker is known" chip shows "Rummet n" for a room voice.

### Places that assume mic = Me (all must follow the person instead)

- `extract/owner.rs` (two places), `extract/chunk.rs`, `repo/meetings.rs` (`detail`,
  `append_segment`, `replace_transcript`).
- Frontend: `Transcript.tsx` speaker names, `WhoIsWho.tsx`, inbox speaker label
  (`InboxPage.tsx` / `SuggestionRow.tsx`), the browser mock (`mocks/engine.ts`).

### UI

- **Recording view** (`RecordingView.tsx`): next to the language field, a house-control
  choice "Meeting" / "Möte": Remote / Hybrid ("Distans" / "Hybrid"), saved through
  `meetings.update(id, { hybrid })` like the language. Remote preselected for every new
  meeting.
- **"Who's who?"** lists unnamed speakers of both channels: room voices first ("Rummet
  1…n"), then link voices ("Talare 1…n"). For a room voice the person picker also offers
  Me; for a system speaker it does not (as today). It is shown while any speaker of
  either channel lacks a person and the user has not skipped it.
- Naming a room voice fills pending suggestions where it committed, exactly as for a
  system speaker (already keyed on `assignee_speaker_id`).

### Docs

- SPEC §Speakers: the mic is Me in a Remote meeting; in a Hybrid meeting it is diarized
  into "Room 1…n" and the user names every room voice, Me included. Data model:
  `meetings.hybrid`; `meeting_speakers` ordinals per channel. Recording view: the
  Remote/Hybrid choice.
- HANDOVER: a manual check for a Hybrid meeting (both link setups if possible).

## Constraints

- CLAUDE.md rules: commands typed and mirrored in the browser mock; activity log on
  every mutation; i18n en + sv; tokens only; house controls only.
- Migrations are additive (existing meetings become Remote).

## Left to the builder

- The exact house control for Remote/Hybrid (segmented buttons or `Select`), and its
  placement on narrow windows.
- How `fine_pass::run` is restructured to diarize both channels without duplicating
  `system_pieces`.
- Test shape, as long as each rule above has one.

## Calls made by Claude (not the maintainer)

- The choice lives on the recording view (next to the language) rather than before
  "Record" on the meetings list: a recording can start from the tray or the shortcut,
  where there is no form, and the view is the first thing shown after Record. It stays
  changeable until Stop, which covers "choose before".
- Room voices are listed before link voices in "Who's who?".
- Live lines in a Hybrid meeting are labelled "Rummet" rather than split live.
