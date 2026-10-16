/**
 * Shared by the Tauri shims in this folder. In development, next.config.js aliases
 * the public `@tauri-apps/*` specifiers to these shims; the real modules stay
 * reachable as `tauri-real/*`. Each shim decides per call: inside Tauri it delegates
 * to the real module, in a plain browser it answers from the mock.
 *
 * Never touch `window` at module load: these modules are also evaluated during SSR.
 */
export function inTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** localStorage, or null when it is unavailable (SSR, privacy mode). */
export function browserStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}
