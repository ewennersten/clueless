'use client';

/**
 * A vertical list reordered by dragging a grip (or Space + arrows on the grip). The
 * dragged row keeps its place as a lifted copy with the offset block; on drop
 * `onMove` gets the item and where it now goes, as a Placement.
 */
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { ReactNode } from 'react';
import { GripVertical } from 'lucide-react';

import type { Placement } from '@/bindings/Placement';

export function SortableRow({
  id,
  gripLabel,
  className = '',
  children,
}: {
  id: string;
  gripLabel: string;
  className?: string;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`${className} ${isDragging ? 'relative z-10 -rotate-[0.5deg] bg-surface-3 shadow-lift' : ''}`}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        aria-label={gripLabel}
        {...attributes}
        {...listeners}
        className="flex h-6 w-5 cursor-grab items-center justify-center rounded text-fg-subtle hover:text-fg active:cursor-grabbing"
      >
        <GripVertical aria-hidden className="h-4 w-4" strokeWidth={1.75} />
      </button>
      {children}
    </div>
  );
}

export function SortableList({ ids, onMove, children }: { ids: string[]; onMove: (id: string, placement: Placement) => void; children: ReactNode }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    onMove(String(active.id), from < to ? { kind: 'after', id: String(over.id) } : { kind: 'before', id: String(over.id) });
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  );
}
