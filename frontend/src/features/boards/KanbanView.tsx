'use client';

import { useDroppable } from '@dnd-kit/core';
import { horizontalListSortingStrategy, SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { forwardRef, useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Inbox, Plus } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import type { BoardView } from '@/bindings/BoardView';
import type { Column } from '@/bindings/Column';
import type { Person } from '@/bindings/Person';
import type { PropertyDef } from '@/bindings/PropertyDef';
import type { TaskSummary } from '@/bindings/TaskSummary';
import { colorKey } from '@/features/colors';
import { useMutate } from '@/features/data';
import { DeleteSelectionBar } from '@/features/tasks/SelectionBar';
import { CardTitle, TaskCard } from '@/features/tasks/TaskCard';
import { useSelection, type Selection } from '@/features/tasks/useSelection';
import { useSetCompleted } from '@/features/tasks/useSetCompleted';
import { Kbd } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { ColumnMenu } from './ColumnMenu';
import { COLUMN_PREFIX, LANE_PREFIX, SETTLE, useKanbanDnd } from './KanbanDnd';

// Key names as printed on macOS keyboards (not translated).
const KEY_ENTER = '↵';
const KEY_SHIFT_ENTER = '⇧↵';
const KEY_ESC = 'Esc';

interface Shared {
  view: BoardView;
  boards: Board[];
  people: Person[];
  /** The property library, for properties a task adds to its cards. */
  library: PropertyDef[];
  openTaskId: string | null;
  onOpen: (id: string) => void;
  selection: Selection;
}

function useToggleComplete() {
  const setCompleted = useSetCompleted();
  return (card: TaskSummary) => setCompleted(card.task.id, card.task.title, card.task.completedAt === null);
}

/** A card in the overlay while dragging: same look, lifted. */
export function OverlayCard({ card, view, boards, people, library }: { card: TaskSummary } & Omit<Shared, 'openTaskId' | 'onOpen' | 'selection'>) {
  return (
    <TaskCard
      card={card}
      boardId={view.board.id}
      boards={boards}
      people={people}
      fields={view}
      library={library}
      lifted
      onToggleComplete={() => {}}
      titleSlot={<span className="min-w-0 font-medium leading-[18px]">{card.task.title}</span>}
    />
  );
}

/** Column name, count and Done chip. The header is also the column's drag handle. */
const ColumnHeader = forwardRef<HTMLElement, { column: Column; count: number; menu?: ReactNode } & HTMLAttributes<HTMLElement>>(
  function ColumnHeader({ column, count, menu, className = '', ...rest }, ref) {
    const { t } = useTranslation();
    const overLimit = column.wipLimit !== null && count > column.wipLimit;
    const swatch = column.colorKey ? 'bg-board' : column.marksComplete ? 'bg-success' : 'bg-line-strong';
    return (
      <header ref={ref} {...rest} className={`flex h-[38px] shrink-0 items-center gap-[7px] pl-3 pr-1.5 ${className}`}>
        <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-[3px] ${swatch}`} />
        <h2 className="truncate text-[13px] font-[650] leading-4">{column.name}</h2>
        <span
          className={`type-count ${overLimit ? 'text-danger' : 'text-fg-muted'}`}
          title={column.wipLimit !== null ? t('board.wip', { count, limit: column.wipLimit }) : undefined}
        >
          {column.wipLimit !== null ? `${count}/${column.wipLimit}` : count}
        </span>
        {column.marksComplete && (
          <span
            title={t('board.doneTitle')}
            className="inline-flex h-[18px] items-center gap-[3px] rounded-full bg-success pl-1 pr-1.5 text-[11px] font-[650] text-success-fg"
          >
            <Check aria-hidden className="h-3 w-3" strokeWidth={2.25} />
            {t('board.doneChip')}
          </span>
        )}
        <span className="flex-1" />
        {menu}
      </header>
    );
  },
);

/** A column in the overlay while it is dragged: its header on a lifted, empty lane. */
export function OverlayColumn({ column, view }: { column: Column; view: BoardView }) {
  const { layout } = useKanbanDnd();
  return (
    // The lift shadow takes the board's color; the swatch keeps the column's own.
    <div
      data-color={colorKey(view.board.colorKey)}
      className="flex h-full w-full flex-col rounded-t-[14px] bg-surface-3 shadow-lift [transform:rotate(-1deg)_translateY(-4px)]"
    >
      <div data-color={column.colorKey ?? undefined}>
        <ColumnHeader column={column} count={(layout[column.id] ?? []).length} />
      </div>
    </div>
  );
}

function SortableCard({ card, view, boards, people, library, openTaskId, onOpen, selection }: { card: TaskSummary } & Shared) {
  const { t } = useTranslation();
  const toggle = useToggleComplete();
  const { activeHeight } = useKanbanDnd();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: card.task.id,
    transition: { duration: 220, easing: SETTLE },
  });
  const style = { transform: CSS.Translate.toString(transform), transition };

  // The card's own place becomes the drop slot while it is dragged.
  if (isDragging) {
    return (
      <div
        ref={setNodeRef}
        style={{ ...style, height: activeHeight }}
        aria-hidden
        className="shrink-0 rounded-card border-2 border-dashed border-line-strong bg-canvas"
      />
    );
  }

  const done = card.task.completedAt !== null;
  return (
    <TaskCard
      ref={setNodeRef}
      style={style}
      card={card}
      boardId={view.board.id}
      boards={boards}
      people={people}
      fields={view}
      library={library}
      selected={openTaskId === card.task.id}
      marked={selection.isSelected(card.task.id)}
      onToggleComplete={() => void toggle(card)}
      titleSlot={
        <CardTitle
          ref={setActivatorNodeRef}
          data-card-title={card.task.id}
          taskId={card.task.id}
          done={done}
          text={card.task.title}
          {...attributes}
          {...listeners}
          aria-roledescription={t('board.card')}
          onClick={(event) => {
            // Cmd-click selects (a click is not a drag: the pointer sensor needs 4 px of movement).
            if (event.metaKey) {
              event.preventDefault();
              selection.toggle(card.task.id);
              return;
            }
            selection.clear();
            onOpen(card.task.id);
          }}
          onKeyDown={(event) => {
            listeners?.onKeyDown?.(event);
            if (event.key !== 'Enter' || event.defaultPrevented) return;
            selection.clear();
            onOpen(card.task.id);
          }}
        />
      }
    />
  );
}

/** The inline composer: Enter adds and stays open, Shift+Enter adds and opens, Esc closes. */
function Composer({ column, view, onClose, onOpen }: { column: Column; view: BoardView; onClose: () => void; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [title, setTitle] = useState('');
  return (
    <div className="flex shrink-0 flex-col gap-2 rounded-card border-2 border-focus bg-surface-2 p-2">
      <input
        autoFocus
        aria-label={t('board.addTaskTo', { column: column.name })}
        placeholder={t('board.newTaskTitle')}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => !title.trim() && onClose()}
        onKeyDown={async (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
            return;
          }
          if (event.key !== 'Enter' || !title.trim()) return;
          event.preventDefault();
          const openAfter = event.shiftKey;
          const created = await mutate(() =>
            clueless.tasks.create({
              title,
              dueHasTime: false,
              boards: [{ boardId: view.board.id, columnId: column.id, placement: { kind: 'end' } }],
            }),
          );
          if (!created) return;
          setTitle('');
          if (openAfter) {
            onClose();
            onOpen(created.task.id);
          }
        }}
        className="bg-transparent font-medium text-fg outline-none placeholder:text-fg-subtle"
      />
      <div className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
        <Kbd>{KEY_ENTER}</Kbd>
        {t('board.composerAdd')}
        <Kbd>{KEY_SHIFT_ENTER}</Kbd>
        {t('board.composerAddOpen')}
        <span className="flex-1" />
        <Kbd>{KEY_ESC}</Kbd>
      </div>
    </div>
  );
}

function ColumnLane({
  column,
  adding,
  onAdding,
  menuOpen,
  onMenu,
  onAddRight,
  ...shared
}: {
  column: Column;
  adding: boolean;
  onAdding: (adding: boolean) => void;
  menuOpen: boolean;
  onMenu: (open: boolean) => void;
  onAddRight: () => void;
} & Shared) {
  const { t } = useTranslation();
  const { view } = shared;
  const { layout } = useKanbanDnd();
  const ids = layout[column.id] ?? [];
  const cards = ids.map((id) => view.cards.find((c) => c.task.id === id)).filter((c): c is TaskSummary => !!c);
  const { setNodeRef } = useDroppable({ id: `${COLUMN_PREFIX}${column.id}` });
  const lane = useSortable({
    id: `${LANE_PREFIX}${column.id}`,
    transition: { duration: 220, easing: SETTLE },
  });
  const laneStyle = { transform: CSS.Translate.toString(lane.transform), transition: lane.transition };

  // The column's own place becomes the drop slot while it is dragged.
  if (lane.isDragging) {
    return (
      <section
        ref={lane.setNodeRef}
        style={laneStyle}
        aria-hidden
        className="min-w-[200px] max-w-[300px] flex-[1_0_200px] rounded-t-[14px] border-2 border-dashed border-line-strong bg-canvas"
      />
    );
  }

  return (
    <section
      ref={lane.setNodeRef}
      style={laneStyle}
      aria-label={column.name}
      data-col={column.id}
      data-color={column.colorKey ?? undefined}
      className="relative flex min-w-[200px] max-w-[300px] flex-[1_0_200px] flex-col rounded-t-[14px] bg-surface-1"
    >
      <ColumnHeader
        ref={lane.setActivatorNodeRef}
        column={column}
        count={cards.length}
        {...lane.attributes}
        {...lane.listeners}
        aria-roledescription={t('board.columnHandle')}
        aria-label={column.name}
        className="cursor-grab select-none rounded-t-[14px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-focus"
        menu={
          // Keys and presses in the menu (and its portal) must not lift the column.
          <span className="contents" onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
            <ColumnMenu column={column} view={view} cardCount={cards.length} open={menuOpen} onOpenChange={onMenu} onAddRight={onAddRight} />
          </span>
        }
      />

      <SortableContext id={column.id} items={ids} strategy={verticalListSortingStrategy}>
        <div ref={setNodeRef} className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-1.5 pb-2.5 pt-1.5">
          {cards.map((card) => (
            <SortableCard key={card.task.id} card={card} {...shared} />
          ))}
          {cards.length === 0 && !adding && (
            <div className="flex min-h-[180px] flex-1 flex-col items-center justify-center gap-1.5 px-4 text-center text-fg-muted">
              <Inbox aria-hidden className="h-5 w-5" strokeWidth={1.75} />
              <span className="font-semibold text-fg">{t('board.emptyColumn')}</span>
              <span className="text-[12px]">{t('board.emptyColumnHint')}</span>
            </div>
          )}
          {adding ? (
            <Composer column={column} view={view} onClose={() => onAdding(false)} onOpen={shared.onOpen} />
          ) : (
            <button
              type="button"
              onClick={() => onAdding(true)}
              className="flex h-[30px] shrink-0 items-center gap-1.5 rounded-lg px-2 font-semibold text-fg-subtle hover:bg-surface-2 hover:text-fg"
            >
              <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
              {t('board.addTaskButton')}
            </button>
          )}
        </div>
      </SortableContext>
    </section>
  );
}

/**
 * The Kanban workspace. Must be rendered inside <KanbanDnd>. `addRequest` increments
 * to open the composer in the first open column (N, New task).
 */
export function KanbanView({ addRequest, ...props }: { addRequest: number } & Omit<Shared, 'selection'>) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const { view } = props;
  const selection = useSelection(
    view.cards.map((c) => c.task.id),
    `${view.board.id}:kanban`,
  );
  const shared = { ...props, selection };
  const [adding, setAdding] = useState<string | null>(null);
  const focusedColumn = useRef<string | null>(null);
  const { activeId, columnOrder } = useKanbanDnd();
  const columns = columnOrder.map((id) => view.columns.find((c) => c.id === id)).filter((c): c is Column => !!c);
  const toggle = useToggleComplete();
  const [menu, setMenu] = useState<string | null>(null);
  const lastRequest = useRef(addRequest);

  useEffect(() => {
    if (addRequest === lastRequest.current) return;
    lastRequest.current = addRequest;
    // N adds to the column that has focus, else the first open column.
    const column =
      view.columns.find((c) => c.id === focusedColumn.current) ?? view.columns.find((c) => !c.marksComplete) ?? view.columns[0];
    if (column) setAdding(column.id);
  }, [addRequest, view.columns]);

  const addColumn = async (after?: string) => {
    const created = await mutate(() =>
      clueless.columns.create({
        boardId: view.board.id,
        name: t('boardSettings.newColumn'),
        marksComplete: false,
        placement: after ? { kind: 'after', id: after } : { kind: 'end' },
      }),
    );
    if (created) setMenu(created.id);
  };

  return (
    <div
      className="flex h-full gap-2 overflow-x-auto"
      onFocus={(event) => {
        focusedColumn.current = (event.target as HTMLElement).closest<HTMLElement>('[data-col]')?.dataset.col ?? null;
      }}
      onKeyDown={(event) => {
        // Arrows move focus between cards (not while a card is lifted); Cmd+Enter completes.
        const target = event.target as HTMLElement;
        const cardId = target.dataset.cardTitle;
        if (!cardId || activeId || event.altKey || event.ctrlKey) return;
        if (event.key === 'Enter' && event.metaKey) {
          event.preventDefault();
          const card = view.cards.find((c) => c.task.id === cardId);
          if (card) void toggle(card);
          return;
        }
        if (event.metaKey || !event.key.startsWith('Arrow')) return;
        const columns = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-col]')];
        const col = columns.findIndex((c) => c.contains(target));
        const titles = (c: HTMLElement | undefined) => (c ? [...c.querySelectorAll<HTMLElement>('[data-card-title]')] : []);
        const index = titles(columns[col]).indexOf(target);
        let next: HTMLElement | undefined;
        if (event.key === 'ArrowDown') next = titles(columns[col])[index + 1];
        else if (event.key === 'ArrowUp') next = titles(columns[col])[index - 1];
        else {
          const step = event.key === 'ArrowRight' ? 1 : -1;
          for (let c = col + step; c >= 0 && c < columns.length && !next; c += step) {
            const list = titles(columns[c]);
            next = list[Math.min(index, list.length - 1)];
          }
        }
        if (next) {
          event.preventDefault();
          next.focus();
        }
      }}
    >
      <SortableContext id="lanes" items={columns.map((c) => `${LANE_PREFIX}${c.id}`)} strategy={horizontalListSortingStrategy}>
        {columns.map((column) => (
          <ColumnLane
            key={column.id}
            column={column}
            adding={adding === column.id}
            onAdding={(on) => setAdding(on ? column.id : null)}
            menuOpen={menu === column.id}
            onMenu={(open) => setMenu(open ? column.id : null)}
            onAddRight={() => void addColumn(column.id)}
            {...shared}
          />
        ))}
      </SortableContext>
      <button
        type="button"
        title={t('board.addColumn')}
        onClick={() => void addColumn()}
        className="flex w-10 shrink-0 flex-col items-center gap-2.5 rounded-t-[14px] bg-surface-1 pt-2.5 font-semibold text-fg-subtle hover:bg-surface-2 hover:text-fg"
      >
        <Plus aria-hidden className="h-4 w-4" strokeWidth={1.75} />
        <span className="[writing-mode:vertical-rl]">{t('board.addColumn')}</span>
      </button>
      {/* Absolute, so it sits on the board's folder (not inside this scroller). */}
      <DeleteSelectionBar selection={selection} />
    </div>
  );
}
