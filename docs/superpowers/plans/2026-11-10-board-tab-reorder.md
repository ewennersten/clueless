# Board tab reorder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Boards are reordered by dragging their folder tabs (smooth slide, lift and settle,
like a dragged column) or with ⌥←/⌥→ on a focused tab.

**Architecture:** Tab sorting joins the existing `KanbanDnd` context (one `DndContext`
already wraps the tab row and the workspace in both views): a `tab:` sortable id per open
board, a `tabOrder` state that follows the drag like `columnOrder`, a tab branch in the
collision detection and the drag handlers, and a tab overlay. Saving uses the existing
`clueless.boards.reorder(id, placement)`; no backend change.

**Tech Stack:** React 18, @dnd-kit/core 6 + @dnd-kit/sortable 10, Tailwind tokens,
react-i18next, Playwright against the browser mock.

**Spec:** `docs/superpowers/specs/2026-11-10-board-tab-reorder-design.md`

## Global Constraints

- Read `CLAUDE.md` (repo root) first. i18n en + sv for every string; no literal strings in
  `src/features/**`; tokens only (no raw palette classes or hex); house controls only.
- Shell: one plain command per Bash call with absolute paths. No `cd`, no `&&` or `;`
  chains, no pipes into `head`/`tail`.
- Before `pnpm lint` / `pnpm build` (they write `frontend/.next`) run
  `lsof -nP -iTCP:3118 -sTCP:LISTEN`; if something listens, skip them, run
  `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend exec tsc --noEmit` instead
  and say so. `pnpm test:e2e` is always safe.
- One `DndContext`: do not nest a second one around the tabs (card drops on tabs need the
  shared one).
- Motion values: slide 220 ms with `SETTLE` (`cubic-bezier(0.25, 1, 0.5, 1)`, exported from
  `KanbanDnd.tsx`); drop 200 ms with `SETTLE` (the existing `DragOverlay` drop animation);
  overlay tilt −1.5°, plus the 4 px lift (`[--tab-lift:4px]`, see `FolderTab.tsx`);
  pointer activation 4 px (the existing `PointerSensor`). Under
  `prefers-reduced-motion: reduce` there is no slide transition and no drop animation
  (the existing `prefersReducedMotion()`).
- Copy (en / sv): `boards.moved` "Moved to place {{position}} of {{total}}" /
  "Flyttad till plats {{position}} av {{total}}".
- Work on `main`. Commit messages in English, ending with exactly
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.

## Review Focus

1. A click right after a small accidental pointer move (< 4 px) still selects the board;
   a real drag never selects the dragged board. Test in Task 1.
2. Dropping a card on a tab still adds it to that board, and tab sorting never treats a
   dragged card as a tab (and vice versa). The existing e2e
   "dropping a card on another board tab adds it there" must stay green; Task 1 adds a
   tab-drag test right after a card drag in the same page.
3. Releasing a dragged tab below the tab row (over the board) cancels and the tabs slide
   back; no reorder is saved. Test in Task 1.
4. After a drop the tabs never flick back to the old order before the saved list arrives
   (settling is keyed on the board list, not the board view). Test in Task 1 with mock
   latency.
5. ⌥←/⌥→ keeps focus on the moved tab and does not also switch board or move focus like a
   plain arrow. Test in Task 2.

---

### Task 1: Drag a tab to reorder the boards

**Files:**
- Modify: `frontend/src/features/boards/KanbanDnd.tsx` (prefix, state, collision, handlers, overlay, hooks)
- Modify: `frontend/src/features/boards/BoardTabs.tsx` (sortable tabs, the row droppable, the slot)
- Modify: `frontend/src/features/boards/BoardPage.tsx` (pass `renderTabOverlay`)
- Test: `frontend/tests/e2e/tabs.spec.ts` (new; follow `helpers.ts` and the style of `smoke.spec.ts`)

