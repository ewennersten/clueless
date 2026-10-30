# Transcript Corrections and Word List — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user fix misheard words (names, terms) in a meeting's transcript — one line or everywhere in the meeting — then re-run the analysis, and keep a word list that the fine-pass transcription is told to expect.

**Architecture:** clueless-core gets a `vocabulary` table, a `meetings.analysis_outdated` flag, pure word-matching/prompt functions and Store methods for correcting segments (with quote rewrites and a returned undo record). The app crate exposes them as typed commands and feeds a prompt built from the word list + People to Whisper's `initial_prompt` in the fine pass. The meeting page gets in-place line editing with a correction prompt, an undo toast and an "analysis outdated" banner; Settings gets the word list.

**Tech Stack:** Rust (sqlx, ts-rs, whisper-rs), Tauri 2, Next.js 14 + React 18, Tailwind tokens, react-i18next, sonner toasts, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-30-transcript-corrections-design.md`

## Global Constraints

- CLAUDE.md: Rust owns persistence (sqlx migration in `crates/clueless-core/migrations`, one Store method per command, `activity_log` in the same transaction); new commands in `clueless_commands.rs` `commands!` + `CluelessCommands`/`COMMAND_NAMES` in `frontend/src/lib/api/clueless.ts` + the browser mock in the same change (drift test); ts-rs DTOs (run `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend bindings`); errors are `CommandError { code, message }`; i18n en + sv for every string; token-only styling; no new network host. After adding a migration, `touch /Users/eliaswennersten/Developer/clueless/crates/clueless-core/src/lib.rs` so `sqlx::migrate!` picks it up.
- House controls only (maintainer rule "Inga gränssnitt som är standard för mac"): `Button`, `IconButton`, `TextInput`, `Checkbox` from `frontend/src/features/ui.tsx`; a multi-line editor is a token-styled `<textarea>` with `resize-none` (no native resize grip); no native popups, spinners or search "x".
- Keyboard and screen reader: every new control is reachable by Tab, has an accessible name and shows the global focus ring; single-key shortcuts must not fire while a line is being edited (`isTypingTarget` in `frontend/src/features/keyboard.ts` already covers TEXTAREA/INPUT).
- Works at 360–400 px wide (no horizontal scroll).
- Accepted tasks' own fields (title, description, assignee, due date, board) are never changed by a correction.
- The analysis never starts by itself after a correction.
- Agents: never `cd` (not even inside heredocs/scripts), no command chains, one plain command per Bash call with absolute paths; check `lsof -i :3118` before `pnpm build`; never `rm` .next; never push.

## Review Focus

1. **Swedish words and punctuation around them** — "Ana," / "Ana." / "(Ana)" / "Ana:s" match "Ana"; "Anas", "Banan" and "ana" inside another word do not; å/ä/ö count as letters. Test in Task 1 (`whole_word_matching`).
2. **Capitalisation** — replacing "ana" → "Anna" where an occurrence starts a sentence ("Ana sa…") or is lower-case keeps a sensible first letter. Test in Task 1 (`replacement_follows_first_letter_case`).
3. **Undo after the world moved on** — undo after a re-run deleted the pending suggestions it rewrote, or after the user edited the same line again, must not fail or resurrect deleted rows. Test in Task 1 (`undo_tolerates_missing_rows`).
4. **Editing a meeting that is still processing** — the fine pass would overwrite the edit; the command refuses with `busy` and the UI doesn't offer editing. Test in Task 1 (`correct_refuses_while_processing`) and Task 3 (e2e).
5. **The prompt makes things worse** — too long, duplicated names, or echoed on silence. Cap, dedupe and trim order are unit-tested in Task 2 (`prompt_caps_and_dedupes`); echo is the maintainer's manual check.

---

### Task 1: Core — corrections, word list, outdated flag, commands + mock

**Files:**
- Create: `crates/clueless-core/migrations/20261030000000_corrections.sql`, `crates/clueless-core/src/repo/corrections.rs`, `crates/clueless-core/src/correct.rs` (pure matching), `crates/clueless-core/tests/corrections.rs`
- Modify: `crates/clueless-core/src/model.rs` (DTOs, `Meeting.analysis_outdated`), `crates/clueless-core/src/repo/mod.rs`, `crates/clueless-core/src/repo/meetings.rs` (select the new column; `apply_analysis` clears it), `crates/clueless-core/src/store.rs`, `crates/clueless-core/src/lib.rs`, `frontend/src-tauri/src/clueless_commands.rs`, `frontend/src-tauri/src/lib.rs` (`generate_handler!`), `frontend/src/lib/api/clueless.ts`, `frontend/src/mocks/engine.ts`, `frontend/src/mocks/clueless-mock.ts`

**Interfaces:**
- Migration: `CREATE TABLE vocabulary (id TEXT PRIMARY KEY, text TEXT NOT NULL, created_at TEXT NOT NULL)` with a unique index on `lower(text)`; `ALTER TABLE meetings ADD COLUMN analysis_outdated INTEGER NOT NULL DEFAULT 0`.
- Pure (`correct.rs`): `pub fn word_change(old: &str, new: &str) -> Option<WordChange>` — the single contiguous run of words that differs (by whole words, Unicode letters/digits; punctuation is not part of a word), `None` if nothing or more than one run changed; `pub fn count_word(text: &str, from: &str) -> usize`; `pub fn replace_word(text: &str, from: &str, to: &str) -> String` — whole-word, case-insensitive; each occurrence whose first letter is upper-case gets `to` with an upper-case first letter, otherwise `to` as typed.
- DTOs (ts-rs, camelCase): `WordChange { from: String, to: String }`; `SegmentCorrection { segment: Segment, change: Option<WordChange>, others: i64 /* other occurrences of change.from in this meeting */, undo: CorrectionUndo }`; `Correction { segments: Vec<Segment>, undo: CorrectionUndo }`; `CorrectionUndo { meeting_id: String, segments: Vec<TextRestore>, items: Vec<TextRestore>, suggestions: Vec<TextRestore>, vocabulary_id: Option<String>, was_outdated: bool }`; `TextRestore { id: String, text: String }`; `VocabularyEntry { id: String, text: String }`; `VocabularyState { entries: Vec<VocabularyEntry>, left_out: Vec<String> }` (`left_out` is filled by Task 2; Task 1 returns it empty).
- Store methods → commands (same names in `commands!`, `CluelessCommands`, mock):
  - `segment_correct(segment_id: String, text: String) -> SegmentCorrection` — sets the segment text (trimmed); rewrites `quote_text` of `meeting_items` and `suggestions` (any status) whose `quote_segment_id` is this segment, using `replace_word` with the `word_change` when there is one (otherwise quotes untouched); sets `analysis_outdated = 1`; activity `meeting/<id>/transcript_corrected`. Errors: `not_found`, `empty_text`, `busy` (meeting status `recording|waiting|processing`), `unchanged`.
  - `transcript_apply_word(meeting_id: String, change: WordChange, add_to_vocabulary: bool) -> Correction` — replaces `change.from` → `change.to` in every segment of the meeting's current transcript and in the quotes of items/suggestions in those segments; when `add_to_vocabulary`, inserts `change.to` unless already present (case-insensitive) and records its id in the undo; sets `analysis_outdated`; one activity entry. Errors: `not_found`, `busy`.
  - `transcript_correction_undo(undo: CorrectionUndo) -> Vec<Segment>` — restores the texts that still exist (missing ids are skipped), deletes `vocabulary_id` if set, restores `analysis_outdated = was_outdated`; activity `transcript_correction_undone`.
  - `vocabulary_list() -> VocabularyState`, `vocabulary_add(text: String) -> VocabularyEntry` (errors `empty_text`, `duplicate`), `vocabulary_delete(id: String) -> ()`; each mutation logs activity.
  - `meeting_apply_analysis` clears `analysis_outdated`.

- [ ] **Step 1: Write the failing tests** in `crates/clueless-core/tests/corrections.rs` (plus unit tests in `correct.rs`):
  - `whole_word_matching`: `count_word("Ana, Ana. (Ana) Ana:s Anas Banan", "ana") == 4`; `replace_word("Åsa och åsa", "åsa", "Åse") == "Åse och åse"`.
  - `replacement_follows_first_letter_case`: `replace_word("Ana sa att ana kommer", "ana", "Anna") == "Anna sa att Anna kommer"`; `replace_word("ana", "ana", "anna") == "anna"`.
  - `word_change_finds_one_run`: `("vi pratade med Ana igår","vi pratade med Anna igår") → Some{from:"Ana",to:"Anna"}`; `("Clue less är bra","Clueless är bra") → Some{from:"Clue less",to:"Clueless"}`; two separate changes → `None`; identical → `None`.
  - `correct_segment_rewrites_quotes_and_flags`: seed a ready meeting with segments, a decision and a dismissed suggestion quoting "Ana tar budgeten" → `segment_correct(.., "Anna tar budgeten")` → segment text, the decision's and the suggestion's `quote_text` are "Anna tar budgeten", `meeting.analysis_outdated == true`, one activity row.
  - `apply_word_everywhere_and_vocabulary`: three segments with "Ana" → `transcript_apply_word(.., Ana→Anna, true)` changes all three, adds "Anna" to vocabulary once (a second call doesn't duplicate), undo restores all texts and removes the entry.
  - `undo_tolerates_missing_rows`: correct, then delete the pending suggestion (as a re-run would) → undo succeeds, other rows restored.
  - `correct_refuses_while_processing`: status `processing` → `code == "busy"`; empty text → `empty_text`.
  - `accepted_task_untouched`: an accepted suggestion's task keeps title/description after `transcript_apply_word`.
  - `apply_analysis_clears_outdated`.
- [ ] **Step 2: Run** `cargo test -p clueless-core --test corrections` → FAIL (missing items).
- [ ] **Step 3: Implement** the migration, `correct.rs`, `repo/corrections.rs`, Store methods, commands, client types and the browser mock (mock: same rules on its in-memory data, enough for Task 3/4 e2e; `busy` when the mock meeting is processing). Regenerate bindings.
- [ ] **Step 4: Run** `cargo test -p clueless-core`, `cargo clippy -p clueless-core --all-targets -- -D warnings`, `cargo fmt -p clueless-core`, `cargo test -p clueless --lib` (drift test), `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend bindings`, `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit` → PASS.
- [ ] **Step 5: Commit** `Transcript corrections and word list in the core`.

### Task 2: Word list in the fine pass

**Files:**
- Create: `crates/clueless-core/src/vocabulary_prompt.rs` (pure)
- Modify: `crates/clueless-core/src/lib.rs`, `crates/clueless-core/src/repo/corrections.rs` (`vocabulary_list` fills `left_out`), `frontend/src-tauri/src/whisper_engine/whisper_engine.rs` (`transcribe_audio`), `frontend/src-tauri/src/meetings/fine_pass.rs` (`FineTranscriber::transcribe`, the call at :203, `WhisperFine`, test fakes in `fine_pass.rs`/`queue.rs`)

**Interfaces:**
- Consumes: `vocabulary` table and `Store::vocabulary_list`, `Store::people_list` (Person `name` + `aliases`).
- Produces: `pub const MAX_PROMPT_CHARS: usize = 400;` and `pub fn vocabulary_prompt(words: &[String], names: &[String], language: &str) -> VocabularyPrompt` with `VocabularyPrompt { text: Option<String>, left_out: Vec<String> }`. Text = lead + comma-separated entries: lead `"Ord och namn: "` for `sv`, `"Words and names: "` otherwise; word-list entries first, then People names/aliases; dedupe case-insensitively and drop blanks; add entries while the whole text stays ≤ `MAX_PROMPT_CHARS`; everything that doesn't fit goes to `left_out` (in order); `None` when there are no entries.
- `WhisperEngine::transcribe_audio(&self, audio_data: Vec<f32>, language: Option<String>, initial_prompt: Option<String>)` sets `params.set_initial_prompt` when `Some`. `FineTranscriber::transcribe(&self, piece: &Piece, language: &str, prompt: Option<&str>)`; the fine pass builds the prompt once per meeting from the Store and passes it to every piece.
- `vocabulary_list().left_out` = `vocabulary_prompt(words, names, "sv").left_out` (the lead length barely differs; Settings only needs which entries don't fit).

- [ ] **Step 1: Write the failing tests:** `prompt_caps_and_dedupes` (words `["Anna","Clueless","anna"]`, names `["Anna","Björn"]`, sv → text `"Ord och namn: Anna, Clueless, Björn"`, left_out empty; 200 long words → text length ≤ 400, `left_out` non-empty and in input order, word-list entries kept before names); `no_entries_no_prompt` (→ `text == None`); `english_lead`; in `fine_pass.rs` tests, a fake transcriber records the prompt it got → equals the prompt built from the seeded vocabulary + people for every piece.
- [ ] **Step 2: Run** `cargo test -p clueless-core vocabulary_prompt` and `cargo test -p clueless --lib meetings::fine_pass` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `cargo test -p clueless-core`, `cargo test -p clueless --lib`, clippy (core `-D warnings`; app: no new warnings), `cargo fmt -p clueless-core` → PASS.
- [ ] **Step 5: Commit** `Word list as the fine pass's initial prompt`.

