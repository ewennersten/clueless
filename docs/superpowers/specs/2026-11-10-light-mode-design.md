# Light mode (2026-11-10)

## Why

Clueless is dark only. SPEC already plans for more ("Dark is the default theme; light
mode is a token swap (phase 3)"), and the token layer is in place: every color is a CSS
variable in `globals.css` and `check:style` keeps raw colors out (its legacy baseline is
now empty, so no Meetily file with raw colors is left). Some colors only work on a dark
canvas, though. They need a light value, a contrast check, and a setting.

## What the maintainer asked for

The ROADMAP line "Light mode". The maintainer skipped the design questions and asked for
plans. Every product decision below is a call made by Claude (listed at the end).

## Goals

- Settings → Appearance: **Dark** (default), **Light**, **Follow system** (macOS
  appearance, followed live).
- The right theme from the first frame: no dark flash in light mode, no flash at launch,
  none in the quick add window.
- Both themes meet WCAG 2.1 AA: text 4.5:1, labels on fills 4.5:1, the focus ring and
  small board marks 3:1. A test computes every token pair in both themes.
- The design stays the same: contrast variant A, solid colors only, three surface steps,
  the same ten board fills and the same on-colors, hard offset blocks and a lemon-family
  focus ring.

## Non-goals

- More themes, a high-contrast mode, or per-board theming.
- A theme command in the ⌘K palette or a keyboard shortcut for it.
- Light screenshots in `tests/screens` (the screenshot suite stays dark).
- Changing the tray icon. The idle icon is the app icon and the recording icon is a
  template image, so the menu bar already handles both.
- Holding border tokens (`line*`) to 3:1. They are hairlines from the design, and inputs
  are identified by their fill and label. The status dots for success, warning and
  recording always have a text label next to them.

## Anti-goals

- Changing a board's colors between themes. A board keeps its fill and label color in
  both, so it is recognized at a glance.
- A first frame in the wrong theme, or React re-rendering the theme after hydration.
- Unreadable leftovers: dark ink on a dark chip, white shadow blocks on a white canvas,
  lemon text on white.
- `dark:` variants or a second class-based theme system (`check:style` already bans
  `dark:`).

## The design

### Behavior

- The preference is `dark | light | system`. If nothing is stored, or the stored value
  is anything else, the theme is **dark** (SPEC: dark is the default). A new install
  starts dark even when macOS is light.
- Settings → **Appearance** (after Language) has a house `Select` with Dark, Light and
  Follow system. A change applies at once in every open window. Nothing reloads.
- Follow system: the theme tracks `prefers-color-scheme` live. Switching macOS between
  Light and Dark while the app is open switches the app.
- The quick add window follows the same preference. It re-reads the preference each time
  it is shown, the same way it re-reads the last board.

### Where the choice lives and how it is applied

- **Truth for the webview:** `localStorage['clueless.ui.theme']`. Both windows share the
  app's WebKit storage (the last board and the quick add draft already rely on this).
- **No flash:** a tiny inline `<script>` at the top of `<head>` in the root layout reads
  that key and sets `data-theme="dark|light"` on `<html>` before the body is parsed. For
  `system` it resolves the value with `matchMedia('(prefers-color-scheme: light)')`. It is
  wrapped in try/catch, so if storage fails the page stays dark. `<html>` no longer
  renders `data-theme` from JSX and gets `suppressHydrationWarning`, so React never
  touches the attribute. A small client hook keeps it in sync afterwards: it sets the
  attribute and, for `system`, listens to `matchMedia` changes.
- **CSP:** production `script-src 'self'` allows the inline script because Tauri hashes
  inline scripts in the bundled HTML. Next's own inline scripts already depend on this.
  The dev CSP has `'unsafe-inline'`. The release build is a manual check.
- **Native side (Rust):** the desktop command `ui_theme_set(theme)` validates the value,
  stores it in `ui.json` (key `theme`, next to `language` and the shortcuts), and applies
  it:
  - The app-wide appearance: `app.set_theme(Some(Dark) | Some(Light) | None)`. On macOS
    this is NSApp's appearance, so the titlebar, traffic lights and native popups (emoji
    picker, spelling) match. With `None` the webview's `prefers-color-scheme` follows
    macOS.
  - Every webview window's background color is set to the resolved canvas (#000000 or
    #ffffff), so nothing shows in the wrong color before the first paint or while a
    window resizes.
  - At startup, `setup` reads `ui.json` and applies it before the event loop draws
    anything (the config windows already exist at that point). The quick add window
    gets the same background when it is built.
  - Under Follow system, `WindowEvent::ThemeChanged` updates that window's background.
  - `"theme": "Dark"` is removed from the main window in `tauri.conf.json`. A
    window-level appearance would override the app-wide one.
