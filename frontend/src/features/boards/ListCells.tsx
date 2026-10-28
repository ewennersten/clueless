'use client';

/**
 * Inline editing for the list view: every cell edits its own value. Options, people
 * and columns open a searchable picker (digits 1–9 pick the n-th entry); checkboxes
 * toggle in place; text, numbers and links edit in the cell; dates and sliders open
 * a small popover.
 */
import * as Popover from '@radix-ui/react-popover';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import type { BoardView } from '@/bindings/BoardView';
import type { Person } from '@/bindings/Person';
import type { JsonValue } from '@/bindings/serde_json/JsonValue';
import type { TaskSummary } from '@/bindings/TaskSummary';
import { colorKey, swatchClass } from '@/features/colors';
import { useMutate } from '@/features/data';
import { Avatar, DueChip } from '@/features/tasks/TaskCard';
import { CHIP } from '@/features/tasks/PropertyValue';
import { useSetCompleted } from '@/features/tasks/useSetCompleted';
import { personName } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { rawValue, type Field } from './listFields';

export interface PickerItem {
  id: string;
  label: string;
  /** Rendered in the list (a chip, an avatar and name, ...); defaults to the label. */
  render?: ReactNode;
}

const POPOVER =
  'z-50 flex flex-col gap-0.5 rounded-card border border-line-strong bg-surface-2 p-1.5 text-fg shadow-block';

