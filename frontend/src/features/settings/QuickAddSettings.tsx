'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { inDesktop, quickAdd } from '@/lib/desktop';
import { Section } from './Section';
import { ShortcutRecorder } from './ShortcutRecorder';

/** Record a new global shortcut for the quick add window. */
export function QuickAddSettings() {
  const { t } = useTranslation();
  const [shortcut, setShortcut] = useState('');

  useEffect(() => {
    void quickAdd.getShortcut().then(setShortcut);
  }, []);

  return (
    <Section id="quick-add" title={t('settings.quickAdd')} hint={t('settings.quickAddHint')}>
      <ShortcutRecorder
        shortcut={shortcut}
        onChange={async (next) => setShortcut(await quickAdd.setShortcut(next))}
        disabled={!inDesktop()}
      />
      {!inDesktop() && <p className="text-sm text-fg-subtle">{t('settings.desktopOnly')}</p>}
    </Section>
  );
}
