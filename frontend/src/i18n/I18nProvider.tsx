'use client';

import { useEffect, type ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';

import i18n, { loadSavedLanguage } from './index';

export function I18nProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    let cancelled = false;
    void loadSavedLanguage().then((language) => {
      if (cancelled) return;
      void i18n.changeLanguage(language);
      document.documentElement.lang = language;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return <I18nextProvider i18n={i18n}>{children}</I18nextProvider>;
}
