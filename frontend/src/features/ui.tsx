'use client';

/**
 * Deliberately plain, token-styled building blocks for phase 1A. The visual design
 * arrives in phase 1B; until then these keep every new screen on the semantic
 * tokens (no raw colors) and accessible (labels, focus ring, native controls).
 */
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';

import type { Person } from '@/bindings/Person';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand text-brand-fg hover:bg-brand-hover',
  secondary: 'border border-line-strong bg-surface-raised text-fg hover:bg-surface-hover',
  ghost: 'text-fg-secondary hover:bg-surface-hover hover:text-fg',
  danger: 'bg-danger text-danger-fg',
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' }>(
  function Button({ variant = 'secondary', size = 'md', className = '', type = 'button', ...props }, ref) {
    const sizing = size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-3 py-1.5 text-sm';
    return (
      <button
        ref={ref}
        type={type}
        className={`inline-flex items-center gap-1.5 rounded font-medium disabled:cursor-not-allowed disabled:text-fg-muted ${sizing} ${VARIANTS[variant]} ${className}`}
        {...props}
      />
    );
  },
);

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TextInput(
  { className = '', ...props },
  ref,
) {
  return (
    <input
      ref={ref}
      className={`rounded border border-line-strong bg-surface-sunken px-2 py-1 text-sm text-fg placeholder:text-fg-muted ${className}`}
      {...props}
    />
  );
});

export function Select({ className = '', children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`rounded border border-line-strong bg-surface-sunken px-2 py-1 text-sm text-fg ${className}`}
      {...props}
    >
      {children}
    </select>
  );
}

export function Field({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-xs font-medium uppercase tracking-wide text-fg-muted">
        {label}
      </label>
      {children}
    </div>
  );
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="flex items-center justify-between gap-4 border-b border-line px-6 pb-3 pt-8">
      <h1 className="text-xl font-semibold">{title}</h1>
      <div className="flex items-center gap-2">{children}</div>
    </header>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="px-6 py-10 text-center text-sm text-fg-muted">{children}</p>;
}

export function personName(person: Person | undefined, meLabel: string): string {
  if (!person) return '';
  return person.isMe ? meLabel : person.displayName;
}
