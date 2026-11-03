# "Who's who?" scroll and empty quotes (2026-11-03)

The maintainer's meeting of 2026-11-02 had 18 system speakers. Two bugs on its meeting
page:

1. **No scroll.** At `lg` widths the page (`MeetingPage.tsx`, the outer
   `flex h-full flex-col … lg:overflow-hidden`) only scrolls inside its two columns. The
   `WhoIsWho` section has no height limit, so 18 rows push the columns' grid
   (`min-h-0 flex-1`) to zero height and nothing below is reachable.
2. **Empty quotes.** `lines_for` (`crates/clueless-core/src/repo/meetings.rs`) keeps
   only segments of ≥ 4 words. 12 speakers had only short lines ("Okej.", "Hej då!",
   one only "."), so their row showed an empty quote and the maintainer could not tell
   who they were. SPEC §Speakers says "up to three of their longest lines" — the
   4-word filter is not in the spec.

No spec change.

## Global Constraints

- Read CLAUDE.md (repo root) first; its architecture, i18n (en + sv, no literal
  strings in `src/features/**`), token-only styling and house-controls rules bind.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before anything that writes `frontend/.next` (`pnpm build`, `pnpm lint`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if something listens, skip it and run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit`
  instead, and say so. `pnpm test:e2e` is always safe.
- `cargo fmt -p clueless-core` only (never `--all`); clueless-core is `-D warnings`.
- Commit message English, ends with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One commit. No push.

## Task 1: Scrollable "Who's who?" and lines for every speaker

1. **Lines.** `lines_for`: up to three of the speaker's longest lines, preferring lines
   of ≥ 4 words; when fewer than three such lines exist, fill up with the longest of
   the shorter ones. A line with no letter or digit (e.g. ".", "…") never counts. Keep
   the doc comment accurate. The browser mock's `speakerLines`
   (`frontend/src/mocks/engine.ts`) follows the same rule.
   Tests in `crates/clueless-core/tests/meetings.rs` (next to
   `assign_sets_person_and_lines_are_longest`): a speaker with only short lines gets
   them, longest first; a long line beats short ones; a speaker whose only line is "."
   gets no lines. Existing tests stay green (adjust the expectation in
   `assign_sets_person_and_lines_are_longest` only if the new fill-up rule changes it,
   and say so).
2. **Empty row.** In `WhoIsWho.tsx`, a speaker with no lines shows the muted text
   from a new i18n key `meetings.whoIsWho.noLines` — en "No lines", sv "Inga repliker"
   — instead of an empty span.
3. **Scroll.** The speaker list (`<ul>` in `WhoIsWho`) gets a maximum height of
   `40vh` and scrolls vertically inside the section (the title, hint and Skip stay
   visible above it); use Tailwind classes, no raw colors. Below `lg` the page already
   scrolls; the cap applies at every width.
4. **E2E** in `frontend/tests/e2e/meetings.spec.ts`: at 1440×900, a meeting whose
   "Who's who?" has many unnamed system speakers (create them through the mock the way
   existing meeting tests seed data, e.g. a mock helper or `__clueless…` hooks used in
   `helpers.ts`; if no hook can add speakers, add the smallest seed/mock hook and say
   so) — assert the meeting's notes editor or analysis section is visible in the
   viewport and the speaker list is scrollable (`scrollHeight > clientHeight`). Also
   assert a speaker with no lines shows "No lines" if your seeding makes one; otherwise
   cover it in the mock-free unit level only.

Verify: `cargo test -p clueless-core`, `pnpm --dir … test:e2e` (all), tsc/lint per the
Global Constraints, `pnpm --dir … check:i18n`, `pnpm --dir … check:style`.
