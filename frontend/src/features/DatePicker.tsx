'use client';

/**
 * A calendar instead of the native (macOS) date popup. Values are `YYYY-MM-DD`, the same
 * string `<input type="date">` gave, and are built from local Y/M/D parts only:
 * `new Date('YYYY-MM-DD')` is UTC midnight and `toISOString()` is UTC, both shift a day
 * east of Greenwich.
 */
import * as Popover from '@radix-ui/react-popover';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { FIELD, IconButton } from '@/features/ui';

/** The locale the app formats dates in (as the list, the cards and the inbox do). */
export const dateLocale = (language: string) => (language.startsWith('sv') ? 'sv-SE' : 'en-GB');

function parse(value: string | null | undefined): Date | null {
  const m = value ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const toValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sameDay = (a: Date | null, b: Date) => a !== null && toValue(a) === toValue(b);
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** The same day in another month, or that month's last day (31 Jan + 1 month = 28 Feb). */
function addMonths(d: Date, n: number) {
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last));
}
const today = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
};

/** A `YYYY-MM-DD` value as the list and the drawer show it ("15 Oct 2026"). */
export function formatDay(value: string, language: string): string {
  const date = parse(value);
  return date ? new Intl.DateTimeFormat(dateLocale(language), { day: 'numeric', month: 'short', year: 'numeric' }).format(date) : value;
}

const KEY_STEPS: Record<string, (d: Date) => Date> = {
  ArrowLeft: (d) => addDays(d, -1),
  ArrowRight: (d) => addDays(d, 1),
  ArrowUp: (d) => addDays(d, -7),
  ArrowDown: (d) => addDays(d, 7),
  PageUp: (d) => addMonths(d, -1),
  PageDown: (d) => addMonths(d, 1),
};

/**
 * A month grid, Monday first: arrows move the day, PageUp/PageDown the month, Enter picks
 * (Escape is the surrounding popover's). `data-date-picker` keeps single-key shortcuts out.
 */
export function Calendar({ value, onPick }: { value: string | null; onPick: (value: string | null) => void }) {
  const { t, i18n } = useTranslation();
  const locale = dateLocale(i18n.language);
  const selected = parse(value);
  const now = today();
  const [focus, setFocus] = useState(() => selected ?? now);
  const grid = useRef<HTMLDivElement>(null);
  // The focused day takes the focus on open and after each key, not after the month buttons.
  const moveFocus = useRef(true);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    grid.current?.querySelector<HTMLElement>('button[tabindex="0"]')?.focus({ preventScroll: true });
  }, [focus]);

  const first = new Date(focus.getFullYear(), focus.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const length = new Date(focus.getFullYear(), focus.getMonth() + 1, 0).getDate();
  // Six rows always, so the popover keeps its size from month to month.
  const cells = Array.from({ length: 42 }, (_, i) => (i < offset || i >= offset + length ? null : new Date(first.getFullYear(), first.getMonth(), i - offset + 1)));
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const month = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(first);

  const onKeyDown = (event: KeyboardEvent) => {
    const step = KEY_STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    moveFocus.current = true;
    setFocus(step(focus));
  };

  const footer = 'h-7 rounded-input px-2 text-[12px] text-fg-muted hover:bg-surface-3 hover:text-fg';
  return (
    <div data-date-picker className="flex w-[232px] flex-col gap-1.5 text-fg">
      <div className="flex items-center justify-between gap-1">
        <IconButton aria-label={t('datePicker.previousMonth')} title={t('datePicker.previousMonth')} onClick={() => setFocus(addMonths(focus, -1))}>
          <ChevronLeft aria-hidden className="h-4 w-4" strokeWidth={1.75} />
        </IconButton>
        <span aria-live="polite" className="text-[13px] font-semibold first-letter:uppercase">
          {month}
        </span>
        <IconButton aria-label={t('datePicker.nextMonth')} title={t('datePicker.nextMonth')} onClick={() => setFocus(addMonths(focus, 1))}>
          <ChevronRight aria-hidden className="h-4 w-4" strokeWidth={1.75} />
        </IconButton>
      </div>
      <div ref={grid} role="grid" aria-label={month} onKeyDown={onKeyDown} className="flex flex-col gap-0.5">
        <div role="row" className="grid grid-cols-7">
          {cells.slice(0, 7).map((_, i) => (
            <span key={i} role="columnheader" className="flex h-6 items-center justify-center text-[11px] font-semibold text-fg-subtle">
              {/* 1 Jan 2024 was a Monday. */}
              {weekday.format(new Date(2024, 0, 1 + i))}
            </span>
          ))}
        </div>
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <div key={row} role="row" className="grid grid-cols-7">
            {cells.slice(row * 7, row * 7 + 7).map((day, i) => {
              if (!day) return <span key={i} role="gridcell" />;
              const isSelected = sameDay(selected, day);
              const isToday = sameDay(now, day);
              return (
                <span key={i} role="gridcell" aria-selected={isSelected} className="flex justify-center">
                  <button
                    type="button"
                    tabIndex={sameDay(focus, day) ? 0 : -1}
                    aria-current={isToday ? 'date' : undefined}
                    onClick={() => onPick(toValue(day))}
                    className={`h-8 w-8 rounded-input text-[12px] tabular-nums ${
                      isSelected
                        ? 'bg-brand font-[650] text-brand-fg hover:bg-brand-hover'
                        : `hover:bg-surface-3 ${isToday ? 'font-[650] text-fg underline decoration-2 underline-offset-4' : 'text-fg-muted'}`
                    }`}
                  >
                    {day.getDate()}
                  </button>
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between border-t border-line pt-1.5">
        <button type="button" className={footer} onClick={() => onPick(toValue(now))}>
          {t('datePicker.today')}
        </button>
        {value && (
          <button type="button" className={footer} onClick={() => onPick(null)}>
            {t('datePicker.clear')}
          </button>
        )}
      </div>
    </div>
  );
}

/** A field that opens the calendar; `value` and `onChange` use `YYYY-MM-DD` or null. */
export function DatePicker({
  value,
  onChange,
  id,
  'aria-label': ariaLabel,
  className = '',
}: {
  value: string | null;
  onChange: (value: string | null) => void;
  id?: string;
  'aria-label'?: string;
  className?: string;
}) {
  const { i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          id={id}
          aria-label={ariaLabel}
          data-date-picker
          className={`${FIELD} inline-flex items-center justify-between gap-1.5 text-left ${className}`}
        >
          <span className="min-w-0 truncate">{value ? formatDay(value, i18n.language) : ''}</span>
          <CalendarIcon aria-hidden className="h-3.5 w-3.5 shrink-0 text-fg-muted" strokeWidth={1.75} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 rounded-tab border border-line-strong bg-surface-2 p-2 shadow-block"
        >
          <Calendar
            value={value}
            onPick={(next) => {
              onChange(next);
              setOpen(false);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
