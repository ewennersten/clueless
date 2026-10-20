'use client';

/**
 * Board settings, shown inside the board's folder in place of the workspace: the
 * board's name and color, its columns (drag to reorder) and which library properties
 * it shows on cards and in the list. The property library sits next to it.
 */
import * as Popover from '@radix-ui/react-popover';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, ArchiveRestore, Check, Plus, Trash2 } from 'lucide-react';

import type { BoardView } from '@/bindings/BoardView';
import type { CardField } from '@/bindings/CardField';
import type { Column } from '@/bindings/Column';
import type { PropertyDef } from '@/bindings/PropertyDef';
import { COLOR_KEYS } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { PropertyLibrary } from '@/features/properties/PropertyLibrary';
import { SortableList, SortableRow } from '@/features/SortableList';
import { CARD_FIELDS } from '@/features/tasks/cardFields';
import { Button, Select, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { ColorPicker } from './NewBoardDialog';

const LABEL = 'type-micro text-fg-subtle';
const H2 = 'font-display text-[18px] font-bold';

function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={onChange}
      className={`flex h-[18px] w-[30px] shrink-0 items-center rounded-full p-0.5 ${on ? 'justify-end bg-success' : 'justify-start bg-surface-4'}`}
    >
      <span className={`h-3.5 w-3.5 rounded-full ${on ? 'bg-ink' : 'bg-fg-muted'}`} />
    </button>
  );
}

function Box({ on, label, onChange }: { on: boolean; label: string; onChange: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      onClick={onChange}
      className={`flex h-4 w-4 items-center justify-center rounded-[4px] ${on ? 'bg-brand text-brand-fg' : 'border-[1.5px] border-line-strong'}`}
    >
      {on && <Check aria-hidden className="h-3 w-3" strokeWidth={3} />}
    </button>
  );
}

