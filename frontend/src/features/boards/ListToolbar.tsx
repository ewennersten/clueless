'use client';

import * as Popover from '@radix-ui/react-popover';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDownUp, ChevronDown, Filter, Layers, Plus, X } from 'lucide-react';

import type { BoardView } from '@/bindings/BoardView';
import type { FilterOp } from '@/bindings/FilterOp';
import type { ListFilter } from '@/bindings/ListFilter';
import type { ListSettings } from '@/bindings/ListSettings';
import type { Person } from '@/bindings/Person';
import type { JsonValue } from '@/bindings/serde_json/JsonValue';
import { formatDay } from '@/features/Calendar';
import { Button, Checkbox, FIELD, personName, Select } from '@/features/ui';

import { DateCell } from './ListCells';
import { groupable, opsFor, type Field, type FieldKind } from './listFields';

const POPOVER = 'z-50 flex flex-col gap-2 rounded-tab border border-line-strong bg-surface-2 p-2.5 text-fg shadow-block';
const PILL =
  'inline-flex h-[26px] items-center gap-[5px] rounded-full border border-line-strong bg-surface-1 px-2.5 font-semibold hover:border-line-hover hover:bg-surface-2';

function Pop({ trigger, children, open, onOpenChange, width = 280 }: { trigger: ReactNode; children: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void; width?: number }) {
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} className={POPOVER} style={{ width }}>
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Direction labels per kind of field ("highest first", "A to Z", ...). */
function directionFamily(kind: FieldKind): 'number' | 'date' | 'check' | 'text' {
  if (['select', 'number', 'slider', 'boards'].includes(kind)) return 'number';
  if (['due', 'date'].includes(kind)) return 'date';
  if (['checkbox', 'completed'].includes(kind)) return 'check';
  return 'text';
}

function isNumeric(kind: FieldKind) {
  return kind === 'number' || kind === 'slider';
}

/**
 * The list toolbar: sort keys, filter chips, grouping, the task count and which
 * fields show as columns. Every change is saved to the board right away.
 */
