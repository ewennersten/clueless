'use client';

import { useTranslation } from 'react-i18next';

import { Empty, PageHeader } from '@/features/ui';

/** Stands in for the meetings area while phase 2 replaces the Meetily screens. */
export function MeetingsPlaceholder() {
  const { t } = useTranslation();
  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title={t('nav.meetings')} />
      <Empty>{t('meetings.comingSoon')}</Empty>
    </div>
  );
}
