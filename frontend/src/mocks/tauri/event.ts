/** Shim for `@tauri-apps/api/event` (see runtime.ts). In a browser only mocked commands emit (`mockEmit`). */
import * as real from 'tauri-real/event';
import type { EventCallback, EventName, EventTarget, Options, UnlistenFn } from 'tauri-real/event';

import { inTauri } from './runtime';

export * from 'tauri-real/event';

const noop: UnlistenFn = () => {};

/** Browser only: listeners that mocked commands can reach with `mockEmit`. */
const listeners = new Map<string, Set<EventCallback<never>>>();

/** True when a listener got it. */
export function mockEmit(event: string, payload: unknown): boolean {
  const set = listeners.get(event);
  set?.forEach((handler) => (handler as EventCallback<unknown>)({ event, id: 0, payload }));
  return !!set?.size;
}

// Tests: window.__mockEmit(event, payload) plays an event from Rust.
if (typeof window !== 'undefined' && !inTauri()) (window as unknown as { __mockEmit: typeof mockEmit }).__mockEmit = mockEmit;

export async function listen<T>(event: EventName, handler: EventCallback<T>, options?: Options): Promise<UnlistenFn> {
  if (inTauri()) return real.listen<T>(event, handler, options);
  const set = listeners.get(event) ?? new Set();
  set.add(handler as EventCallback<never>);
  listeners.set(event, set);
  return () => {
    set.delete(handler as EventCallback<never>);
  };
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