### Task 3: Correcting on the meeting page

**Files:**
- Create: `frontend/src/features/meetings/CorrectionPrompt.tsx`, `frontend/tests/e2e/corrections.spec.ts`
- Modify: `frontend/src/features/meetings/Transcript.tsx` (editable lines), `frontend/src/features/meetings/MeetingPage.tsx` / `Analysis.tsx` (outdated banner with the existing re-run action), `frontend/src/i18n/locales/{en,sv}.json`, `frontend/tests/screens/screens.spec.ts` (a shot of a line in edit mode with the prompt, 1280 and 400 px)

**Interfaces:**
- Consumes: Task 1 commands (`clueless.transcript.correct` / `applyWord` / `undo` — name the client methods to match `clueless.ts` conventions), `Meeting.analysisOutdated`, `clueless.meetings.reanalyze`.
- Behaviour: a line's text is editable when the meeting status is `ready` (click the text or an edit `IconButton` that appears on hover/focus; Enter saves, Shift+Enter is a newline, Escape cancels, blur saves). On save with a `change`: `CorrectionPrompt` under the line shows "Replace «{{from}}» with «{{to}}» in {{count}} more places" (only when `others > 0`) as a `Button`, a `Checkbox` "Add «{{to}}» to the word list" (unchecked by default), and "Done". Applying calls `applyWord(meetingId, change, addToVocabulary)`; "Done" with the box checked and no replace calls `vocabulary_add(to)` (and treats `duplicate` as success). Every successful correction shows a sonner toast with an undo action (`inbox.undo` pattern in `features/inbox/InboxPage.tsx`) that calls `transcript_correction_undo(undo)`. The banner "The transcript has changed — run the analysis again to update the summary and suggestions." shows while `analysisOutdated` and carries the existing re-run button. Errors toast `errors.<code>` (add `errors.busy`, `errors.empty_text`, `errors.unchanged`, `errors.duplicate` if missing).

