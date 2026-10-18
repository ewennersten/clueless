'use client';

/**
 * The people registry: a searchable list (Me first) and a detail panel whose fields
 * save as you leave them, with the tasks assigned to that person. `?id=me` (the
 * avatar in the title bar) opens Me.
 */
import * as Popover from '@radix-ui/react-popover';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, Trash2, UserPlus, X } from 'lucide-react';

import type { Person } from '@/bindings/Person';
import type { PersonInput } from '@/bindings/PersonInput';
import { colorKey } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { Avatar, CompleteCheck } from '@/features/tasks/TaskCard';
import { TaskPanel } from '@/features/tasks/TaskPanel';
import { useSetCompleted } from '@/features/tasks/useSetCompleted';
import { Button, PageHeader, personName, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

const LABEL = 'type-micro text-fg-subtle';

function toInput(p: Person): PersonInput {
  return {
    displayName: p.displayName,
    organization: p.organization ?? undefined,
    email: p.email ?? undefined,
    aliases: p.aliases,
    notes: p.notes ?? undefined,
  };
}

function TextField({
  label,
  value,
  onSave,
  type = 'text',
  multiline = false,
}: {
  label: string;
  value: string;
  onSave: (next: string) => void;
  type?: string;
  multiline?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const save = () => draft !== value && onSave(draft);
  return (
    <label className="flex flex-col gap-1">
      <span className={LABEL}>{label}</span>
      {multiline ? (
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          className="min-h-24 resize-y rounded-input border border-line-strong bg-surface-2 px-2.5 py-1.5 leading-[19px] text-fg focus:border-focus focus-visible:outline-1 focus-visible:outline-offset-0"
        />
      ) : (
        <TextInput type={type} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      )}
    </label>
  );
}

function Aliases({ aliases, onSave }: { aliases: string[]; onSave: (next: string[]) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');
  const add = () => {
    const alias = draft.trim();
    if (alias && !aliases.includes(alias)) onSave([...aliases, alias]);
    setDraft('');
  };
  return (
    <div className="flex flex-col gap-1">
      <span className={LABEL}>{t('people.aliasesLabel')}</span>
      <div className="flex min-h-[30px] flex-wrap items-center gap-1.5 rounded-input border border-line-strong bg-surface-2 px-1.5 py-1 focus-within:border-focus">
        {aliases.map((alias) => (
          <span key={alias} className="inline-flex h-[22px] items-center gap-1 rounded-full bg-surface-4 pl-2 pr-1 text-[12px] font-semibold">
            {alias}
            <button
              type="button"
              aria-label={t('people.removeAlias', { alias })}
              onClick={() => onSave(aliases.filter((a) => a !== alias))}
              className="flex h-4 w-4 items-center justify-center rounded-full hover:bg-surface-3"
            >
              <X aria-hidden className="h-3 w-3" strokeWidth={2} />
            </button>
          </span>
        ))}
        <input
          aria-label={t('people.addAlias')}
          placeholder={t('people.addAlias')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={add}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add();
            }
          }}
          className="h-[22px] min-w-[120px] flex-1 bg-transparent px-1 text-fg outline-none placeholder:text-fg-subtle"
        />
      </div>
      <span className="text-[12px] text-fg-subtle">{t('people.aliasesHint')}</span>
    </div>
  );
}

function AssignedTasks({ person, onOpen }: { person: Person; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const { data: tasks = [] } = useCluelessQuery(() => clueless.tasks.list({ assigneePersonId: person.id, includeCompleted: false }), [person.id]);
  const { data: boards = [] } = useCluelessQuery(() => clueless.boards.list(true), []);
  const setCompleted = useSetCompleted();
  return (
    <section aria-labelledby="assigned-heading" className="flex flex-col gap-1.5">
      <h3 id="assigned-heading" className="flex items-center gap-2 text-[13px] font-[650] text-fg-muted">
        {t('people.assigned')}
        <span className="type-count">{tasks.length}</span>
      </h3>
      {tasks.length === 0 && <p className="text-[12px] text-fg-subtle">{t('people.noAssigned')}</p>}
      {tasks.map((card) => (
        <div key={card.task.id} className="flex h-9 items-center gap-2 rounded-lg px-1.5 hover:bg-surface-2">
          <CompleteCheck done={false} title={card.task.title} onToggle={() => void setCompleted(card.task.id, card.task.title, true)} />
          <button type="button" onClick={() => onOpen(card.task.id)} className="min-w-0 flex-1 truncate text-left font-medium">
            {card.task.title}
          </button>
          <span className="flex items-end gap-[3px]">
            {card.memberships.map((m) => {
              const board = boards.find((b) => b.id === m.boardId);
              return board ? <span key={m.boardId} title={board.name} data-color={colorKey(board.colorKey)} className="h-2.5 w-4 rounded-t bg-board-mark" /> : null;
            })}
          </span>
        </div>
      ))}
    </section>
  );
}

function Detail({ person, onDeleted, onOpenTask }: { person: Person; onDeleted: () => void; onOpenTask: (id: string) => void }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const save = (patch: Partial<PersonInput>) => mutate(() => clueless.people.update(person.id, { ...toInput(person), ...patch }));
  const name = personName(person, t('people.me'));
  return (
    <div className="flex max-w-[640px] flex-col gap-5">
      <div className="flex items-center gap-4">
        <Avatar person={person} size={56} />
        <div className="flex min-w-0 flex-col">
          <h2 className="truncate font-display text-[28px] font-bold leading-8 [font-variation-settings:'wdth'_85]">{name}</h2>
          {person.organization && <span className="text-fg-muted">{person.organization}</span>}
        </div>
      </div>
      {person.isMe && <p className="rounded-lg bg-surface-2 px-3 py-2 text-[12px] text-fg-muted">{t('people.meHint')}</p>}
      <div className="grid grid-cols-2 gap-3">
        <TextField label={t('people.name')} value={person.displayName} onSave={(displayName) => displayName.trim() && void save({ displayName })} />
        <TextField label={t('people.organization')} value={person.organization ?? ''} onSave={(organization) => void save({ organization: organization || undefined })} />
        <TextField label={t('people.email')} type="email" value={person.email ?? ''} onSave={(email) => void save({ email: email || undefined })} />
      </div>
      <Aliases aliases={person.aliases} onSave={(aliases) => void save({ aliases })} />
      <TextField label={t('people.notes')} multiline value={person.notes ?? ''} onSave={(notes) => void save({ notes: notes || undefined })} />
      <AssignedTasks person={person} onOpen={onOpenTask} />
      {!person.isMe && (
        <div className="flex items-center gap-3 border-t border-line pt-3">
          <span className="flex-1 text-[12px] text-fg-subtle">{t('people.deleteHint')}</span>
          <Popover.Root>
            <Popover.Trigger asChild>
              <Button size="sm" variant="ghost">
                <Trash2 aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
                {t('people.delete')}
              </Button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" sideOffset={4} className="z-50 flex w-[240px] flex-col gap-2 rounded-tab border border-line-strong bg-surface-2 p-2.5 shadow-block">
                <span className="text-[12px] text-fg-muted">{t('people.deleteConfirm', { name })}</span>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={async () => {
                    if (await mutate(() => clueless.people.delete(person.id))) onDeleted();
                  }}
                >
                  {t('people.delete')}
                </Button>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      )}
    </div>
  );
}

export function PeoplePage() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useSearchParams();
  const mutate = useMutate();
  const { data: people = [] } = useCluelessQuery(() => clueless.people.list(), []);
  const [query, setQuery] = useState('');
  const [openTask, setOpenTask] = useState<string | null>(null);
  const meLabel = t('people.me');

  const sorted = useMemo(
    () =>
      [...people].sort((a, b) => (a.isMe ? -1 : b.isMe ? 1 : a.displayName.localeCompare(b.displayName))),
    [people],
  );
  const q = query.toLowerCase();
  const shown = sorted.filter(
    (p) =>
      personName(p, meLabel).toLowerCase().includes(q) ||
      (p.organization ?? '').toLowerCase().includes(q) ||
      p.aliases.some((a) => a.toLowerCase().includes(q)),
  );
  const wanted = params.get('id');
  const selected = wanted === 'me' ? sorted.find((p) => p.isMe) : (sorted.find((p) => p.id === wanted) ?? sorted[0]);
  const select = (id: string) => router.replace(`/people?id=${id}`);

  return (
    <div className="relative flex h-full flex-col">
      <PageHeader title={t('people.title')}>
        <Button
          variant="primary"
          onClick={async () => {
            const created = await mutate(() => clueless.people.create({ displayName: t('people.newPerson'), aliases: [] }));
            if (created) select(created.id);
          }}
        >
          <UserPlus aria-hidden className="h-4 w-4" strokeWidth={1.75} />
          {t('people.add')}
        </Button>
      </PageHeader>
      <div className="grid min-h-0 flex-1 grid-cols-[300px_minmax(0,1fr)] gap-2 p-2">
        <section aria-label={t('people.title')} className="flex min-h-0 flex-col gap-1 rounded-t-panel bg-surface-1 p-3">
          <label className="relative mb-1.5 flex items-center">
            <Search aria-hidden className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fg-subtle" strokeWidth={1.75} />
            <TextInput aria-label={t('people.find')} placeholder={t('people.find')} className="w-full pl-8" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div role="listbox" aria-label={t('people.title')} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
            {shown.map((p) => {
              const on = selected?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={on}
                  onClick={() => select(p.id)}
                  className={`flex h-11 shrink-0 items-center gap-2.5 rounded-lg px-2 text-left ${on ? 'bg-surface-3' : 'hover:bg-surface-2'}`}
                >
                  <Avatar person={p} size={26} />
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold">{personName(p, meLabel)}</span>
                    {p.organization && <span className="truncate text-[11px] text-fg-subtle">{p.organization}</span>}
                  </span>
                </button>
              );
            })}
            {shown.length === 0 && <p className="px-2 py-4 text-fg-subtle">{t('people.empty')}</p>}
          </div>
        </section>
        <section className="min-h-0 overflow-y-auto rounded-t-panel bg-surface-1 p-6">
          {selected ? (
            <Detail key={selected.id} person={selected} onDeleted={() => router.replace('/people')} onOpenTask={setOpenTask} />
          ) : (
            <p className="text-fg-subtle">{t('people.select')}</p>
          )}
        </section>
      </div>
      {openTask && <TaskPanel taskId={openTask} onClose={() => setOpenTask(null)} />}
    </div>
  );
}
