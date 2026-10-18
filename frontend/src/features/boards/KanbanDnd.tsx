'use client';

/**
 * Drag and drop for a board: cards move within and across columns, or onto another
 * board's folder tab (which adds the task to that board and leaves it where it was).
 *
 * While a card is dragged it is drawn in a DragOverlay above everything, and its own
 * slot becomes a dashed drop indicator that moves with it through the columns, so
 * the landing place is always visible. The provider wraps both the tab row and the
 * workspace, because tabs are drop targets too.
 */
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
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
import { arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import type { Board } from '@/bindings/Board';
import type { BoardView } from '@/bindings/BoardView';
import type { Placement } from '@/bindings/Placement';
import type { TaskSummary } from '@/bindings/TaskSummary';
import { colorKey } from '@/features/colors';
import { useMutate } from '@/features/data';
import { clueless } from '@/lib/api/clueless';

export const COLUMN_PREFIX = 'column:';
export const BOARD_PREFIX = 'board:';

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

/** Folder tabs win when the pointer is on one; otherwise the nearest card or column. */
const collision: CollisionDetection = (args) => {
  const onTab = pointerWithin(args).filter((c) => String(c.id).startsWith(BOARD_PREFIX));
  if (onTab.length) return onTab;
  return closestCorners({
    ...args,
    droppableContainers: args.droppableContainers.filter((c) => !String(c.id).startsWith(BOARD_PREFIX)),
  });
};

/**
 * Arrow keys move between cards and columns only; folder tabs are pointer targets
 * (a keyboard user adds a task to another board from the drawer instead).
 */
const keyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const containers = args.context.droppableContainers;
  const withoutTabs = {
    getEnabled: () => containers.getEnabled().filter((c) => !String(c.id).startsWith(BOARD_PREFIX)),
    get: (id: UniqueIdentifier) => containers.get(id),
  } as typeof containers;
  return sortableKeyboardCoordinates(event, { ...args, context: { ...args.context, droppableContainers: withoutTabs } });
};

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface KanbanDndState {
  layout: Layout;
  activeId: string | null;
  /** Height of the card being dragged, for the drop slot. */
  activeHeight: number;
  /** The board tab the card is over, if any. */
  overBoardId: string | null;
  /** The board tab that just received a card (it bumps). */
  bumpedBoardId: string | null;
}

const Ctx = createContext<KanbanDndState | null>(null);

export function useKanbanDnd(): KanbanDndState {
  const value = useContext(Ctx);
  if (!value) throw new Error('useKanbanDnd outside KanbanDnd');
  return value;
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
  children,
}: {
  view: BoardView;
  boards: Board[];
  renderOverlay: (card: TaskSummary) => ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const base = useMemo(() => layoutOf(view), [view]);
  const [layout, setLayout] = useState<Layout>(base);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeHeight, setActiveHeight] = useState(58);
  const [overBoardId, setOverBoardId] = useState<string | null>(null);
  const [bumpedBoardId, setBumpedBoardId] = useState<string | null>(null);
  const origin = useRef<string | undefined>(undefined);

  // Follow the server state whenever no drag is in progress.
  useEffect(() => {
    if (!activeId) setLayout(base);
  }, [base, activeId]);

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
  const titleOf = (id: UniqueIdentifier) => cards.get(String(id))?.task.title ?? '';
  const boardName = (id: string) => boards.find((b) => b.id === id)?.name ?? '';

  const targetName = (overId: UniqueIdentifier | undefined) => {
    if (overId === undefined) return '';
    const id = String(overId);
    if (id.startsWith(BOARD_PREFIX)) return boardName(id.slice(BOARD_PREFIX.length));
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
    setOverBoardId(null);
    origin.current = undefined;
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    const id = String(active.id);
    setActiveId(id);
    setActiveHeight(active.rect.current.initial?.height ?? 58);
    origin.current = containerOf(layout, id);
  };

  const onDragOver = ({ active, over }: DragOverEvent) => {
    const overId = over ? String(over.id) : null;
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
      const below =
        over && active.rect.current.translated && !overId.startsWith(COLUMN_PREFIX)
          ? active.rect.current.translated.top > over.rect.top + over.rect.height / 2
          : false;
      const index = overIndex < 0 ? target.length : overIndex + (below ? 1 : 0);
      return { ...current, [from]: current[from].filter((x) => x !== id), [to]: [...target.slice(0, index), id, ...target.slice(index)] };
    });
  };

  const onDragEnd = async ({ active, over }: DragEndEvent) => {
    const id = String(active.id);
    const overId = over ? String(over.id) : null;
    const startColumn = origin.current;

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
    let next = layout;
    const column = containerOf(layout, id);
    const overColumn = containerOf(layout, overId);
    if (column && overColumn === column && !overId.startsWith(COLUMN_PREFIX) && overId !== id) {
      const items = layout[column];
      next = { ...layout, [column]: arrayMove(items, items.indexOf(id), items.indexOf(overId)) };
      setLayout(next);
    }
    reset();
    if (!column) return;

    const siblings = next[column];
    const index = siblings.indexOf(id);
    const unchanged = column === startColumn && base[column]?.indexOf(id) === index;
    if (unchanged) return;
    const placement: Placement =
      index > 0
        ? { kind: 'after', id: siblings[index - 1] }
        : siblings.length > 1
          ? { kind: 'before', id: siblings[1] }
          : { kind: 'end' };
    await mutate(() => clueless.tasks.move(id, view.board.id, column, placement));
  };

  const active = activeId ? cards.get(activeId) : undefined;

  return (
    <Ctx.Provider value={{ layout, activeId, activeHeight, overBoardId, bumpedBoardId }}>
      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          reset();
          setLayout(base);
        }}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t('board.dnd.instructions') } }}
      >
        {children}
        <DragOverlay
          zIndex={60}
          dropAnimation={prefersReducedMotion() ? null : { duration: 160, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }}
        >
          {active ? (
            <div
              data-color={colorKey(view.board.colorKey)}
              // Over a folder tab the card shrinks so the tab and its label stay visible.
              className={`origin-top-left cursor-grabbing transition-transform duration-[160ms] ease-snap ${overBoardId ? 'scale-50' : ''}`}
            >
              {renderOverlay(active)}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </Ctx.Provider>
  );
}
