/** Shim for `@tauri-apps/api/path` (see runtime.ts). Browser paths are plausible macOS paths. */
import * as real from 'tauri-real/path';

import { inTauri } from './runtime';

export * from 'tauri-real/path';

const HOME = '/Users/demo';
const APP_DATA = `${HOME}/Library/Application Support/com.clueless.app`;

export async function homeDir(): Promise<string> {
  return inTauri() ? real.homeDir() : HOME;
}

export async function appDataDir(): Promise<string> {
  return inTauri() ? real.appDataDir() : APP_DATA;
}

export async function appLocalDataDir(): Promise<string> {
  return inTauri() ? real.appLocalDataDir() : APP_DATA;
}

export async function appConfigDir(): Promise<string> {
  return inTauri() ? real.appConfigDir() : APP_DATA;
}

export async function appCacheDir(): Promise<string> {
  return inTauri() ? real.appCacheDir() : `${HOME}/Library/Caches/com.clueless.app`;
}

export async function appLogDir(): Promise<string> {
  return inTauri() ? real.appLogDir() : `${HOME}/Library/Logs/com.clueless.app`;
}

export async function documentDir(): Promise<string> {
  return inTauri() ? real.documentDir() : `${HOME}/Documents`;
}

export async function downloadDir(): Promise<string> {
  return inTauri() ? real.downloadDir() : `${HOME}/Downloads`;
}

export async function join(...paths: string[]): Promise<string> {
  if (inTauri()) return real.join(...paths);
  return paths
    .filter((p) => p.length > 0)
    .join('/')
    .replace(/\/{2,}/g, '/');
}
