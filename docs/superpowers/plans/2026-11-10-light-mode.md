# Light mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settings → Appearance offers Dark (default), Light and Follow system. The
chosen theme is on screen from the first frame in both windows, and every token pair
meets WCAG AA in both themes, enforced by a test.

**Architecture:** A theme is a second token block (`[data-theme='light']`) in
`globals.css`. A few dark-only usages are moved onto new tokens (`text-inverse`,
`highlight`, `block`). An inline `<head>` script sets `data-theme` on `<html>` from
`localStorage['clueless.ui.theme']` before the body is parsed. A hook keeps it in sync
and follows `prefers-color-scheme` for Follow system. A desktop command `ui_theme_set`
stores the value in `ui.json` and sets the native app appearance and the window
background color, also at startup.

**Tech Stack:** CSS variables + Tailwind 3, Next.js 14 (static export), React 18,
react-i18next, Tauri 2.12 (`AppHandle::set_theme`, `set_background_color`,
`tauri-plugin-store`), Playwright against the browser mock.

**Spec:** `docs/superpowers/specs/2026-11-10-light-mode-design.md`

## Global Constraints

- Read `CLAUDE.md` (repo root) and the spec first. i18n en + sv for every string, with no
  literal strings in `src/features/**`. Tokens only (no raw palette classes, no hex in
  `.ts`/`.tsx`, no `dark:`). House controls only (the `Select` from `@/features/ui`).
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before `pnpm lint` / `pnpm build` (they write `frontend/.next`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`. If something is listening, do not stop it. Skip
  lint and build, run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit`
  instead, and say so. `pnpm test:e2e` reuses a running server and is always safe.
- No network, no telemetry. Production CSP unchanged (no `'unsafe-inline'`).
- Rust: this touches only the app crate (`frontend/src-tauri`). Do not run `cargo fmt`
  on it (it is unformatted legacy). Never `cargo fmt --all`. No new clippy warnings in
  touched files. Never delete model files in the app data dir.
- Values (from the spec's token table; hex in `globals.css` lowercase for the light
  block):
  - Light: canvas #ffffff; surface-1..4 #f2f1ed #e9e8e3 #dfded8 #d3d2cb; line #cfcec8;
    line-strong #a3a29b; line-hover #85848b; text #121214; text-muted #55545a;
    text-subtle #626168; text-disabled #9e9da3; text-inverse #ffffff; link #6b5c00;
    link-hover #4f4400; focus #6b5c00; brand #5a9a0c; brand-hover #66a812;
    brand-pressed #52900a; brand-fg #121214; danger #a82019; danger-hover #c0281f;
    danger-pressed #8e1a14; on-danger #ffffff; block #121214.
  - Light marks: plum #8e1b5e, tangerine #b8421a, pine #0e7a63, signal #d9231f,
    grape #6a2390, cobalt #2449d8, orchid #c2407f, lemon #8f7a00, indigo #4524b0,
    lime #4f7a08.
  - Dark changes: text-subtle #9e9da5; danger #ff6a61, danger-hover #ff8a82,
    danger-pressed #f0483e; plum mark #c93f8f; new text-inverse #121214, block #000000.
  - Theme-independent new: highlight #f7e239. Board fills and on-colors, ink, success,
    warning and recording are unchanged and the same in both themes.
- Storage key `clueless.ui.theme`; values `dark | light | system`; anything else or
  nothing means `dark`. `ui.json` key `theme`.
- Copy (en / sv): `settings.appearance` "Appearance" / "Utseende";
  `settings.appearanceHint` "Light, dark, or the same as macOS." / "Ljust, mörkt eller
  samma som macOS."; `settings.themeOption.dark` "Dark" / "Mörkt";
  `settings.themeOption.light` "Light" / "Ljust"; `settings.themeOption.system`
  "Follow system" / "Följ systemet".
- Work on `main`. Commit messages in English, ending with exactly
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.

## Review Focus

1. Switching Light → Follow system while macOS is dark. The page resolves with
   `matchMedia` before Rust has released the forced light appearance, so it may resolve
   light for a moment. The `change` listener must already be installed so the theme
   ends dark. The browser-side test is in Task 4 (Follow system tracks
   `emulateMedia`); the native lag is a HANDOVER manual check.
2. A stored value that is not one of the three (`'blue'`, `''`, `'Light'`) gives dark with
   no page error, and Rust rejects it. Tests in Task 4 (e2e) and Task 3 (Rust).
3. React must not overwrite `data-theme` on hydration or a re-render. A light reload
   shows light at the first frame and still shows light after hydration and a navigation.
   Test in Task 4.
4. Leftover dark-only colors in screens the contrast test does not visit (projects 1-5
   added calendar, reminder, dependency, time, export and retention UI). Task 2 sweeps all
   of `src` for the patterns and adds `check:style` rules that fail on them.
5. The quick add window, alive and hidden, must follow a theme change made in the main
   window. It re-reads the key on `QUICK_ADD_SHOWN_EVENT` (Task 4). The e2e test covers
   the window's first load; the hidden-window case is a manual check.

---

### Task 1: Light tokens and the contrast test

**Files:**
- Modify: `frontend/src/app/globals.css` (token blocks, lines ~149-243)
- Modify: `frontend/tailwind.config.js` (colors, `boxShadow.block`)
- Test: `frontend/tests/e2e/theme.spec.ts` (new; follow the `beforeEach`/`afterEach`
  page-error pattern of `settings.spec.ts`)

**Interfaces:**
- Produces CSS variables `--text-inverse`, `--highlight`, `--block` and a
  `[data-theme='light']` block (`color-scheme: light`) after the dark block. The danger
  family and the ten `--board-<k>-mark` move from the theme-independent `:root` block
  into the themed blocks. Fills and on-colors stay theme-independent.
- Produces Tailwind colors `fg.inverse` (`text-fg-inverse`), `highlight`
  (`bg-highlight`, `text-highlight`). `boxShadow.block` becomes
  `'4px 4px 0 0 var(--block)'`.
- Before writing the light block, re-read `globals.css`. If projects 1-5 added tokens,
  give each one a light value and a row in the test's pair list.

- [ ] **Step 1: Write the failing test** `token pairs meet WCAG AA in both themes` in
  `theme.spec.ts`. On `/?mock=reset`, for each theme in `['dark', 'light']`, set
  `document.documentElement.dataset.theme` and read each token with
  `getComputedStyle(document.documentElement).getPropertyValue('--x').trim()`. Compute
  the ratio in the test:
  ```ts
  // WCAG 2.1 relative luminance and contrast ratio for #rrggbb
  const lum = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  ```
  Assertions:
  - Self-check: `contrast('#000000', '#ffffff')` ≈ 21 and `contrast('#777777', '#ffffff')`
    ≈ 4.48 (`toBeCloseTo(…, 2)`). Every value read matches `/^#[0-9a-f]{6}$/i` (so a
    missing token fails).
  - `light.canvas` is `#ffffff` and `dark.canvas` is `#000000`.
  - 4.5: `text, text-muted, text-subtle, link, danger` × `canvas, surface-1, surface-2,
    surface-3`; `text, text-muted` × `surface-4`; `brand-fg` on `brand, brand-hover,
    brand-pressed`; `on-danger` on `danger, danger-hover, danger-pressed`; `on-success/
    success`, `on-warning/warning`, `on-recording/recording`, `ink/highlight`,
    `text-inverse/text`, `brand/ink`, `highlight/ink`; `on-board-<k>/board-<k>` for all
    ten keys (import `COLOR_KEYS` from `src/features/colors.ts`).
  - 3: `focus` × `canvas, surface-1, surface-2, surface-3`; `brand` × `canvas,
    surface-1`; `board-<k>-mark` × `canvas, surface-1, surface-2`.
  - Collect all failures and assert the list is empty, so one run names every failing
    pair as `theme token/background ratio`.
- [ ] **Step 2: Run**
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e -- theme.spec.ts`
  Expected: FAIL (`--text-inverse`, `--highlight` and `--block` are empty; light canvas is
  #000000; dark danger, text-subtle and plum mark fail).
- [ ] **Step 3: Implement** the token blocks and the Tailwind entries with the Global
  Constraints values. Update the comment above the tokens ("Each color has … a 'mark'
  for small marks; in light the mark is darker for the light fills").
- [ ] **Step 4: Verify.** The theme spec passes, then the full `test:e2e`, `check:style`,
  and the lint/build or tsc step.
- [ ] **Step 5: Commit** "Light mode: light token set and a contrast check over every token pair".

### Task 2: Move the dark-only usages onto tokens, and guard them

**Files:**
- Modify: `frontend/src/features/tasks/AllTasksPage.tsx:58`,
  `frontend/src/features/boards/BoardTabs.tsx:200` (`text-ink` → `text-fg-inverse`)
- Modify: `frontend/src/features/palette/CommandPalette.tsx:60`,
  `frontend/src/features/boards/ListToolbar.tsx:190,202`,
  `frontend/src/features/properties/PropertyLibrary.tsx:347` (`bg-focus`/`text-focus`
  fills → `bg-highlight`/`text-highlight`; keep `border-focus` → `border-highlight` on
  the chosen property type only)
- Modify: `frontend/src/features/ui.tsx:248`, `frontend/src/features/palette/CommandPalette.tsx:231,328`,
  `frontend/src/features/tasks/TaskPanel.tsx:442` (`var(--canvas)` in the shadow → `var(--block)`)
- Modify: `frontend/src/app/globals.css` (toast: `--normal-text: var(--text-inverse)`;
  `var(--toast-block, var(--block))`)
- Modify: `frontend/scripts/check-style.mjs` (three rules)
- Test: `frontend/tests/e2e/theme.spec.ts`

**Interfaces:**
- Consumes: the Task 1 tokens and Tailwind names.
- Produces `check:style` rules (added to `RULES`; the baseline stays `{}`):
  - `'focus as a fill'`: `/(?<![\w-])bg-focus(?![\w-])/g`
  - `'canvas as a shadow'`: `/shadow-\[[^\]]*var\(--canvas\)/g`
  - `'ink on a text-colored fill'`: `/bg-fg(?![\w-])[^'"\`]*text-ink(?![\w-])|text-ink(?![\w-])[^'"\`]*bg-fg(?![\w-])/g`

- [ ] **Step 1: Write the failing tests** in `theme.spec.ts`, describe `in light`. A
  helper `light(page)` runs
  `page.evaluate(() => { document.documentElement.dataset.theme = 'light'; })` and is
  called after every `goto`, so these tests do not depend on Task 4. Add a helper
  `readable(locator)` that reads computed `color` and `background-color` (opaque
  `rgb(…)`) and returns the ratio:
  - `an active filter chip is readable`: on `/`, click "Show completed"
    (`aria-pressed="true"`). Then `readable(chip) >= 4.5`.
  - `a toast is readable`: delete a task from the drawer as in `trash.spec.ts`
    (`deleteFromDrawer`). The toast "Moved to the trash" has `readable >= 4.5`.
  - `menus and dialogs cast a visible block`: open the ⌘K palette. Its computed
    `box-shadow` contains `rgb(18, 18, 20)` (the light `--block`), not
    `rgb(255, 255, 255)`.
- [ ] **Step 2: Run** the theme spec, then
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend check:style`.
  Expected: the three new tests FAIL. After adding the rules, `check:style` FAILS at
  exactly the files listed above.
- [ ] **Step 3: Implement** the class swaps and the toast lines. Then sweep all of `src`
  (files from projects 1-5 included) with Grep for `bg-focus`, `text-focus`,
  `var(--canvas)` outside `bg-canvas`, and `text-ink`. Fix any other dark-only use the
  same way: `text-ink` stays only on theme-independent fills (`brand`, `highlight`,
  board fills, `success`/`warning`).
- [ ] **Step 4: Verify.** The theme spec passes. `check:style` passes with the baseline
  still `{}`. Then the full `test:e2e` and lint/build or tsc.
- [ ] **Step 5: Commit** "Light mode: chips, highlights, blocks and toasts on theme tokens".

### Task 3: Native appearance (Rust)

**Files:**
- Create: `frontend/src-tauri/src/theme.rs`
- Modify: `frontend/src-tauri/src/lib.rs` (`mod theme;`, `theme::setup(_app.handle())`
  as the first line of `.setup`, a `WindowEvent::ThemeChanged` arm in
  `on_window_event`, `theme::ui_theme_set` in `generate_handler!` next to
  `quick_add::quick_add_shortcut_set`)
- Modify: `frontend/src-tauri/src/quick_add.rs` (builder `.background_color(theme::canvas(theme::resolved(app)))`)
- Modify: `frontend/src-tauri/tauri.conf.json` (remove `"theme": "Dark"` from the main
  window; a window appearance would override the app-wide one)
- Test: inline `#[cfg(test)] mod tests` in `theme.rs`

**Interfaces:**
- Produces (in `theme.rs`, store `"ui.json"`, key `"theme"`):
  - `pub fn parse(pref: &str) -> Result<Option<tauri::Theme>, String>`: `"dark"` →
    `Ok(Some(Dark))`, `"light"` → `Ok(Some(Light))`, `"system"` → `Ok(None)`, else
    `Err(format!("invalid theme {pref:?}"))`.
  - `pub fn canvas(theme: tauri::Theme) -> tauri::window::Color`: Light → `Color(255,
    255, 255, 255)`, otherwise `Color(0, 0, 0, 255)`. Comment: keep in sync with
    `--canvas` in `globals.css`.
  - `fn saved<R: Runtime>(app: &AppHandle<R>) -> String`: the stored string, or `"dark"`
    when it is absent or invalid.
  - `pub fn resolved<R: Runtime>(app: &AppHandle<R>) -> tauri::Theme`: the saved theme.
    For `system`, the main window's `theme()`, falling back to Dark.
  - `pub fn apply<R: Runtime>(app: &AppHandle<R>, theme: Option<tauri::Theme>)`:
    `app.set_theme(theme)`, then `set_background_color(Some(canvas(…)))` on every
    `app.webview_windows()`. With `None`, each window's `theme()` decides. Errors are
    logged with `log::warn!`, never panic.
  - `pub fn setup<R: Runtime>(app: &AppHandle<R>)`: `apply(app, parse(&saved(app)).unwrap_or(Some(Dark)))`.
  - `pub fn on_theme_changed<R: Runtime>(window: &tauri::Window<R>, theme: tauri::Theme)`:
    if `saved` is `"system"`, `window.set_background_color(Some(canvas(theme)))`.
  - `#[tauri::command] pub fn ui_theme_set<R: Runtime>(app: AppHandle<R>, theme: String) -> Result<(), String>`:
    `parse` first (bad input → `Err`, nothing stored). Store and `save()` only if it
    changed, then `apply`.

- [ ] **Step 1: Write the failing tests** in `theme.rs`:
  - `parse_accepts_the_three_values_only`: the three map as above; `"blue"`, `""`,
    `"Light"` and `" dark"` are `Err`.
  - `canvas_matches_the_css_tokens`:
    `let css = include_str!("../../src/app/globals.css");` asserts it contains
    `"--canvas: #000000"` and `"--canvas: #ffffff"`. Also
    `canvas(Theme::Light) == Color(255, 255, 255, 255)` and
    `canvas(Theme::Dark) == Color(0, 0, 0, 255)`.
- [ ] **Step 2: Run**
  `cargo test --manifest-path /Users/eliaswennersten/Developer/clueless/Cargo.toml -p clueless --lib theme::`
  Expected: FAIL to compile (no `theme` module).
- [ ] **Step 3: Implement** `theme.rs` and the wiring above. Confirm `Color`'s path and
  `PartialEq` in the tauri 2.12.4 sources if the compiler disagrees.
- [ ] **Step 4: Verify.** The theme tests pass. Run
  `cargo clippy --manifest-path /Users/eliaswennersten/Developer/clueless/Cargo.toml -p clueless --all-targets`
  (no new warnings in `theme.rs`, `lib.rs` or `quick_add.rs`) and
  `cargo test --manifest-path /Users/eliaswennersten/Developer/clueless/Cargo.toml -p clueless --lib`.
- [ ] **Step 5: Commit** "Light mode: native appearance and window background from ui.json".

### Task 4: The preference, no-flash head script, Settings → Appearance, docs

**Files:**
- Create: `frontend/src/lib/theme.ts`
- Create: `frontend/src/features/settings/AppearanceSettings.tsx`
- Modify: `frontend/src/app/layout.tsx` (`<head>` script, `suppressHydrationWarning`, no
  `data-theme` in JSX, `useThemeSync()`)
- Modify: `frontend/src/features/settings/SettingsPage.tsx` (`<AppearanceSettings />`
  after `<LanguageSettings />`)
- Modify: `frontend/src/features/quickadd/QuickAddWindow.tsx` (call `themeChanged()` in
  the `QUICK_ADD_SHOWN_EVENT` listener)
- Modify: `frontend/src/lib/desktop.ts` (`uiTheme`)
- Modify: `frontend/src/mocks/tauri/core.ts` (`ui_theme_set` stub in `DESKTOP`)
- Modify: `frontend/src/i18n/locales/en.json`, `sv.json` (Global Constraints copy)
- Modify: `docs/SPEC.md`, `docs/ROADMAP.md`, `docs/HANDOVER.md`
- Test: `frontend/tests/e2e/theme.spec.ts`

**Interfaces:**
- Consumes: the `ui_theme_set` command from Task 3.
- Produces (in `src/lib/theme.ts`):
  - `export type ThemePref = 'dark' | 'light' | 'system'`
  - `export const THEME_PREFS: readonly ThemePref[] = ['dark', 'light', 'system']`
  - `export const THEME_KEY = 'clueless.ui.theme'`
  - `export function readThemePref(): ThemePref`: never throws. `'dark'` for anything
    else.
  - `export function applyTheme(pref: ThemePref): void`: sets
    `document.documentElement.dataset.theme` to `'dark' | 'light'` (system via
    `matchMedia('(prefers-color-scheme: light)')`).
  - `export function themeChanged(): void`: dispatches a window event
    `'clueless:theme'`.
  - `export function useThemePref(): ThemePref`: `useSyncExternalStore` over that event
    and `readThemePref` (server snapshot `'dark'`).
  - `export function useThemeSync(): void`: used once in the root layout. One effect
    (empty deps) runs a `sync()` that reads `readThemePref()` itself, applies it, and
    keeps a `matchMedia` `change` listener only while the pref is `system`. It runs
    `sync()` at mount and on every `'clueless:theme'` event, and cleans up on unmount.
    It must not apply `useThemePref()`'s value: during hydration that is the server
    snapshot `'dark'` and would flash dark (Review Focus 3).
  - `export async function setThemePref(pref: ThemePref): Promise<void>`: writes the key,
    `themeChanged()`, then `await uiTheme.set(pref)`. A failure is `console.warn`ed and
    the page keeps the new theme.
  - `export const THEME_INIT_SCRIPT: string`: an IIFE built from `THEME_KEY`. In
    try/catch it reads the key; light if `'light'`, or `'system'` with the light media
    query; else dark. It sets `document.documentElement.dataset.theme`.
- Produces (in `desktop.ts`):
  `export const uiTheme = { set: (theme: ThemePref): Promise<void> => invoke<void>('ui_theme_set', { theme }) }`.
- Mock stub: `ui_theme_set: (args) => { (globalThis as { __cluelessMockTheme?: unknown }).__cluelessMockTheme = args.theme; return null; }`.
- Layout: `<html lang="en" suppressHydrationWarning>`, then
  `<head><script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} /></head>`
  before `<body>`.
- `AppearanceSettings`: `<Section id="appearance" title={t('settings.appearance')} hint={t('settings.appearanceHint')}>`
  with `Select` (`aria-label={t('settings.appearance')}`, value `useThemePref()`,
  options from `THEME_PREFS` labelled `t('settings.themeOption.<p>')`, onValueChange →
  `setThemePref`).

- [ ] **Step 1: Write the failing tests** in `theme.spec.ts`, describe `the theme setting`
  (open Settings as `settings.spec.ts` does; use `pick` from `helpers.ts`;
  `const html = page.locator('html')`):
  - `dark is the default, even when macOS is light`:
    `test.use({ colorScheme: 'light' })` in a nested describe. `html` has
    `data-theme="dark"`, and the "Appearance" combobox reads "Dark".
  - `light applies at once and holds from the first frame`: pick "Light". `html` is
    `light`, `body` background is `rgb(255, 255, 255)`, and
    `window.__cluelessMockTheme` is `'light'`. Then
    `page.addInitScript(() => requestAnimationFrame(() => { (window as unknown as { __firstFrame?: string }).__firstFrame = document.documentElement.dataset.theme ?? 'none'; }))`,
    reload. `__firstFrame` is `'light'`, the combobox reads "Light". After clicking
    "Meetings" in the nav, `html` is still `light` (Review Focus 3).
  - `the theme script is in the head`:
    `const text = await (await page.request.get('/')).text();`. Then
    `text.indexOf('clueless.ui.theme')` is `> -1` and `< text.indexOf('<body')`.
  - `follow system tracks macOS`: pick "Follow system".
    `emulateMedia({ colorScheme: 'dark' })` → `dark`;
    `emulateMedia({ colorScheme: 'light' })` → `light`; `'dark'` again → `dark`
    (Review Focus 1). `__cluelessMockTheme` is `'system'`.
  - `a bad stored value means dark`: for each of `'blue'`, `''`, `'Light'`,
    `addInitScript` sets the key, then goto `/settings`. `html` is `dark`, the combobox
    reads "Dark", no page errors (Review Focus 2).
  - `the quick add window uses the stored theme`: key `'light'` via `addInitScript`,
    goto `/quick-add`. `html` is `light`.
  - `the setting is translated`: switch Language to Svenska. The combobox for
    "Utseende" offers "Mörkt", "Ljust", "Följ systemet".
- [ ] **Step 2: Run** the theme spec. Expected: the new tests FAIL (no Appearance section,
  no head script).
- [ ] **Step 3: Implement** the interfaces above and the i18n keys.
- [ ] **Step 4: Update docs:**
  - SPEC §5 Frontend, Theming: replace "Dark is the default theme; light mode is a token
    swap (phase 3)" with: Dark (default), Light, Follow system (macOS, live); stored in
    `localStorage` (`clueless.ui.theme`) for the webview and `ui.json` (`theme`) for the
    native appearance and window background; applied by a `<head>` script before the
    first paint; both themes meet WCAG AA (text and labels 4.5:1, focus ring and marks
    3:1), checked by `theme.spec.ts`.
  - SPEC Palette: "…and a 'mark' for small marks (in light, darker for tangerine, lemon
    and lime)".
  - SPEC §4 Screens, Settings: start with "language, appearance (Dark, Light, Follow
    system), quick add, …".
  - SPEC Schema (phase 2), the `ui.json` line: add "theme".
  - ROADMAP: tick `- [x] Light mode`.
  - HANDOVER: the spec's manual checks, and a Gotcha: "Light mode: `bg-focus` is gone
    (use `bg-highlight` for the lemon fill), hard shadows use `var(--block)`, and a
    label on `bg-fg` is `text-fg-inverse`; `check:style` enforces all three. New tokens
    need a light value and a row in `theme.spec.ts`."
- [ ] **Step 5: Verify.** The full `test:e2e`, `check:i18n`, `check:style`, and the
  lint/build or tsc step. If port 3118 is free, also `pnpm build` and confirm
  `frontend/out/index.html` has the script inside `<head>`.
- [ ] **Step 6: Commit** "Light mode: Settings → Appearance, no-flash theme script, docs".
