'use client';

import { useTranslation } from 'react-i18next';

import { isLanguage, setLanguage, SUPPORTED_LANGUAGES } from '@/i18n';

export function LanguageSettings() {
  const { t, i18n } = useTranslation();
  return (
    <section aria-labelledby="language-heading" className="space-y-2">
      <h3 id="language-heading" className="text-lg font-semibold">
        {t('settings.language')}
      </h3>
      <p className="text-sm text-fg-muted">{t('settings.languageHint')}</p>
      <select
        aria-label={t('settings.language')}
        className="rounded border border-line-strong bg-surface-sunken px-2 py-1 text-sm text-fg"
        value={i18n.language}
        onChange={(e) => isLanguage(e.target.value) && void setLanguage(e.target.value)}
      >
        {SUPPORTED_LANGUAGES.map((lang) => (
          <option key={lang} value={lang}>
            {t(`languages.${lang}`)}
          </option>
        ))}
      </select>
    </section>
  );
}
