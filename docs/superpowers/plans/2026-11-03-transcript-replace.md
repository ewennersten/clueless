# Find and replace in the transcript (2026-11-03)

In the maintainer's meeting Whisper spelled one product name five ways ("Click",
"Clicksense", "Clique", "Klicksense", "Kixen" for "Qlik"). The existing "replace
everywhere" (`CorrectionPrompt`, after editing one line) only offers the same misheard
word as the edited line, so every variant had to be fixed line by line. Maintainer's
choice: find and replace next to the transcript's filter field.

The backend already has the operation: `clueless.meetings.applyWord(meetingId,
{ from, to }, addToVocabulary)` (Rust `transcript_apply_word` → `corrections::apply_word`:
whole words, case-insensitive, returns `{ segments, undo }`, writes activity only when
something changed; the browser mock mirrors it). No Rust change.

## Global Constraints

- Read CLAUDE.md (repo root) first; i18n (en + sv, no literal strings in
  `src/features/**`), token-only styling and house controls (`Button`, `Checkbox`,
  `TextInput` from `@/features/ui`; never native controls) bind.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before `pnpm lint`/`pnpm build` (they write `frontend/.next`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if something listens, skip them and run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit`
  instead, and say so. `pnpm test:e2e` is always safe.
- Commit message English, ends with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One commit. No push.

## Task 1: Replace bar under the transcript filter

All in `frontend/src/features/meetings/Transcript.tsx` (and i18n, e2e).

1. **Toggle.** Next to the filter field, only when the transcript is editable (the same
   `editableIn` condition the line editing uses), a small button "Replace…" / "Ersätt…"
   (`aria-expanded`, toggles the bar). The filter field and its behavior are unchanged.
2. **Bar** (shown under the filter while open): a `TextInput` labelled
   "Replace with" / "Ersätt med" (autofocus on open), a `Checkbox` "Add to word list" /
   "Lägg till i ordlistan" (reuse the existing `meetings.correction.addWord` text if it
   fits without `{{to}}`; otherwise a new key), and a primary `Button`
   "Replace all" / "Ersätt alla". The button is disabled while the filter is empty
   (after trim), the replacement is empty (after trim), the filter equals the
   replacement case-insensitively, no line matches the filter, or a replace is in
   flight (same double-click guard as `CorrectionPrompt`: `busy` state, early return).
   Escape in the bar closes it and returns focus to the toggle.
3. **Replace all** calls `clueless.meetings.applyWord(meetingId, { from: filter.trim(),
   to: replacement.trim() }, add)` through `useMutate`, then shows the existing undo
   toast via `useUndoToast` with `meetings.correction.replaced` ({count} = changed lines),
   clears the filter and the replacement, and closes the bar. Zero changed lines (the
   filter matched only inside words) shows the same toast with count 0 — no special case.
4. **i18n**: new keys under `meetings.correction` (or `meetings.transcript`, whichever
   holds the filter's strings) in en and sv for the toggle, the field label, the button,
   and the checkbox if needed. `check:i18n` must pass.
5. **E2E** in `frontend/tests/e2e/corrections.spec.ts`: on a ready seeded meeting, type
   a word that appears in at least two lines into the filter, open Replace…, type a
   replacement, Replace all → the toast says the right count, the transcript shows the
   new word in those lines and not the old one; Undo restores the old word. Plus: the
   button is disabled with an empty replacement. Use the seed's real lines (read
   `src/mocks/seed.ts`).

Verify: tsc/lint per the Global Constraints, `pnpm --dir … check:i18n`,
`pnpm --dir … check:style`, `pnpm --dir … test:e2e` (all).
