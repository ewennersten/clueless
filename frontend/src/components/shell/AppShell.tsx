'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CalendarCheck2,
  Inbox,
  LayoutGrid,
  ListChecks,
  Mic,
  Settings,
  SlidersHorizontal,
  Users,
} from 'lucide-react';

import { fillClass } from '@/features/colors';
import { useCluelessQuery } from '@/features/data';
import { clueless } from '@/lib/api/clueless';

interface NavItem {
  href: string;
  labelKey: string;
  icon: typeof Inbox;
  /** Extra paths that belong to this section. */
  match?: string[];
}

const NAV: NavItem[] = [
  { href: '/', labelKey: 'nav.allTasks', icon: ListChecks },
  { href: '/boards', labelKey: 'nav.boards', icon: LayoutGrid },
  { href: '/inbox', labelKey: 'nav.inbox', icon: Inbox },
  { href: '/meetings', labelKey: 'nav.meetings', icon: Mic, match: ['/meeting-details', '/notes'] },
  { href: '/people', labelKey: 'nav.people', icon: Users },
  { href: '/properties', labelKey: 'nav.properties', icon: SlidersHorizontal },
  { href: '/settings', labelKey: 'nav.settings', icon: Settings },
];

function isActive(pathname: string, item: NavItem) {
  if (item.href === '/') return pathname === '/';
  return [item.href, ...(item.match ?? [])].some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function BoardLinks({ pathname }: { pathname: string }) {
  const { t } = useTranslation();
  const params = useSearchParams();
  const activeBoard = pathname === '/board' ? params.get('id') : null;
  const { data: boards } = useCluelessQuery(() => clueless.boards.list(), []);
  if (!boards?.length) return null;
  return (
    <ul className="mt-1 space-y-0.5 pl-7" aria-label={t('nav.boardList')}>
      {boards.map((board) => (
        <li key={board.id}>
          <Link
            href={`/board?id=${board.id}`}
            aria-current={activeBoard === board.id ? 'page' : undefined}
            className={`flex items-center gap-2 rounded px-2 py-1 text-sm text-fg-secondary hover:bg-surface-hover ${
              activeBoard === board.id ? 'bg-surface-selected text-fg' : ''
            }`}
          >
            <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-sm ${fillClass(board.colorKey)}`} />
            <span className="truncate">{board.name}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const pathname = usePathname() ?? '/';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-surface text-fg">
      <nav
        aria-label={t('nav.main')}
        className="titlebar flex w-60 shrink-0 flex-col border-r border-line bg-surface-panel pb-3 pt-8"
      >
        <div className="no-drag flex items-center gap-2 px-4 pb-4">
          <CalendarCheck2 aria-hidden className="h-5 w-5" />
          <span className="font-semibold">{t('app.name')}</span>
        </div>
        <ul className="no-drag flex-1 space-y-0.5 overflow-y-auto px-2">
          {NAV.map((item) => {
            const active = isActive(pathname, item);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-surface-hover ${
                    active ? 'bg-surface-selected font-medium text-fg' : 'text-fg-secondary'
                  }`}
                >
                  <Icon aria-hidden className="h-4 w-4" />
                  {t(item.labelKey)}
                </Link>
                {item.href === '/boards' && (
                  <Suspense fallback={null}>
                    <BoardLinks pathname={pathname} />
                  </Suspense>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
      <main className="relative min-w-0 flex-1 overflow-hidden">{children}</main>
    </div>
  );
}
