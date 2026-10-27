'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useErrorMessage } from '@/features/data';
import { Button, Kbd } from '@/features/ui';
import { shortcutFromEvent, shortcutLabel } from '@/lib/desktop';

/**
 * Shows a global shortcut and records a new one from the next key combination.
 * `onChange` rejects when the shortcut can't be used (the old one stays).
 */
export function ShortcutRecorder({
  shortcut,
  onChange,
  disabled = false,
}: {
  shortcut: string;
  onChange: (next: string) => Promise<void>;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const message = useErrorMessage();
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        await onChange(next);
        setError(null);
      } catch (e) {
        setError(typeof e === 'string' ? t('settings.shortcutTaken', { shortcut: shortcutLabel(next) }) : message(e));
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, onChange, message, t]);

  return (
    <>
      <div className="flex items-center gap-2">
        <Kbd className="h-7 px-2 text-[13px]">{recording ? t('settings.pressKeys') : shortcutLabel(shortcut)}</Kbd>
        <Button onClick={() => setRecording(true)} disabled={recording || disabled}>
          {t('settings.changeShortcut')}
        </Button>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
    </>
  );
}