- The setter writes `localStorage`, applies the theme, then calls `ui_theme_set`. The
  browser mock stubs the command, as it does every desktop command.

### Tokens

A theme is only a set of values. `globals.css` keeps `:root, [data-theme='dark']` and
adds `[data-theme='light']` (`color-scheme: light`) after it. The shadcn mapping block is
already declared on `[data-theme]`. The ten board fills, their on-colors, `ink`,
`success`, `warning` and `recording` stay theme-independent.

| Token | Dark (today → new) | Light |
|---|---|---|
| canvas | #000000 | #ffffff |
| surface-1 / 2 / 3 / 4 | #1a1a1c / #242427 / #2f2f33 / #3a3a3f | #f2f1ed / #e9e8e3 / #dfded8 / #d3d2cb |
| line / line-strong / line-hover | #3b3b40 / #55555c / #6e6d73 | #cfcec8 / #a3a29b / #85848b |
| text / text-muted | #f4f3ef / #a9a8ae | #121214 / #55545a |
| text-subtle | #93929a → **#9e9da5** | #626168 |
| text-disabled | #6e6d73 | #9e9da3 |
| **text-inverse** (new) | #121214 | #ffffff |
| link / link-hover | #f7e239 / #fff27a | #6b5c00 / #4f4400 |
| focus | #f7e239 | #6b5c00 |
| brand / hover / pressed / brand-fg | #a6e22e / #c1f25a / #86ba1f / #121214 | #5a9a0c / #66a812 / #52900a / #121214 |
| danger / hover / pressed | #f0483e / #ff6a61 / #c9362e → **#ff6a61 / #ff8a82 / #f0483e** | #a82019 / #c0281f / #8e1a14 |
| on-danger | #121214 | #ffffff |
| **block** (new, hard offset shadows) | #000000 | #121214 |
| **highlight** (new, theme-independent) | #f7e239 | #f7e239 |
| board marks | plum #b8327f → **#c93f8f**, the rest unchanged | the fill, except tangerine #b8421a, lemon #8f7a00, lime #4f7a08 |

- Light is the mirror of variant A. The canvas is the extreme (white). Each surface step
  moves toward the middle (darker), and hover and pressed go one step further, the same
  as in dark. Every relationship between components holds without changing them (a done
  card on surface-1 recedes, a hover row is surface-3). Cards are a step darker than
  their column.
