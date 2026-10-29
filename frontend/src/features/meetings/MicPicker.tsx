'use client';

/**
 * The microphone select. `before`: the saved choice, used by the next recording.
 * `during`: the microphone the running recording has open; a change switches it live.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMutate } from '@/features/data';
import { Select, type SelectOption } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';
import type { AudioDevice } from '@/lib/desktop';
import { stored, useAudioDevices } from './useAudioDevices';
import { useRecording } from './useRecording';

/** "System default", then the devices. A saved device that is unplugged now keeps its place so the choice isn't silently lost. */
export function deviceOptions(devices: AudioDevice[], current: string | null, systemDefault: string): SelectOption[] {
  return [
    { value: '', label: systemDefault },
    ...(current && !devices.some((d) => stored(d) === current) ? [{ value: current, label: current.replace(/ \((input|output)\)$/, '') }] : []),
    ...devices.map((d) => ({ value: stored(d), label: d.name })),
  ];
}

export function MicPicker({ mode, id, className = '' }: { mode: 'before' | 'during'; id?: string; className?: string }) {
  const { t } = useTranslation();
  const { inputs, prefs, failed, setMic, reload } = useAudioDevices();
  const { status } = useRecording();
  const mutate = useMutate();
  // The choice while a switch runs (seconds on Bluetooth); null shows the open mic again.
  const [pending, setPending] = useState<string | null>(null);

  // `during` needs no saved prefs: deviceOptions lists the open mic even if the device list failed.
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
      // Reload on open, so a headset plugged in since shows up in this same open list.
      onOpenChange={(open) => open && reload()}
      onValueChange={(value) => void choose(value)}
      options={deviceOptions(inputs, current, t('settings.recording.systemDefault'))}
    />
  );
}
