# App-styled Form Controls — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace every native macOS form control in the app (select popups, checkboxes, sliders, number spinners, date popups) with controls styled like the rest of Clueless.

**Architecture:** Each control gets one house component in `frontend/src/features/ui.tsx` (or a sibling file when large), styled with the existing tokens and matching the existing popover menus (`ColumnMenu.tsx:116`: `rounded-tab border border-line-strong bg-surface-2 shadow-block`, items `h-7 rounded-input px-1.5 hover:bg-surface-3`). Call sites switch to the house component; nothing renders a native popup any more.

**Tech Stack:** Next.js 14, React 18, Tailwind tokens, Radix (dialog, popover — plus `@radix-ui/react-select`, added in Task 1), lucide-react, react-i18next, Playwright.

**Spec:** maintainer request 2026-10-29: "använd en rullista som matchar appens utseende. Det ska vara genomgående i hela appen. Inga gränssnitt som är standard för mac". Trigger: in the release app (WKWebView) the native select ignored padding and its popup is the macOS menu.

## Global Constraints

- CLAUDE.md: token-only styling (`check:style` may only shrink), every string via i18n in en + sv, functional components, no new network host. A new npm dependency is pinned to an exact version.
- Keyboard and screen readers keep working: every control is reachable by Tab, operable by keyboard, has an accessible name, and shows the global lemon focus ring.
- Works at 360–400 px wide (no horizontal scroll; popups stay inside the window).
- Behaviour of each call site is unchanged (same values, same "none"/"system default" options, same saving).
- Working rules for agents: no `cd`, no command chains, one plain command per Bash call; check port 3118 before `pnpm build`.

## Review Focus

1. **Empty value options** ("System default", "None", "—") — Radix Select forbids `""` as an item value; the house Select must still offer and report them as `""`/`null` exactly as today. Test in Task 1.
2. **Popups inside dialogs and drawers** (column menu, board settings, task drawer property values) — the dropdown must open above the dialog, not be clipped, and choosing must not close the dialog. Test in Task 1 (board settings delete-column move-to) and Task 3 (date in the task drawer).
3. **Keyboard** — open with Enter/Space/ArrowDown, move with arrows, type-ahead, Escape closes without changing the value. Test in Task 1.
4. **The mic picker reloads the device list on open** — today via focus/pointerdown on the native select; with the house Select it must reload on `onOpenChange(true)` so a newly plugged headset appears in the same open. Test in Task 1.
5. **Dates keep their format and time zone** — the house date picker reads/writes the same `YYYY-MM-DD` string as `<input type="date">` and never shifts a day in UTC+1/+2. Test in Task 3.

---

### Task 1: House Select

**Files:**
- Modify: `frontend/src/features/ui.tsx` (`Select`), every `Select` call site (`settings/{SummarySettings,RecordingSettings,LanguageSettings,ModelSettings}.tsx`, `tasks/PropertyValue.tsx`, `boards/{BoardSettings,ColumnMenu,ListToolbar}.tsx`, `meetings/{RecordingView,MicPicker}.tsx`), `frontend/package.json` (+ lockfile), e2e specs that call `selectOption` (`tests/e2e/{settings,meetings,smoke}.spec.ts`)
- Test: a new e2e `tests/e2e/controls.spec.ts` + the updated specs

**Interfaces:**
- Produces: `Select({ value: string; onValueChange(value: string): void; options: { value: string; label: string; disabled?: boolean }[]; id?; 'aria-label'?; className?; disabled?; onOpenChange?(open: boolean): void; placeholder? })` in `ui.tsx`, built on `@radix-ui/react-select` (exact version pinned). `""` is a valid option value (mapped to an internal sentinel). Trigger looks like the current FIELD with a `ChevronDown`; content matches the popover menus, selected item marked with `Check`, max height with scroll, portalled above dialogs.
- Produces: e2e helper `pick(page, trigger: Locator, label: string | RegExp)` in `tests/e2e/helpers` (or the existing helper file) used instead of `selectOption`.
- `DeviceOptions` in `MicPicker.tsx` becomes a function returning the options array; MicPicker reloads devices on `onOpenChange(true)` (drop the focus/pointerdown handlers).

- [ ] **Step 1: Write the failing tests** in `controls.spec.ts`: `select opens with the keyboard and type-ahead picks` (focus the language select in Settings, Enter, type "Sv", Enter → value Svenska and the UI language changes), `escape closes without changing the value`, `an empty-value option is chosen and saved` (Settings → Recording mic → "System default" after another device → reload → still System default), `select inside a dialog chooses without closing it` (board settings → delete column → move-to select). Convert the existing `selectOption` calls to `pick`.
- [ ] **Step 2: Run** `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e` → new tests FAIL.
- [ ] **Step 3: Implement** the Select and migrate every call site (grep `<Select` and `<option` under `src/features` — none may remain).
- [ ] **Step 4: Run** `lint`, `check:style`, `check:i18n`, `build` (port 3118 free), `test:e2e`, `test:screens` (update and look at the shots that show a select: 05-board-settings, 12-meetings, 13-recording, 16-settings, the 400×800 shot) → all PASS.
- [ ] **Step 5: Commit** `App-styled dropdowns instead of the native select`.

