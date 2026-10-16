'use client';

import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import MainContent from '@/components/MainContent';
import { OnboardingFlow } from '@/components/onboarding';
import Sidebar from '@/components/Sidebar';

const MEETING_PATHS = ['/meetings', '/meeting-details', '/notes'];
const LEGACY_PATHS = ['/settings'];

function under(pathname: string, roots: string[]) {
  return roots.some((root) => pathname === root || pathname.startsWith(`${root}/`));
}

/**
 * Chooses how the current route is framed inside the app shell:
 * - Meetings (inherited from Meetily): the meeting sidebar, or onboarding until
 *   transcription is set up. Onboarding never blocks the rest of the app.
 * - Legacy screens use the light token set until they are rebuilt (their raw
 *   colors assume a light background).
 * - Clueless screens render as-is.
 */
export function AreaRouter({
  children,
  showOnboarding,
  onOnboardingComplete,
}: {
  children: ReactNode;
  showOnboarding: boolean;
  onOnboardingComplete: () => void;
}) {
  const pathname = usePathname() ?? '/';

  if (under(pathname, MEETING_PATHS)) {
    return (
      // The transform makes Meetily's position:fixed sidebar fixed to this area
      // instead of the window, so it sits next to the app navigation.
      <div data-theme="light" className="h-full overflow-hidden bg-surface text-fg [transform:translateZ(0)]">
        {showOnboarding ? (
          <OnboardingFlow onComplete={onOnboardingComplete} />
        ) : (
          <div className="flex h-full">
            <Sidebar />
            <MainContent>{children}</MainContent>
          </div>
        )}
      </div>
    );
  }

  if (under(pathname, LEGACY_PATHS)) {
    return (
      <div data-theme="light" className="h-full overflow-y-auto bg-surface text-fg">
        {children}
      </div>
    );
  }

  return <div className="h-full overflow-hidden">{children}</div>;
}
