'use client';

/**
 * The microphone select. `before`: the saved choice, used by the next recording.
 * `during`: the microphone the running recording has open; a change switches it live.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMutate } from '@/features/data';
import { Select } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';
import type { AudioDevice } from '@/lib/desktop';
import { stored, useAudioDevices } from './useAudioDevices';
import { useRecording } from './useRecording';

/** "System default", then the devices. A saved device that is unplugged now keeps its place so the choice isn't silently lost. */
export function DeviceOptions({ devices, current }: { devices: AudioDevice[]; current: string | null }) {
  const { t } = useTranslation();
  return (
    <>
      <option value="">{t('settings.recording.systemDefault')}</option>
      {current && !devices.some((d) => stored(d) === current) && <option value={current}>{current.replace(/ \((input|output)\)$/, '')}</option>}
      {devices.map((d) => (
        <option key={d.name} value={stored(d)}>
          {d.name}
        </option>
      ))}
    </>
  );
}

export function MicPicker({ mode, id, className = '' }: { mode: 'before' | 'during'; id?: string; className?: string }) {
  const { t } = useTranslation();
  const { inputs, prefs, failed, setMic, reload } = useAudioDevices();
  const { status } = useRecording();
  const mutate = useMutate();
  // The choice while a switch runs (seconds on Bluetooth); null shows the open mic again.
  const [pending, setPending] = useState<string | null>(null);

  // `during` needs no saved prefs: DeviceOptions lists the open mic even if the device list failed.
  if (mode === 'before' && (failed || !prefs)) return null;

  const current = (mode === 'during' ? status.micDevice : prefs?.preferred_mic_device) ?? null;

  const choose = async (value: string) => {
    if (mode === 'before') return setMic(value || null);
    setPending(value);
    // A failure toasts and leaves `status.micDevice` as it was, so the select snaps back.
    await mutate(() => clueless.recording.switchMic(value || null));
    setPending(null);
    reload();
  };

  return (
    <Select
      id={id}
      aria-label={t('settings.recording.microphone')}
      className={className}
      disabled={pending !== null}
      value={pending ?? current ?? ''}
      // Focus covers the keyboard; a select that already has focus doesn't refire it, so the pointer reloads too.
      onFocus={reload}
      onPointerDown={reload}
      onChange={(e) => void choose(e.target.value)}
    >
      <DeviceOptions devices={inputs} current={current} />
    </Select>
  );
}
