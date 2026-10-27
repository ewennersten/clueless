import type { ReactNode } from 'react';

/** One block of the settings page. The id lets a link such as `/settings#models` scroll to it. */
export function Section({ id, title, hint, children }: { id: string; title: string; hint?: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-4 space-y-3">
      <div className="space-y-1">
        <h2 id={`${id}-heading`} className="text-lg font-semibold">
          {title}
        </h2>
        {hint && <p className="text-sm text-fg-subtle">{hint}</p>}
      </div>
      {children}
    </section>
  );
}
