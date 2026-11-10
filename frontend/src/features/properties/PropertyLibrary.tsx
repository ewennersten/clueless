'use client';

/**
 * The global property library: a searchable list on the left and an editor on the
 * right (name, type, options with colors, type settings, default value for new tasks,
 * where it is used, archive, delete).
 * Used in board settings and on its own page. A property's type is chosen when it is
 * created; values belong to the task and are shared on every board.
 */
import * as Popover from '@radix-ui/react-popover';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, ArchiveRestore, Plus, Search, Trash2, X } from 'lucide-react';

import type { BoardView } from '@/bindings/BoardView';
import type { PropertyDef } from '@/bindings/PropertyDef';
import type { PropertyOption } from '@/bindings/PropertyOption';
import type { PropertyType } from '@/bindings/PropertyType';
import type { Task } from '@/bindings/Task';
import type { TaskSummary } from '@/bindings/TaskSummary';
import { Cell } from '@/features/boards/ListCells';
import { propertyField, type Field } from '@/features/boards/listFields';
import { COLOR_KEYS, colorKey, DEFAULT_COLOR } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { SortableList, SortableRow } from '@/features/SortableList';
import { CHIP } from '@/features/tasks/PropertyValue';
import { Button, Checkbox, Modal, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

export const PROPERTY_TYPES: PropertyType[] = ['select', 'multi_select', 'checkbox', 'slider', 'number', 'date', 'person', 'text', 'url'];

const LABEL = 'type-micro text-fg-subtle';

/** Which boards show each property (from every board's view). */
function useUsage() {
  const { data: boards = [] } = useCluelessQuery(() => clueless.boards.list(false), []);
  const ids = boards.map((b) => b.id).join(',');
  const { data: views = [] } = useCluelessQuery<BoardView[]>(() => Promise.all(boards.map((b) => clueless.boards.view(b.id))), [ids]);
  return useMemo(() => {
    const usage = new Map<string, BoardView['board'][]>();
    for (const view of views) {
      for (const { property } of view.properties) usage.set(property.id, [...(usage.get(property.id) ?? []), view.board]);
    }
    return usage;
  }, [views]);
}

function OptionRow({ option }: { option: PropertyOption }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [label, setLabel] = useState(option.label);
  useEffect(() => setLabel(option.label), [option.label]);
  return (
    <SortableRow id={option.id} gripLabel={t('properties.reorderOption', { label: option.label })} className="grid grid-cols-[20px_24px_minmax(0,1fr)_auto_28px] items-center gap-2 rounded-lg px-1 py-0.5">
      <Popover.Root>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={t('properties.optionColorFor', { label: option.label })}
            data-color={colorKey(option.colorKey)}
            className="h-6 w-6 rounded-[7px] bg-board"
          />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content sideOffset={4} align="start" className="z-50 flex w-[212px] flex-col gap-2 rounded-tab border border-line-strong bg-surface-2 p-2.5 shadow-block">
            <span className={LABEL}>{t('properties.colorFor', { label: option.label })}</span>
            <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label={t('properties.optionColor')}>
              {COLOR_KEYS.map((key) => (
                <Popover.Close asChild key={key}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={option.colorKey === key}
                    aria-label={t(`colors.${key}`)}
                    title={t(`colors.${key}`)}
                    data-color={key}
                    onClick={() => mutate(() => clueless.properties.updateOption(option.id, { colorKey: key }))}
                    className={`h-6 rounded-md border-2 bg-board ${option.colorKey === key ? 'border-fg outline outline-2 -outline-offset-4 outline-surface-2' : 'border-board'}`}
                  />
                </Popover.Close>
              ))}
            </div>
            <span className="text-[11px] text-fg-subtle">{t('properties.labelFollowsColor')}</span>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <input
        aria-label={t('properties.optionLabel')}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() => label.trim() && label !== option.label && mutate(() => clueless.properties.updateOption(option.id, { label }))}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className="h-7 min-w-0 rounded-input border border-line bg-surface-2 px-2 text-fg focus:border-focus"
      />
      <span data-color={colorKey(option.colorKey)} className={`${CHIP} bg-board text-board-on`}>
        {label || option.label}
      </span>
      <button
        type="button"
        aria-label={t('properties.deleteOption', { label: option.label })}
        title={t('properties.deleteOption', { label: option.label })}
        onClick={() => mutate(() => clueless.properties.deleteOption(option.id))}
        className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-subtle hover:bg-surface-3 hover:text-fg"
      >
        <X aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
      </button>
    </SortableRow>
  );
}

