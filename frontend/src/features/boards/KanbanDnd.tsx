'use client';

/**
 * Drag and drop for a board: cards move within and across columns, or onto another
 * board's folder tab (which adds the task to that board and leaves it where it was).
 * Columns are dragged by their header to reorder them.
 *
 * While a card is dragged it is drawn in a DragOverlay above everything, and its own
 * slot becomes a dashed drop indicator that moves with it through the columns, so
 * the landing place is always visible. The provider wraps both the tab row and the
 * workspace, because tabs are drop targets too. Board tabs are dragged to reorder the
 * boards, within the tab row only.
 */
import {
  closestCenter,
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
  type UniqueIdentifier,
} from '@dnd-kit/core';
import { arrayMove, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import type { Board } from '@/bindings/Board';
import type { BoardView } from '@/bindings/BoardView';
import type { Column } from '@/bindings/Column';
import type { Placement } from '@/bindings/Placement';
import type { TaskSummary } from '@/bindings/TaskSummary';
import { colorKey } from '@/features/colors';
import { useMutate } from '@/features/data';
import { clueless } from '@/lib/api/clueless';

export const COLUMN_PREFIX = 'column:';
export const BOARD_PREFIX = 'board:';
/** Sortable id of a whole column (its lane), as opposed to the column's card list. */
export const LANE_PREFIX = 'lane:';
/** Sortable id of a board's folder tab, as opposed to the card drop target on it (`board:`). */
export const TAB_PREFIX = 'tab:';
/** The tab row: a dragged tab only has targets while the pointer is within it. */
export const TAB_ROW_ID = 'tab-row';

/** Easing for cards and columns making room, and for the drop (an ease-out quart). */
export const SETTLE = 'cubic-bezier(0.25, 1, 0.5, 1)';

const isLane = (id: UniqueIdentifier) => String(id).startsWith(LANE_PREFIX);
const isBoardDrop = (id: UniqueIdentifier) => String(id).startsWith(BOARD_PREFIX);
const isTab = (id: UniqueIdentifier) => String(id).startsWith(TAB_PREFIX);
/** Card and column targets: not a board drop, a lane, a tab or the tab row. */
const isCardTarget = (id: UniqueIdentifier) => !isBoardDrop(id) && !isLane(id) && !isTab(id) && id !== TAB_ROW_ID;

/** Where `id` sits in `order`, as the placement that puts it there (`order` has at least two ids). */
const placementIn = (order: string[], id: string): Placement => {
  const index = order.indexOf(id);
  return index > 0 ? { kind: 'after', id: order[index - 1] } : { kind: 'before', id: order[1] };
};

/** Column id → task ids, in order. */
export type Layout = Record<string, string[]>;

export function layoutOf(view: BoardView): Layout {
  const layout: Layout = Object.fromEntries(view.columns.map((c) => [c.id, [] as string[]]));
  for (const card of view.cards) {
    const columnId = card.memberships.find((m) => m.boardId === view.board.id)?.columnId;
    if (columnId && layout[columnId]) layout[columnId].push(card.task.id);
  }
  return layout;
}

function containerOf(layout: Layout, id: string): string | undefined {
  if (id.startsWith(COLUMN_PREFIX)) return id.slice(COLUMN_PREFIX.length);
  return Object.keys(layout).find((columnId) => layout[columnId].includes(id));
}

/**
 * A dragged tab only meets other tabs, and only while the pointer is in the tab row
 * (below it the drop cancels). A dragged column only meets other columns. For a card, folder tabs win when the
 * pointer is on one; then the column under the pointer decides, and within it the
 * nearest card (an empty column is a target by itself). Without a pointer (keyboard),
 * the nearest card or column.
 */
const collision: CollisionDetection = (args) => {
  if (isTab(args.active.id)) {
    const inRow = pointerWithin({ ...args, droppableContainers: args.droppableContainers.filter((c) => c.id === TAB_ROW_ID) });
    return inRow.length ? closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => isTab(c.id)) }) : [];
  }
  if (isLane(args.active.id)) {
    return closestCenter({ ...args, droppableContainers: args.droppableContainers.filter((c) => isLane(c.id)) });
  }
  const onTab = pointerWithin(args).filter((c) => isBoardDrop(c.id));
  if (onTab.length) return onTab;
  const targets = args.droppableContainers.filter((c) => isCardTarget(c.id));
  const [inColumn] = pointerWithin({ ...args, droppableContainers: targets.filter((c) => String(c.id).startsWith(COLUMN_PREFIX)) });
  if (inColumn) {
    const columnId = String(inColumn.id).slice(COLUMN_PREFIX.length);
    const cards = targets.filter((c) => c.data.current?.sortable?.containerId === columnId);
    return cards.length ? closestCenter({ ...args, droppableContainers: cards }) : [inColumn];
  }
  return closestCorners({ ...args, droppableContainers: targets });
};

