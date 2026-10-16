/**
 * UI translations. English is the default; Swedish is complete. Resources are
 * bundled (static export, no network). Add every new key to both locale files.
 */
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from './locales/en.json';
import sv from './locales/sv.json';

export const SUPPORTED_LANGUAGES = ['en', 'sv'] as const;
export type Language = (typeof SUPPORTED_LANGUAGES)[number];
export const DEFAULT_LANGUAGE: Language = 'en';

/** Preferences file shared with the Rust side (the tray reads `language`). */
const UI_STORE = 'ui.json';

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

if (!i18n.isInitialized) {
  void i18n.use(initReactI18next).init({
    resources: { en: { translation: en }, sv: { translation: sv } },
    lng: DEFAULT_LANGUAGE,
    fallbackLng: DEFAULT_LANGUAGE,
    interpolation: { escapeValue: false },
    returnNull: false,
  });
}

export async function loadSavedLanguage(): Promise<Language> {
  try {
    const { Store } = await import('@tauri-apps/plugin-store');
    const store = await Store.load(UI_STORE);
    const saved = await store.get<string>('language');
    return isLanguage(saved) ? saved : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

export async function setLanguage(language: Language): Promise<void> {
  await i18n.changeLanguage(language);
  if (typeof document !== 'undefined') document.documentElement.lang = language;
  try {
    const { Store } = await import('@tauri-apps/plugin-store');
    const store = await Store.load(UI_STORE);
    await store.set('language', language);
    await store.save();
    // The tray menu reads the same preference; rebuild it in the new language.
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('refresh_tray_menu');
  } catch (error) {
    console.warn('Could not save the language preference', error);
  }
}

export default i18n;