const SLIDER_KEYS = ['min', 'max', 'step'] as const;

type Config = { min?: number; max?: number; step?: number; unit?: string | null };

function ConfigEditor({ property }: { property: PropertyDef }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const config = (property.config ?? {}) as Config;
  const [draft, setDraft] = useState<Config>(config);
  useEffect(() => setDraft((property.config ?? {}) as Config), [property.config]);
  const save = (next: Config) => void mutate(() => clueless.properties.update(property.id, { config: next }));
  const num = (key: 'min' | 'max' | 'step') => (
    <label key={key} className="flex flex-col gap-1">
      <span className={LABEL}>{t(`properties.config.${key}`)}</span>
      <TextInput
        type="number"
        value={draft[key] ?? ''}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value === '' ? undefined : Number(e.target.value) })}
        onBlur={() => save(draft)}
      />
    </label>
  );
  return (
    <div className={`grid gap-2 ${property.type === 'slider' ? 'grid-cols-4' : 'grid-cols-2'}`}>
      {property.type === 'slider' && (
        <>
          {SLIDER_KEYS.map(num)}
        </>
      )}
      <label className="flex flex-col gap-1">
        <span className={LABEL}>{t('properties.config.unit')}</span>
        <TextInput value={draft.unit ?? ''} onChange={(e) => setDraft({ ...draft, unit: e.target.value || null })} onBlur={() => save(draft)} />
      </label>
    </div>
  );
}

/** A stand-in task so the list view's cells can edit a default value. */
function defaultCard(property: PropertyDef): TaskSummary {
  const task: Task = {
    id: '',
    title: '',
    descriptionMd: '',
    assigneePersonId: null,
    dueAt: null,
    dueHasTime: false,
    completedAt: null,
    sourceMeetingId: null,
    sourceQuote: null,
    sourceStartMs: null,
    sourceEndMs: null,
    deletedAt: null,
    createdAt: '',
    updatedAt: '',
  };
  const values = property.defaultValue === null ? {} : { [property.id]: property.defaultValue };
  return { task, memberships: [], values, checklistTotal: 0, checklistDone: 0, checklist: [], cardFields: {} };
}

/** The value new tasks get on a board that shows the property. */
function DefaultEditor({ property }: { property: PropertyDef }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const { data: people = [] } = useCluelessQuery(() => clueless.people.list(), []);
  const field = { key: propertyField(property.id), kind: property.type, property } as Field;
  return (
    <div className="flex flex-col gap-1">
      <span className={LABEL}>{t('properties.defaultValue')}</span>
      <span className="flex h-[30px] max-w-[260px] items-center rounded-input bg-surface-2 px-1">
        <Cell
          card={defaultCard(property)}
          field={field}
          fieldLabel={t('properties.defaultValue')}
          boards={[]}
          people={people}
          onSetValue={(value) => void mutate(() => clueless.properties.update(property.id, { defaultValue: value }))}
        />
      </span>
      <span className="text-[12px] text-fg-subtle">{t('properties.defaultHint')}</span>
    </div>
  );
}

