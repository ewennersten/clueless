'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useErrorMessage } from '@/features/data';
import { Button, Kbd } from '@/features/ui';
import { inDesktop, quickAdd, shortcutFromEvent, shortcutLabel } from '@/lib/desktop';

/** Record a new global shortcut for the quick add window. */
export function QuickAddSettings() {
  const { t } = useTranslation();
  const message = useErrorMessage();
  const [shortcut, setShortcut] = useState('');
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void quickAdd.getShortcut().then(setShortcut);
  }, []);

  useEffect(() => {
    if (!recording) return;
    const onKey = async (event: KeyboardEvent) => {
      event.preventDefault();
      if (event.key === 'Escape') {
        setRecording(false);
        return;
      }
      const next = shortcutFromEvent(event);
      if (!next) return;
      setRecording(false);
      try {
        setShortcut(await quickAdd.setShortcut(next));
        setError(null);
      } catch (e) {
        setError(typeof e === 'string' ? t('settings.shortcutTaken', { shortcut: shortcutLabel(next) }) : message(e));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, message, t]);

  return (
    <section aria-labelledby="quick-add-heading" className="space-y-2">
      <h3 id="quick-add-heading" className="text-lg font-semibold">
        {t('settings.quickAdd')}
      </h3>
      <p className="text-sm text-fg-subtle">{t('settings.quickAddHint')}</p>
      <div className="flex items-center gap-2">
        <Kbd className="h-7 px-2 text-[13px]">{recording ? t('settings.pressKeys') : shortcutLabel(shortcut)}</Kbd>
        <Button onClick={() => setRecording(true)} disabled={recording || !inDesktop()}>
          {t('settings.changeShortcut')}
        </Button>
      </div>
      {!inDesktop() && <p className="text-sm text-fg-subtle">{t('settings.desktopOnly')}</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
    </section>
  );
}