export function ListToolbar({
  settings,
  fields,
  view,
  people,
  labelOf,
  shown,
  total,
  onChange,
}: {
  settings: ListSettings;
  fields: Field[];
  view: BoardView;
  people: Person[];
  labelOf: (field: Field) => string;
  shown: number;
  total: number;
  onChange: (next: ListSettings) => void;
}) {
  const { t } = useTranslation();
  const byKey = (key: string) => fields.find((f) => f.key === key);
  const dir = (field: Field, descending: boolean) => t(`list.dir.${directionFamily(field.kind)}.${descending ? 'desc' : 'asc'}`);

  // --- sort ---------------------------------------------------------------
  const sortLabel = (() => {
    const first = settings.sort[0];
    const field = first && byKey(first.field);
    if (!field) return t('list.sort');
    if (settings.sort.length > 1) return t('list.sortMany', { count: settings.sort.length });
    return t('list.sortBy', { field: labelOf(field), direction: dir(field, first.descending) });
  })();
  const setSort = (sort: ListSettings['sort']) => onChange({ ...settings, sort });

  // --- filters ------------------------------------------------------------
  const opLabel = (field: Field, op: FilterOp) =>
    isNumeric(field.kind) && (op === 'before' || op === 'after') ? t(`list.op.${op === 'before' ? 'lessThan' : 'moreThan'}`) : t(`list.op.${op}`);

  const valueLabel = (field: Field, value: JsonValue | null | undefined): string => {
    if (value === null || value === undefined) return '';
    const ids = Array.isArray(value) ? (value as string[]) : [String(value)];
    switch (field.kind) {
      case 'column':
        return ids.map((id) => view.columns.find((c) => c.id === id)?.name ?? '').join(', ');
      case 'select':
      case 'multi_select':
        return ids.map((id) => field.property?.options.find((o) => o.id === id)?.label ?? '').join(', ');
      case 'person':
      case 'assignee':
        return ids.map((id) => personName(people.find((p) => p.id === id), t('people.me'))).join(', ');
      case 'checkbox':
      case 'completed':
        return value ? t('list.checked') : t('list.notChecked');
      case 'due':
      case 'date':
        return String(value).slice(0, 10);
      default:
        return String(value);
    }
  };

  const chipLabel = (filter: ListFilter) => {
    const field = byKey(filter.field);
    if (!field) return '';
    const op = opLabel(field, filter.op);
    const v = filter.op === 'isEmpty' || filter.op === 'isNotEmpty' ? '' : ` ${valueLabel(field, filter.value)}`;
    return `${labelOf(field)} ${op}${v}`;
  };

  const setFilters = (filters: ListFilter[]) => onChange({ ...settings, filters });

  // --- group & properties -------------------------------------------------
  const groupField = settings.groupBy ? byKey(settings.groupBy) : undefined;
  const toggleHidden = (key: string) =>
    onChange({ ...settings, hidden: settings.hidden.includes(key) ? settings.hidden.filter((h) => h !== key) : [...settings.hidden, key] });

  return (
    <div className="flex flex-wrap items-center gap-1.5 px-0.5 pt-0.5">
      <Pop
        trigger={
          <button type="button" className={PILL}>
            <ArrowDownUp aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
            {sortLabel}
          </button>
        }
        width={320}
      >
        {settings.sort.map((s, index) => {
          const field = byKey(s.field);
          return (
            <div key={index} className="flex items-center gap-1.5">
              <Select
                aria-label={t('list.sortField')}
                className="min-w-0 flex-1"
                value={s.field}
                onValueChange={(key) => setSort(settings.sort.map((x, i) => (i === index ? { ...x, field: key } : x)))}
                options={fields.map((f) => ({ value: f.key, label: labelOf(f) }))}
              />
              {field && (
                <Select
                  aria-label={t('list.sortDirection')}
                  value={s.descending ? 'desc' : 'asc'}
                  onValueChange={(next) => setSort(settings.sort.map((x, i) => (i === index ? { ...x, descending: next === 'desc' } : x)))}
                  options={[
                    { value: 'asc', label: dir(field, false) },
                    { value: 'desc', label: dir(field, true) },
                  ]}
                />
              )}
              <button
                type="button"
                aria-label={t('list.removeSort')}
                title={t('list.removeSort')}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-3 hover:text-fg"
                onClick={() => setSort(settings.sort.filter((_, i) => i !== index))}
              >
                <X aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            </div>
          );
        })}
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setSort([...settings.sort, { field: fields[0].key, descending: false }])}>
          <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
          {t('list.addSort')}
        </Button>
      </Pop>

      {settings.filters.map((filter, index) => (
        <FilterEditor
          key={index}
          fields={fields}
          view={view}
          people={people}
          labelOf={labelOf}
          opLabel={opLabel}
          initial={filter}
          onApply={(next) => setFilters(settings.filters.map((f, i) => (i === index ? next : f)))}
          trigger={
            <span className="inline-flex h-[26px] items-center gap-1.5 rounded-full bg-focus pl-2.5 pr-1 font-[650] text-ink">
              <button type="button" className="inline-flex items-center gap-1.5">
                <Filter aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
                {chipLabel(filter)}
              </button>
              <button
                type="button"
                aria-label={t('list.removeFilter', { filter: chipLabel(filter) })}
                onClick={(e) => {
                  e.stopPropagation();
                  setFilters(settings.filters.filter((_, i) => i !== index));
                }}
                className="flex h-5 w-5 items-center justify-center rounded-full bg-ink text-focus"
              >
                <X aria-hidden className="h-3 w-3" strokeWidth={2} />
              </button>
            </span>
          }
        />
      ))}
      <FilterEditor
        fields={fields}
        view={view}
        people={people}
        labelOf={labelOf}
        opLabel={opLabel}
        onApply={(next) => setFilters([...settings.filters, next])}
        trigger={
          <button
            type="button"
            className="inline-flex h-[26px] items-center gap-[5px] rounded-full border border-dashed border-line-strong px-2.5 font-semibold text-fg-muted hover:text-fg"
          >
            <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
            {t('list.filter')}
          </button>
        }
      />

      <Pop
        trigger={
          <button type="button" className={PILL}>
            <Layers aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
            {groupField ? t('list.groupBy', { field: labelOf(groupField) }) : t('list.group')}
          </button>
        }
        width={220}
      >
        <div role="radiogroup" aria-label={t('list.group')} className="flex flex-col gap-0.5">
          {[undefined, ...fields.filter(groupable)].map((f) => {
            const on = (f?.key ?? null) === (settings.groupBy ?? null);
            return (
              <button
                key={f?.key ?? 'none'}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => onChange({ ...settings, groupBy: f?.key ?? null })}
                className={`flex h-7 items-center rounded-input px-1.5 text-left hover:bg-surface-3 ${on ? 'font-semibold' : ''}`}
              >
                {f ? labelOf(f) : t('list.noGrouping')}
              </button>
            );
          })}
        </div>
      </Pop>

      <span className="flex-1" />
      <span className="text-[12px] text-fg-subtle tabular-nums">{t('list.count', { shown, total })}</span>

      <Pop
        trigger={
          <button type="button" className={PILL}>
            {t('list.properties')}
            <ChevronDown aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        }
        width={220}
      >
        <div className="flex flex-col gap-0.5">
          {fields
            .filter((f) => f.key !== 'title')
            .map((f) => (
              <label key={f.key} className="flex h-7 cursor-pointer items-center gap-2 rounded-input px-1.5 hover:bg-surface-3">
                <Checkbox checked={!settings.hidden.includes(f.key)} onCheckedChange={() => toggleHidden(f.key)} />
                {labelOf(f)}
              </label>
            ))}
        </div>
      </Pop>
    </div>
  );
}

