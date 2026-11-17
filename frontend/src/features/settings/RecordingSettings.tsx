'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MeetingPrefs } from '@/bindings/MeetingPrefs';
import { MEETING_LANGUAGES } from '@/features/meetings/format';
import { deviceOptions } from '@/features/meetings/MicPicker';
import { useAudioDevices } from '@/features/meetings/useAudioDevices';
import { Button, Checkbox, Field, Select } from '@/features/ui';
import { Section } from './Section';
import { ShortcutRecorder } from './ShortcutRecorder';
import { useMeetingPrefs } from './useMeetingPrefs';

function DeviceSelects() {
  const { t } = useTranslation();
  const { inputs, outputs, prefs, failed, setMic, setSystem } = useAudioDevices();

  if (failed) return <p className="text-sm text-danger">{t('settings.recording.devicesFailed')}</p>;
  if (!prefs) return null;

  const selects = [
    { id: 'recording-mic', label: 'settings.recording.microphone', devices: inputs, current: prefs.preferred_mic_device, set: setMic },
    { id: 'recording-system', label: 'settings.recording.systemAudio', devices: outputs, current: prefs.preferred_system_device, set: setSystem },
  ];
  return (
    <>
      {selects.map(({ id, label, devices, current, set }) => (
        <Field key={id} label={t(label)} htmlFor={id}>
          <Select
            id={id}
            className="w-full sm:w-72"
            value={current ?? ''}
            onValueChange={(value) => void set(value || null)}
            options={deviceOptions(devices, current, t('settings.recording.systemDefault'))}
          />
        </Field>
      ))}
    </>
  );
}

/** A checkbox with a label and a hint. The value is read before `onChange`, which may be async. */
function CheckRow({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <Checkbox className="mt-0.5" checked={checked} onCheckedChange={onChange} />
      <span className="flex flex-col gap-0.5">
        <span className="font-semibold">{label}</span>
        <span className="text-fg-subtle">{hint}</span>
      </span>
    </label>
  );
}

export function RecordingSettings() {
  const { t } = useTranslation();
  const { prefs, update } = useMeetingPrefs();
  const [error, setError] = useState(false);

  const save = async (change: (current: MeetingPrefs) => MeetingPrefs) => {
    try {
      await update(change);
      setError(false);
    } catch (e) {
      console.error(e);
      setError(true);
    }
  };

  const languages = prefs && !MEETING_LANGUAGES.includes(prefs.defaultLanguage) ? [...MEETING_LANGUAGES, prefs.defaultLanguage] : MEETING_LANGUAGES;

  return (
    <Section id="recording" title={t('settings.recording.title')} hint={t('settings.recording.hint')}>
      {prefs && (
        <div className="flex flex-col gap-4">
          <Field label={t('settings.recording.shortcut')}>
            <ShortcutRecorder shortcut={prefs.shortcut} onChange={(next) => update((p) => ({ ...p, shortcut: next }))} />
          </Field>

          <Field label={t('settings.recording.language')} htmlFor="recording-default-language">
            <Select
              id="recording-default-language"
              className="w-full sm:w-72"
              value={prefs.defaultLanguage}
              onValueChange={(defaultLanguage) => void save((p) => ({ ...p, defaultLanguage }))}
              options={languages.map((code) => ({ value: code, label: t(`languages.${code}`, { defaultValue: code }) }))}
            />
          </Field>

          <DeviceSelects />

          <CheckRow
            label={t('settings.recording.notifyReady')}
            hint={t('settings.recording.notifyReadyHint')}
            checked={prefs.notifyReady}
            onChange={(notifyReady) => void save((p) => ({ ...p, notifyReady }))}
          />
          <CheckRow
            label={t('settings.recording.neverKeepAudio')}
            hint={t('settings.recording.neverKeepAudioHint')}
            checked={prefs.neverKeepAudio}
            onChange={(neverKeepAudio) => void save((p) => ({ ...p, neverKeepAudio }))}
          />

          <CheckRow
            label={t('settings.recording.micPrompt')}
            hint={t('settings.recording.micPromptHint')}
            checked={prefs.micPrompt}
            onChange={(micPrompt) => void save((p) => ({ ...p, micPrompt }))}
          />
          {prefs.micPromptIgnored.length > 0 && (
            <div className="flex flex-col gap-1.5 text-sm">
              <span className="font-semibold">{t('settings.recording.micPromptIgnored')}</span>
              <ul className="flex flex-col gap-1">
                {prefs.micPromptIgnored.map((app) => (
                  <li key={app.bundleId} className="flex items-center justify-between gap-2">
                    <span className="truncate">{app.name}</span>
                    <Button
                      size="sm"
                      aria-label={t('settings.recording.micPromptRemoveLabel', { app: app.name })}
                      onClick={() => void save((p) => ({ ...p, micPromptIgnored: p.micPromptIgnored.filter((a) => a.bundleId !== app.bundleId) }))}
                    >
                      {t('settings.recording.micPromptRemove')}
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {error && <p className="text-sm text-danger">{t('settings.saveFailed')}</p>}
        </div>
      )}
    </Section>
  );
}
