'use client';

import { useTranslation } from 'react-i18next';

import { PageHeader } from '@/features/ui';

import { PropertyLibrary } from './PropertyLibrary';

/** The property library on its own (rail: Library); also part of board settings. */
export function PropertiesPage() {
  const { t } = useTranslation();
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('properties.title')} />
      <div className="flex min-h-0 flex-1 flex-col p-2">
        <section className="flex min-h-0 flex-1 flex-col rounded-t-panel bg-surface-1 p-5">
          <PropertyLibrary />
        </section>
      </div>
    </div>
  );
}
