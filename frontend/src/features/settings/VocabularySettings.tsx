'use client';

import { X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useCluelessQuery, useMutate } from '@/features/data';
import { Button, IconButton, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';
import { Section } from './Section';

/** The words and names the fine transcription pass is told to expect (one list for all meetings). */
export function VocabularySettings() {
  const { t } = useTranslation();
  const mutate = useMutate();
  const { data } = useCluelessQuery(() => clueless.vocabulary.list(), []);
  const [text, setText] = useState('');

  const add = async () => {
    if (!text.trim()) return;
    // A refused word (empty, already listed) stays in the field so it can be fixed.
    if (await mutate(() => clueless.vocabulary.add(text))) setText('');
  };

  return (
    <Section id="word-list" title={t('settings.wordList.title')} hint={t('settings.wordList.hint')}>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <TextInput
          aria-label={t('settings.wordList.new')}
          className="min-w-0 flex-1 sm:w-72 sm:flex-none"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit">{t('common.add')}</Button>
      </form>
      {data && data.entries.length > 0 && (
        <ul className="flex flex-col gap-1">
          {data.entries.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 py-0.5 pl-3 pr-1 text-sm">
              <span className="min-w-0 break-words">{entry.text}</span>
              <IconButton
                aria-label={t('settings.wordList.remove', { text: entry.text })}
                title={t('settings.wordList.remove', { text: entry.text })}
                onClick={() => void mutate(() => clueless.vocabulary.delete(entry.id))}
              >
                <X size={14} aria-hidden />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
      {data && data.leftOut.length > 0 && (
        <p className="text-sm text-fg-subtle">
          {t('settings.wordList.leftOut', { count: data.leftOut.length, words: data.leftOut.join(', ') })}
        </p>
      )}
    </Section>
  );
}
