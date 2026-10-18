'use client';

import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Inbox, Plus } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import type { BoardView } from '@/bindings/BoardView';
import type { Column } from '@/bindings/Column';
import type { Person } from '@/bindings/Person';
import type { TaskSummary } from '@/bindings/TaskSummary';
import { useMutate } from '@/features/data';
import { CardTitle, TaskCard } from '@/features/tasks/TaskCard';
import { useSetCompleted } from '@/features/tasks/useSetCompleted';
import { Kbd } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { ColumnMenu } from './ColumnMenu';
import { COLUMN_PREFIX, useKanbanDnd } from './KanbanDnd';

// Key names as printed on macOS keyboards (not translated).
const KEY_ENTER = '↵';
const KEY_SHIFT_ENTER = '⇧↵';
const KEY_ESC = 'Esc';

interface Shared {
  view: BoardView;
  boards: Board[];
  people: Person[];
  openTaskId: string | null;
  onOpen: (id: string) => void;
}

function useToggleComplete() {
  const setCompleted = useSetCompleted();
  return (card: TaskSummary) => setCompleted(card.task.id, card.task.title, card.task.completedAt === null);
}

/** A card in the overlay while dragging: same look, lifted. */
export function OverlayCard({ card, view, boards, people }: { card: TaskSummary } & Omit<Shared, 'openTaskId' | 'onOpen'>) {
  return (
    <TaskCard
      card={card}
      boardId={view.board.id}
      boards={boards}
      people={people}
      properties={view.properties}
      lifted
      onToggleComplete={() => {}}
      titleSlot={<span className="min-w-0 font-medium leading-[18px]">{card.task.title}</span>}
    />
  );
}

function SortableCard({ card, view, boards, people, openTaskId, onOpen }: { card: TaskSummary } & Shared) {
  const { t } = useTranslation();
  const toggle = useToggleComplete();
  const { activeHeight } = useKanbanDnd();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: card.task.id,
    transition: { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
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
      properties={view.properties}
      selected={openTaskId === card.task.id}
      onToggleComplete={() => void toggle(card)}
      titleSlot={
        <CardTitle
          ref={setActivatorNodeRef}
          data-card-title={card.task.id}
          done={done}
          text={card.task.title}
          {...attributes}
          {...listeners}
          aria-roledescription={t('board.card')}
          onClick={() => onOpen(card.task.id)}
          onKeyDown={(event) => {
            listeners?.onKeyDown?.(event);
            if (event.key === 'Enter' && !event.defaultPrevented) onOpen(card.task.id);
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
  const overLimit = column.wipLimit !== null && cards.length > column.wipLimit;
  const swatch = column.colorKey ? 'bg-board' : column.marksComplete ? 'bg-success' : 'bg-line-strong';

  return (
    <section
      aria-label={column.name}
      data-col={column.id}
      data-color={column.colorKey ?? undefined}
      className="relative flex min-w-[200px] max-w-[300px] flex-[1_0_200px] flex-col rounded-t-[14px] bg-surface-1"
    >
      <header className="flex h-[38px] shrink-0 items-center gap-[7px] pl-3 pr-1.5">
        <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-[3px] ${swatch}`} />
        <h2 className="truncate text-[13px] font-[650] leading-4">{column.name}</h2>
        <span
          className={`type-count ${overLimit ? 'text-danger' : 'text-fg-muted'}`}
          title={column.wipLimit !== null ? t('board.wip', { count: cards.length, limit: column.wipLimit }) : undefined}
        >
          {column.wipLimit !== null ? `${cards.length}/${column.wipLimit}` : cards.length}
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
        <ColumnMenu column={column} view={view} cardCount={cards.length} open={menuOpen} onOpenChange={onMenu} onAddRight={onAddRight} />
      </header>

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
export function KanbanView({ addRequest, ...shared }: { addRequest: number } & Shared) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const { view } = shared;
  const [adding, setAdding] = useState<string | null>(null);
  const focusedColumn = useRef<string | null>(null);
  const { activeId } = useKanbanDnd();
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
      {view.columns.map((column) => (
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
      <button
        type="button"
        title={t('board.addColumn')}
        onClick={() => void addColumn()}
        className="flex w-10 shrink-0 flex-col items-center gap-2.5 rounded-t-[14px] bg-surface-1 pt-2.5 font-semibold text-fg-subtle hover:bg-surface-2 hover:text-fg"
      >
        <Plus aria-hidden className="h-4 w-4" strokeWidth={1.75} />
        <span className="[writing-mode:vertical-rl]">{t('board.addColumn')}</span>
      </button>
    </div>
  );
}
