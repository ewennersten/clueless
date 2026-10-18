'use client';

import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { useMutate } from '@/features/data';
import { clueless } from '@/lib/api/clueless';

/** Tasks completed in this window, by id → time, so their titles draw the strike. */
const completedAt = new Map<string, number>();
const DRAW_WINDOW_MS = 1500;

/** Whether the task was just completed here (its title strike should draw, not appear). */
export function justCompleted(taskId: string): boolean {
  const at = completedAt.get(taskId);
  return at !== undefined && Date.now() - at < DRAW_WINDOW_MS;
}

/** Complete or re-open a task; completing shows an Undo toast for 4 s. */
export function useSetCompleted() {
  const { t } = useTranslation();
  const mutate = useMutate();
  return async (taskId: string, title: string, completed: boolean) => {
    if (completed) completedAt.set(taskId, Date.now());
    else completedAt.delete(taskId);
    const done = await mutate(() => clueless.tasks.setCompleted(taskId, completed));
    if (!done || !completed) return;
    toast(t('task.completedToast', { title }), {
      duration: 4000,
      action: { label: t('task.undo'), onClick: () => void mutate(() => clueless.tasks.setCompleted(taskId, false)) },
    });
  };
}
