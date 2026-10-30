# Transcript corrections and word list — design

Status: draft for the maintainer, 2026-10-30.

## Why

The maintainer's words: the transcription mishears something "och sen bygger sin analys på det felaktiga". The errors are mostly **single words: names and domain terms**. Today the transcript can only be read and searched, so a misheard name flows into the summary, decisions and suggestions with no way to fix it short of writing around it in the notes.

Two parts follow from that:

1. **Correct** a misheard word in a meeting's transcript (one place, or everywhere in that meeting), then re-run the analysis on the corrected text.
2. **Prevent** the same mistake next time: a word list of names and terms that the fine-pass transcription (KB-Whisper) is told to expect.

## Goals

- Fix a misheard word in the transcript in a few seconds, without leaving the meeting page.
- Fix the same mistake in the whole meeting at once ("Ana" → "Anna" everywhere).
- Get a correct summary and correct suggestions afterwards from the corrected transcript.
- On every correction, the user chooses whether the corrected word joins the word list (maintainer decision).
- Manage the word list in Settings (view, add, remove).
- Names in People (names and aliases) are expected automatically, without being typed twice.

## Non-goals

- Re-listening to the audio: the audio is deleted after the fine pass (phase 2 privacy rule); corrections come from the user's memory.
- Rewriting whole sentences as the main flow. Editing a segment's full text is allowed (the segment text is plain text), but the UI is shaped for word fixes.
- Correcting the summary, decisions or questions by hand. They come from the analysis; the fix is the transcript plus a re-run.
- A word list for the live transcription (Pianissimo/Parakeet has no prompt input).
- Learning corrections automatically (no silent "the model now knows").

## Anti-goals (a failure even if it works)

- Evidence rule broken: after a correction, a decision/question/suggestion must still quote text that is verbatim in the **current** transcript or notes. A correction must never let invented content in.
- Accepted tasks changed behind the user's back: a correction never changes an accepted task's title, description, assignee, due date or board.
- A dismissed suggestion coming back after a correction (see "Stored quotes").
- An analysis that starts by itself on every keystroke (minutes of LLM work, pending suggestions replaced while the user is still correcting).
- Audio written to disk again, or any network use.

## Behaviour

### Correcting on the meeting page

- Each transcript line can be edited in place (click the text, or a small edit action on hover/focus; keyboard reachable). Enter or blur saves; Escape cancels. Only the text changes — speaker, channel and times stay.
- When the edit changes one or more words, a small prompt appears next to the line:
  - **"Replace everywhere in this meeting"** — shows how many other occurrences of the old word(s) it found (whole-word, case-insensitive match, keeping the capitalisation of each occurrence's first letter where sensible). Off by default; one click applies it.
  - **"Add «Anna» to the word list"** — a checkbox; the user chooses every time (maintainer decision). Builder's call: unchecked by default.
- After any change to the transcript, the meeting page shows a banner: "The transcript has changed — Run analysis again" with the existing re-run action. The analysis does **not** start by itself.
- Re-run keeps the existing rules (SPEC "Re-runs"): replaces summary, decisions, questions and **pending** suggestions; accepted and dismissed stay; a new suggestion overlapping a handled one is not shown again.
- **Stored quotes** (my call): decisions, questions and suggestions of every state store `quote_text` plus `quote_segment_id`. A correction applies the same word replacement to the stored `quote_text` of every item whose quote lies in a corrected segment, in the same transaction. So quotes stay verbatim, the re-run's overlap filter still recognises accepted and dismissed suggestions (a dismissed one doesn't come back), and the old summary/decisions stay readable until the re-run. Accepted tasks' own fields are not touched (anti-goal). Between the correction and the re-run, the old analysis stays visible under the "transcript has changed" banner.
- Search (FTS5) reflects corrected text immediately (the triggers on `transcript_segments` already keep `segments_fts` in sync).
- Undo (my call): the last correction (single or replace-all, including its quote rewrites and a word-list addition made with it) can be undone from its toast, like other undo toasts in the app. It is a stored inverse for that one action, not a correction history; after the toast is gone, the user corrects again by hand. Undo writes its own activity entry.
- Every correction writes `activity_log` in the same transaction (CLAUDE.md rule).
- Editing is allowed whenever the meeting is not `recording`, `waiting` or `processing` (the fine pass would overwrite it).

### The word list

- Settings → Meetings (or Recording): a list of words/phrases with add and remove. Plain text, one entry per line in the UI.
- At fine-pass time the transcription gets an **initial prompt** built from: the word list + the names and aliases in People. The prompt is a short, natural sentence or comma list in the meeting's language (KB-Whisper/whisper.cpp `initial_prompt`).
- Length cap: whisper's prompt holds about 224 tokens; the builder picks a safe character/token cap, prefers the word list over People when trimming, and tells the user in Settings when entries are left out.
- The word list is not sent anywhere; it lives in the app database (Rust owns persistence).
- The prompt is best effort: it improves the odds for names and terms, it doesn't guarantee them. Copy should not over-promise.
- One global list for all languages (my call); the prompt sentence around it follows the meeting's language. It applies to the fine pass of **future** meetings only (the audio of past meetings is gone), and not to a meeting that ends with a rough (live-only) transcript. The Settings copy says so in one line.
- A whisper prompt can make the model echo or invent the prompt's words on silence. Keep the prompt short, and check it in the manual test below.

## Verification

- Unit tests: replace-all matching (whole word, case, Swedish å/ä/ö, punctuation next to the word), the quote rewrite, undo, the prompt builder and its cap/trim order.
- e2e (browser mock): edit a line, replace everywhere with the count shown, add to word list, banner + re-run, undo, word list in Settings, search finds the corrected word.
- Manual check (maintainer, release app): add two unusual names to the word list, record a short meeting saying them, and compare the fine transcript with and without the list; check that silent stretches don't produce the list's words.

## Constraints

- CLAUDE.md: Rust owns persistence (sqlx migration in clueless-core, Store method per command, activity_log), typed commands + browser mock in the same change, ts-rs DTOs, i18n en+sv, token-only styling, house controls only (no native macOS controls — see the app-controls work), no new network host.
- Works at 360–400 px.
- Keyboard and screen reader: editing, the prompt and the word list are fully keyboard operable with accessible names.

## Decided by the maintainer

- Errors to target first: single words, names and domain terms.
- The user chooses, per correction, whether the word joins the word list.

## Left to the builder (marked as calls in review)

- Exact edit affordance (click-to-edit vs. an edit button) within the house look.
- "Add to word list" default (proposed: unchecked).
- Calls already made in this document and open to the maintainer: rewriting stored quotes on correction; toast-only undo; one global word list.
- Prompt wording and cap; trimming order.
- Data shape: a `vocabulary` table vs. a settings key; how replace-all counts and applies occurrences (one transaction, one activity entry per meeting).
- Where the word list lives in Settings.
