/**
 * Shim for `@tauri-apps/api/core` (see runtime.ts).
 *
 * Inside Tauri every call goes to the real `invoke`. In a plain browser, Clueless
 * commands run against the in-memory mock (rejecting with `{ code, message }` like
 * Tauri does), and the desktop-only commands in `DESKTOP` get stub answers.
 */
import * as real from 'tauri-real/core';
import type { InvokeArgs, InvokeOptions } from 'tauri-real/core';

import type { MeetingPrefs } from '@/bindings/MeetingPrefs';
import type { ModelStatus } from '@/bindings/ModelStatus';
import { invokeCluelessMock, isCluelessCommand } from '../clueless-mock';
import { MOCK_AUDIO_DEVICES, mockDevicePrefs, mockMeetingPrefs } from '../meeting-prefs';
import { mockEmit } from './event';
import { inTauri } from './runtime';

export * from 'tauri-real/core';

type Args = Record<string, unknown>;
type Stub = (args: Args) => unknown;

const MEETING_MODELS: ModelStatus[] = [
  { name: 'pianissimo-sv-int8', kind: 'live', sizeMb: 922, downloaded: true, license: 'CC BY 4.0' },
  { name: 'parakeet-tdt-0.6b-v3-int8', kind: 'live', sizeMb: 670, downloaded: true, license: 'CC BY 4.0' },
  { name: 'kb-whisper-large-q5_0', kind: 'fine', sizeMb: 1031, downloaded: true, license: 'Apache-2.0' },
  { name: 'kb-whisper-medium-q5_0', kind: 'fine', sizeMb: 514, downloaded: false, license: 'Apache-2.0' },
  { name: 'large-v3-turbo', kind: 'fine', sizeMb: 1549, downloaded: true, license: 'MIT' },
];

// Same names and sizes as the Rust catalog (summary_engine/models.rs).
const BUILTIN_MODELS = [
  { name: 'qwen3.5:9b', display_name: 'Qwen 3.5 9B', status: { type: 'not_downloaded' }, size_mb: 5417 },
  { name: 'gemma4:12b', display_name: 'Gemma 4 12B (Recommended)', status: { type: 'available' }, size_mb: 6653 },
  { name: 'qwen3.5:4b', display_name: 'Qwen 3.5 4B (small, below the quality gate)', status: { type: 'available' }, size_mb: 2614 },
];

let summaryConfig = { provider: 'builtin-ai', model: 'gemma4:12b', whisperModel: '', ollamaEndpoint: null as string | null };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** localhost, 127.x.x.x and ::1 are local, as in `is_loopback_endpoint` (Rust). */
function isLoopback(endpoint: string): boolean {
  try {
    const host = new URL(endpoint.trim()).hostname.toLowerCase();
    return host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host);
  } catch {
    return false;
  }
}

/** Commands that only exist in the desktop app → answers for the browser. */
const DESKTOP: Record<string, Stub> = {
  // meeting preferences and models
  meeting_prefs_get: () => mockMeetingPrefs.current,
  meeting_prefs_set: (args) => {
    mockMeetingPrefs.current = args.prefs as MeetingPrefs;
    return null;
  },
  meeting_models_status: () => MEETING_MODELS,
  meeting_model_download: async (args) => {
    const model = MEETING_MODELS.find((m) => m.name === args.name);
    const event = model?.kind === 'fine' ? 'model-download-progress' : 'parakeet-model-download-progress';
    for (const progress of [30, 70]) {
      mockEmit(event, { modelName: args.name, progress });
      await sleep(250);
    }
    if (model) model.downloaded = true;
    return null;
  },
  // summary model
  api_get_model_config: () => summaryConfig,
  api_save_model_config: (args) => {
    summaryConfig = {
      provider: args.provider as string,
      model: args.model as string,
      whisperModel: args.whisperModel as string,
      ollamaEndpoint: (args.ollamaEndpoint as string | null) ?? null,
    };
    return null;
  },
  get_ollama_models: () => [
    { name: 'llama3.2:3b', id: 'a80c4f17acd5', size: '2.0 GB', modified: '2026-09-02' },
    { name: 'gemma3:4b', id: 'a2af6cc3eb7f', size: '3.3 GB', modified: '2026-09-02' },
  ],
  ollama_is_local_endpoint: (args) => isLoopback(String(args.endpoint)),
  // As summary_model_ready (Rust): a built-in model must be downloaded; Ollama is not checked.
  summary_model_ready: () =>
    summaryConfig.provider === 'ollama'
      ? summaryConfig.model !== ''
      : BUILTIN_MODELS.some((m) => m.name === summaryConfig.model && m.status.type === 'available'),
  builtin_ai_list_models: () => BUILTIN_MODELS,
  builtin_ai_download_model: async (args) => {
    const model = BUILTIN_MODELS.find((m) => m.name === args.modelName);
    for (const progress of [40, 80]) {
      mockEmit('builtin-ai-download-progress', { model: args.modelName, progress, status: 'downloading' });
      await sleep(250);
    }
    if (model) model.status = { type: 'available' };
    mockEmit('builtin-ai-download-progress', { model: args.modelName, progress: 100, status: 'completed' });
    return null;
  },
  // recording devices (recording itself is a Clueless command, see clueless-mock.ts)
  // Tests: window.__cluelessMockPlugged = [device, …] adds devices plugged in after the page loaded.
  get_audio_devices: () => [...MOCK_AUDIO_DEVICES, ...((globalThis as { __cluelessMockPlugged?: unknown[] }).__cluelessMockPlugged ?? [])],
  get_recording_preferences: () => mockDevicePrefs.current,
  // Tests: the answers given on the mic prompt banner.
  mic_prompt_answer: (args) => {
    const w = globalThis as { __micPromptAnswers?: unknown[] };
    (w.__micPromptAnswers ??= []).push(args.answer);
    return null;
  },
  // There is no tray in the browser.
  refresh_tray_menu: () => null,
  set_recording_preferences: (args) => {
    mockDevicePrefs.current = args.preferences as typeof mockDevicePrefs.current;
    return null;
  },
};

async function mockInvoke(cmd: string, args: Args): Promise<unknown> {
  if (isCluelessCommand(cmd)) return invokeCluelessMock(cmd, args);
  const stub = DESKTOP[cmd];
  if (stub) return stub(args);
  if (cmd.startsWith('plugin:')) return null;
  // Loud on purpose: a command without a stub must fail the e2e tests, not answer null.
  throw new Error(`[tauri-mock] no browser stub for command "${cmd}" (add it to DESKTOP or the Clueless mock)`);
}

// Tests: window.__mockInvoke(cmd, args) answers a command as the page would, e.g. to seed preferences.
if (typeof window !== 'undefined' && !inTauri()) (window as unknown as { __mockInvoke: typeof mockInvoke }).__mockInvoke = mockInvoke;

export async function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  if (inTauri()) return real.invoke<T>(cmd, args, options);
  const plain = args && !(args instanceof ArrayBuffer) && !ArrayBuffer.isView(args) && !Array.isArray(args) ? (args as Args) : {};
  return (await mockInvoke(cmd, plain)) as T;
}

export function convertFileSrc(filePath: string, protocol = 'asset'): string {
  return inTauri() ? real.convertFileSrc(filePath, protocol) : filePath;
}

export function isTauri(): boolean {
  return inTauri();
}