/**
 * Arrow keys move a card between cards and columns, and a column between columns;
 * folder tabs are pointer targets (a keyboard user adds a task to another board from
 * the drawer instead).
 */
const keyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const containers = args.context.droppableContainers;
  const lane = isLane(args.active);
  const filtered = {
    getEnabled: () => containers.getEnabled().filter((c) => (lane ? isLane(c.id) : isCardTarget(c.id))),
    get: (id: UniqueIdentifier) => containers.get(id),
  } as typeof containers;
  return sortableKeyboardCoordinates(event, { ...args, context: { ...args.context, droppableContainers: filtered } });
};

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * After a drop the dropped order stays until `saved` (the saved state) changes, so
 * nothing jumps back to where it started in between.
 */
function useSettling(saved: unknown): [boolean, (on: boolean) => void] {
  const [settling, setSettling] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const settle = useCallback((on: boolean) => {
    window.clearTimeout(timer.current);
    setSettling(on);
    // A safety net in case no new state arrives.
    if (on) timer.current = window.setTimeout(() => setSettling(false), 2000);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    window.clearTimeout(timer.current);
    setSettling(false);
  }, [saved]);
  return [settling, settle];
}

export interface KanbanDndState {
  layout: Layout;
  /** Column ids in display order (follows a column drag). */
  columnOrder: string[];
  /** The card being dragged. */
  activeId: string | null;
  /** The column being dragged. */
  activeColumnId: string | null;
  /** Height of the card being dragged, for the drop slot. */
  activeHeight: number;
  /** The board tab the card is over, if any. */
  overBoardId: string | null;
  /** The board tab that just received a card (it bumps). */
  bumpedBoardId: string | null;
  /** Ids of the open (not archived) boards in display order (follows a tab drag). */
  tabOrder: string[];
  /** The board whose tab is being dragged. */
  activeTabId: string | null;
  /** Moves a board's tab one place left (-1) or right (1) and saves it; false (and nothing done) at either end. */
  moveTab: (boardId: string, delta: -1 | 1) => boolean;
}

const Ctx = createContext<KanbanDndState | null>(null);

export function useKanbanDnd(): KanbanDndState {
  const value = useContext(Ctx);
  if (!value) throw new Error('useKanbanDnd outside KanbanDnd');
  return value;
}

/** The drag state, or null outside <KanbanDnd> (the first-run page). */
export function useOptionalKanbanDnd(): KanbanDndState | null {
  return useContext(Ctx);
}

/** Makes a board's folder tab sortable (not the archived board's temporary tab). */
export function useTabSort(boardId: string, disabled: boolean) {
  return useSortable({
    id: `${TAB_PREFIX}${boardId}`,
    disabled: { draggable: disabled, droppable: disabled },
    transition: prefersReducedMotion() ? null : { duration: 220, easing: SETTLE },
  });
}

/** Makes a folder tab a drop target while a card is dragged (not the active board). */
export function useTabDrop(boardId: string, disabled: boolean) {
  const state = useContext(Ctx);
  // Always registered (only the pointer-within check picks it), so its rect is measured
  // when a drag starts.
  const { setNodeRef, isOver } = useDroppable({ id: `${BOARD_PREFIX}${boardId}`, disabled });
  return { setNodeRef, isOver: isOver && !!state?.activeId, bumped: state?.bumpedBoardId === boardId };
}

