'use client';

import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';

import type { Person } from '@/bindings/Person';
import type { PropertyDef } from '@/bindings/PropertyDef';
import type { JsonValue } from '@/bindings/serde_json/JsonValue';
import { swatchClass } from '@/features/colors';
import { personName } from '@/features/ui';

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
