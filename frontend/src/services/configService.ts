/**
 * Configuration Service
 *
 * Handles all configuration-related Tauri backend calls.
 * Pure 1-to-1 wrapper - no error handling changes, exact same behavior as direct invoke calls.
 */

import { invoke } from '@tauri-apps/api/core';
import type { TranscriptModelProps } from '@/components/TranscriptSettings';

export const DEFAULT_TRANSCRIPT_MODEL_CONFIG: TranscriptModelProps = {
  provider: 'parakeet',
  model: 'parakeet-tdt-0.6b-v3-int8',
};

/**
 * Normalize a saved transcript config. Older configs may name a cloud provider
 * that no longer exists; those fall back to the default local engine (Parakeet).
 */
export function normalizeTranscriptConfig(
  config: { provider?: string | null; model?: string | null } | null | undefined
): TranscriptModelProps {
  if (config?.provider === 'localWhisper' || config?.provider === 'parakeet') {
    return {
      provider: config.provider,
      model: config.model || DEFAULT_TRANSCRIPT_MODEL_CONFIG.model,
    };
  }
  return { ...DEFAULT_TRANSCRIPT_MODEL_CONFIG };
}

/** Local summary providers: Ollama and the built-in engine (llama sidecar). */
export type SummaryProvider = 'ollama' | 'builtin-ai';

export const DEFAULT_SUMMARY_PROVIDER: SummaryProvider = 'builtin-ai';

export function isSummaryProvider(value: unknown): value is SummaryProvider {
  return value === 'ollama' || value === 'builtin-ai';
}

export interface ModelConfig {
  provider: SummaryProvider;
  model: string;
  whisperModel: string;
  ollamaEndpoint?: string | null;
}

/**
 * Normalize a saved summary config. Older configs may name a cloud provider
 * that no longer exists; those fall back to the built-in engine with no model
 * selected (the built-in model manager picks/asks for one).
 */
export function normalizeModelConfig<T extends { provider?: unknown; model?: string | null }>(
  config: T
): Omit<T, 'provider'> & { provider: SummaryProvider } {
  if (isSummaryProvider(config.provider)) {
    return config as Omit<T, 'provider'> & { provider: SummaryProvider };
  }
  return { ...config, provider: DEFAULT_SUMMARY_PROVIDER, model: '' };
}

export interface RecordingPreferences {
  preferred_mic_device: string | null;
  preferred_system_device: string | null;
}

/**
 * Configuration Service
 * Singleton service for managing app configuration
 */
export class ConfigService {
  /**
   * Get saved transcript model configuration
   * @returns Promise with { provider, model }
   */
  async getTranscriptConfig(): Promise<TranscriptModelProps | null> {
    const config = await invoke<TranscriptModelProps | null>('api_get_transcript_config');
    return config ? normalizeTranscriptConfig(config) : null;
  }

  /**
   * Get saved summary model configuration
   * @returns Promise with { provider, model, whisperModel, ollamaEndpoint }
   */
  async getModelConfig(): Promise<ModelConfig | null> {
    const config = await invoke<ModelConfig | null>('api_get_model_config');
    return config ? normalizeModelConfig(config) : null;
  }

  /**
   * Get saved audio device preferences
   * @returns Promise with { preferred_mic_device, preferred_system_device }
   */
  async getRecordingPreferences(): Promise<RecordingPreferences> {
    return invoke<RecordingPreferences>('get_recording_preferences');
  }
}

// Export singleton instance
export const configService = new ConfigService();