function ColumnRow({ column, view, count }: { column: Column; view: BoardView; count: number }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [name, setName] = useState(column.name);
  const [wip, setWip] = useState(column.wipLimit === null ? '' : String(column.wipLimit));
  const others = view.columns.filter((c) => c.id !== column.id);
  const [moveTo, setMoveTo] = useState(others[0]?.id ?? '');
  useEffect(() => setName(column.name), [column.name]);
  useEffect(() => setWip(column.wipLimit === null ? '' : String(column.wipLimit)), [column.wipLimit]);
  const update = (input: Parameters<typeof clueless.columns.update>[1]) => mutate(() => clueless.columns.update(column.id, input));
  const swatch = column.colorKey ? 'bg-board' : column.marksComplete ? 'bg-success' : 'bg-line-strong';

  return (
    <SortableRow
      id={column.id}
      gripLabel={t('boardSettings.reorderColumn', { column: column.name })}
      className="grid h-[38px] grid-cols-[20px_24px_minmax(0,1fr)_56px_96px_32px_28px] items-center gap-2 rounded-lg bg-surface-2 px-2"
    >
      <Popover.Root>
        <Popover.Trigger asChild>
          <button type="button" aria-label={t('boardSettings.columnColorFor', { column: column.name })} data-color={column.colorKey ?? undefined} className={`h-5 w-5 rounded-md ${swatch}`} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content sideOffset={4} align="start" className="z-50 grid w-[212px] grid-cols-6 gap-1.5 rounded-tab border border-line-strong bg-surface-2 p-2.5 shadow-block">
            {[null, ...COLOR_KEYS].map((key) => (
              <Popover.Close asChild key={key ?? 'neutral'}>
                <button
                  type="button"
                  aria-label={key ? t(`colors.${key}`) : t('board.neutral')}
                  title={key ? t(`colors.${key}`) : t('board.neutral')}
                  data-color={key ?? undefined}
                  onClick={() => void update({ colorKey: key })}
                  className={`h-6 rounded-md border-2 ${key ? 'bg-board' : 'bg-line-strong'} ${
                    (column.colorKey ?? null) === key ? 'border-fg' : key ? 'border-board' : 'border-line-strong'
                  }`}
                />
              </Popover.Close>
            ))}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <input
        aria-label={t('boardSettings.columnName')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name.trim() && name !== column.name && update({ name })}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className="h-7 min-w-0 rounded-input border border-line bg-surface-2 px-2 text-fg focus:border-focus"
      />
      <input
        aria-label={t('boardSettings.wipLimitFor', { column: column.name })}
        placeholder={t('boardSettings.wipShort')}
        inputMode="numeric"
        value={wip}
        onChange={(e) => setWip(e.target.value.replace(/\D/g, ''))}
        onBlur={() => {
          const next = wip === '' ? null : Number(wip);
          if (next !== column.wipLimit) void update({ wipLimit: next });
        }}
        className="h-7 min-w-0 rounded-input border border-line bg-surface-2 px-2 text-fg tabular-nums placeholder:text-fg-subtle focus:border-focus"
      />
      <span className="flex items-center">
        <Toggle on={column.marksComplete} label={t('boardSettings.marksCompleteFor', { column: column.name })} onChange={() => void update({ marksComplete: !column.marksComplete })} />
      </span>
      <span className="type-count text-fg-muted">{count}</span>
      <Popover.Root>
        <Popover.Trigger asChild>
          <button
            type="button"
            disabled={view.columns.length <= 1}
            aria-label={t('boardSettings.deleteColumnNamed', { column: column.name })}
            title={t('boardSettings.deleteColumn')}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-subtle hover:bg-surface-3 hover:text-danger disabled:opacity-40"
          >
            <Trash2 aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content sideOffset={4} align="end" className="z-50 flex w-[220px] flex-col gap-2 rounded-tab border border-line-strong bg-surface-2 p-2.5 shadow-block">
            {count > 0 && (
              <>
                <label htmlFor={`delete-${column.id}`} className={LABEL}>
                  {t('board.deleteMoveTo', { count })}
                </label>
                <Select id={`delete-${column.id}`} value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                  {others.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </>
            )}
            <Button variant="danger" size="sm" onClick={() => mutate(() => clueless.columns.delete(column.id, count > 0 ? moveTo : null))}>
              {t('boardSettings.deleteColumn')}
            </Button>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </SortableRow>
  );
}

/** Labels of the built-in card fields. */
const FIELD_LABELS: Record<CardField, string> = {
  assignee: 'task.assignee',
  due: 'task.due',
  description: 'task.description',
  checklist: 'checklist.title',
};

export function BoardSettings({ view }: { view: BoardView }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const board = view.board;
  const [name, setName] = useState(board.name);
  useEffect(() => setName(board.name), [board.name]);
  const { data: library = [] } = useCluelessQuery<PropertyDef[]>(() => clueless.properties.list(false), []);
  const counts = new Map<string, number>();
  for (const card of view.cards) {
    const col = card.memberships.find((m) => m.boardId === board.id)?.columnId;
    if (col) counts.set(col, (counts.get(col) ?? 0) + 1);
  }

  // Board properties first (in board order), then the rest of the library.
  const onBoard = view.properties.map((p) => p.property.id);
  const ordered = [...view.properties.map((p) => p.property), ...library.filter((p) => !onBoard.includes(p.id))];
  const setShown = (property: PropertyDef, showOnCard: boolean, showInList: boolean) =>
    mutate(() =>
      showOnCard || showInList
        ? clueless.properties.setOnBoard({ boardId: board.id, propertyId: property.id, showOnCard, showInList })
        : clueless.properties.removeFromBoard(board.id, property.id),
    );

  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] gap-2">
      <section aria-label={t('boardSettings.title')} className="flex min-h-0 flex-col gap-[18px] overflow-y-auto rounded-t-panel bg-surface-1 p-5">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
          <label className="flex flex-col gap-1">
            <span className={LABEL}>{t('boardSettings.boardName')}</span>
            <TextInput
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => name.trim() && name !== board.name && mutate(() => clueless.boards.update(board.id, { name }))}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          </label>
          <div className="flex w-[160px] flex-col gap-1">
            <span className={LABEL}>{t('boards.color')}</span>
            <ColorPicker value={board.colorKey} label={t('boards.color')} onChange={(key) => void mutate(() => clueless.boards.update(board.id, { colorKey: key }))} />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <h2 className={H2}>{t('boardSettings.columns')}</h2>
            <span className={LABEL}>{t('boardSettings.dragToReorder')}</span>
          </div>
          <div className={`grid h-6 grid-cols-[20px_24px_minmax(0,1fr)_56px_96px_32px_28px] items-center gap-2 px-2 ${LABEL}`}>
            <span />
            <span />
            <span>{t('properties.name')}</span>
            <span>{t('boardSettings.wipShort')}</span>
            <span>{t('boardSettings.marksComplete')}</span>
            <span>{t('boardSettings.tasks')}</span>
            <span />
          </div>
          <SortableList ids={view.columns.map((c) => c.id)} onMove={(id, placement) => mutate(() => clueless.columns.reorder(id, placement))}>
            <div className="flex flex-col gap-1.5">
              {view.columns.map((column) => (
                <ColumnRow key={column.id} column={column} view={view} count={counts.get(column.id) ?? 0} />
              ))}
            </div>
          </SortableList>
          <Button
            variant="ghost"
            className="w-max"
            onClick={() =>
              mutate(() => clueless.columns.create({ boardId: board.id, name: t('boardSettings.newColumn'), marksComplete: false, placement: { kind: 'end' } }))
            }
          >
            <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
            {t('board.addColumn')}
          </Button>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <h2 className={H2}>{t('boardSettings.properties')}</h2>
            <span className={LABEL}>{t('boardSettings.fromLibrary')}</span>
          </div>
          <div className={`grid h-6 grid-cols-[minmax(0,1fr)_72px_72px] items-center gap-2 px-2 ${LABEL}`}>
            <span>{t('boardSettings.property')}</span>
            <span>{t('boardSettings.onCard')}</span>
            <span>{t('boardSettings.inList')}</span>
          </div>
          {CARD_FIELDS.map((field) => {
            const label = t(FIELD_LABELS[field]);
            const on = view.cardFields[field];
            return (
              <div key={field} className="grid h-[34px] grid-cols-[minmax(0,1fr)_72px_72px] items-center gap-2 rounded-lg bg-surface-2 px-2">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-semibold">{label}</span>
                  <span className="truncate text-[12px] text-fg-subtle">{t('boardSettings.builtIn')}</span>
                </span>
                <Box
                  on={on}
                  label={t('boardSettings.showOnCards', { property: label })}
                  onChange={() => void mutate(() => clueless.boards.setCardField(board.id, field, !on))}
                />
                <span />
              </div>
            );
          })}
          {ordered.map((property) => {
            const bp = view.properties.find((p) => p.property.id === property.id)?.boardProperty;
            const card = bp?.showOnCard ?? false;
            const list = bp?.showInList ?? false;
            return (
              <div key={property.id} className="grid h-[34px] grid-cols-[minmax(0,1fr)_72px_72px] items-center gap-2 rounded-lg bg-surface-2 px-2">
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-semibold">{property.name}</span>
                  <span className="truncate text-[12px] text-fg-subtle">{t(`propertyTypes.${property.type}`)}</span>
                </span>
                <Box on={card} label={t('boardSettings.showOnCards', { property: property.name })} onChange={() => void setShown(property, !card, list)} />
                <Box on={list} label={t('boardSettings.showInList', { property: property.name })} onChange={() => void setShown(property, card, !list)} />
              </div>
            );
          })}
          <p className="text-[12px] text-fg-subtle">{t('boardSettings.propertiesHint')}</p>
        </div>

        <div className="mt-auto flex items-center gap-3 border-t border-line pt-3">
          <span className="flex-1 text-[12px] text-fg-subtle">{t('boardSettings.archiveHint')}</span>
          <Button size="sm" variant="ghost" onClick={() => mutate(() => clueless.boards.setArchived(board.id, !board.archivedAt))}>
            {board.archivedAt ? <ArchiveRestore aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} /> : <Archive aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />}
            {board.archivedAt ? t('boards.unarchive') : t('boards.archive')}
          </Button>
        </div>
      </section>

      <section aria-label={t('properties.title')} className="flex min-h-0 flex-col gap-3 rounded-t-panel bg-surface-1 p-5">
        <h2 className={H2}>{t('properties.title')}</h2>
        <PropertyLibrary />
      </section>
    </div>
  );
}
