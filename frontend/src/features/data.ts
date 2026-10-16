'use client';

/**
 * Minimal data hooks over the Clueless client: queries refetch whenever any
 * mutation made through `useMutate` succeeds, so every open view stays in sync.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { CluelessError } from '@/lib/api/clueless';

const listeners = new Set<() => void>();

export function notifyDataChanged() {
  listeners.forEach((listener) => listener());
}

export interface Query<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

export function useCluelessQuery<T>(fetcher: () => Promise<T>, deps: readonly unknown[]): Query<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>();
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    listeners.add(reload);
    return () => {
      listeners.delete(reload);
    };
  }, [reload]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetcherRef
      .current()
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(undefined);
      })
      .catch((err) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, ...deps]);

  return { data, error, loading, reload };
}

/** Translate a command error into a user-facing message. */
export function useErrorMessage() {
  const { t } = useTranslation();
  return useCallback(
    (error: unknown) => {
      if (error instanceof CluelessError) {
        return t(`errors.${error.code}`, { defaultValue: t('errors.unknown') });
      }
      return t('errors.unknown');
    },
    [t],
  );
}

/**
 * Run a mutation, refresh every query on success and show a translated toast on
 * failure. Resolves to the result, or `undefined` if it failed.
 */
export function useMutate() {
  const message = useErrorMessage();
  return useCallback(
    async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
      try {
        const result = await action();
        notifyDataChanged();
        return result;
      } catch (error) {
        console.error(error);
        toast.error(message(error));
        return undefined;
      }
    },
    [message],
  );
}
