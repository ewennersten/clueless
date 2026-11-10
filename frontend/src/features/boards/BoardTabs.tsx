'use client';

import { useDroppable } from '@dnd-kit/core';
import { horizontalListSortingStrategy, SortableContext } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import { colorKey } from '@/features/colors';

import { liftedHeight, TAB_HEIGHT, TAB_LIFT, TabShape } from './FolderTab';
import { TAB_PREFIX, TAB_ROW_ID, useOptionalKanbanDnd, useTabDrop, useTabSort } from './KanbanDnd';

export const BOARD_PANEL_ID = 'board-panel';

export const tabId = (boardId: string) => `board-tab-${boardId}`;

/**
 * The row of folder tabs, one per board, above the active board's folder. Earlier
 * tabs sit in front of later ones; the active tab is tallest and in front of all.
 * Arrow keys move between tabs (roving tabindex), Enter or Space opens one. Inside
 * <KanbanDnd> the tabs follow its tab order and are dragged to reorder the boards.
 */
export function BoardTabs({
  boards,
  activeId,
  openCounts,
  onSelect,
  onNewBoard,
  trailing,
  dropTargets = false,
}: {
  boards: Board[];
  activeId: string | null;
  openCounts: Record<string, number>;
  onSelect: (boardId: string) => void;
  onNewBoard: () => void;
  trailing?: React.ReactNode;
  /** Tabs accept dropped cards (inside <KanbanDnd>). */
  dropTargets?: boolean;
}) {
  const { t } = useTranslation();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const dnd = useOptionalKanbanDnd();
  const { setNodeRef: rowRef } = useDroppable({ id: TAB_ROW_ID, disabled: !dnd });
  // Boards outside the tab order (the archived board's temporary tab) stay last.
  const rank = (board: Board) => {
    const index = dnd ? dnd.tabOrder.indexOf(board.id) : -1;
    return index < 0 ? boards.length : index;
  };
  const ordered = dnd ? [...boards].sort((a, b) => rank(a) - rank(b)) : boards;

  const focusTab = (index: number) => {
    const count = boards.length;
    if (!count) return;
    refs.current[(index + count) % count]?.focus();
  };

  // Alt+arrows move the focused tab; its new place is announced and focus follows it.
  const [moved, setMoved] = useState<{ id: string; position: number } | null>(null);
  useEffect(() => {
    if (moved) document.getElementById(tabId(moved.id))?.focus();
  }, [moved]);

  const moveFocusedTab = (id: string, delta: -1 | 1) => {
    if (!dnd) return;
    const position = dnd.tabOrder.indexOf(id) + delta + 1;
    if (dnd.moveTab(id, delta)) setMoved({ id, position });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number, id: string) => {
    if (event.altKey && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) moveFocusedTab(id, event.key === 'ArrowRight' ? 1 : -1);
    else if (event.key === 'ArrowRight') focusTab(index + 1);
    else if (event.key === 'ArrowLeft') focusTab(index - 1);
    else if (event.key === 'Home') focusTab(0);
    else if (event.key === 'End') focusTab(boards.length - 1);
    else return;
    event.preventDefault();
  };

  const tabs = ordered.map((board, index) => {
    const active = board.id === activeId;
    const props = {
      board,
      index,
      active,
      count: boards.length,
      open: openCounts[board.id] ?? 0,
      focusable: active || (activeId === null && index === 0),
      onSelect: () => onSelect(board.id),
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => onKeyDown(event, index, board.id),
      buttonRef: (el: HTMLButtonElement | null) => {
        refs.current[index] = el;
      },
    };
    return dnd ? <SortableTab key={board.id} {...props} dropTarget={dropTargets} /> : <Tab key={board.id} {...props} />;
  });

  return (
    <div ref={rowRef} className="relative z-[1] flex h-[38px] shrink-0 items-end pl-5 pr-3">
      <div role="tablist" aria-label={t('boards.tabs')} className="flex min-w-0 items-end">
        {dnd ? (
          <SortableContext id="tabs" items={dnd.tabOrder.map((id) => `${TAB_PREFIX}${id}`)} strategy={horizontalListSortingStrategy}>
            {tabs}
          </SortableContext>
        ) : (
          tabs
        )}
      </div>
      <button
        type="button"
        onClick={onNewBoard}
        className={`relative z-0 flex shrink-0 items-end ${TAB_LIFT} ${boards.length ? 'ml-0.5' : ''}`}
        style={{ height: liftedHeight(TAB_HEIGHT.inactive) }}
      >
        <TabShape height={TAB_HEIGHT.inactive} fill="fill-surface-2" body="bg-surface-2 text-fg-muted text-[12px] font-semibold gap-1">
          <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
          {t('boards.newBoard')}
        </TabShape>
      </button>
      <div className="flex-1" />
      {trailing}
      {dnd && (
        <div role="status" className="sr-only">
          {moved && t('boards.moved', { position: moved.position, total: dnd.tabOrder.length })}
        </div>
      )}
    </div>
  );
}