function Editor({ property, usedOn }: { property: PropertyDef; usedOn: BoardView['board'][] }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [name, setName] = useState(property.name);
  const [newOption, setNewOption] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setName(property.name), [property.id, property.name]);
  const hasOptions = property.type === 'select' || property.type === 'multi_select';

  const addOption = async () => {
    if (!newOption.trim()) return;
    // New options take the next palette color, so a fresh list is not all one color.
    const color = COLOR_KEYS[property.options.length % COLOR_KEYS.length] ?? DEFAULT_COLOR;
    if (await mutate(() => clueless.properties.createOption(property.id, { label: newOption, colorKey: color }))) setNewOption('');
  };

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <label className="flex flex-col gap-1">
        <span className={LABEL}>{t('properties.name')}</span>
        <TextInput
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name !== property.name && mutate(() => clueless.properties.update(property.id, { name }))}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
      </label>
      <div className="flex flex-col gap-1">
        <span className={LABEL}>{t('properties.type')}</span>
        <span className="flex h-[30px] w-max items-center rounded-input bg-surface-2 px-2.5 font-semibold">{t(`propertyTypes.${property.type}`)}</span>
        <span className="text-[12px] text-fg-subtle">{t('properties.typeFixed')}</span>
      </div>
      {hasOptions && (
        <div className="flex flex-col gap-1.5">
          <span className={LABEL}>{t('properties.optionsInOrder')}</span>
          <SortableList ids={property.options.map((o) => o.id)} onMove={(id, placement) => mutate(() => clueless.properties.reorderOption(id, placement))}>
            {property.options.map((o) => (
              <OptionRow key={o.id} option={o} />
            ))}
          </SortableList>
          <div className="flex items-center gap-2 pl-[52px]">
            <TextInput
              aria-label={t('properties.newOption')}
              placeholder={t('properties.newOption')}
              className="min-w-0 flex-1"
              value={newOption}
              onChange={(e) => setNewOption(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void addOption()}
            />
            <Button size="sm" onClick={() => void addOption()} disabled={!newOption.trim()}>
              <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
              {t('properties.addOption')}
            </Button>
          </div>
        </div>
      )}
      {(property.type === 'slider' || property.type === 'number') && <ConfigEditor property={property} />}
      <DefaultEditor property={property} />
      <div className="flex flex-col gap-1.5">
        <span className={LABEL}>{t('properties.usedOn')}</span>
        <div className="flex flex-wrap gap-1">
          {usedOn.length === 0 ? (
            <span className="text-fg-subtle">{t('properties.unused')}</span>
          ) : (
            usedOn.map((b) => (
              <span key={b.id} data-color={colorKey(b.colorKey)} className="inline-flex h-[22px] items-center rounded-full bg-board px-2.5 text-[12px] font-[650] text-board-on">
                {b.name}
              </span>
            ))
          )}
        </div>
      </div>
      <div className="flex items-center gap-3 border-t border-line pt-3">
        <span className="flex-1 text-[12px] text-fg-subtle">{t('properties.valuesShared')}</span>
        <Button size="sm" variant={property.archivedAt ? 'secondary' : 'ghost'} onClick={() => mutate(() => clueless.properties.setArchived(property.id, !property.archivedAt))}>
          {property.archivedAt ? <ArchiveRestore aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} /> : <Archive aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />}
          {property.archivedAt ? t('properties.unarchive') : t('properties.archive')}
        </Button>
        <Button size="sm" variant="danger" onClick={() => setConfirmDelete(true)}>
          <Trash2 aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
          {t('properties.delete')}
        </Button>
      </div>
      {confirmDelete && <ConfirmDeleteProperty property={property} onClose={() => setConfirmDelete(false)} />}
    </div>
  );
}

/** Asks before a property and every task's value for it are deleted for good. */
function ConfirmDeleteProperty({ property, onClose }: { property: PropertyDef; onClose: () => void }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const { data: count } = useCluelessQuery(() => clueless.properties.valueCount(property.id), [property.id]);
  // A ref, not state: a second click in the same frame must already see the first.
  const busy = useRef(false);
  const remove = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      // On success the library refetches and selects the first property left.
      if ((await mutate(() => clueless.properties.delete(property.id))) !== undefined) onClose();
    } finally {
      busy.current = false;
    }
  };
  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title={t('properties.deleteTitle', { name: property.name })} closeLabel={t('common.close')}>
      <p className="text-fg-muted">
        {count !== undefined && `${t('properties.deleteValues', { count })} `}
        {t('properties.deleteBody')}
      </p>
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="danger" disabled={count === undefined} onClick={() => void remove()}>
          {t('properties.delete')}
        </Button>
      </div>
    </Modal>
  );
}

