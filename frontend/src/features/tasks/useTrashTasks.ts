'use client';

/** Move tasks to the trash; the toast's Undo restores exactly those tasks. */
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { useMutate } from '@/features/data';
import { clueless } from '@/lib/api/clueless';

export function useTrashTasks() {
  const { t } = useTranslation();
  const mutate = useMutate();
  return useCallback(
    async (ids: string[]) => {
      if (!(await mutate(() => clueless.tasks.trash(ids)))) return;
      toast(t('trash.moved', { count: ids.length }), {
        duration: 8000,
        action: { label: t('trash.undo'), onClick: () => void mutate(() => clueless.tasks.restore(ids)) },
      });
    },
    [t, mutate],
  );
}
