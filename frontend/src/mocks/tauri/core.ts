/**
 * Shim for `@tauri-apps/api/core` (see runtime.ts).
 *
 * Inside Tauri every call goes to the real `invoke`. In a plain browser, Clueless
 * commands run against the in-memory mock (rejecting with `{ code, message }` like
 * Tauri does), and the legacy Meetily commands get harmless stub answers so the
 * existing screens render.
 */
import * as real from 'tauri-real/core';
import type { InvokeArgs, InvokeOptions } from 'tauri-real/core';

import { invokeCluelessMock, isCluelessCommand } from '../clueless-mock';
import { inTauri } from './runtime';

export * from 'tauri-real/core';

type Args = Record<string, unknown>;
type Stub = (args: Args) => unknown;

const DEMO_DIR = '/Users/demo/Library/Application Support/com.clueless.app';

const MEETINGS = [
  { id: 'meeting-demo-1', title: 'Launch sync', created_at: '2026-10-14T09:00:00.000Z', updated_at: '2026-10-14T09:45:00.000Z' },
  { id: 'meeting-demo-2', title: 'Veckomöte', created_at: '2026-10-15T13:00:00.000Z', updated_at: '2026-10-15T13:30:00.000Z' },
];

const meetingById = (args: Args) => MEETINGS.find((m) => m.id === args.meetingId) ?? MEETINGS[0];

const IDLE_RECORDING = {
  is_recording: false,
  is_paused: false,
  is_active: false,
  recording_duration: null,
  active_duration: null,
};