**Interfaces:**
- Produces (in `KanbanDnd.tsx`):
  - `export const TAB_PREFIX = 'tab:'` — sortable id of a board's tab; distinct from
    `BOARD_PREFIX` (the card drop target on the same element).
  - `export const TAB_ROW_ID = 'tab-row'` — a droppable registered on the tab row's outer
    element; a dragged tab only has targets while the pointer is within it.
  - `KanbanDnd` prop `renderTabOverlay: (board: Board) => ReactNode`.
  - Context additions: `tabOrder: string[]` (ids of the open, not archived boards, in
    display order; follows a tab drag) and `activeTabId: string | null`.
  - `export function useOptionalKanbanDnd(): KanbanDndState | null` (null outside
    `KanbanDnd`, e.g. the first-run page).
  - `export function useTabSort(boardId: string, disabled: boolean)` returning dnd-kit's
    `useSortable` result for `TAB_PREFIX + boardId` with `transition: { duration: 220,
    easing: SETTLE }` (or `null` under reduced motion).
- Consumes: `clueless.boards.reorder(id: string, placement: Placement)`; `TabShape`,
  `TAB_HEIGHT`, `liftedHeight` from `FolderTab.tsx`.

Rules:
- Collision: when the active id is a tab, return `[]` unless the pointer is within
  `TAB_ROW_ID`; inside it, `closestCenter` among `TAB_PREFIX` containers only. Card and
  column collision, and `keyboardCoordinates`, exclude `TAB_PREFIX` and `TAB_ROW_ID`.
- `onDragOver` for a tab: `arrayMove` on `tabOrder`, like columns. `onDragEnd`: no target
  → restore; unchanged index → nothing; else
  `index > 0 ? { kind: 'after', id: tabOrder[index - 1] } : { kind: 'before', id: tabOrder[1] }`
  and `settle` like columns. Cancel restores `tabOrder`.
- Settling for tabs ends when the `boards` prop changes (new list identity), not when
  `view` changes; `tabOrder` follows `boards` whenever no tab drag or tab settling is on.
- The archived board's temporary tab and "New board" get no sortable (`disabled`) and are
  not in `tabOrder`; "New board" stays last.
- The tab element composes the sortable ref with the existing `useTabDrop` ref. Do not let
  `useSortable`'s `attributes` override `role="tab"`, `aria-selected` or the roving
  `tabIndex`, and do not attach its keyboard listener (Space/Enter keep selecting; the
  keyboard path is Task 2). Spread only the pointer listener.
- Stacking: a tab's `zIndex` uses its index in `tabOrder` (the preview order), the active
  board's tab on top as today.
- While a tab is dragged, its own place renders as the slot: `TabShape` at the tab's height
  with `fill-surface-2` / `bg-surface-2` and its label invisible (keeps the width).
- Overlay (`renderTabOverlay` in `BoardPage.tsx`): the tab's `TabShape` at
  `TAB_HEIGHT.inactive` with `[--tab-lift:4px]`, `rotate(-1.5deg)`, `shadow-lift`, inside
  the board's `data-color`, `cursor-grabbing`.
- Announcements: a tab's title is the board name; its target reads `board.dnd.position`
  (existing key) with its place in `tabOrder`.

- [ ] **Step 1: Write the failing e2e tests** in `frontend/tests/e2e/tabs.spec.ts`, on
  `/boards` with the seed's tabs (read `src/mocks/seed.ts` for the board names; the order is
  "Product launch", "Home", "Team rituals"). Drag with `page.mouse` (down, move in ≥ 8
  steps, up); read the order from `getByRole('tablist')`'s tabs.
  - `dragging a tab reorders the boards`: drag "Team rituals" onto the left half of "Home"
    → order is Product launch, Team rituals, Home; "Product launch" stays
    `aria-selected="true"`; after `page.reload()` the order is the same.
  - `the active tab can be dragged to the end`: drag "Product launch" past "Team rituals"
    → order is Home, Team rituals, Product launch; "Product launch" still selected.
  - `a click still selects and a tiny move is a click`: mouse down on "Home", move 2 px,
    up → "Home" is selected and the order is unchanged.
  - `escape cancels a tab drag`: wrap `window.__cluelessMock.handlers.board_reorder` with a
    counter (as `trash.spec.ts` does for `tasks_delete_forever`); start a drag, move over
    "Team rituals", press Escape, release → order unchanged and the counter is 0.
  - `dropping below the tab row cancels`: drag "Home" 200 px down into the board, release →
    order unchanged and the counter is 0 (Review Focus 3).
  - `neighbours slide while a tab is dragged`: mid-drag (pointer over "Team rituals"), the
    "Team rituals" tab element has a non-`none` computed `transform` and its `transition`
    contains `220ms`; with `page.emulateMedia({ reducedMotion: 'reduce' })` in a second
    test the same element's transition does not contain `220ms`.
  - `the dropped order holds while saving`: set `window.__cluelessMockLatency = 400`, drop
    "Team rituals" first; immediately (before 400 ms) the order is already
    Team rituals, Product launch, Home and it stays so after the save (Review Focus 4).
  - `works in the list view`: switch to the list view, drag "Home" to the end → order is
    Product launch, Team rituals, Home.
  - `a card drag then a tab drag`: drop a card on the "Home" tab (as the existing smoke
    test does), then drag the "Home" tab to the end → order changed and the card is on
    Home (Review Focus 2).
