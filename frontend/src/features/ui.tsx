'use client';

/**
 * Building blocks styled after the design handoff (contrast A): pill buttons, 6 px
 * inputs on surface-2, solid fills only. Every interactive element keeps the global
 * lemon focus ring from globals.css.
 */
import * as Dialog from '@radix-ui/react-dialog';
import * as RadixSelect from '@radix-ui/react-select';
import { Check, ChevronDown, ChevronUp, X } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';

import type { Person } from '@/bindings/Person';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary:
    'bg-brand font-[650] text-brand-fg hover:bg-brand-hover active:translate-y-px active:bg-brand-pressed disabled:bg-surface-3 disabled:text-fg-disabled',
  secondary:
    'border border-line-strong bg-surface-2 font-semibold text-fg hover:border-line-hover hover:bg-surface-3 active:bg-surface-4 disabled:border-surface-3 disabled:bg-surface-1 disabled:text-fg-disabled',
  ghost: 'font-semibold text-fg-muted hover:bg-surface-2 hover:text-fg active:bg-surface-3 disabled:bg-transparent disabled:text-line-strong',
  danger:
    'bg-danger font-[650] text-danger-fg hover:bg-danger-hover active:bg-danger-pressed disabled:bg-surface-3 disabled:text-fg-disabled',
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }>(
  function Button({ variant = 'secondary', size = 'md', className = '', type = 'button', ...props }, ref) {
    const sizing = size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-[30px] px-3.5 text-[13px]';
    return (
      <button
        ref={ref}
        type={type}
        className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full disabled:cursor-not-allowed ${sizing} ${VARIANTS[variant]} ${className}`}
        {...props}
      />
    );
  },
);

/** A square icon-only button; always pass an aria-label (and a title for the tooltip). */
export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement>>(function IconButton(
  { className = '', type = 'button', ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:bg-surface-3 hover:text-fg active:bg-surface-4 disabled:text-line-strong ${className}`}
      {...props}
    />
  );
});

export const FIELD =
  'h-[30px] rounded-input border border-line-strong bg-surface-2 px-2.5 text-[13px] text-fg placeholder:text-fg-subtle hover:border-line-hover hover:bg-surface-3 focus:border-focus focus:bg-surface-2 focus-visible:outline-1 focus-visible:outline-offset-0 disabled:border-surface-3 disabled:bg-surface-1 disabled:text-fg-disabled aria-[invalid=true]:border-2 aria-[invalid=true]:border-danger';

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TextInput(
  { className = '', ...props },
  ref,
) {
  return <input ref={ref} className={`${FIELD} ${className}`} {...props} />;
});

/**
 * A native checkbox (so labels, forms and keyboard work unchanged; it is still an INPUT for
 * the shortcut guard) drawn with tokens. `className` goes on the wrapper, e.g. for margins.
 */
export function Checkbox({
  checked,
  onCheckedChange,
  className = '',
  ...props
}: { checked: boolean; onCheckedChange: (checked: boolean) => void } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'checked' | 'onChange'
>) {
  return (
    <span className={`relative inline-flex h-4 w-4 shrink-0 ${className}`}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onCheckedChange(e.target.checked)}
        className="peer h-4 w-4 cursor-pointer appearance-none rounded border border-line-strong bg-surface-2 hover:border-line-hover checked:border-brand checked:bg-brand disabled:cursor-not-allowed disabled:border-surface-3 disabled:bg-surface-1 disabled:checked:bg-surface-3"
        {...props}
      />
      <Check
        aria-hidden
        strokeWidth={3}
        className="pointer-events-none absolute inset-0 hidden h-4 w-4 p-[2px] text-brand-fg peer-checked:block peer-disabled:text-fg-disabled"
      />
    </span>
  );
}

/** The native range input, restyled by `.slider` in globals.css. Same props as `<input type="range">`. */
export const Slider = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>>(function Slider(
  { className = '', ...props },
  ref,
) {
  return <input ref={ref} type="range" className={`slider ${className}`} {...props} />;
});

export type SelectOption = { value: string; label: string; disabled?: boolean };

// Radix forbids "" as an item value; "" options ("System default", "None") go through this instead.
const EMPTY = '__clueless_empty__';
const toItem = (value: string) => (value === '' ? EMPTY : value);

