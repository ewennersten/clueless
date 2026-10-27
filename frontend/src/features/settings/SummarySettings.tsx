'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { Button, Field, Select, TextInput } from '@/features/ui';
import {
  builtinModels,
  ollama,
  summaryModel,
  type BuiltinModel,
  type OllamaModel,
  type SummaryModelConfig,
  type SummaryProvider,
} from '@/lib/desktop';
import { BUILTIN_MODEL_EVENTS, DownloadStatus, useDownloads } from './downloads';
import { Section } from './Section';

const OLLAMA_DEFAULT = 'http://localhost:11434';

/** The host to name in the warning, or null when the address isn't a web address. */
function hostOf(address: string): string | null {
  try {
    const url = new URL(address);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.host : null;
  } catch {
    return null;
  }
}

export function SummarySettings() {
  const { t } = useTranslation();
  const [config, setConfig] = useState<SummaryModelConfig>();
  const [address, setAddress] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [builtin, setBuiltin] = useState<BuiltinModel[]>([]);
  const [ollamaModels, setOllamaModels] = useState<OllamaModel[]>([]);
  const [ollamaFailed, setOllamaFailed] = useState<string | null>(null);
  const [remote, setRemote] = useState(false);

  const provider = config?.provider;
  const endpoint = config?.ollamaEndpoint ?? null;

  useEffect(() => {
    summaryModel
      .get()
      .then((saved) => {
        setConfig(saved);
        setAddress(saved.ollamaEndpoint ?? '');
      })
      .catch((e) => {
        console.error(e);
        toast.error(t('settings.loadFailed'));
      });
  }, [t]);

  const loadBuiltin = useCallback(() => {
    void builtinModels.list().then(setBuiltin).catch((e) => console.error(e));
  }, []);
  const downloads = useDownloads(BUILTIN_MODEL_EVENTS, loadBuiltin);

  useEffect(() => {
    if (provider === 'builtin-ai') loadBuiltin();
  }, [provider, loadBuiltin]);

  const loadOllama = useCallback(() => {
    setOllamaFailed(null);
    ollama
      .models(endpoint)
      .then(setOllamaModels)
      .catch((e) => {
        setOllamaModels([]);
        setOllamaFailed(e instanceof Error ? e.message : String(e));
      });
  }, [endpoint]);

  useEffect(() => {
    if (provider === 'ollama') loadOllama();
  }, [provider, loadOllama]);

  // Meeting text leaves this computer when Ollama runs somewhere else.
  useEffect(() => {
    let current = true;
    if (provider === 'ollama' && endpoint) {
      // If the check fails we can't tell, so warn.
      ollama
        .isLocal(endpoint)
        .then((local) => current && setRemote(!local))
        .catch(() => current && setRemote(true));
    } else {
      setRemote(false);
    }
    return () => {
      current = false;
    };
  }, [provider, endpoint]);

  const save = async (next: SummaryModelConfig) => {
    try {
      await summaryModel.set(next);
      setConfig(next);
      setSaveFailed(false);
    } catch (e) {
      console.error(e);
      setSaveFailed(true);
    }
  };

  const commitAddress = () => {
    if (!config) return;
    const trimmed = address.trim();
    if (trimmed && !hostOf(trimmed)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if ((trimmed || null) === endpoint) {
      if (provider === 'ollama') loadOllama();
      return;
    }
    void save({ ...config, ollamaEndpoint: trimmed || null });
  };

  const selected = builtin.find((m) => m.name === config?.model);
  const host = endpoint ? hostOf(endpoint) : null;

  return (
    <Section id="summary" title={t('settings.summary.title')} hint={t('settings.summary.hint')}>
      {config && (
        <div className="flex flex-col gap-4">
          <Field label={t('settings.summary.provider')} htmlFor="summary-provider">
            <Select
              id="summary-provider"
              className="w-full sm:w-72"
              value={config.provider}
              onChange={(e) => void save({ ...config, provider: e.target.value as SummaryProvider, model: '' })}
            >
              <option value="builtin-ai">{t('settings.summary.builtin')}</option>
              <option value="ollama">{t('settings.summary.ollama')}</option>
            </Select>
          </Field>

          {config.provider === 'ollama' && (
            <Field label={t('settings.summary.address')} htmlFor="summary-address">
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  commitAddress();
                }}
              >
                <TextInput
                  id="summary-address"
                  className="w-full sm:w-72"
                  value={address}
                  placeholder={OLLAMA_DEFAULT}
                  aria-invalid={invalid}
                  onChange={(e) => setAddress(e.target.value)}
                  onBlur={commitAddress}
                />
                <Button type="submit">{t('settings.summary.fetchModels')}</Button>
              </form>
              <span className={`text-xs ${invalid ? 'text-danger' : 'text-fg-subtle'}`}>
                {invalid ? t('settings.summary.addressInvalid') : t('settings.summary.addressHint')}
              </span>
            </Field>
          )}

          <Field label={t('settings.summary.model')} htmlFor="summary-model">
            <div className="flex flex-wrap items-center gap-3">
              <Select
                id="summary-model"
                className="w-full sm:w-72"
                value={config.model}
                onChange={(e) => void save({ ...config, model: e.target.value })}
              >
                {!config.model && <option value="">{t('settings.summary.chooseModel')}</option>}
                {config.provider === 'builtin-ai' &&
                  builtin.map((m) => (
                    <option key={m.name} value={m.name}>
                      {m.display_name} · {t('settings.models.size', { mb: m.size_mb })}
                    </option>
                  ))}
                {config.provider === 'ollama' && (
                  <>
                    {config.model && !ollamaModels.some((m) => m.name === config.model) && <option value={config.model}>{config.model}</option>}
                    {ollamaModels.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name}
                      </option>
                    ))}
                  </>
                )}
              </Select>
              {config.provider === 'builtin-ai' && selected && (
                <DownloadStatus
                  downloaded={selected.status.type === 'available'}
                  percent={downloads.progress[selected.name]}
                  onDownload={() => void downloads.start(selected.name, () => builtinModels.download(selected.name))}
                />
              )}
            </div>
          </Field>

          {downloads.error && (
            <p role="alert" className="text-sm text-danger">
              {t('settings.download.failed')} <span className="text-fg-subtle">{downloads.error}</span>
            </p>
          )}
          {config.provider === 'ollama' && ollamaFailed && (
            <p className="text-sm text-fg-subtle">
              {t('settings.summary.ollamaFailed')} {ollamaFailed}
            </p>
          )}
          {remote && (
            <p role="alert" className="rounded-lg bg-warning px-3 py-2 text-sm font-semibold text-warning-fg">
              {t('settings.summary.remote', { host: host ?? endpoint })}
            </p>
          )}
          {saveFailed && <p className="text-sm text-danger">{t('settings.saveFailed')}</p>}
        </div>
      )}
    </Section>
  );
}