- [ ] **Step 2: Run** `pnpm --dir /Users/eliaswennersten/Developer/clueless/frontend test:e2e -- tabs.spec.ts`
  Expected: the new tests FAIL (tabs don't move).
- [ ] **Step 3: Implement** the interfaces and rules above.
- [ ] **Step 4: Verify** — the tabs spec passes; then the full `test:e2e` (the existing
  drag tests must stay green), the lint/build or tsc step, `check:i18n`, `check:style`.
- [ ] **Step 5: Commit** — "Board tabs: drag a tab to reorder the boards".

### Task 2: ⌥←/⌥→ moves a focused tab, and docs

**Files:**
- Modify: `frontend/src/features/boards/BoardTabs.tsx` (`onKeyDown` ~line 49, a `role="status"` region)
- Modify: `frontend/src/features/boards/KanbanDnd.tsx` (a `moveTab` in the context)
- Modify: i18n en/sv (`boards.moved`)
- Modify: `docs/SPEC.md` (§2 Boards and columns), `docs/HANDOVER.md` (manual check)
- Test: `frontend/tests/e2e/tabs.spec.ts`

**Interfaces:**
- Consumes: `tabOrder`, the tab settling, and the placement rule from Task 1.
- Produces: context `moveTab(boardId: string, delta: -1 | 1): void` — moves the board one
  place in `tabOrder` (no-op at either end), saves it with the same placement rule and
  settling as a drop.

Rules:
- In the tab's `onKeyDown`: `event.altKey` with ArrowLeft/ArrowRight calls `moveTab` and
  `preventDefault`s, and does not move focus or select; plain arrows, Home and End keep
  today's behavior. After the move, focus stays on the moved tab (refocus it by its
  `tabId(board.id)` once it re-renders).
- A visually hidden `role="status"` element in `BoardTabs` announces
  `boards.moved` with the new 1-based position and the tab count after each move.
- Outside `KanbanDnd` (first-run page) there is nothing to move.

- [ ] **Step 1: Write the failing e2e tests** in `tabs.spec.ts`:
  - `alt+arrow moves the focused tab`: focus the "Home" tab, press `Alt+ArrowRight` → order
    is Product launch, Team rituals, Home; the focused element is the "Home" tab;
    "Product launch" is still selected; the status reads "Moved to place 3 of 3"; after
    reload the order holds.
  - `alt+arrow stops at the ends`: focus "Product launch", press `Alt+ArrowLeft` → order
    unchanged and the `board_reorder` counter is 0.
  - `plain arrows still move focus`: focus "Product launch", press `ArrowRight` → focus is
    on "Home" and the order is unchanged.
- [ ] **Step 2: Run** the tabs spec. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `moveTab`, the key handling and the status region; add the i18n
  key; update SPEC ("Boards are reordered by dragging their folder tab, or with ⌥←/⌥→ on a
  focused tab.") and HANDOVER (a manual check: drag a tab in Kanban and in list view; a
  click still selects; drop a card on a tab; Esc cancels; ⌥→ moves a tab; with reduced
  motion on, tabs move without sliding).
- [ ] **Step 4: Verify** — the full `test:e2e`, lint/build or tsc, `check:i18n`,
  `check:style`.
- [ ] **Step 5: Commit** — "Board tabs: Alt+arrows move a focused tab; docs".
