# Reorder boards by dragging their folder tabs (2026-11-10)

## Why

The maintainer wants to change the order of the boards by dragging their folder tabs to
new places, with a smooth, good-looking animation. Today the order is fixed at creation:
the backend can reorder boards (`board_reorder`, fractional `position`, activity logged,
mirrored in the browser mock) but nothing in the UI calls it.

## What the maintainer asked for

- Drag a board's folder tab to another place among the tabs to reorder the boards.
- A smooth animation while dragging and on drop.

## Goals

- Pick up any open board's tab (the active one included) and drop it between two others,
  or first or last; the new order is saved and is the order everywhere boards are listed.
- The motion matches the rest of the board: the same easing (`SETTLE`), the same lift
  and board-colored shadow as a dragged column, neighbors that slide aside, and a short
  settle into place on drop.
- A click still selects the board; dragging never selects it.
- Cards can still be dropped onto tabs exactly as today.

## Non-goals

- Reordering boards anywhere else (board settings, the archived-boards dialog).
- Dragging a tab onto another window, or between boards and anything else.
- Reordering archived boards.

## Anti-goals

- A drag that accidentally switches board, or a click that accidentally starts a drag.
- Tabs that jump back to the old order between the drop and the saved order arriving.
- Breaking card-to-tab drops or column/card dragging.
- Motion for users who asked the system for reduced motion.

## The design

### Behavior

- Every open (not archived) board's tab is draggable with the pointer. The drag starts
  after the pointer has moved 4 px (the board's existing `PointerSensor` constraint), so a
  click stays a click and selects the board as today.
- While a tab is dragged, the other tabs slide to make room; the dragged tab's own place
  moves with them as a muted empty tab of the same width, so the landing place is visible.
- Drop: the new order is saved with `board_reorder` (`after` the tab to its left, or
  `before` the tab to its right when it lands first). The tabs keep the dropped order until
  the saved board list arrives (the same "settling" the columns use), so nothing jumps.
  If the save fails, the error toast shows (as everywhere) and the tabs return to the
  saved order.
- Esc during a drag, or dropping outside the tab row, cancels: the tabs slide back.
- The active board stays active; dragging an inactive tab does not select it.
- The archived board's temporary tab (shown while an archived board is open) and
  "New board" are not draggable and are not drop places; "New board" stays last.
- Works in both the Kanban and the list view (the tab row is the same in both).

### Motion

- Pick-up: the tab is drawn in the existing `DragOverlay` (above everything): the same
  folder-tab shape at the inactive height plus the 4 px hover lift, tilted by −1.5°, with
  the board-colored lift shadow a dragged column has, drawn as a `drop-shadow` filter
  (5 px 5 px 0 `var(--board-mark)`, the `shadow-lift` token's offset) so it follows the
  tab's outline, and a grabbing cursor.
- Making room: the other tabs move with a 220 ms transform transition in `SETTLE`, the
  same as cards and columns. Their stacking follows the preview order (left over right),
  so overlapping shoulders stay correct while they slide.
- Drop: the overlay settles into the slot in 200 ms with `SETTLE` (the existing drop
  animation).
- `prefers-reduced-motion: reduce`: no slide transitions and no drop animation (the
  existing `prefersReducedMotion()` check).

### Keyboard

- With a tab focused, ⌥← and ⌥→ move that board one place left or right and save it the
  same way; focus stays on the moved tab, and the move is announced ("Moved to place 2 of
  4"). Plain arrows keep moving focus between tabs as today. (Space and Enter keep
  selecting the board, so the keyboard drag sensor is not used for tabs.)

### Architecture

- Tab sorting lives in the existing `KanbanDnd` context, which already wraps the tab row
  and the workspace in both views: tabs get their own sortable id prefix (distinct from
  the `board:` drop-target id cards use), a tab order state like `columnOrder`, and their
  own branch in the collision detection (a dragged tab only meets other tabs, horizontally)
  and in drag start/over/end/cancel. Card and column dragging ignore tab ids.
- `BoardTabs` renders the tabs in that order when it is inside `KanbanDnd`; on the
  first-run page (no boards, no `KanbanDnd`) it renders as today.
- No backend change: `board_reorder` exists in Rust, the command layer, the client and
  the browser mock.

### Docs

- SPEC §2 Boards and columns: "Boards are reordered by dragging their folder tab, or with
  ⌥←/⌥→ on a focused tab."
- HANDOVER: a manual check (drag a tab in Kanban and in list view, click still selects,
  drop a card on a tab, Esc cancels, ⌥→ moves a tab).

## Constraints

- CLAUDE.md: i18n en + sv for the announcement strings; tokens only; house controls only.
- Do not regress the existing drag-and-drop e2e tests (cards across columns, onto tabs,
  column reordering).

## Left to the builder

- Exact prefix name and where the tab-sorting pieces live (inside `KanbanDnd.tsx` or a
  small sibling module), as long as one `DndContext` stays.
- How the muted slot is drawn (e.g. `TabShape` with `fill-surface-2` at low opacity).
- Test shape, as long as each rule above has one.

## Calls made by Claude (not the maintainer)

- The look of the motion (tilt, shadow, timings) reuses the column drag so the board feels
  like one system; the maintainer can tune it after seeing it.
- ⌥←/⌥→ for keyboard reordering; no menu item.
- The archived board's temporary tab is not sortable.
- The active tab can be dragged too.
- "Outside the tab row" is outside the row's rectangle; the empty space right of "New
  board" is inside and means last place.
- The tabs' settling ends when the saved board list arrives (not the board view, which
  refreshes separately), so they never flick back to the old order.
- The dragged tab's lift shadow is a board-colored `drop-shadow` filter, not the
  `shadow-lift` box-shadow: a box-shadow drew an L-shaped glitch on the sloped shoulder.