/** A searchable list in a popover. `multiple` keeps it open and toggles items. */
export function Picker({
  trigger,
  label,
  items,
  selected,
  multiple = false,
  allowNone = false,
  footer,
  onPick,
  onCloseAutoFocus,
}: {
  trigger: ReactNode;
  label: string;
  items: PickerItem[];
  selected: string[];
  multiple?: boolean;
  allowNone?: boolean;
  /** Always shown last, whatever the search (e.g. "New person…"); `onPick` gets the search text. */
  footer?: PickerItem;
  onPick: (next: string[], query: string) => void;
  /** Where focus goes when the popover closes (default: back to the trigger). */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (open) setQuery('');
  }, [open]);
  const shown = items.filter((i) => i.label.toLowerCase().includes(query.toLowerCase()));

  const pick = (id: string | null) => {
    if (id === null) onPick([], query);
    else if (multiple) onPick(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id], query);
    else onPick([id], query);
    if (!multiple) setOpen(false);
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          className={`${POPOVER} w-[200px]`}
          onCloseAutoFocus={onCloseAutoFocus}
          onKeyDown={(event) => {
            // Digits pick the n-th option (e.g. 1–4 for priority) unless typing a search.
            if (query || !/^[1-9]$/.test(event.key)) return;
            const item = shown[Number(event.key) - 1];
            if (item) {
              event.preventDefault();
              pick(item.id);
            }
          }}
        >
          <input
            aria-label={label}
            placeholder={t('list.searchOptions')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              const first = shown[0] ?? footer;
              if (e.key === 'Enter' && first) {
                e.preventDefault();
                pick(first.id);
              }
            }}
            className="mb-1 h-[26px] rounded-input border border-line-strong bg-surface-1 px-2 text-[12px] text-fg placeholder:text-fg-subtle focus:border-focus focus-visible:outline-1 focus-visible:outline-offset-0"
          />
          <div role="listbox" aria-label={label} aria-multiselectable={multiple} className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
            {allowNone && !query && (
              <button
                type="button"
                role="option"
                aria-selected={selected.length === 0}
                onClick={() => pick(null)}
                className="flex h-7 shrink-0 items-center gap-2 rounded-input px-1.5 text-left text-fg-muted hover:bg-surface-3"
              >
                {t('common.none')}
              </button>
            )}
            {shown.map((item, index) => {
              const on = selected.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={on}
                  onClick={() => pick(item.id)}
                  className="flex h-7 shrink-0 items-center gap-2 rounded-input px-1.5 text-left hover:bg-surface-3"
                >
                  {multiple && (
                    <span
                      aria-hidden
                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border-[1.5px] ${
                        on ? 'border-brand bg-brand text-brand-fg' : 'border-line-strong'
                      }`}
                    >
                      {on && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{item.render ?? item.label}</span>
                  {!multiple && on && <Check aria-hidden className="h-3.5 w-3.5 text-fg-muted" strokeWidth={2} />}
                  {!query && index < 9 && <span className="text-[11px] text-fg-subtle">{index + 1}</span>}
                </button>
              );
            })}
            {footer && (
              <button
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => pick(footer.id)}
                className="flex h-7 shrink-0 items-center gap-2 rounded-input px-1.5 text-left text-fg-muted hover:bg-surface-3"
              >
                {footer.render ?? footer.label}
              </button>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A cell's clickable surface: fills the cell, keeps the focus ring visible. */
export const CELL = 'flex h-full min-h-[28px] w-full min-w-0 items-center gap-1.5 rounded-input px-1 text-left hover:bg-surface-3';

function TextCell({
  value,
  label,
  type = 'text',
  onSave,
  display,
}: {
  value: string;
  label: string;
  type?: 'text' | 'number' | 'url';
  onSave: (next: string) => void;
  display: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) {
      setDraft(value);
      requestAnimationFrame(() => ref.current?.select());
    }
  }, [editing, value]);
  if (!editing) {
    return (
      <button type="button" aria-label={label} className={CELL} onClick={() => setEditing(true)}>
        {display}
      </button>
    );
  }
  const commit = () => {
    setEditing(false);
    if (draft.trim() !== value) onSave(draft.trim());
  };
  return (
    <input
      ref={ref}
      aria-label={label}
      type={type}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setEditing(false);
      }}
      className="h-7 w-full min-w-0 rounded-input border border-focus bg-surface-1 px-1.5 text-[12px] text-fg outline outline-1 outline-focus"
    />
  );
}

export function DateCell({
  value,
  label,
  onSave,
  display,
  className = CELL,
  onCloseAutoFocus,
}: {
  value: string | null;
  label: string;
  onSave: (next: string | null) => void;
  display: ReactNode;
  className?: string;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" aria-label={label} className={className}>
          {display}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} className={`${POPOVER} gap-1.5 p-2`} onCloseAutoFocus={onCloseAutoFocus}>
          <input
            autoFocus
            type="date"
            aria-label={label}
            value={value ? value.slice(0, 10) : ''}
            onChange={(e) => {
              onSave(e.target.value || null);
              setOpen(false);
            }}
            className="h-7 rounded-input border border-line-strong bg-surface-1 px-1.5 text-[12px] text-fg [color-scheme:dark]"
          />
          {value && (
            <button
              type="button"
              className="h-7 rounded-input px-1.5 text-left text-[12px] text-fg-muted hover:bg-surface-3"
              onClick={() => {
                onSave(null);
                setOpen(false);
              }}
            >
              {t('common.clear')}
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function SquareCheck({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className={`flex h-4 w-4 items-center justify-center rounded-[4px] ${
        checked ? 'bg-brand text-brand-fg' : 'border-[1.5px] border-line-strong'
      }`}
    >
      {checked && <Check aria-hidden className="h-2.5 w-2.5" strokeWidth={3} />}
    </button>
  );
}

function numberText(value: JsonValue, unit?: string | null): string {
  if (value === null || value === undefined || value === '') return '';
  return `${value}${unit ? ` ${unit}` : ''}`;
}

/** One editable cell for a field of a task. */
export function Cell({
  card,
  field,
  fieldLabel,
  view,
  boards,
  people,
  onSetValue,
}: {
  card: TaskSummary;
  field: Field;
  fieldLabel: string;
  /** Needed for the `column` field only (the task drawer edits other fields). */
  view?: BoardView;
  boards: Board[];
  people: Person[];
  /** Saves a property value somewhere else than on the card's task (a default). */
  onSetValue?: (next: JsonValue) => void;
}) {
  const { t, i18n } = useTranslation();
  const mutate = useMutate();
  const setCompleted = useSetCompleted();
  // rawValue only reads the view for the column field.
  const value = field.kind === 'column' && !view ? null : rawValue(card, field, { view: view as BoardView, boards, people });
  const task = card.task;
  const label = onSetValue ? fieldLabel : t('list.editCell', { field: fieldLabel, title: task.title });
  const empty = <span className="text-fg-subtle">–</span>;
  const setValue = (next: JsonValue) => {
    if (onSetValue) onSetValue(next);
    else if (field.property) void mutate(() => clueless.properties.setValue(task.id, field.property!.id, next));
  };
  const peopleItems = useMemo(
    () =>
      people.map((p) => ({
        id: p.id,
        label: personName(p, t('people.me')),
        render: (
          <span className="flex items-center gap-1.5">
            <Avatar person={p} size={18} />
            {personName(p, t('people.me'))}
          </span>
        ),
      })),
    [people, t],
  );

  switch (field.kind) {
    case 'column': {
      if (!view) return null;
      const column = view.columns.find((c) => c.id === value);
      const swatch = (key: string | null, done: boolean) => (key ? 'bg-board' : done ? 'bg-success' : 'bg-line-strong');
      return (
        <Picker
          label={label}
          selected={column ? [column.id] : []}
          items={view.columns.map((c) => ({
            id: c.id,
            label: c.name,
            render: (
              <span className="flex items-center gap-1.5" data-color={c.colorKey ?? undefined}>
                <span className={`h-2 w-2 rounded-sm ${swatch(c.colorKey, c.marksComplete)}`} />
                {c.name}
              </span>
            ),
          }))}
          onPick={([id]) => id && id !== column?.id && mutate(() => clueless.tasks.move(task.id, view.board.id, id))}
          trigger={
            <button type="button" aria-label={label} className={CELL}>
              {column && (
                <span
                  data-color={column.colorKey ?? undefined}
                  className="inline-flex h-[22px] min-w-0 items-center gap-1.5 whitespace-nowrap rounded-input bg-surface-2 px-2 text-[12px]"
                >
                  <span className={`h-2 w-2 shrink-0 rounded-sm ${swatch(column.colorKey, column.marksComplete)}`} />
                  <span className="truncate">{column.name}</span>
                </span>
              )}
            </button>
          }
        />
      );
    }
    case 'select':
    case 'multi_select': {
      const options = field.property?.options ?? [];
      const ids = Array.isArray(value) ? (value as string[]) : typeof value === 'string' ? [value] : [];
      const multiple = field.kind === 'multi_select';
      return (
        <Picker
          label={label}
          multiple={multiple}
          allowNone={!multiple}
          selected={ids}
          items={options.map((o) => ({ id: o.id, label: o.label, render: <span className={`${CHIP} ${swatchClass(o.colorKey)}`}>{o.label}</span> }))}
          onPick={(next) => setValue(multiple ? (next.length ? next : null) : (next[0] ?? null))}
          trigger={
            <button type="button" aria-label={label} className={`${CELL} overflow-hidden`}>
              {ids.length === 0
                ? empty
                : ids.map((id) => {
                    const o = options.find((x) => x.id === id);
                    return o ? (
                      <span key={id} className={`${CHIP} ${swatchClass(o.colorKey)}`}>
                        {o.label}
                      </span>
                    ) : null;
                  })}
            </button>
          }
        />
      );
    }
    case 'person':
    case 'assignee': {
      const person = people.find((p) => p.id === value);
      return (
        <Picker
          label={label}
          allowNone
          selected={person ? [person.id] : []}
          items={peopleItems}
          onPick={([id]) =>
            field.kind === 'assignee'
              ? mutate(() => clueless.tasks.update(task.id, { assigneePersonId: id ?? null }))
              : setValue(id ?? null)
          }
          trigger={
            <button type="button" aria-label={label} className={CELL}>
              {person ? (
                <>
                  <Avatar person={person} />
                  <span className="truncate text-[12px]">{personName(person, t('people.me'))}</span>
                </>
              ) : (
                empty
              )}
            </button>
          }
        />
      );
    }
    case 'checkbox':
      return <SquareCheck checked={value === true} label={label} onToggle={() => setValue(value === true ? null : true)} />;
    case 'completed':
      return (
        <SquareCheck
          checked={value === true}
          label={label}
          onToggle={() => void setCompleted(task.id, task.title, value !== true)}
        />
      );
    case 'due':
      return (
        <DateCell
          label={label}
          value={task.dueAt}
          onSave={(next) => mutate(() => clueless.tasks.update(task.id, { dueAt: next, dueHasTime: false }))}
          display={task.dueAt ? <DueChip dueAt={task.dueAt} done={task.completedAt !== null} /> : empty}
        />
      );
    case 'date': {
      const text =
        typeof value === 'string'
          ? new Intl.DateTimeFormat(i18n.language.startsWith('sv') ? 'sv-SE' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(
              new Date(`${value.slice(0, 10)}T00:00:00`),
            )
          : '';
      return (
        <DateCell
          label={label}
          value={typeof value === 'string' ? value : null}
          onSave={setValue}
          display={text ? <span className="text-[12px] text-fg-muted">{text}</span> : empty}
        />
      );
    }
    case 'slider': {
      const cfg = (field.property?.config ?? {}) as { min?: number; max?: number; step?: number; unit?: string | null };
      const min = cfg.min ?? 0;
      const max = cfg.max ?? 10;
      const n = typeof value === 'number' ? value : null;
      return (
        <Popover.Root>
          <Popover.Trigger asChild>
            <button type="button" aria-label={label} className={CELL}>
              <span className="flex h-1 w-[52px] shrink-0 rounded-sm bg-surface-4">
                <span className="h-1 rounded-sm bg-fg-muted" style={{ width: n === null ? 0 : `${(100 * (n - min)) / (max - min || 1)}%` }} />
              </span>
              <span className="text-[12px] text-fg-muted tabular-nums">{n === null ? '–' : numberText(n, cfg.unit)}</span>
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="start" sideOffset={4} className={`${POPOVER} w-[200px] p-2.5`}>
              <input
                autoFocus
                type="range"
                aria-label={label}
                min={min}
                max={max}
                step={cfg.step ?? 1}
                defaultValue={n ?? min}
                onPointerUp={(e) => setValue(Number((e.target as HTMLInputElement).value))}
                onKeyUp={(e) => setValue(Number((e.target as HTMLInputElement).value))}
                className="accent-brand"
              />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      );
    }
    case 'number': {
      const unit = (field.property?.config as { unit?: string | null } | null)?.unit;
      return (
        <TextCell
          label={label}
          type="number"
          value={value === null || value === undefined ? '' : String(value)}
          onSave={(next) => setValue(next === '' ? null : Number(next))}
          display={value === null || value === undefined ? empty : <span className="text-[12px] text-fg-muted tabular-nums">{numberText(value, unit)}</span>}
        />
      );
    }
    case 'boards': {
      const on = card.memberships.map((m) => boards.find((b) => b.id === m.boardId)).filter((b): b is Board => !!b);
      return (
        <span className="flex h-[18px] items-end gap-[3px]" aria-label={t('board.onBoards', { boards: on.map((b) => b.name).join(', ') })}>
          {on.map((b) => (
            <span key={b.id} title={b.name} data-color={colorKey(b.colorKey)} className="h-2.5 w-4 rounded-t bg-board-mark" />
          ))}
        </span>
      );
    }
    case 'url':
    case 'text':
    default: {
      const text = value === null || value === undefined ? '' : String(value);
      return (
        <TextCell
          label={label}
          type={field.kind === 'url' ? 'url' : 'text'}
          value={text}
          onSave={(next) => setValue(next === '' ? null : next)}
          display={text ? <span className={`truncate text-[12px] ${field.kind === 'url' ? 'text-link' : ''}`}>{text}</span> : empty}
        />
      );
    }
  }
}
