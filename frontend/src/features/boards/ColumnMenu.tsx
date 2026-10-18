'use client';

import * as Popover from '@radix-ui/react-popover';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, MoreHorizontal, Plus, Trash2 } from 'lucide-react';

import type { BoardView } from '@/bindings/BoardView';
import type { Column } from '@/bindings/Column';
import { COLOR_KEYS } from '@/features/colors';
import { useMutate } from '@/features/data';
import { Button, Select } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

function MenuItem({
  icon,
  children,
  danger,
  onSelect,
  disabled,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  danger?: boolean;
  onSelect: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      className={`flex h-7 items-center gap-2 rounded-input px-1.5 text-left hover:bg-surface-3 disabled:text-fg-disabled disabled:hover:bg-transparent ${
        danger ? 'text-danger' : ''
      }`}
    >
      {icon}
      {children}
    </button>
  );
}

/**
 * Column options: name, color (neutral or a palette color), "marks complete",
 * moving it left or right, adding a column to its right and deleting it (a column
 * with cards asks where they go first).
 */
export function ColumnMenu({
  column,
  view,
  cardCount,
  open,
  onOpenChange,
  onAddRight,
}: {
  column: Column;
  view: BoardView;
  cardCount: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAddRight: () => void;
}) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [name, setName] = useState(column.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const others = view.columns.filter((c) => c.id !== column.id);
  const [moveTo, setMoveTo] = useState(others[0]?.id ?? '');
  const nameRef = useRef<HTMLInputElement>(null);
  const index = view.columns.findIndex((c) => c.id === column.id);

  useEffect(() => {
    if (!open) return;
    setName(column.name);
    setConfirmDelete(false);
    setMoveTo(others[0]?.id ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, column.id]);

  const update = (input: Parameters<typeof clueless.columns.update>[1]) => mutate(() => clueless.columns.update(column.id, input));
  const saveName = () => {
    if (name.trim() && name.trim() !== column.name) void update({ name });
  };
  const move = (step: -1 | 1) => {
    const neighbour = view.columns[index + step];
    if (!neighbour) return;
    void mutate(() => clueless.columns.reorder(column.id, step < 0 ? { kind: 'before', id: neighbour.id } : { kind: 'after', id: neighbour.id }));
  };

  const swatches: { key: string | null; label: string }[] = [
    { key: null, label: t('board.neutral') },
    ...COLOR_KEYS.map((key) => ({ key, label: t(`colors.${key}`) })),
  ];

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={t('board.columnOptions', { column: column.name })}
          title={t('board.columnOptions', { column: column.name })}
          className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg"
        >
          <MoreHorizontal aria-hidden className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={4}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            nameRef.current?.focus();
            nameRef.current?.select();
          }}
          className="z-50 flex w-[232px] flex-col gap-2.5 rounded-tab border border-line-strong bg-surface-2 p-2.5 text-fg shadow-block"
        >
          <label className="flex flex-col gap-1">
            <span className="text-[12px] font-semibold text-fg-muted">{t('boardSettings.columnName')}</span>
            <input
              ref={nameRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  saveName();
                  onOpenChange(false);
                }
              }}
              className="h-7 rounded-input border border-line-strong bg-surface-1 px-2 text-fg focus:border-focus focus-visible:outline-1 focus-visible:outline-offset-0"
            />
          </label>
          <div className="flex flex-col gap-1.5">
            <span className="text-[12px] font-semibold text-fg-muted">{t('boards.color')}</span>
            <div role="radiogroup" aria-label={t('boardSettings.columnColor')} className="grid grid-cols-6 gap-1.5">
              {swatches.map(({ key, label }) => {
                const selected = (column.colorKey ?? null) === key;
                return (
                  <button
                    key={key ?? 'neutral'}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={label}
                    title={label}
                    data-color={key ?? undefined}
                    onClick={() => void update({ colorKey: key })}
                    className={`h-[26px] rounded-[7px] border-2 ${key ? 'bg-board' : 'bg-line-strong'} ${
                      selected ? 'border-fg outline outline-2 -outline-offset-4 outline-surface-2' : key ? 'border-board' : 'border-line-strong'
                    }`}
                  />
                );
              })}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={column.marksComplete}
            onClick={() => void update({ marksComplete: !column.marksComplete })}
            className="flex items-center gap-2 text-left"
          >
            <span
              className={`flex h-[18px] w-[30px] shrink-0 items-center rounded-full p-0.5 ${
                column.marksComplete ? 'justify-end bg-success' : 'justify-start bg-surface-4'
              }`}
            >
              <span className={`h-3.5 w-3.5 rounded-full ${column.marksComplete ? 'bg-ink' : 'bg-fg-muted'}`} />
            </span>
            <span className="flex flex-col">
              <span className="font-semibold">{t('boardSettings.marksComplete')}</span>
              <span className="text-[11px] text-fg-muted">{t('board.marksCompleteHint')}</span>
            </span>
          </button>
          <div className="h-px bg-line" />
          <div className="flex flex-col">
            <MenuItem icon={<ArrowLeft aria-hidden className="h-4 w-4" strokeWidth={1.75} />} onSelect={() => move(-1)} disabled={index <= 0}>
              {t('board.moveLeft')}
            </MenuItem>
            <MenuItem
              icon={<ArrowRight aria-hidden className="h-4 w-4" strokeWidth={1.75} />}
              onSelect={() => move(1)}
              disabled={index >= view.columns.length - 1}
            >
              {t('board.moveRight')}
            </MenuItem>
            <MenuItem
              icon={<Plus aria-hidden className="h-4 w-4" strokeWidth={1.75} />}
              onSelect={() => {
                onOpenChange(false);
                onAddRight();
              }}
            >
              {t('board.addColumnRight')}
            </MenuItem>
            {!confirmDelete ? (
              <MenuItem
                danger
                icon={<Trash2 aria-hidden className="h-4 w-4" strokeWidth={1.75} />}
                disabled={view.columns.length <= 1}
                onSelect={() => {
                  if (cardCount === 0) {
                    onOpenChange(false);
                    void mutate(() => clueless.columns.delete(column.id, null));
                  } else setConfirmDelete(true);
                }}
              >
                {t('boardSettings.deleteColumn')}
              </MenuItem>
            ) : (
              <div className="flex flex-col gap-1.5 rounded-input bg-surface-1 p-2">
                <label htmlFor={`move-${column.id}`} className="text-[12px] font-semibold text-fg-muted">
                  {t('board.deleteMoveTo', { count: cardCount })}
                </label>
                <Select id={`move-${column.id}`} value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                  {others.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    onOpenChange(false);
                    void mutate(() => clueless.columns.delete(column.id, moveTo));
                  }}
                >
                  {t('boardSettings.deleteColumn')}
                </Button>
              </div>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
