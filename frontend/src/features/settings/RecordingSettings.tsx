'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MeetingPrefs } from '@/bindings/MeetingPrefs';
import { MEETING_LANGUAGES } from '@/features/meetings/format';
import { DeviceOptions } from '@/features/meetings/MicPicker';
import { useAudioDevices } from '@/features/meetings/useAudioDevices';
import { Field, Select } from '@/features/ui';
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
          <Select id={id} className="w-full sm:w-72" value={current ?? ''} onChange={(e) => void set(e.target.value || null)}>
            <DeviceOptions devices={devices} current={current} />
          </Select>
        </Field>
      ))}
    </>
  );
}

/** A checkbox with a label and a hint. The value is read before `onChange`, which may be async. */
function CheckRow({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand" checked={checked} onChange={(e) => onChange(e.target.checked)} />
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
              onChange={(e) => {
                // Read the value now: the controlled select resets to the saved one before `save` gets to it.
                const defaultLanguage = e.target.value;
                void save((p) => ({ ...p, defaultLanguage }));
              }}
            >
              {languages.map((code) => (
                <option key={code} value={code}>
                  {t(`languages.${code}`, { defaultValue: code })}
                </option>
              ))}
            </Select>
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

          {error && <p className="text-sm text-danger">{t('settings.saveFailed')}</p>}
        </div>
      )}
    </Section>
  );
}
