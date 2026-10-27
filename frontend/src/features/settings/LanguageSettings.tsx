'use client';

import { useTranslation } from 'react-i18next';

import { Select } from '@/features/ui';
import { isLanguage, setLanguage, SUPPORTED_LANGUAGES } from '@/i18n';
import { Section } from './Section';

export function LanguageSettings() {
  const { t, i18n } = useTranslation();
  return (
    <Section id="language" title={t('settings.language')} hint={t('settings.languageHint')}>
      <Select
        aria-label={t('settings.language')}
        value={i18n.language}
        onChange={(e) => isLanguage(e.target.value) && void setLanguage(e.target.value)}
      >
        {SUPPORTED_LANGUAGES.map((lang) => (
          <option key={lang} value={lang}>
            {t(`languages.${lang}`)}
          </option>
        ))}
      </Select>
    </Section>
  );
}
