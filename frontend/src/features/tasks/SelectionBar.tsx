'use client';

import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, IconButton } from '@/features/ui';

import type { Selection } from './useSelection';
import { useTrashTasks } from './useTrashTasks';

/** Shown while anything is selected: bottom centre of the (relative) view, actions as children. */
export function SelectionBar({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  if (count === 0) return null;
  const label = t('selection.count', { count });
  return (
    <div
      role="toolbar"
      aria-label={label}
      className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line-strong bg-surface-3 py-1 pl-4 pr-1.5 shadow-lift"
    >
      <span className="whitespace-nowrap text-[13px] font-semibold text-fg">{label}</span>
      {children}
      <IconButton aria-label={t('selection.clear')} title={t('selection.clear')} onClick={onClear}>
        <X aria-hidden className="h-4 w-4" strokeWidth={1.75} />
      </IconButton>
    </div>
  );
}

/** The bar of the live task views: Delete moves the selection to the trash (with Undo). */
export function DeleteSelectionBar({ selection }: { selection: Selection }) {
  const { t } = useTranslation();
  const trash = useTrashTasks();
  return (
    <SelectionBar count={selection.ids.length} onClear={selection.clear}>
      <Button
        size="sm"
        variant="danger"
        onClick={() => {
          void trash(selection.ids);
          selection.clear();
        }}
      >
        {t('task.delete')}
      </Button>
    </SelectionBar>
  );
}