- Focus and links in light are "deep lemon" (#6b5c00): the lemon hue, dark enough for
  3:1 as a ring on every surface and 4.5:1 as text. Bright lemon on white is 1.3:1.
- `highlight` is the lemon *fill* (palette match marks, the active list-filter chip, the
  chosen property type, all with an `ink` label). Today these use `bg-focus`, which in
  light would become a dark fill under dark text.
- `brand` in light is a darker lime. The ink label keeps 5.4:1, and the marked-card ring
  and checked boxes stay 3:1 on light surfaces (plain lime on white is 1.5:1).
- `danger` in light is a deep red with a white label.
- Board marks (card index tabs, the board dots, the drag lift `shadow-lift`) need 3:1 on
  canvas, surface-1 and surface-2. In light most marks are the saturated fill itself.
  The three light fills get darker marks.
- The dark changes are small nudges that the contrast check requires today: danger text
  on menus (4.2:1 on surface-2), subtle text on hover rows (4.3:1 on surface-3) and the
  plum mark on cards (2.8:1 on surface-2).
- These values are a starting point the contrast test was run against (all pairs pass).
  The builder may tune a value within its hue if the test or the eye asks for it.

### Components that assume a dark canvas (the only code changes)

- `bg-fg text-ink` (the All tasks toggle chips, the "drop to add" label on a tab) →
  `bg-fg text-fg-inverse`.
- `bg-focus … text-ink` (`CommandPalette` match `<mark>`, `ListToolbar` filter chip,
  `PropertyLibrary` type choice) → `bg-highlight`. `bg-ink text-focus` (the ListToolbar
  chip's remove button) → `bg-ink text-highlight`.
- Hard offset blocks drawn with `var(--canvas)` (Tailwind `shadow-block`, the dialog,
  palette and task-drawer arbitrary shadows) → `var(--block)`. The toast's default block
  → `var(--block)`, and its text `var(--ink)` → `var(--text-inverse)`. In light the toast
  is a dark pill with white text.
- Three new `check:style` rules keep these from coming back: `bg-focus`, a shadow
  arbitrary value with `var(--canvas)`, and `bg-fg` with `text-ink` on one line.
- Already fine and unchanged: `FolderTab`/`BoardTabs` (fills come from `fill-board`,
  `bg-board`, `text-board-on`), the board band, option chips (`swatchClass`), color
  swatches (`border-fg` for the chosen one), `bg-ink text-brand` key caps, and the quick
  add window (`bg-canvas`).

### Contrast targets, checked by a test

An e2e test (`theme.spec.ts`) switches `data-theme` and reads every token with
`getComputedStyle`. The real cascade is used, so the CSS is not parsed. It then computes
WCAG ratios and asserts:

- Text 4.5:1: `text`, `text-muted`, `text-subtle`, `link`, `danger` on `canvas`,
  `surface-1..3`; `text` and `text-muted` also on `surface-4`.
- Labels 4.5:1: `brand-fg` on `brand`/`brand-hover`/`brand-pressed`; `on-danger` on the
  three dangers; `on-success`, `on-warning` and `on-recording` on their fills; `ink` on
  `highlight`; `text-inverse` on `text`; `brand` and `highlight` on `ink` (key caps); each
  `on-board-<k>` on `board-<k>`.
- Non-text 3:1: `focus` on `canvas`, `surface-1..3`; `brand` on `canvas`, `surface-1`;
  each `board-<k>-mark` on `canvas`, `surface-1`, `surface-2`.
- Exempt: `text-disabled` (WCAG exempts disabled controls) and the `line*` borders.

Other e2e checks: computed colors in situ (an active chip and a toast in light); the
setting, its persistence and the first frame; Follow system following
`emulateMedia({ colorScheme })`; the default; a bad stored value.

### Commands

- New desktop command `ui_theme_set(theme: String) -> Result<(), String>`. It sits in a
  new `src-tauri/src/theme.rs` and is registered in `lib.rs`, the same pattern as
  `quick_add_shortcut_set`. The client is `uiTheme.set(theme)` in `src/lib/desktop.ts`,
  with a stub in `mocks/tauri/core.ts`. It is a desktop preference, not part of the data
  model, so it is not in `clueless_commands.rs` or `CluelessCommands`, has no DTO and no
  activity log entry. No database change.

### Dependencies on projects 1-5

None in behavior. Their UI (calendar view, reminder and recurrence fields, dependency
chips, the time tracker, the export dialog, the retention setting) is token-only by the
same rules, so it themes for free. The plan re-greps all of `src` for the dark-only
patterns at build time and re-reads `globals.css`. Any token added by projects 1-5 gets
a light value and a row in the contrast test.

### Docs

- SPEC §5 Frontend, Theming: Dark default, Light and Follow system, stored in
  `localStorage` (webview) and `ui.json` (native), applied by a head script before the
  first paint; WCAG AA targets enforced by `theme.spec.ts`. Palette: "a mark for small
  marks, darker in light for tangerine, lemon and lime". §4 Screens, Settings: add
  "appearance". §5 Schema (phase 2) line on `ui.json`: add the theme.
- ROADMAP: tick "Light mode".
- HANDOVER: manual checks (below) and the token-split gotcha.

## Constraints

- CLAUDE.md: tokens only, i18n en + sv, house controls only, no network, commands typed,
  `cargo fmt -p clueless-core` only (this change touches only the app crate; do not
  format it).
- The CSP stays as it is (no `'unsafe-inline'` in production).
- Do not regress the existing e2e or the dark look beyond the three listed nudges.

## Left to the builder

- Fine-tuning any light value within its hue, as long as the contrast test passes.
- Where the hook lives (`src/lib/theme.ts` is proposed) and the exact copy of the hint.
- Whether `ThemeChanged` is handled per window or by re-applying to all windows.

## Manual checks (HANDOVER)

- Release build (`pnpm tauri build`), Light: no dark frame at launch, none on the first
  quick add open. The inline script runs under the production CSP (the theme applies).
- Follow system: toggle macOS Appearance while the app is open. The main window and the
  open quick add window follow, and the titlebar matches.
- Light → Follow system while macOS is dark: the app ends dark.
- Each board color in light: tabs, band, index tabs, drag shadow, chips.

## Calls made by Claude (not the maintainer)

- Three options (Dark, Light, Follow system); the default stays Dark as SPEC says.
- Settings → Appearance with the house `Select`, placed after Language.
- `localStorage` for first paint plus `ui.json` for the native side, written by one
  setter. There is no `ui_theme_get`: Rust never needs to report the value back.
- An inline head script (relying on Tauri's CSP hashing) instead of a Rust
  initialization script.
- The light palette: a mirror of variant A (white canvas, warm gray steps, cards a step
  darker than columns).
- Focus and links in light: deep lemon #6b5c00.
- A new `highlight` token (lemon fill) split from `focus` (ring and border).
- Brand in light: a darker lime #5a9a0c.
- Danger in light: deep red #a82019 with a white label.
- Board fills and on-colors are the same in both themes; tangerine, lemon and lime get
  darker marks in light.
- New `block` token: black in dark (no visible change), ink in light. Toasts become a
  dark pill in light.
- Small dark-theme nudges for AA: `text-subtle`, the danger family, the plum mark.
- Contrast targets: AA text and labels 4.5:1; focus, the brand state ring and marks 3:1;
  borders and disabled text exempt.
- The contrast check is a Playwright test that reads computed tokens, not a CSS parser.
- Three new `check:style` rules for the dark-only patterns.
- The tray icon and the screenshot suite are unchanged.

## Questions for the maintainer

1. **Default theme:** keep **Dark** for new installs (as SPEC says), or Follow system?
   *Recommended: Dark.* The spec assumes it.
2. **Light surfaces:** a mirror of variant A, with cards a step *darker* (#e9e8e3) than
   their columns (#f2f1ed), or white cards on gray columns (this would need a few
   component changes)? *Recommended: the mirror.*
3. **Focus ring in light:** deep lemon #6b5c00 (3:1 or more on every surface), or bright
   lemon with an extra dark inner ring (two-tone, more code)? *Recommended: deep lemon.*
4. **Primary buttons in light:** a darker lime #5a9a0c, so the marked-card ring, checked
   boxes and progress stay visible, or the same lime as in dark? *Recommended: the darker
   lime.*
5. **Dark-theme nudges:** OK to change three dark values slightly so that dark meets AA
   too (`text-subtle` #93929a→#9e9da5, danger #f0483e→#ff6a61, plum mark
   #b8327f→#c93f8f)? *Recommended: yes.*
