'use client';

import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { useMutate } from '@/features/data';
import { clueless } from '@/lib/api/clueless';

/** Complete or re-open a task; completing shows an Undo toast for 4 s. */
export function useSetCompleted() {
  const { t } = useTranslation();
  const mutate = useMutate();
  return async (taskId: string, title: string, completed: boolean) => {
    const done = await mutate(() => clueless.tasks.setCompleted(taskId, completed));
    if (!done || !completed) return;
    toast(t('task.completedToast', { title }), {
      duration: 4000,
      action: { label: t('task.undo'), onClick: () => void mutate(() => clueless.tasks.setCompleted(taskId, false)) },
    });
  };
}
