/** Shim for `@tauri-apps/plugin-os` (see runtime.ts). The browser pretends to be macOS. */
import * as real from 'tauri-real/plugin-os';
import type { Arch, Family, OsType, Platform } from 'tauri-real/plugin-os';

import { inTauri } from './runtime';

export * from 'tauri-real/plugin-os';

export function platform(): Platform {
  return inTauri() ? real.platform() : 'macos';
}

export function type(): OsType {
  return inTauri() ? real.type() : 'macos';
}

export function family(): Family {
  return inTauri() ? real.family() : 'unix';
}

export function arch(): Arch {
  return inTauri() ? real.arch() : 'aarch64';
}

export function version(): string {
  return inTauri() ? real.version() : '15.0.0';
}

export function eol(): string {
  return inTauri() ? real.eol() : '\n';
}

export function exeExtension(): string {
  return inTauri() ? real.exeExtension() : '';
}

export async function locale(): Promise<string | null> {
  if (inTauri()) return real.locale();
  return typeof navigator !== 'undefined' ? navigator.language : null;
}

export async function hostname(): Promise<string | null> {
  return inTauri() ? real.hostname() : 'localhost';
}