function NewProperty({ onCreated }: { onCreated: (property: PropertyDef) => void }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [name, setName] = useState('');
  const [type, setType] = useState<PropertyType>('select');
  return (
    <form
      className="flex min-w-0 flex-col gap-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        const created = await mutate(() => clueless.properties.create({ name, type, options: [], placement: { kind: 'end' } }));
        if (created) onCreated(created);
      }}
    >
      <label className="flex flex-col gap-1">
        <span className={LABEL}>{t('properties.name')}</span>
        <TextInput autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="flex flex-col gap-1.5">
        <span className={LABEL}>{t('properties.type')}</span>
        <div role="radiogroup" aria-label={t('properties.type')} className="grid grid-cols-3 gap-1.5">
          {PROPERTY_TYPES.map((ty) => {
            const on = ty === type;
            return (
              <button
                key={ty}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setType(ty)}
                className={`flex h-[52px] flex-col items-start justify-center gap-0.5 rounded-card border px-2.5 text-left ${
                  on ? 'border-focus bg-focus text-ink' : 'border-line bg-surface-2 hover:border-line-strong'
                }`}
              >
                <span className="font-semibold">{t(`propertyTypes.${ty}`)}</span>
                <span className={`text-[11px] ${on ? 'text-ink' : 'text-fg-subtle'}`}>{t(`properties.typeHint.${ty}`)}</span>
              </button>
            );
          })}
        </div>
      </div>
      <Button type="submit" variant="primary" className="self-start" disabled={!name.trim()}>
        {t('properties.create')}
      </Button>
    </form>
  );
}

export function PropertyLibrary() {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const { data: properties = [] } = useCluelessQuery(() => clueless.properties.list(true), []);
  const usage = useUsage();
  const shown = properties.filter((p) => (showArchived || !p.archivedAt) && p.name.toLowerCase().includes(query.toLowerCase()));
  const current = selected === 'new' ? null : (properties.find((p) => p.id === selected) ?? shown[0]);

  const usedLabel = (p: PropertyDef) => {
    const n = usage.get(p.id)?.length ?? 0;
    return n === 0 ? t('properties.unused') : t('properties.usedCount', { count: n });
  };

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-5">
      <div className="flex min-h-0 flex-col gap-1">
        <label className="relative mb-1.5 flex items-center">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-fg-subtle" strokeWidth={1.75} />
          <TextInput aria-label={t('properties.find')} placeholder={t('properties.find')} className="w-full pl-8" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div role="listbox" aria-label={t('properties.title')} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto">
          {shown.map((p) => {
            const on = current?.id === p.id && selected !== 'new';
            return (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={on}
                onClick={() => setSelected(p.id)}
                className={`flex h-10 shrink-0 flex-col items-start justify-center rounded-lg px-2 text-left ${on ? 'bg-surface-3' : 'hover:bg-surface-2'}`}
              >
                <span className={`font-semibold ${p.archivedAt ? 'text-fg-subtle' : ''}`}>{p.name}</span>
                <span className="text-[11px] text-fg-subtle">
                  {t(`propertyTypes.${p.type}`)}, {p.archivedAt ? t('properties.archived') : usedLabel(p)}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <Button size="sm" variant="ghost" onClick={() => setSelected('new')}>
            <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
            {t('properties.new')}
          </Button>
          <label className="flex items-center gap-1.5 text-[12px] text-fg-muted">
            <Checkbox checked={showArchived} onCheckedChange={setShowArchived} />
            {t('properties.showArchived')}
          </label>
        </div>
      </div>
      <div className="min-h-0 overflow-y-auto pr-1">
        {selected === 'new' ? (
          <NewProperty onCreated={(p) => setSelected(p.id)} />
        ) : current ? (
          <Editor key={current.id} property={current} usedOn={usage.get(current.id) ?? []} />
        ) : (
          <p className="text-fg-subtle">{t('properties.empty')}</p>
        )}
      </div>
    </div>
  );
}