/** Legacy (Meetily) commands → sensible empty answers for the browser. */
const LEGACY: Record<string, Stub> = {
  // onboarding and app state
  get_onboarding_status: () => ({
    version: '1.0',
    completed: true,
    current_step: 4,
    model_status: { parakeet: 'downloaded', summary: 'downloaded' },
    last_updated: '2026-10-01T00:00:00.000Z',
  }),
  check_first_launch: () => false,
  save_onboarding_status_cmd: () => null,
  complete_onboarding: () => null,
  initialize_fresh_database: () => null,
  set_language_preference: () => null,
  get_database_directory: () => DEMO_DIR,
  open_database_folder: () => null,
  open_external_url: (args) => {
    if (typeof window !== 'undefined' && typeof args.url === 'string') window.open(args.url, '_blank', 'noopener');
    return null;
  },
  open_system_settings: () => null,
  hide_console: () => null,
  show_console: () => null,
  toggle_console: () => false,
  // meetings
  api_get_meetings: () => MEETINGS.map(({ id, title }) => ({ id, title })),
  api_get_meeting: (args) => ({ ...meetingById(args), transcripts: [] }),
  api_get_meeting_metadata: (args) => ({ ...meetingById(args), folder_path: `${DEMO_DIR}/meetings` }),
  api_get_meeting_transcripts: () => ({ transcripts: [], total_count: 0, has_more: false }),
  api_search_transcripts: () => [],
  api_delete_meeting: () => null,
  api_save_meeting_title: () => null,
  api_save_transcript: () => ({ meeting_id: MEETINGS[0].id }),
  get_meeting_folder_path: () => null,
  open_meeting_folder: () => null,
  // summaries
  api_get_summary: (args) => ({
    status: 'idle',
    meetingName: null,
    meeting_id: typeof args.meetingId === 'string' ? args.meetingId : '',
    start: null,
    end: null,
    data: null,
    error: null,
  }),
  api_process_transcript: () => ({ message: 'Summaries are not available in the browser mock', process_id: 'mock-process' }),
  api_cancel_summary: (args) => ({ cancelled: true, message: 'cancelled', meeting_id: String(args.meetingId ?? '') }),
  api_save_meeting_summary: () => null,
  api_list_templates: () => [],
  api_get_meeting_summary_language: () => null,
  api_save_meeting_summary_language: () => null,
  api_get_meeting_detected_summary_language: () => null,
  api_save_meeting_detected_summary_language: () => null,
  api_detect_transcript_summary_language: () => ({ language: null, reason: 'empty' }),
  api_get_auto_generate_setting: () => false,
  // model and transcript config
  api_get_model_config: () => ({ provider: 'builtin-ai', model: '', whisperModel: '', ollamaEndpoint: null }),
  api_save_model_config: () => null,
  api_get_transcript_config: () => ({ provider: 'parakeet', model: 'parakeet-tdt-0.6b-v3-int8' }),
  api_save_transcript_config: () => null,
  get_ollama_models: () => [],
  pull_ollama_model: () => null,
  delete_ollama_model: () => null,
  // built-in AI
  builtin_ai_list_models: () => [],
  builtin_ai_get_recommended_model: () => '',
  builtin_ai_is_model_ready: () => false,
  builtin_ai_get_available_summary_model: () => null,
  builtin_ai_get_model_info: () => null,
  builtin_ai_get_models_directory: () => `${DEMO_DIR}/models/llm`,
  builtin_ai_download_model: () => null,
  builtin_ai_cancel_download: () => null,
  builtin_ai_delete_model: () => null,
  // whisper and parakeet
  whisper_init: () => null,
  whisper_get_available_models: () => [],
  whisper_has_available_models: () => false,
  whisper_get_current_model: () => null,
  whisper_get_models_directory: () => `${DEMO_DIR}/models/whisper`,
  whisper_is_model_loaded: () => false,
  whisper_load_model: () => null,
  whisper_download_model: () => null,
  whisper_cancel_download: () => 'cancelled',
  whisper_delete_corrupted_model: () => '',
  whisper_validate_model_ready: () => '',
  whisper_transcribe_audio: () => '',
  parakeet_init: () => null,
  parakeet_get_available_models: () => [],
  parakeet_has_available_models: () => false,
  parakeet_get_current_model: () => null,
  parakeet_get_models_directory: () => `${DEMO_DIR}/models/parakeet`,
  parakeet_is_model_loaded: () => false,
  parakeet_load_model: () => null,
  parakeet_download_model: () => null,
  parakeet_retry_download: () => null,
  parakeet_cancel_download: () => 'cancelled',
  parakeet_delete_corrupted_model: () => '',
  parakeet_validate_model_ready: () => '',
  parakeet_transcribe_audio: () => '',
  open_models_folder: () => null,
  open_parakeet_models_folder: () => null,
  // recording
  get_recording_state: () => IDLE_RECORDING,
  is_recording: () => false,
  get_recording_meeting_name: () => null,
  get_transcript_history: () => [],
  get_transcription_status: () => ({ chunks_in_queue: 0, is_processing: false, last_activity_ms: 0 }),
  get_recording_preferences: () => ({
    save_folder: `${DEMO_DIR}/recordings`,
    auto_save: false,
    file_format: 'mp4',
    preferred_mic_device: null,
    preferred_system_device: null,
  }),
  set_recording_preferences: () => null,
  get_default_recordings_folder_path: () => `${DEMO_DIR}/recordings`,
  open_recordings_folder: () => null,
  start_recording: () => null,
  start_recording_with_devices_and_meeting: () => null,
  stop_recording: () => null,
  pause_recording: () => null,
  resume_recording: () => null,
  has_audio_checkpoints: () => false,
  cleanup_checkpoints: () => null,
  recover_audio_from_checkpoints: () => ({
    status: 'none',
    chunk_count: 0,
    estimated_duration_seconds: 0,
    message: 'Nothing to recover in the browser mock',
  }),
  // audio devices and permissions
  get_audio_devices: () => [],
  get_audio_backend_info: () => [],
  get_current_audio_backend: () => 'coreaudio',
  set_audio_backend: () => null,
  get_active_audio_output: () => ({ device_name: 'Browser', is_bluetooth: false, sample_rate: null, device_type: 'Output' }),
  start_audio_level_monitoring: () => null,
  stop_audio_level_monitoring: () => null,
  trigger_microphone_permission: () => false,
  trigger_system_audio_permission_command: () => false,
  // notifications
  get_notification_settings: () => null,
  set_notification_settings: () => null,
  // audio import and retranscription
  select_and_validate_audio_command: () => null,
  validate_audio_file_command: (args) => ({
    path: String(args.path ?? ''),
    filename: String(args.path ?? '').split('/').pop() ?? '',
    duration_seconds: 0,
    size_bytes: 0,
    format: 'unknown',
  }),
  start_import_audio_command: () => null,
  cancel_import_command: () => null,
  start_retranscription_command: () => null,
  cancel_retranscription_command: () => null,
  read_audio_file: () => [],
};

async function mockInvoke(cmd: string, args: Args): Promise<unknown> {
  if (isCluelessCommand(cmd)) return invokeCluelessMock(cmd, args);
  const stub = LEGACY[cmd];
  if (stub) return stub(args);
  if (cmd.startsWith('plugin:')) return null;
  console.debug(`[tauri-mock] no browser stub for command "${cmd}"; returning null`, args);
  return null;
}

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
