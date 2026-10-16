/** Shim for `@tauri-apps/api/event` (see runtime.ts). In a browser nothing is ever emitted. */
import * as real from 'tauri-real/event';
import type { EventCallback, EventName, EventTarget, Options, UnlistenFn } from 'tauri-real/event';

import { inTauri } from './runtime';

export * from 'tauri-real/event';

const noop: UnlistenFn = () => {};

export async function listen<T>(event: EventName, handler: EventCallback<T>, options?: Options): Promise<UnlistenFn> {
  if (inTauri()) return real.listen<T>(event, handler, options);
  return noop;
}

export async function once<T>(event: EventName, handler: EventCallback<T>, options?: Options): Promise<UnlistenFn> {
  if (inTauri()) return real.once<T>(event, handler, options);
  return noop;
}

export async function emit<T>(event: string, payload?: T): Promise<void> {
  if (inTauri()) return real.emit<T>(event, payload);
}

export async function emitTo<T>(target: EventTarget | string, event: string, payload?: T): Promise<void> {
  if (inTauri()) return real.emitTo<T>(target, event, payload);
}