export function KanbanDnd({
  view,
  boards,
  renderOverlay,
  renderColumnOverlay,
  renderTabOverlay,
  children,
}: {
  view: BoardView;
  boards: Board[];
  renderOverlay: (card: TaskSummary) => ReactNode;
  renderColumnOverlay: (column: Column) => ReactNode;
  renderTabOverlay: (board: Board) => ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const base = useMemo(() => layoutOf(view), [view]);
  const [layout, setLayout] = useState<Layout>(base);
  const baseOrder = useMemo(() => view.columns.map((c) => c.id), [view.columns]);
  const [columnOrder, setColumnOrder] = useState<string[]>(baseOrder);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeColumnId, setActiveColumnId] = useState<string | null>(null);
  const [activeHeight, setActiveHeight] = useState(58);
  const [overBoardId, setOverBoardId] = useState<string | null>(null);
  const [bumpedBoardId, setBumpedBoardId] = useState<string | null>(null);
  const baseTabOrder = useMemo(() => boards.filter((b) => !b.archivedAt).map((b) => b.id), [boards]);
  const [tabOrder, setTabOrder] = useState<string[]>(baseTabOrder);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const origin = useRef<string | undefined>(undefined);
  // Cards and columns settle until the saved board comes back; tabs until the saved
  // board list does (the board view refreshes separately).
  const [settling, settle] = useSettling(view);
  const [tabSettling, settleTabs] = useSettling(boards);
  // Tab saves run one after the other. While any is outstanding the tabs keep the newest
  // requested order, so a list from an older save never puts a tab back. The requested
  // order is dropped when the saved board list arrives, not when the last save resolves.
  const tabSaves = useRef({ pending: 0, queue: Promise.resolve(), requested: null as string[] | null });
  const [tabSaving, setTabSaving] = useState(false);

  // Follow the server state whenever no drag is in progress (or settling).
  useEffect(() => {
    if (!activeId && !settling) setLayout(base);
  }, [base, activeId, settling]);
  useEffect(() => {
    if (!activeColumnId && !settling) setColumnOrder(baseOrder);
  }, [baseOrder, activeColumnId, settling]);
  useEffect(() => {
    if (tabSaves.current.pending === 0) tabSaves.current.requested = null;
  }, [baseTabOrder]);
  useEffect(() => {
    if (!activeTabId && !tabSettling && !tabSaving) setTabOrder(baseTabOrder);
  }, [baseTabOrder, activeTabId, tabSettling, tabSaving]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    // Space lifts and drops a card, arrows move it, Esc cancels; Enter stays free to open it.
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
    }),
  );

  const cards = useMemo(() => new Map(view.cards.map((c) => [c.task.id, c])), [view.cards]);
  const columnName = (id: string | undefined) => view.columns.find((c) => c.id === id)?.name ?? '';
  const boardName = (id: string) => boards.find((b) => b.id === id)?.name ?? '';
  const titleOf = (id: UniqueIdentifier) =>
    isLane(id)
      ? columnName(String(id).slice(LANE_PREFIX.length))
      : isTab(id)
        ? boardName(String(id).slice(TAB_PREFIX.length))
        : (cards.get(String(id))?.task.title ?? '');

  const targetName = (overId: UniqueIdentifier | undefined) => {
    if (overId === undefined) return '';
    const id = String(overId);
    if (id.startsWith(BOARD_PREFIX)) return boardName(id.slice(BOARD_PREFIX.length));
    if (isLane(id)) {
      const columnId = id.slice(LANE_PREFIX.length);
      return t('board.dnd.position', { position: columnOrder.indexOf(columnId) + 1, total: columnOrder.length });
    }
    if (isTab(id)) {
      return t('board.dnd.position', { position: tabOrder.indexOf(id.slice(TAB_PREFIX.length)) + 1, total: tabOrder.length });
    }
    return columnName(containerOf(layout, id));
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) => t('board.dnd.pickedUp', { title: titleOf(active.id) }),
    onDragOver: ({ active, over }) => (over ? t('board.dnd.over', { title: titleOf(active.id), target: targetName(over.id) }) : undefined),
    onDragEnd: ({ active, over }) =>
      over ? t('board.dnd.dropped', { title: titleOf(active.id), target: targetName(over.id) }) : t('board.dnd.cancelled', { title: titleOf(active.id) }),
    onDragCancel: ({ active }) => t('board.dnd.cancelled', { title: titleOf(active.id) }),
  };

  const reset = () => {
    setActiveId(null);
    setActiveColumnId(null);
    setActiveTabId(null);
    setOverBoardId(null);
    origin.current = undefined;
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    const id = String(active.id);
    if (isTab(id)) {
      setActiveTabId(id.slice(TAB_PREFIX.length));
      return;
    }
    if (isLane(id)) {
      setActiveColumnId(id.slice(LANE_PREFIX.length));
      return;
    }
    setActiveId(id);
    setActiveHeight(active.rect.current.initial?.height ?? 58);
    origin.current = containerOf(layout, id);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    const overId = over ? String(over.id) : null;
    if (isTab(active.id)) {
      if (!overId || !isTab(overId)) return;
      const from = String(active.id).slice(TAB_PREFIX.length);
      const to = overId.slice(TAB_PREFIX.length);
      setTabOrder((current) => (from === to ? current : arrayMove(current, current.indexOf(from), current.indexOf(to))));
      return;
    }
    if (isLane(active.id)) {
      if (!overId || !isLane(overId)) return;
      const from = String(active.id).slice(LANE_PREFIX.length);
      const to = overId.slice(LANE_PREFIX.length);
      setColumnOrder((current) => (from === to ? current : arrayMove(current, current.indexOf(from), current.indexOf(to))));
      return;
    }
    if (overId?.startsWith(BOARD_PREFIX)) {
      setOverBoardId(overId.slice(BOARD_PREFIX.length));
      // Over a tab, the card stays where it started.
      setLayout(base);
      return;
    }
    setOverBoardId(null);
    if (!overId) return;
    const id = String(active.id);
    setLayout((current) => {
      const from = containerOf(current, id);
      const to = containerOf(current, overId);
      if (!from || !to || from === to) return current;
      const target = current[to].filter((x) => x !== id);
      const overIndex = overId.startsWith(COLUMN_PREFIX) ? target.length : target.indexOf(overId);
      const dragged = active.rect.current.translated;
      // Below the card under it when the dragged card's middle is past that card's middle.
      const below =
        over && dragged && !overId.startsWith(COLUMN_PREFIX)
          ? dragged.top + dragged.height / 2 > over.rect.top + over.rect.height / 2
          : false;
      const index = overIndex < 0 ? target.length : overIndex + (below ? 1 : 0);
      return { ...current, [from]: current[from].filter((x) => x !== id), [to]: [...target.slice(0, index), id, ...target.slice(index)] };
    });
  };

  const onColumnDragEnd = async (id: string, overId: string | null) => {
    reset();
    if (!overId) {
      setColumnOrder(baseOrder);
      return;
    }
    const index = columnOrder.indexOf(id);
    if (baseOrder.indexOf(id) === index) return;
    settle(true);
    if (!(await mutate(() => clueless.columns.reorder(id, placementIn(columnOrder, id))))) settle(false);
  };

  /** Saves `order` (the shown tab order) for the board `id` that moved in it; `moved`: it surely changed. */
  const saveTabOrder = (id: string, order: string[], moved = false) => {
    const saves = tabSaves.current;
    if (!moved && (saves.requested ?? baseTabOrder).indexOf(id) === order.indexOf(id)) return;
    saves.requested = order;
    saves.pending++;
    setTabSaving(true);
    settleTabs(true);
    saves.queue = saves.queue.then(async () => {
      let saved: unknown;
      try {
        saved = await mutate(() => clueless.boards.reorder(id, placementIn(order, id)));
      } finally {
        // Success: the list is on its way and clears `requested`. Failure: no list comes.
        if (--saves.pending === 0 && !saved) saves.requested = null;
        setTabSaving(saves.pending > 0);
        // Failure: show the saved order again.
        settleTabs(!!saved);
      }
      // A rejected save must not break the chain for the saves after it.
    }).catch(console.error);
  };

  const moveTab = (id: string, delta: -1 | 1) => {
    const from = tabOrder.indexOf(id);
    const to = from + delta;
    if (activeTabId || from < 0 || to < 0 || to >= tabOrder.length) return false;
    const next = arrayMove(tabOrder, from, to);
    setTabOrder(next);
    saveTabOrder(id, next, true);
    return true;
  };

  const onTabDragEnd = async (id: string, overId: string | null) => {
    reset();
    if (!overId) {
      setTabOrder(tabSaves.current.requested ?? baseTabOrder);
      return;
    }
    saveTabOrder(id, tabOrder);
  };

  const onDragEnd = async ({ active, over }: DragEndEvent) => {
    const id = String(active.id);
    const overId = over ? String(over.id) : null;
    const startColumn = origin.current;
    if (isTab(id)) {
      await onTabDragEnd(id.slice(TAB_PREFIX.length), overId);
      return;
    }
    if (isLane(id)) {
      await onColumnDragEnd(id.slice(LANE_PREFIX.length), overId);
      return;
    }

    if (overId?.startsWith(BOARD_PREFIX)) {
      reset();
      setLayout(base);
      const boardId = overId.slice(BOARD_PREFIX.length);
      const card = cards.get(id);
      if (card?.memberships.some((m) => m.boardId === boardId)) {
        toast(t('board.alreadyOn', { board: boardName(boardId) }));
        return;
      }
      const membership = await mutate(() => clueless.tasks.addToBoard(id, { boardId, placement: { kind: 'end' } }));
      if (membership) {
        setBumpedBoardId(boardId);
        window.setTimeout(() => setBumpedBoardId(null), 400);
        const target = await clueless.boards.view(boardId).catch(() => null);
        const column = target?.columns.find((c) => c.id === membership.columnId)?.name ?? '';
        // The toast's offset block takes the touched board's color.
        toast(t('board.alsoOn', { board: boardName(boardId), column }), {
          style: { ['--toast-block' as string]: `var(--board-${colorKey(target?.board.colorKey)})` },
        });
      }
      return;
    }

    if (!overId) {
      reset();
      setLayout(base);
      return;
    }

    // Final order within the target column.
    settle(true);
    let next = layout;
    const column = containerOf(layout, id);
    const overColumn = containerOf(layout, overId);
    if (column && overColumn === column && !overId.startsWith(COLUMN_PREFIX) && overId !== id) {
      const items = layout[column];
      next = { ...layout, [column]: arrayMove(items, items.indexOf(id), items.indexOf(overId)) };
      setLayout(next);
    }
    reset();
    if (!column) {
      settle(false);
      return;
    }

    const siblings = next[column];
    const index = siblings.indexOf(id);
    const unchanged = column === startColumn && base[column]?.indexOf(id) === index;
    if (unchanged) {
      settle(false);
      return;
    }
    const placement: Placement =
      index > 0
        ? { kind: 'after', id: siblings[index - 1] }
        : siblings.length > 1
          ? { kind: 'before', id: siblings[1] }
          : { kind: 'end' };
    if (!(await mutate(() => clueless.tasks.move(id, view.board.id, column, placement)))) settle(false);
  };

  const active = activeId ? cards.get(activeId) : undefined;
  const activeColumn = activeColumnId ? view.columns.find((c) => c.id === activeColumnId) : undefined;
  const activeTab = activeTabId ? boards.find((b) => b.id === activeTabId) : undefined;

  return (
    <Ctx.Provider value={{ layout, columnOrder, activeId, activeColumnId, activeHeight, overBoardId, bumpedBoardId, tabOrder, activeTabId, moveTab }}>
      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        // Cards change columns mid-drag; measure every frame so targets follow the layout.
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          reset();
          setLayout(base);
          setColumnOrder(baseOrder);
          setTabOrder(tabSaves.current.requested ?? baseTabOrder);
        }}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t('board.dnd.instructions') } }}
      >
        {children}
        <DragOverlay
          zIndex={60}
          dropAnimation={prefersReducedMotion() ? null : { duration: 200, easing: SETTLE }}
        >
          {active ? (
            <div
              data-color={colorKey(view.board.colorKey)}
              // Over a folder tab the card shrinks so the tab and its label stay visible.
              className={`origin-top-left cursor-grabbing transition-transform duration-[160ms] ease-snap ${overBoardId ? 'scale-50' : ''}`}
            >
              {renderOverlay(active)}
            </div>
          ) : activeColumn ? (
            <div data-color={colorKey(view.board.colorKey)} className="h-full cursor-grabbing">
              {renderColumnOverlay(activeColumn)}
            </div>
          ) : activeTab ? (
            <div data-color={colorKey(activeTab.colorKey)} className="h-full cursor-grabbing">
              {renderTabOverlay(activeTab)}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </Ctx.Provider>
  );
}
