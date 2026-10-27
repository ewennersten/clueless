'use client';

import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import type { MeetingPrefs } from '@/bindings/MeetingPrefs';
import type { ModelStatus } from '@/bindings/ModelStatus';
import { useCluelessQuery } from '@/features/data';
import { Modal, Select } from '@/features/ui';
import { meetingModels } from '@/lib/desktop';
import { DownloadStatus, MEETING_MODEL_EVENTS, useDownloads } from './downloads';
import { Section } from './Section';
import { useMeetingPrefs } from './useMeetingPrefs';

type Slot = 'swedish' | 'other';
type Role = 'live' | 'fine';

const SLOTS: { slot: Slot; role: Role; label: string }[] = [
  { slot: 'swedish', role: 'live', label: 'swedishLive' },
  { slot: 'swedish', role: 'fine', label: 'swedishFine' },
  { slot: 'other', role: 'live', label: 'otherLive' },
  { slot: 'other', role: 'fine', label: 'otherFine' },
];

/** A model's size and license, and the download button, progress or "Downloaded". */
function Row({
  label,
  model,
  percent,
  onDownload,
  children,
}: {
  label: string;
  model: ModelStatus | undefined;
  percent: number | undefined;
  onDownload: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={label} className="grid gap-x-4 gap-y-1.5 py-3 sm:grid-cols-[13rem_1fr]">
      <span className="text-sm font-semibold sm:pt-1.5">{label}</span>
      <div className="flex flex-col items-start gap-2">
        {children}
        {model && (
          <div className="flex min-h-[30px] items-center gap-3 text-sm text-fg-muted">
            <span className="tabular-nums">{t('settings.models.size', { mb: model.sizeMb })}</span>
            <span>{model.license}</span>
            <DownloadStatus downloaded={model.downloaded} percent={percent} onDownload={onDownload} />
          </div>
        )}
      </div>
    </div>
  );
}

const LICENSE_URL = '/licenses/CC-BY-4.0-Models.txt';

/** The attribution text that ships with the app, read from its own static files. */
function LicenseDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || text !== undefined) return;
    fetch(LICENSE_URL)
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error(String(response.status)))))
      .then(setText)
      .catch((e) => {
        console.error(e);
        setFailed(true);
      });
  }, [open, text]);

  return (
    <Modal open={open} onOpenChange={onOpenChange} title={t('settings.models.licenseText')} closeLabel={t('common.close')} className="!w-[640px]">
      {failed ? (
        <p className="text-sm text-danger">{t('settings.models.licenseFailed')}</p>
      ) : (
        <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap text-xs text-fg-muted">{text ?? ''}</pre>
      )}
    </Modal>
  );
}

export function ModelSettings() {
  const { t } = useTranslation();
  const [licenseOpen, setLicenseOpen] = useState(false);
  const { prefs, update } = useMeetingPrefs();
  const status = useCluelessQuery(() => meetingModels.status(), []);
  const downloads = useDownloads(MEETING_MODEL_EVENTS, status.reload);
  const models = status.data ?? [];
  const download = (name: string) => void downloads.start(name, () => meetingModels.download(name));

  const choose = (slot: Slot, role: Role, name: string) =>
    update((p: MeetingPrefs) => ({ ...p, [slot]: { ...p[slot], [role]: name } })).catch((e) => {
      console.error(e);
      toast.error(t('settings.saveFailed'));
    });

  const speakers = models.filter((m) => m.kind === 'diarization');

  return (
    <Section id="models" title={t('settings.models.title')} hint={t('settings.models.hint')}>
      <div className="flex flex-col divide-y divide-line">
        {prefs &&
          SLOTS.map(({ slot, role, label }) => {
            const name = prefs[slot][role];
            const options = models.filter((m) => m.kind === role);
            const text = t(`settings.models.${label}`);
            return (
              <Row
                key={`${slot}-${role}`}
                label={text}
                model={models.find((m) => m.name === name)}
                percent={downloads.progress[name]}
                onDownload={() => download(name)}
              >
                <Select aria-label={text} className="w-64" value={name} onChange={(e) => void choose(slot, role, e.target.value)}>
                  {/* A model that has left the catalog stays visible rather than the select jumping to another one. */}
                  {!options.some((m) => m.name === name) && <option value={name}>{name}</option>}
                  {options.map((m) => (
                    <option key={m.name} value={m.name}>
                      {m.name}
                    </option>
                  ))}
                </Select>
              </Row>
            );
          })}
      </div>

      {speakers.length > 0 && (
        <div className="flex flex-col divide-y divide-line">
          <h3 className="pb-1 text-sm font-semibold text-fg-muted">{t('settings.models.speakers')}</h3>
          {speakers.map((m) => (
            <Row key={m.name} label={m.name} model={m} percent={downloads.progress[m.name]} onDownload={() => download(m.name)}>
              <span className="text-sm text-fg-muted">{t('settings.models.speakersRole')}</span>
            </Row>
          ))}
        </div>
      )}

      {downloads.error && (
        <p role="alert" className="text-sm text-danger">
          {t('settings.download.failed')} <span className="text-fg-subtle">{downloads.error}</span>
        </p>
      )}

      <p className="text-sm text-fg-subtle">
        {t('settings.models.attribution')}{' '}
        <button type="button" onClick={() => setLicenseOpen(true)} className="text-link underline hover:text-link-hover">
          {t('settings.models.licenseText')}
        </button>
      </p>
      <LicenseDialog open={licenseOpen} onOpenChange={setLicenseOpen} />
    </Section>
  );
}
