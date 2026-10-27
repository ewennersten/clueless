'use client';

import type { ReactNode } from 'react';

/** Frames the current route inside the app shell. Every screen is a Clueless screen now. */
export function AreaRouter({ children }: { children: ReactNode }) {
  return <div className="h-full overflow-hidden">{children}</div>;
}
