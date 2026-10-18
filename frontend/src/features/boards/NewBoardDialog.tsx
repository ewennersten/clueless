'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Board } from '@/bindings/Board';
import { COLOR_KEYS, DEFAULT_COLOR, type ColorKey } from '@/features/colors';
import { useMutate } from '@/features/data';
import { Button, Field, Modal, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

/** Ten solid swatches as a radio group; the selected one gets a light ring. */
export function ColorPicker({ value, onChange, label }: { value: string; onChange: (key: ColorKey) => void; label: string }) {
  const { t } = useTranslation();
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-5 gap-1.5">
      {COLOR_KEYS.map((key) => {
        const selected = key === value;
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={t(`colors.${key}`)}
            title={t(`colors.${key}`)}
            data-color={key}
            onClick={() => onChange(key)}
            className={`h-[26px] rounded-[7px] border-2 bg-board ${selected ? 'border-fg outline outline-2 -outline-offset-4 outline-surface-2' : 'border-board'}`}
          />
        );
      })}
    </div>
  );
}

/** Create a board with To do / Doing / Done columns, then hand it to `onCreated`. */
export function NewBoardDialog({
  open,
  onOpenChange,
  onCreated,
  initialColumns,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (board: Board) => void;
  /** Column names; the last one marks tasks complete. Defaults to To do / Doing / Done. */
  initialColumns?: string[];
}) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [name, setName] = useState('');
  const [color, setColor] = useState<ColorKey>(DEFAULT_COLOR);

  useEffect(() => {
    if (open) {
      setName('');
      setColor(DEFAULT_COLOR);
    }
  }, [open]);

  const columns = initialColumns ?? [t('boards.defaultColumns.todo'), t('boards.defaultColumns.doing'), t('boards.defaultColumns.done')];

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={t('boards.newBoardTitle')} closeLabel={t('common.close')}>
      <form
        className="flex flex-col gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!name.trim()) return;
          const board = await mutate(() =>
            clueless.boards.create({
              name,
              colorKey: color,
              columns: columns.map((column, index) => ({ name: column, marksComplete: index === columns.length - 1 })),
              placement: { kind: 'end' },
            }),
          );
          if (board) onCreated(board);
        }}
      >
        <Field label={t('boards.name')} htmlFor="new-board-name">
          <TextInput id="new-board-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('boards.color')}>
          <ColorPicker value={color} onChange={setColor} label={t('boards.color')} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={!name.trim()}>
            {t('boards.create')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
