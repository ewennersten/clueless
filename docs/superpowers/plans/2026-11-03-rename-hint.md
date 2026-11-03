# Make renaming a meeting discoverable (2026-11-03)

The maintainer did not find that a meeting can be renamed: on the meeting page the title
(`EditableTitle` in `frontend/src/features/meetings/MeetingPage.tsx`) is a button that
looks like plain text (only a faint hover background). Maintainer's choice: a pencil
icon and a tooltip.

## Global Constraints

- Read CLAUDE.md (repo root) first; i18n (en + sv, no literal strings in
  `src/features/**`), token-only styling and house-controls rules bind.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before `pnpm lint`/`pnpm build` (they write `frontend/.next`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if something listens, skip them and run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit`
  instead, and say so. `pnpm test:e2e` is always safe.
- Commit message English, ends with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One commit. No push.

## Task 1: Pencil and tooltip on the meeting title

1. In `EditableTitle`'s button: after the title text, a lucide `Pencil` icon
   (`aria-hidden`, `h-3.5 w-3.5`, `strokeWidth={1.75}`, `shrink-0`), in a muted token
   color that gets stronger on hover/focus of the button (e.g. `text-fg-subtle` →
   `group-hover:text-fg-muted`; use whatever tokens `tailwind.config.js` defines). The
   title text keeps truncating; the icon never gets pushed out (title text in its own
   `truncate` span, button `inline-flex items-center gap-1.5 max-w-full`).
2. Tooltip: the button gets `title={t('meetings.page.rename')}` — the same native
   `title` tooltip the delete `IconButton` next to it uses. New i18n key
   `meetings.page.rename`: en "Rename", sv "Byt namn". The button's accessible name
   stays the meeting title (do not add an `aria-label`).
3. E2E: extend `renames and deletes a meeting` in `frontend/tests/e2e/meetings.spec.ts`
   to assert the title button has the `title` attribute "Rename" before it is clicked.
   The existing steps (`heading … getByRole('button')`) must keep working.

Verify: tsc/lint per the Global Constraints, `pnpm --dir … check:i18n`,
`pnpm --dir … check:style`, `pnpm --dir … test:e2e` (all).
