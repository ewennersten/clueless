/**
 * Shim for `@tauri-apps/plugin-store` (see runtime.ts). Inside Tauri, `Store.load`
 * returns the real store. In a browser a store is a JSON object in localStorage under
 * `clueless.mock.store:<path>`.
 */
import * as real from 'tauri-real/plugin-store';
import type { StoreOptions } from 'tauri-real/plugin-store';

import { browserStorage, inTauri } from './runtime';

export type { StoreOptions } from 'tauri-real/plugin-store';

type UnlistenFn = () => void;
type ChangeListener = (key: string, value: unknown) => void;

const open = new Map<string, Store>();

function storageKey(path: string) {
  return `clueless.mock.store:${path}`;
}

export class Store {
  private data: Record<string, unknown>;
  private readonly listeners = new Set<ChangeListener>();

  private constructor(
    private readonly path: string,
    private readonly options?: StoreOptions,
  ) {
    this.data = this.read();
  }

  private read(): Record<string, unknown> {
    let saved: Record<string, unknown> = {};
    try {
      const raw = browserStorage()?.getItem(storageKey(this.path));
      if (raw) saved = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      saved = {};
    }
    return { ...(this.options?.defaults ?? {}), ...saved };
  }

  private changed(key: string, value: unknown) {
    if (this.options?.autoSave !== false) void this.save();
    for (const listener of this.listeners) listener(key, value);
  }

  static async load(path: string, options?: StoreOptions): Promise<Store> {
    if (inTauri()) return (await real.Store.load(path, options)) as unknown as Store;
    let store = open.get(path);
    if (!store) {
      store = new Store(path, options);
      open.set(path, store);
    }
    return store;
  }

  static async get(path: string): Promise<Store | null> {
    if (inTauri()) return (await real.Store.get(path)) as unknown as Store | null;
    return open.get(path) ?? null;
  }

  async set(key: string, value: unknown): Promise<void> {
    this.data[key] = value;
    this.changed(key, value);
  }

  async get<T>(key: string): Promise<T | undefined> {
    return this.data[key] as T | undefined;
  }

  async has(key: string): Promise<boolean> {
    return Object.prototype.hasOwnProperty.call(this.data, key);
  }

  async delete(key: string): Promise<boolean> {
    if (!(await this.has(key))) return false;
    delete this.data[key];
    this.changed(key, undefined);
    return true;
  }

  async clear(): Promise<void> {
    for (const key of Object.keys(this.data)) await this.delete(key);
  }

  async reset(): Promise<void> {
    this.data = { ...(this.options?.defaults ?? {}) };
    if (this.options?.autoSave !== false) await this.save();
  }

  async keys(): Promise<string[]> {
    return Object.keys(this.data);
  }

  async values<T>(): Promise<T[]> {
    return Object.values(this.data) as T[];
  }

  async entries<T>(): Promise<Array<[key: string, value: T]>> {
    return Object.entries(this.data) as Array<[string, T]>;
  }

  async length(): Promise<number> {
    return Object.keys(this.data).length;
  }

  async reload(): Promise<void> {
    this.data = this.read();
  }

  async save(): Promise<void> {
    try {
      browserStorage()?.setItem(storageKey(this.path), JSON.stringify(this.data));
    } catch {
      // Storage full or unavailable: the store keeps working in memory.
    }
  }

  async onKeyChange<T>(key: string, cb: (value: T | undefined) => void): Promise<UnlistenFn> {
    return this.onChange<T>((changedKey, value) => {
      if (changedKey === key) cb(value);
    });
  }

  async onChange<T>(cb: (key: string, value: T | undefined) => void): Promise<UnlistenFn> {
    const listener: ChangeListener = (key, value) => cb(key, value as T | undefined);
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async close(): Promise<void> {
    open.delete(this.path);
  }
}

export async function load(path: string, options?: StoreOptions): Promise<Store> {
  return Store.load(path, options);
}

export async function getStore(path: string): Promise<Store | null> {
  return Store.get(path);
}

/** A store that loads itself on first use. */
export class LazyStore {
  private store?: Promise<Store>;

  constructor(
    private readonly path: string,
    private readonly options?: StoreOptions,
  ) {}

  private get loaded(): Promise<Store> {
    this.store ??= Store.load(this.path, this.options);
    return this.store;
  }

  async init(): Promise<void> {
    await this.loaded;
  }
  async set(key: string, value: unknown) {
    return (await this.loaded).set(key, value);
  }
  async get<T>(key: string) {
    return (await this.loaded).get<T>(key);
  }
  async has(key: string) {
    return (await this.loaded).has(key);
  }
  async delete(key: string) {
    return (await this.loaded).delete(key);
  }
  async clear() {
    return (await this.loaded).clear();
  }
  async reset() {
    return (await this.loaded).reset();
  }
  async keys() {
    return (await this.loaded).keys();
  }
  async values<T>() {
    return (await this.loaded).values<T>();
  }
  async entries<T>() {
    return (await this.loaded).entries<T>();
  }
  async length() {
    return (await this.loaded).length();
  }
  async reload() {
    return (await this.loaded).reload();
  }
  async save() {
    return (await this.loaded).save();
  }
  async onKeyChange<T>(key: string, cb: (value: T | undefined) => void) {
    return (await this.loaded).onKeyChange<T>(key, cb);
  }
  async onChange<T>(cb: (key: string, value: T | undefined) => void) {
    return (await this.loaded).onChange<T>(cb);
  }
  async close() {
    return (await this.loaded).close();
  }
}
