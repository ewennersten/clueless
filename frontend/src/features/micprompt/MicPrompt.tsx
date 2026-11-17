'use client';

import { listen } from '@tauri-apps/api/event';
import { useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@/features/ui';
import { MIC_PROMPT_EVENT, micPrompt, type MicPromptShown } from '@/lib/desktop';

/**
 * The mic prompt window: asks whether to record when another app starts using the
 * microphone. Rust shows and hides the window; any answer hides it there.
 */
export function MicPrompt() {
  const { t } = useTranslation();
  const [shown, setShown] = useState<{ n: number; app: MicPromptShown } | null>(null);

  useEffect(() => {
    // The window is transparent; the card carries the surface.
    document.body.classList.add('bg-transparent');
    const unlisten = listen<MicPromptShown>(MIC_PROMPT_EVENT, ({ payload }) => setShown((s) => ({ n: (s?.n ?? 0) + 1, app: payload })));
    return () => {
      document.body.classList.remove('bg-transparent');
      void unlisten.then((stop) => stop());
    };
  }, []);

  if (!shown) return null;
  const answer = (a: Parameters<typeof micPrompt.answer>[0]) => void micPrompt.answer(a).catch((e) => console.error(e));
  const { name } = shown.app;
  return (
    // The key restarts the slide-down each time the window is shown.
    <div
      key={shown.n}
      className="flex h-screen flex-col justify-between rounded-panel border border-line-hover bg-surface-1 px-3 py-2 text-fg motion-safe:animate-[palette-in_140ms_ease-out]"
    >
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate">{name ? <Trans i18nKey="micPrompt.title" values={{ app: name }} components={{ b: <b className="font-semibold" /> }} /> : t('micPrompt.titleUnknown')}</p>
        <Button variant="ghost" size="sm" className="min-w-0 max-w-[45%] text-fg-subtle" onClick={() => answer('ignore')}>
          <span className="truncate">{name ? t('micPrompt.ignore', { app: name }) : t('micPrompt.ignoreUnknown')}</span>
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <p className="flex-1 text-fg-muted">{t('micPrompt.question')}</p>
        <Button variant="secondary" size="sm" onClick={() => answer('later')}>
          {t('micPrompt.later')}
        </Button>
        <Button variant="primary" size="sm" onClick={() => answer('record')}>
          {t('micPrompt.record')}
        </Button>
      </div>
    </div>
  );
}
