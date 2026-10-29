'use client';

import { useCallback, useEffect, useState } from 'react';

import { audioDevices, type AudioDevice, type DevicePrefs } from '@/lib/desktop';

/** A stored device is "Name (input)" or "Name (output)"; the selects show the plain name. */
export const stored = (device: AudioDevice) => `${device.name} (${device.device_type.toLowerCase()})`;

/** The audio devices and the saved choice of microphone and system audio. */
export function useAudioDevices() {
  const [devices, setDevices] = useState<AudioDevice[]>([]);
  const [prefs, setPrefs] = useState<DevicePrefs>();
  const [failed, setFailed] = useState(false);

  /** Also called when a picker opens, so a headset plugged in since appears. */
  const reload = useCallback(() => {
    void Promise.all([audioDevices.list(), audioDevices.getPrefs()])
      .then(([list, saved]) => {
        setDevices(list);
        setPrefs(saved);
        setFailed(false);
      })
      .catch((e) => {
        console.error(e);
        setFailed(true);
      });
  }, []);
  useEffect(reload, [reload]);

  const choose = async (field: 'preferred_mic_device' | 'preferred_system_device', value: string | null) => {
    if (!prefs) return;
    const next = { ...prefs, [field]: value || null };
    setPrefs(next);
    try {
      await audioDevices.setPrefs(next);
    } catch (e) {
      console.error(e);
      setFailed(true);
    }
  };

  return {
    inputs: devices.filter((d) => d.device_type === 'Input'),
    outputs: devices.filter((d) => d.device_type === 'Output'),
    prefs,
    failed,
    setMic: (value: string | null) => choose('preferred_mic_device', value),
    setSystem: (value: string | null) => choose('preferred_system_device', value),
    reload,
  };
}
