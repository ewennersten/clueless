'use client';

/**
 * Building blocks styled after the design handoff (contrast A): pill buttons, 6 px
 * inputs on surface-2, solid fills only. Every interactive element keeps the global
 * lemon focus ring from globals.css.
 */
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';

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

const FIELD =
  'h-[30px] rounded-input border border-line-strong bg-surface-2 px-2.5 text-[13px] text-fg placeholder:text-fg-subtle hover:border-line-hover hover:bg-surface-3 focus:border-focus focus:bg-surface-2 focus-visible:outline-1 focus-visible:outline-offset-0 disabled:border-surface-3 disabled:bg-surface-1 disabled:text-fg-disabled aria-[invalid=true]:border-2 aria-[invalid=true]:border-danger';

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TextInput(
  { className = '', ...props },
  ref,
) {
  return <input ref={ref} className={`${FIELD} ${className}`} {...props} />;
});

export function Select({ className = '', children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`${FIELD} pr-7 ${className}`} {...props}>
      {children}
    </select>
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
