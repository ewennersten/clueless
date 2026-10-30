'use client';

import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { PageHeader } from '@/features/ui';
import { LanguageSettings } from './LanguageSettings';
import { ModelSettings } from './ModelSettings';
import { QuickAddSettings } from './QuickAddSettings';
import { RecordingSettings } from './RecordingSettings';
import { SummarySettings } from './SummarySettings';
import { VocabularySettings } from './VocabularySettings';

/** How long the page keeps the linked section in place while the sections above it fill in. */
const SETTLE_MS = 1500;

/** One scrolling page. `/settings#models` (from a missing-model error) scrolls to that section. */
export function SettingsPage() {
  const { t } = useTranslation();
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scrollToHash = () => document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    scrollToHash();
    // The sections load their data after the first paint and grow; scroll again as they do.
    const growing = new ResizeObserver(scrollToHash);
    if (content.current) growing.observe(content.current);
    const settled = setTimeout(() => growing.disconnect(), SETTLE_MS);
    window.addEventListener('hashchange', scrollToHash);
    return () => {
      growing.disconnect();
      clearTimeout(settled);
      window.removeEventListener('hashchange', scrollToHash);
    };
  }, []);

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title={t('nav.settings')} />
      <div ref={content} className="mx-auto flex max-w-[720px] flex-col gap-8 px-4 py-6 sm:px-6">
        <LanguageSettings />
        <QuickAddSettings />
        <RecordingSettings />
        <VocabularySettings />
        <ModelSettings />
        <SummarySettings />
      </div>
    </div>
  );
}