/**
 * A dropdown styled like the app instead of the native (macOS) popup: a field with a
 * chevron, and a menu like the popover menus that portals above dialogs and scrolls.
 */
export function Select({
  value,
  onValueChange,
  options,
  id,
  'aria-label': ariaLabel,
  className = '',
  disabled,
  onOpenChange,
  placeholder,
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: SelectOption[];
  id?: string;
  'aria-label'?: string;
  className?: string;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
  placeholder?: string;
}) {
  const chevron = 'h-3.5 w-3.5 shrink-0 text-fg-muted';
  return (
    <RadixSelect.Root value={toItem(value)} onValueChange={(next) => onValueChange(next === EMPTY ? '' : next)} onOpenChange={onOpenChange} disabled={disabled}>
      <RadixSelect.Trigger
        id={id}
        aria-label={ariaLabel}
        className={`${FIELD} inline-flex items-center justify-between gap-1.5 text-left data-[placeholder]:text-fg-subtle ${className}`}
      >
        <RadixSelect.Value placeholder={placeholder} className="min-w-0 truncate" />
        <RadixSelect.Icon asChild>
          <ChevronDown aria-hidden className={chevron} strokeWidth={1.75} />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          collisionPadding={8}
          className="z-50 max-h-[min(var(--radix-select-content-available-height),18rem)] min-w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-16px)] overflow-hidden rounded-tab border border-line-strong bg-surface-2 text-[13px] text-fg shadow-block"
        >
          <RadixSelect.ScrollUpButton className="flex h-5 shrink-0 items-center justify-center">
            <ChevronUp aria-hidden className={chevron} strokeWidth={1.75} />
          </RadixSelect.ScrollUpButton>
          <RadixSelect.Viewport className="p-1">
            {options.map((option) => (
              <RadixSelect.Item
                key={toItem(option.value)}
                value={toItem(option.value)}
                disabled={option.disabled}
                className="flex h-7 cursor-default select-none items-center gap-2 rounded-input px-1.5 outline-none data-[disabled]:text-fg-disabled data-[highlighted]:bg-surface-3"
              >
                <RadixSelect.ItemText className="min-w-0 truncate">{option.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator className="ml-auto">
                  <Check aria-hidden className="h-3.5 w-3.5" strokeWidth={2} />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
          <RadixSelect.ScrollDownButton className="flex h-5 shrink-0 items-center justify-center">
            <ChevronDown aria-hidden className={chevron} strokeWidth={1.75} />
          </RadixSelect.ScrollDownButton>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

/** A keyboard key, as in the design's shortcut hints. */
export function Kbd({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={`inline-flex h-[18px] items-center rounded-[5px] border border-line-strong bg-surface-3 px-[5px] font-sans text-[11px] font-semibold leading-[14px] text-fg-muted ${className}`}
    >
      {children}
    </kbd>
  );
}

export function Field({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="type-micro text-fg-subtle">
        {label}
      </label>
      {children}
    </div>
  );
}

export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-4 border-b border-line px-6 pb-3 pt-4">
      <h1 className="type-view-title">{title}</h1>
      <div className="flex items-center gap-2">{children}</div>
    </header>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-6 py-10 text-center text-sm text-fg-subtle">{children}</p>;
}

export function personName(person: Person | undefined, meLabel: string): string {
  if (!person) return '';
  return person.isMe ? meLabel : person.displayName;
}

/**
 * A dialog panel: surface-1, 20 px radius, hard offset block and no scrim (the app
 * behind stays visible and undimmed). Esc and the close button dismiss it.
 */
export function Modal({
  open,
  onOpenChange,
  title,
  closeLabel,
  children,
  className = '',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  closeLabel: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40" />
        <Dialog.Content
          aria-describedby={undefined}
          className={`fixed left-1/2 top-[120px] z-50 flex w-[440px] max-w-[calc(100vw-32px)] -translate-x-1/2 flex-col gap-4 rounded-panel border border-line-hover bg-surface-1 p-5 text-fg shadow-[8px_8px_0_0_var(--canvas)] ${className}`}
        >
          <div className="flex items-center justify-between gap-3">
            <Dialog.Title className="type-display-l text-[24px] leading-[28px]">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton aria-label={closeLabel} title={closeLabel}>
                <X aria-hidden className="h-4 w-4" />
              </IconButton>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