### Task 2: Checkbox, slider, number field

**Files:**
- Modify: `frontend/src/features/ui.tsx` (new `Checkbox`, `Slider`), `frontend/src/app/globals.css` (number spinners), call sites: `tasks/PropertyValue.tsx:142,154,160,182`, `settings/RecordingSettings.tsx:43`, `properties/PropertyLibrary.tsx:126,373`, `boards/ListToolbar.tsx:275,364`, `boards/ListCells.tsx:494,514`

**Interfaces:**
- Produces: `Checkbox({ checked: boolean; onCheckedChange(checked: boolean): void; id?; 'aria-label'?; disabled?; className? })` — a native `<input type="checkbox">` with `appearance-none`, token colours (unchecked: `border-line-strong bg-surface-2`; checked: `bg-brand` with a `Check` in `text-brand-fg`), so labels, forms and keyboard work unchanged.
- Produces: `Slider` — the native range input restyled (`appearance-none`, track `bg-surface-3`, thumb `bg-brand`, via a `.slider` class in globals.css using the token variables); same props as `<input type="range">`.
- Number inputs: hide the WebKit spin buttons globally in globals.css (`input[type=number]::-webkit-inner-spin-button { appearance: none }` + `-moz-appearance: textfield`); keep arrow-key stepping.

- [ ] **Step 1: Write the failing tests** (e2e, `controls.spec.ts`): `checkbox toggles with click and Space` (List toolbar field visibility), `slider changes with the arrow keys` (a progress property in the list view or drawer), and a computed-style check that the checkbox and slider have `appearance: none` and number inputs show no spin button (`-webkit-appearance` of `::-webkit-inner-spin-button` via `getComputedStyle(el, '::-webkit-inner-spin-button')` where supported, otherwise assert the class/rule is applied).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** and migrate every call site (grep `type="checkbox"` and `type="range"` under `src/features` — only the house components may remain).
- [ ] **Step 4: Run** the Task 1 verification set → PASS; look at the screens that show these controls (01/03 list views, 04-task-drawer, 10-property-library, 16-settings).
- [ ] **Step 5: Commit** `App-styled checkboxes, sliders and number fields`.

### Task 3: Date picker

**Files:**
- Create: `frontend/src/features/DatePicker.tsx`
- Modify: `tasks/PropertyValue.tsx:196`, `boards/ListCells.tsx:249`, `frontend/src/i18n/locales/{en,sv}.json`

**Interfaces:**
- Produces: `DatePicker({ value: string | null /* YYYY-MM-DD */; onChange(value: string | null): void; id?; 'aria-label'?; className? })` — a FIELD-styled trigger showing the date in the UI language (Intl, the same format the list/drawer already show), a Radix Popover with a month grid: Monday first, month/weekday names from `Intl.DateTimeFormat` in the current i18n language, previous/next month buttons, today marked, the chosen day `bg-brand`, a "Clear" button. Keyboard: arrows move the day, PageUp/PageDown the month, Enter picks, Escape closes. Dates are built from local Y/M/D parts only (never `new Date('YYYY-MM-DD')`, which is UTC).
- Copy: `datePicker.previousMonth`, `datePicker.nextMonth`, `datePicker.clear`, `datePicker.today` (en + sv).

- [ ] **Step 1: Write the failing tests** (e2e): `picks a date in the task drawer` (date property → open → pick the 15th → value shows, reload keeps it), `keyboard moves and picks a day`, `clear removes the date`, and `no day shift around midnight` — run the drawer test with `page.clock`/timezone `Europe/Stockholm` (Playwright `timezoneId`) picking the 1st of a month and asserting the stored value is `YYYY-MM-01`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** and migrate both call sites (grep `type="date"` under `src/features` — none may remain).
- [ ] **Step 4: Run** the Task 1 verification set → PASS; look at 03-board-list and 04-task-drawer and a 400 px shot of the open picker if the screens suite can show it.
- [ ] **Step 5: Commit** `App-styled date picker`.

### Manual check (maintainer, release app)
Rebuild the release app; open every dropdown (Meetings mic, recording view language + mic, Settings, board settings, list toolbar filters/sort, task drawer properties), a date property and a checkbox: no macOS-style popup, menu or calendar appears anywhere.
