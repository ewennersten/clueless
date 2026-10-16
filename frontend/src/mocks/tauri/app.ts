/** Shim for `@tauri-apps/api/app` (see runtime.ts). */
import * as real from 'tauri-real/app';

import { inTauri } from './runtime';

export * from 'tauri-real/app';

export async function getVersion(): Promise<string> {
  return inTauri() ? real.getVersion() : '0.1.0';
}

export async function getName(): Promise<string> {
  return inTauri() ? real.getName() : 'Clueless';
}

export async function getTauriVersion(): Promise<string> {
  return inTauri() ? real.getTauriVersion() : '2.0.0';
}

export async function getIdentifier(): Promise<string> {
  return inTauri() ? real.getIdentifier() : 'com.clueless.app';
}
