'use client';

import { listen } from '@tauri-apps/api/event';
import { Check } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/features/ui';
import { BUILTIN_DOWNLOAD_EVENT } from '@/lib/desktop';

/** Which events carry a download's progress (`progress` is a percentage) and its end. */
export interface DownloadEvents {
  progress: string;
  /** Events that end a download. A progress event with status completed/cancelled/error does too. */
  done: readonly string[];
  /** The payload field with the model's name. */
  key: 'modelName' | 'model';
}

/** Transcription models: Parakeet/Pianissimo (live) and Whisper (fine). */
export const MEETING_MODEL_EVENTS: readonly DownloadEvents[] = [
  { progress: 'parakeet-model-download-progress', done: ['parakeet-model-download-complete', 'parakeet-model-download-error'], key: 'modelName' },
  { progress: 'model-download-progress', done: ['model-download-complete', 'model-download-error'], key: 'modelName' },
];

export const BUILTIN_MODEL_EVENTS: readonly DownloadEvents[] = [{ progress: BUILTIN_DOWNLOAD_EVENT, done: [], key: 'model' }];

const without = (map: Record<string, number>, name: string) => {
  const rest = { ...map };
  delete rest[name];
  return rest;
};

/**
 * Percentages of the downloads under way, by model name. `start` runs a download and
 * calls `reload` when it ends; downloads started elsewhere show up through the events.
 */
export function useDownloads(events: readonly DownloadEvents[], reload: () => void) {
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    const finished = (name: string) => {
      setProgress((p) => without(p, name));
      reloadRef.current();
    };
    const stops = events.flatMap(({ progress: progressEvent, done, key }) => [
      listen<Record<string, unknown>>(progressEvent, ({ payload }) => {
        const name = String(payload[key]);
        if (['completed', 'cancelled', 'error'].includes(String(payload.status))) finished(name);
        else setProgress((p) => ({ ...p, [name]: Math.round(Number(payload.progress) || 0) }));
      }),
      ...done.map((event) => listen<Record<string, unknown>>(event, ({ payload }) => finished(String(payload[key])))),
    ]);
    return () => stops.forEach((stop) => void stop.then((unlisten) => unlisten()));
  }, [events]);

  const running = useRef(new Set<string>());

  const start = useCallback(async (name: string, run: () => Promise<void>) => {
    // A second click before the first progress event must not start the download again.
    if (running.current.has(name)) return;
    running.current.add(name);
    setError(null);
    setProgress((p) => ({ ...p, [name]: 0 }));
    try {
      await run();
    } catch (e) {
      console.error(e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      running.current.delete(name);
      setProgress((p) => without(p, name));
      reloadRef.current();
    }
  }, []);

  return { progress, error, start };
}

/** "Download", the percentage while it runs, or "Downloaded". */
export function DownloadStatus({ downloaded, percent, onDownload }: { downloaded: boolean; percent?: number; onDownload: () => void }) {
  const { t } = useTranslation();
  if (percent !== undefined) {
    return (
      <span className="flex items-center gap-2">
        <span
          role="progressbar"
          aria-label={t('settings.download.progress')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="block h-1.5 w-24 overflow-hidden rounded-full bg-surface-3"
        >
          <span className="block h-full rounded-full bg-brand" style={{ width: `${percent}%` }} />
        </span>
        <span className="min-w-10 text-xs tabular-nums text-fg-muted">
          {percent === 0 ? t('settings.download.starting') : t('settings.download.percent', { percent })}
        </span>
      </span>
    );
  }
  if (downloaded) {
    return (
      <span className="flex items-center gap-1 text-sm text-fg-muted">
        <Check aria-hidden className="h-3.5 w-3.5" />
        {t('settings.download.done')}
      </span>
    );
  }
  return <Button onClick={onDownload}>{t('settings.download.start')}</Button>;
}