interface TabProps {
  board: Board;
  index: number;
  active: boolean;
  count: number;
  open: number;
  focusable: boolean;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  buttonRef: (el: HTMLButtonElement | null) => void;
  /** A card is dragged over this tab: lift it, light its top edge, say what happens. */
  dropOver?: boolean;
  dropRef?: (el: HTMLElement | null) => void;
  /** Just received a card: bump. */
  bumped?: boolean;
  /** The sortable's slide (transform and transition). */
  sortStyle?: CSSProperties;
  onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
  /** This tab is being dragged: its place shows as a muted, empty tab of the same width. */
  slot?: boolean;
  /** Alt+arrows move this tab (it is in the sortable tab order). */
  sortable?: boolean;
}

function Tab({ board, index, active, count, open, focusable, onSelect, onKeyDown, buttonRef, dropOver, dropRef, bumped, sortStyle, onPointerDown, slot, sortable }: TabProps) {
  const { t } = useTranslation();
  const height = active ? TAB_HEIGHT.active : TAB_HEIGHT.inactive;
  const text = active ? 'text-[14px] font-bold' : 'text-[13px] font-semibold';
  return (
    <span
      ref={dropRef}
      className={`relative flex min-w-0 shrink items-end ${index === 0 ? '' : '-ml-[18px]'} ${bumped ? 'animate-[tab-bump_320ms_var(--ease-snap)]' : ''}`}
      style={{ zIndex: active ? count + 1 : count - index, ...sortStyle }}
    >
      <button
        ref={buttonRef}
        id={tabId(board.id)}
        type="button"
        role="tab"
        aria-selected={active}
        aria-controls={active ? BOARD_PANEL_ID : undefined}
        aria-keyshortcuts={sortable ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
        tabIndex={focusable ? 0 : -1}
        title={`${board.name}, ${t('boards.openTasks', { count: open })}`}
        data-color={colorKey(board.colorKey)}
        onClick={onSelect}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        className={`relative flex min-w-0 items-end ${active ? '' : TAB_LIFT} ${dropOver ? '[--tab-lift:4px]' : ''}`}
        style={{ height: liftedHeight(height) }}
      >
        <TabShape
          height={height}
          fill={slot ? 'fill-surface-2' : 'fill-board'}
          body={
            slot
              ? `bg-surface-2 ${text} [&>*]:invisible`
              : `bg-board text-board-on ${text} ${dropOver ? 'shadow-[inset_0_2px_0_0_var(--text)]' : ''}`
          }
        >
          <TabLabel board={board} open={open} />
        </TabShape>
      </button>
      {dropOver && (
        <span
          role="status"
          className="pointer-events-none absolute left-1/2 top-full z-[70] mt-1 -translate-x-1/2 whitespace-nowrap rounded-full bg-fg px-2.5 py-1 text-[12px] font-semibold text-ink"
        >
          {t('board.dropToAdd', { board: board.name })}
        </span>
      )}
    </span>
  );
}

function TabLabel({ board, open }: { board: Board; open: number }) {
  return (
    <>
      <span className="truncate font-display leading-4 [font-variation-settings:'wdth'_85,'opsz'_14]">{board.name}</span>
      <span className="text-[12px] font-bold tabular-nums">{open}</span>
    </>
  );
}

/** A tab inside <KanbanDnd>: sortable, and a drop target for cards when `dropTarget`. */
function SortableTab({ dropTarget, ...props }: TabProps & { dropTarget: boolean }) {
  const drop = useTabDrop(props.board.id, props.active || !dropTarget);
  const sort = useTabSort(props.board.id, !!props.board.archivedAt);
  const { setNodeRef: setDropRef } = drop;
  const { setNodeRef: setSortRef } = sort;
  const ref = useCallback(
    (el: HTMLElement | null) => {
      setDropRef(el);
      setSortRef(el);
    },
    [setDropRef, setSortRef],
  );
  return (
    <Tab
      {...props}
      dropRef={ref}
      dropOver={drop.isOver}
      bumped={drop.bumped}
      sortStyle={{ transform: CSS.Translate.toString(sort.transform), transition: sort.transition }}
      // Only the pointer starts a tab drag: Space and Enter keep selecting the board, and
      // the sortable's attributes would replace the tab's role and roving tabindex.
      onPointerDown={sort.listeners?.onPointerDown as TabProps['onPointerDown']}
      slot={sort.isDragging}
      sortable={!props.board.archivedAt}
    />
  );
}

/** The lifted copy of a dragged tab (the DragOverlay's content): inactive height, hover lift, tilted. */
export function TabOverlay({ board, open }: { board: Board; open: number }) {
  return (
    <span className="flex h-full items-end">
      {/* shadow-lift's offset block as a drop shadow, so it follows the tab's outline, not its box. */}
      <span className="flex items-end [filter:drop-shadow(5px_5px_0_var(--board-mark))] [--tab-lift:4px] [transform:rotate(-1.5deg)]">
        <TabShape height={TAB_HEIGHT.inactive} fill="fill-board" body="bg-board text-board-on text-[13px] font-semibold">
          <TabLabel board={board} open={open} />
        </TabShape>
      </span>
    </span>
  );
}
