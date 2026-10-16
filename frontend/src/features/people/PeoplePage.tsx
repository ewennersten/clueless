'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UserPlus } from 'lucide-react';

import type { Person } from '@/bindings/Person';
import type { PersonInput } from '@/bindings/PersonInput';
import { useCluelessQuery, useMutate } from '@/features/data';
import { Button, Empty, Field, PageHeader, personName, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

const EMPTY: PersonInput = { displayName: '', aliases: [] };

function toInput(p: Person): PersonInput {
  return {
    displayName: p.displayName,
    organization: p.organization ?? undefined,
    email: p.email ?? undefined,
    aliases: p.aliases,
    notes: p.notes ?? undefined,
  };
}

function PersonForm({ person, onDone }: { person: Person | null; onDone: () => void }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [form, setForm] = useState<PersonInput>(person ? toInput(person) : EMPTY);
  const [aliases, setAliases] = useState((person?.aliases ?? []).join(', '));
  useEffect(() => {
    setForm(person ? toInput(person) : EMPTY);
    setAliases((person?.aliases ?? []).join(', '));
  }, [person]);
  const set = (key: keyof PersonInput) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const input = { ...form, aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean) };
        const saved = await mutate(() => (person ? clueless.people.update(person.id, input) : clueless.people.create(input)));
        if (saved) onDone();
      }}
    >
      <Field label={t('people.name')} htmlFor="person-name">
        <TextInput id="person-name" value={form.displayName} onChange={set('displayName')} />
      </Field>
      <Field label={t('people.organization')} htmlFor="person-org">
        <TextInput id="person-org" value={form.organization ?? ''} onChange={set('organization')} />
      </Field>
      <Field label={t('people.email')} htmlFor="person-email">
        <TextInput id="person-email" type="email" value={form.email ?? ''} onChange={set('email')} />
      </Field>
      <Field label={t('people.aliases')} htmlFor="person-aliases">
        <TextInput id="person-aliases" value={aliases} onChange={(e) => setAliases(e.target.value)} />
      </Field>
      <Field label={t('people.notes')} htmlFor="person-notes">
        <textarea
          id="person-notes"
          className="min-h-20 rounded border border-line-strong bg-surface-sunken p-2 text-sm text-fg"
          value={form.notes ?? ''}
          onChange={set('notes')}
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" variant="primary">
          {t('common.save')}
        </Button>
        {person && !person.isMe && (
          <Button
            variant="ghost"
            onClick={async () => {
              if (await mutate(() => clueless.people.delete(person.id))) onDone();
            }}
          >
            {t('common.delete')}
          </Button>
        )}
      </div>
    </form>
  );
}

export function PeoplePage() {
  const { t } = useTranslation();
  const { data: people = [], loading } = useCluelessQuery(() => clueless.people.list(), []);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const person = typeof selected === 'string' && selected !== 'new' ? people.find((p) => p.id === selected) ?? null : null;

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('people.title')}>
        <Button onClick={() => setSelected('new')}>
          <UserPlus aria-hidden className="h-4 w-4" />
          {t('people.add')}
        </Button>
      </PageHeader>
      <div className="flex min-h-0 flex-1">
        <ul className="w-72 shrink-0 overflow-y-auto border-r border-line" aria-label={t('people.title')}>
          {!loading && people.length === 0 && <Empty>{t('people.empty')}</Empty>}
          {people.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                aria-current={selected === p.id ? 'true' : undefined}
                className={`w-full px-4 py-2 text-left hover:bg-surface-hover ${selected === p.id ? 'bg-surface-selected' : ''}`}
                onClick={() => setSelected(p.id)}
              >
                <span className="block text-sm font-medium">{personName(p, t('people.me'))}</span>
                {p.organization && <span className="block text-xs text-fg-muted">{p.organization}</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="flex-1 overflow-y-auto p-6">
          {selected === null ? (
            <Empty>{t('people.select')}</Empty>
          ) : (
            <div className="max-w-md space-y-4">
              <h2 className="text-lg font-semibold">
                {selected === 'new' ? t('people.add') : personName(person ?? undefined, t('people.me'))}
              </h2>
              {person?.isMe && <p className="text-sm text-fg-muted">{t('people.meHint')}</p>}
              <PersonForm person={person} onDone={() => setSelected(null)} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
