'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';

import type { Person } from '@/bindings/Person';
import type { PropertyDef } from '@/bindings/PropertyDef';
import type { JsonValue } from '@/bindings/serde_json/JsonValue';
import { swatchClass } from '@/features/colors';
import { personName, Select, TextInput } from '@/features/ui';

/** A solid option chip, as on cards and in list cells. */
export const CHIP = 'inline-flex h-[18px] items-center whitespace-nowrap rounded-full px-[7px] text-[11px] font-[650]';

/** Plain values on cards and in cells: small, semibold, muted. */
const META = 'text-[11px] font-semibold text-fg-muted';

type Config = { min?: number; max?: number; step?: number; unit?: string | null };

function config(property: PropertyDef): Config {
  return (property.config ?? {}) as Config;
}

function formatDate(value: string, locale: string): string {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(dateOnly ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, dateOnly ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

/** Compact, read-only rendering of a value (cards and list cells). */
export function PropertyValueView({
  property,
  value,
  people,
}: {
  property: PropertyDef;
  value: JsonValue | undefined;
  people: Person[];
}) {
  const { t, i18n } = useTranslation();
  if (value === undefined || value === null) return null;
  const unit = config(property).unit;
  switch (property.type) {
    case 'select': {
      const option = property.options.find((o) => o.id === value);
      return option ? <span className={`${CHIP} ${swatchClass(option.colorKey)}`}>{option.label}</span> : null;
    }
    case 'multi_select':
      return (
        <span className="inline-flex flex-wrap gap-1">
          {(Array.isArray(value) ? value : []).map((id) => {
            const option = property.options.find((o) => o.id === id);
            return option ? (
              <span key={option.id} className={`${CHIP} ${swatchClass(option.colorKey)}`}>
                {option.label}
              </span>
            ) : null;
          })}
        </span>
      );
    case 'checkbox':
      return value ? <Check aria-label={t('properties.checked')} className="h-3.5 w-3.5" /> : null;
    case 'slider':
    case 'number':
      return (
        <span className={`${META} tabular-nums`}>
          {new Intl.NumberFormat(i18n.language).format(Number(value))}
          {unit ? ` ${unit}` : ''}
        </span>
      );
    case 'date':
      return <span className={META}>{formatDate(String(value), i18n.language)}</span>;
    case 'person': {
      const person = people.find((p) => p.id === value);
      return person ? <span className={META}>{personName(person, t('people.me'))}</span> : null;
    }
    case 'url': {
      let host = String(value);
      try {
        host = new URL(String(value)).host || host;
      } catch {
        /* keep raw */
      }
      return <span className="text-[11px] font-semibold text-link">{host}</span>;
    }
    default:
      return <span className={`${META} truncate`}>{String(value)}</span>;
  }
}

/** An input for a task's value. `onChange(null)` clears the value. */
export function PropertyValueEditor({
  property,
  value,
  people,
  onChange,
  id,
}: {
  property: PropertyDef;
  value: JsonValue | undefined;
  people: Person[];
  onChange: (value: JsonValue) => void;
  id: string;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(value === undefined || value === null ? '' : String(value));
  useEffect(() => {
    setDraft(value === undefined || value === null ? '' : String(value));
  }, [value]);
  const cfg = config(property);

  const commitText = () => {
    const next = draft.trim();
    const current = value === undefined || value === null ? '' : String(value);
    if (next === current) return;
    onChange(next === '' ? null : next);
  };

  switch (property.type) {
    case 'select':
      return (
        <Select id={id} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">{t('common.none')}</option>
          {property.options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </Select>
      );
    case 'multi_select': {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div id={id} role="group" className="flex flex-wrap gap-2">
          {property.options.map((o) => {
            const on = selected.includes(o.id);
            return (
              <label key={o.id} className={`flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs ${swatchClass(o.colorKey)}`}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => onChange(on ? selected.filter((s) => s !== o.id) : [...selected, o.id])}
                />
                {o.label}
              </label>
            );
          })}
        </div>
      );
    }
    case 'checkbox':
      return <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
    case 'slider':
      return (
        <div className="flex items-center gap-2">
          <input
            id={id}
            type="range"
            min={cfg.min ?? 0}
            max={cfg.max ?? 10}
            step={cfg.step ?? 1}
            value={typeof value === 'number' ? value : (cfg.min ?? 0)}
            onChange={(e) => onChange(Number(e.target.value))}
          />
          <span className="text-xs tabular-nums text-fg-muted">
            {typeof value === 'number' ? value : t('common.none')}
            {cfg.unit ? ` ${cfg.unit}` : ''}
          </span>
          {value !== undefined && value !== null && (
            <button type="button" className="text-xs text-fg-subtle underline" onClick={() => onChange(null)}>
              {t('common.clear')}
            </button>
          )}
        </div>
      );
    case 'number':
      return (
        <TextInput
          id={id}
          type="number"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const current = value === undefined || value === null ? '' : String(value);
            if (draft === current) return;
            onChange(draft === '' ? null : Number(draft));
          }}
        />
      );
    case 'date':
      return (
        <TextInput
          id={id}
          type="date"
          value={typeof value === 'string' ? value.slice(0, 10) : ''}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
    case 'person':
      return (
        <Select id={id} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">{t('common.none')}</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {personName(p, t('people.me'))}
            </option>
          ))}
        </Select>
      );
    case 'url':
    case 'text':
    default:
      return (
        <TextInput
          id={id}
          type={property.type === 'url' ? 'url' : 'text'}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
      );
  }
}