/** Pick a field, an operator and a value; Apply adds or replaces the filter. */
function FilterEditor({
  fields,
  view,
  people,
  labelOf,
  opLabel,
  initial,
  onApply,
  trigger,
}: {
  fields: Field[];
  view: BoardView;
  people: Person[];
  labelOf: (field: Field) => string;
  opLabel: (field: Field, op: FilterOp) => string;
  initial?: ListFilter;
  onApply: (filter: ListFilter) => void;
  trigger: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [fieldKey, setFieldKey] = useState(initial?.field ?? fields[0].key);
  const [op, setOp] = useState<FilterOp>(initial?.op ?? opsFor(fields[0].kind)[0]);
  const [value, setValue] = useState<JsonValue | null>(initial?.value ?? null);
  const field = fields.find((f) => f.key === fieldKey) ?? fields[0];

  useEffect(() => {
    if (!open) return;
    setFieldKey(initial?.field ?? fields[0].key);
    setOp(initial?.op ?? opsFor(fields[0].kind)[0]);
    setValue(initial?.value ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const choices: { id: string; label: string }[] | null =
    field.kind === 'column'
      ? view.columns.map((c) => ({ id: c.id, label: c.name }))
      : field.kind === 'select' || field.kind === 'multi_select'
        ? (field.property?.options ?? []).map((o) => ({ id: o.id, label: o.label }))
        : field.kind === 'person' || field.kind === 'assignee'
          ? people.map((p) => ({ id: p.id, label: personName(p, t('people.me')) }))
          : null;
  const needsValue = op !== 'isEmpty' && op !== 'isNotEmpty';
  const ids = Array.isArray(value) ? (value as string[]) : [];

  return (
    <Pop trigger={trigger} open={open} onOpenChange={setOpen} width={300}>
      <Select
        aria-label={t('list.filterField')}
        value={fieldKey}
        onValueChange={(key) => {
          const next = fields.find((f) => f.key === key) ?? fields[0];
          setFieldKey(next.key);
          setOp(opsFor(next.kind)[0]);
          setValue(next.kind === 'checkbox' || next.kind === 'completed' ? true : null);
        }}
        options={fields.filter((f) => f.kind !== 'boards' || view.cards.length > 0).map((f) => ({ value: f.key, label: labelOf(f) }))}
      />
      <Select
        aria-label={t('list.filterOp')}
        value={op}
        onValueChange={(next) => setOp(next as FilterOp)}
        options={opsFor(field.kind).map((o) => ({ value: o, label: opLabel(field, o) }))}
      />
      {needsValue &&
        (choices ? (
          <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto" role="group" aria-label={t('list.filterValue')}>
            {choices.map((c) => (
              <label key={c.id} className="flex h-7 cursor-pointer items-center gap-2 rounded-input px-1.5 hover:bg-surface-3">
                <Checkbox
                  checked={ids.includes(c.id)}
                  onCheckedChange={() => setValue(ids.includes(c.id) ? ids.filter((i) => i !== c.id) : [...ids, c.id])}
                />
                {c.label}
              </label>
            ))}
          </div>
        ) : field.kind === 'checkbox' || field.kind === 'completed' ? (
          <Select
            aria-label={t('list.filterValue')}
            value={value ? 'yes' : 'no'}
            onValueChange={(next) => setValue(next === 'yes')}
            options={[
              { value: 'yes', label: t('list.checked') },
              { value: 'no', label: t('list.notChecked') },
            ]}
          />
        ) : field.kind === 'due' || field.kind === 'date' ? (
          <DateCell
            value={typeof value === 'string' ? value : null}
            label={t('list.filterValue')}
            onSave={setValue}
            className={`${FIELD} text-left`}
            display={typeof value === 'string' ? formatDay(value, i18n.language) : <span className="text-fg-subtle">{t('datePicker.placeholder')}</span>}
          />
        ) : (
          <input
            aria-label={t('list.filterValue')}
            type={isNumeric(field.kind) ? 'number' : 'text'}
            value={value === null || value === undefined ? '' : String(value)}
            onChange={(e) => setValue(isNumeric(field.kind) ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)}
            className="h-[30px] rounded-input border border-line-strong bg-surface-1 px-2.5 text-fg focus:border-focus focus-visible:outline-1 focus-visible:outline-offset-0"
          />
        ))}
      <Button
        variant="primary"
        size="sm"
        className="self-end"
        disabled={needsValue && (value === null || value === '' || (Array.isArray(value) && value.length === 0))}
        onClick={() => {
          onApply({ field: field.key, op, value: needsValue ? value : null });
          setOpen(false);
        }}
      >
        {t('list.apply')}
      </Button>
    </Pop>
  );
}