- [ ] **Step 1: Write the failing e2e tests** in `corrections.spec.ts`: `corrects a word in one line` (edit → Enter → text shown, banner visible, search for the new word finds the line); `replaces everywhere with the count shown` ("in 2 more places" → apply → all three lines changed); `adds the word to the word list from the prompt` (check the box → Done → Settings shows the word, Task 4 page — if Task 4 is not done yet assert via the mock's `vocabulary_list`); `undo restores the lines` (toast Undo → texts back, banner state restored); `escape cancels`; `no editing while processing` (mock meeting processing → no edit control); `typing n while editing doesn't create a task`.
- [ ] **Step 2: Run** `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e tests/e2e/corrections.spec.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `lint`, `check:style`, `check:i18n`, `build` (port 3118 free), full `test:e2e`, `test:screens --update-snapshots` and look at the new and changed shots (14-meeting, the edit shot at 400 px) → PASS.
- [ ] **Step 5: Commit** `Correct the transcript on the meeting page`.

### Task 4: Word list in Settings

**Files:**
- Create: `frontend/src/features/settings/VocabularySettings.tsx`
- Modify: `frontend/src/features/settings/SettingsPage.tsx` (a section next to the meeting/recording settings), `frontend/src/i18n/locales/{en,sv}.json`, `frontend/tests/e2e/corrections.spec.ts`, `docs/SPEC.md` (Meetings: corrections + word list), `docs/ROADMAP.md` (a ticked item under Phase 2), `docs/HANDOVER.md` (feature note, the manual check, the prompt-echo risk)

**Interfaces:**
- Consumes: `vocabulary_list/add/delete` (Task 1), `VocabularyState.leftOut` (Task 2).
- UI (house components only): a `TextInput` + "Add" `Button` (Enter adds), the entries as rows with a remove `IconButton` (aria-label "Remove «{{text}}»"), a one-line hint: "Names and terms the transcription should expect. Names from People are included automatically. Applies to the final transcript of future meetings." and, when `leftOut` is non-empty, "{{count}} entries don't fit and are left out: …".
- SPEC/HANDOVER text states the decided behaviour from the spec (per-correction choice, toast-only undo, one global list, future meetings only). HANDOVER manual check: add two unusual names, record a short meeting saying them, compare the fine transcript with and without the list; silent stretches must not produce the list's words.

- [ ] **Step 1: Write the failing e2e tests:** `adds and removes a word` (add "Clueless" → listed → reload → still listed → remove → gone); `duplicate is refused with a message`; `shows entries that don't fit` (mock returns `leftOut`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** and update the docs.
- [ ] **Step 4: Run** `lint`, `check:style`, `check:i18n`, `build`, full `test:e2e`, `test:screens --update-snapshots` (look at 16-settings, 1280 and 400 px) → PASS.
- [ ] **Step 5: Commit** `Word list in Settings`.

### Manual check (maintainer, release app)
Rebuild the release app. In a ready meeting: fix a misheard name in one line, replace it everywhere, tick "add to word list", undo once and redo, run the analysis again and check the summary uses the corrected name. Then the word-list check from HANDOVER on a new short meeting.
