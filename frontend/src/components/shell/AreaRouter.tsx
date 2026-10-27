'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

const LEGACY_PATHS = ['/settings'];

function under(pathname: string, roots: string[]) {
  return roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

/**
 * Chooses how the current route is framed inside the app shell:
 * - Legacy screens use the light token set until they are rebuilt (their raw
 *   colors assume a light background).
 * - Clueless screens render as-is.
 */
export function AreaRouter({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/';

  if (under(pathname, LEGACY_PATHS)) {
    return (
      <div data-theme="light" className="h-full overflow-y-auto bg-canvas text-fg">
        {children}
      </div>
    );
  }

  return <div className="h-full overflow-hidden">{children}</div>;
}
