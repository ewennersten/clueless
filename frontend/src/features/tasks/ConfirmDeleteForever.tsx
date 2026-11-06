'use client';

/** Asks before tasks are deleted for good (the one place the trash asks). */
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { Button, Modal } from '@/features/ui';

export function ConfirmDeleteForever({
  open,
  count,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  count: number;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
}) {
  const { t } = useTranslation();
  // A ref, not state: a second click in the same frame must already see the first.
  const busy = useRef(false);
  const confirm = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      await onConfirm();
      onOpenChange(false);
    } finally {
      busy.current = false;
    }
  };
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={t('trash.confirmTitle', { count })} closeLabel={t('common.close')}>
      <p className="text-fg-muted">{t('trash.confirmBody')}</p>
      <div className="flex justify-end gap-2">
        <Button onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
        <Button variant="danger" onClick={() => void confirm()}>
          {t('common.delete')}
        </Button>
      </div>
    </Modal>
  );
}
