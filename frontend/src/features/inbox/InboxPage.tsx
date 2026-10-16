'use client';

import { useTranslation } from 'react-i18next';

import { Empty, PageHeader } from '@/features/ui';

/** Placeholder: suggested tasks from meetings arrive here in phase 2. */
export function InboxPage() {
  const { t } = useTranslation();
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('inbox.title')} />
      <Empty>{t('inbox.placeholder')}</Empty>
    </div>
  );
}
