'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  closestCorners,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { CheckSquare } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import type { BoardView } from '@/bindings/BoardView';
import type { Column } from '@/bindings/Column';
import type { Person } from '@/bindings/Person';
import type { Placement } from '@/bindings/Placement';
import type { TaskSummary } from '@/bindings/TaskSummary';
import { markClass } from '@/features/colors';
import { useMutate } from '@/features/data';
import { PropertyValueView } from '@/features/tasks/PropertyValue';
import { personName, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

const COLUMN = 'column:';

function cardsIn(view: BoardView, columnId: string) {
  return view.cards.filter((c) => c.memberships.some((m) => m.boardId === view.board.id && m.columnId === columnId));
}

function Card({
  card,
  view,
  boards,
  people,
  onOpen,
}: {
  card: TaskSummary;
  view: BoardView;
  boards: Board[];
  people: Person[];
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: card.task.id });
  const otherBoards = card.memberships.filter((m) => m.boardId !== view.board.id);
  const shown = view.properties.filter((p) => p.boardProperty.showOnCard);
  const assignee = people.find((p) => p.id === card.task.assigneePersonId);

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`rounded border border-line bg-surface-2 ${isDragging ? 'z-10 border-line-strong' : ''}`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-roledescription={t('board.card')}
        onClick={() => onOpen(card.task.id)}
        onKeyDown={(e) => {
          listeners?.onKeyDown?.(e);
          if (e.key === 'Enter' && !e.defaultPrevented) onOpen(card.task.id);
        }}
        className="w-full space-y-1.5 p-2 text-left"
      >
        <span className={`block text-sm ${card.task.completedAt ? 'text-fg-subtle line-through' : ''}`}>{card.task.title}</span>
        {shown.length > 0 && (
          <span className="flex flex-wrap items-center gap-1.5">
            {shown.map(({ property }) => (
              <PropertyValueView key={property.id} property={property} value={card.values[property.id]} people={people} />
            ))}
          </span>
        )}
        <span className="flex items-center gap-2 text-xs text-fg-subtle">
          {assignee && <span>{personName(assignee, t('people.me'))}</span>}
          {card.checklistTotal > 0 && (
            <span className="inline-flex items-center gap-0.5">
              <CheckSquare aria-hidden className="h-3 w-3" />
              {t('checklist.progress', { done: card.checklistDone, total: card.checklistTotal })}
            </span>
          )}
          {otherBoards.length > 0 && (
            <span className="ml-auto flex gap-0.5" aria-label={t('board.alsoOn', { count: otherBoards.length })}>
              {otherBoards.map((m) => {
                const other = boards.find((b) => b.id === m.boardId);
                return <span key={m.boardId} title={other?.name} className={`h-2 w-2 rounded-sm ${markClass(other?.colorKey)}`} />;
              })}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

function ColumnLane({
  column,
  view,
  boards,
  people,
  onOpen,
}: {
  column: Column;
  view: BoardView;
  boards: Board[];
  people: Person[];
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const { setNodeRef, isOver } = useDroppable({ id: `${COLUMN}${column.id}` });
  const cards = cardsIn(view, column.id);
  const [title, setTitle] = useState('');
  const overLimit = column.wipLimit !== null && cards.length > column.wipLimit;

  return (
    <section
      aria-label={column.name}
      className={`flex w-72 shrink-0 flex-col rounded border bg-surface-1 ${isOver ? 'border-focus' : 'border-line'}`}
    >
      <header className="flex items-center justify-between px-3 py-2">
        <h2 className="text-sm font-semibold">
          {column.name}
          {column.marksComplete && <span className="ml-1.5 text-xs font-normal text-fg-subtle">{t('board.marksCompleteBadge')}</span>}
        </h2>
        <span className={`text-xs ${overLimit ? 'text-danger' : 'text-fg-subtle'}`}>
          {column.wipLimit !== null ? `${cards.length}/${column.wipLimit}` : cards.length}
        </span>
      </header>
      <SortableContext id={column.id} items={cards.map((c) => c.task.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="flex min-h-12 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
          {cards.map((card) => (
            <Card key={card.task.id} card={card} view={view} boards={boards} people={people} onOpen={onOpen} />
          ))}
        </ul>
      </SortableContext>
      <form
        className="p-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim()) return;
          const created = await mutate(() =>
            clueless.tasks.create({
              title,
              dueHasTime: false,
              boards: [{ boardId: view.board.id, columnId: column.id, placement: { kind: 'end' } }],
            }),
          );
          if (created) setTitle('');
        }}
      >
        <TextInput
          id={addTaskInputId(column.id)}
          className="w-full"
          aria-label={t('board.addTaskTo', { column: column.name })}
          placeholder={t('board.addTask')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </form>
    </section>
  );
}

/** The inline add field of a column, for focusing it from elsewhere (N, New task). */
export const addTaskInputId = (columnId: string) => `add-task-${columnId}`;

export function KanbanView({
  view,
  boards,
  people,
  onOpen,
}: {
  view: BoardView;
  boards: Board[];
  people: Person[];
  onOpen: (id: string) => void;
}) {
  const mutate = useMutate();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    // Space picks up / drops a card (arrows move it); Enter stays free to open it.
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
    }),
  );

  const columnOf = (taskId: string) =>
    view.cards.find((c) => c.task.id === taskId)?.memberships.find((m) => m.boardId === view.board.id)?.columnId;

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const taskId = String(active.id);
    const overId = String(over.id);
    let columnId: string | undefined;
    let placement: Placement = { kind: 'end' };
    if (overId.startsWith(COLUMN)) {
      columnId = overId.slice(COLUMN.length);
    } else {
      columnId = columnOf(overId);
      if (!columnId) return;
      const siblings = cardsIn(view, columnId).map((c) => c.task.id);
      const from = siblings.indexOf(taskId);
      const to = siblings.indexOf(overId);
      placement = from !== -1 && from < to ? { kind: 'after', id: overId } : { kind: 'before', id: overId };
    }
    void mutate(() => clueless.tasks.move(taskId, view.board.id, columnId!, placement));
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={onDragEnd}>
      <div className="flex h-full gap-3 overflow-x-auto p-4">
        {view.columns.map((column) => (
          <ColumnLane key={column.id} column={column} view={view} boards={boards} people={people} onOpen={onOpen} />
        ))}
      </div>
    </DndContext>
  );
}
