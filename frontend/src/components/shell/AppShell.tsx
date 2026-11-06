'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { listen } from '@tauri-apps/api/event';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { Folder, Inbox, ListTodo, Mic, Plus, Settings2, Tags, Trash2, Users } from 'lucide-react';

import { colorKey } from '@/features/colors';
import { notifyDataChanged, useCluelessQuery } from '@/features/data';
import { isTypingTarget, requestNewTask, useWindowKeydown } from '@/features/keyboard';
import { CommandPalette } from '@/features/palette/CommandPalette';
import { ShortcutSheet } from '@/features/shortcuts/ShortcutSheet';
import { clueless } from '@/lib/api/clueless';
import type { RecordingStatus } from '@/bindings/RecordingStatus';
import {
  CAPTURE_ERROR_EVENTS,
  CAPTURE_WARNING_EVENTS,
  inDesktop,
  MEETING_CHANGED_EVENT,
  QUICK_ADDED_EVENT,
  RECORDING_START_FAILED_EVENT,
  RECORDING_STATUS_EVENT,
  type QuickAdded,
} from '@/lib/desktop';

interface NavItem {
  href: string;
  labelKey: string;
  /** Tooltip when the rail label is shortened. */
  titleKey?: string;
  icon: typeof Inbox;
  /** Extra paths that belong to this section. */
  match?: string[];
}

const NAV: NavItem[] = [
  { href: '/', labelKey: 'nav.allTasks', icon: ListTodo },
  { href: '/boards', labelKey: 'nav.boards', icon: Folder, match: ['/board'] },
  { href: '/inbox', labelKey: 'nav.inbox', icon: Inbox },
  { href: '/meetings', labelKey: 'nav.meetings', icon: Mic, match: ['/meeting'] },
  { href: '/people', labelKey: 'nav.people', icon: Users },
];

const NAV_BOTTOM: NavItem[] = [
  { href: '/trash', labelKey: 'nav.trash', icon: Trash2 },
  { href: '/properties', labelKey: 'nav.propertiesShort', titleKey: 'nav.properties', icon: Tags },
  { href: '/settings', labelKey: 'nav.settings', icon: Settings2 },
];

/** Views with their own "new task" entry point; elsewhere N opens All tasks. */
const NEW_TASK_PATHS = ['/', '/board'];

function isActive(pathname: string, item: NavItem) {
  if (item.href === '/') return pathname === '/';
  return [item.href, ...(item.match ?? [])].some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function RailLink({ item, pathname, badge = 0 }: { item: NavItem; pathname: string; badge?: number }) {
  const { t } = useTranslation();
  const active = isActive(pathname, item);
  const Icon = item.icon;
  const label = t(item.labelKey);
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      title={item.titleKey ? t(item.titleKey) : undefined}
      className={`relative flex h-[52px] w-[52px] flex-col items-center justify-center gap-[3px] rounded-tab py-1 ${
        active ? 'bg-surface-3 text-fg' : 'text-fg-muted hover:bg-surface-2 hover:text-fg'
      }`}
    >
      <Icon aria-hidden className="h-5 w-5" strokeWidth={1.75} />
      {badge > 0 && (
        <span
          aria-hidden
          className="absolute right-1 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold leading-none text-brand-fg"
        >
          {badge > 99 ? '99+' : badge}
        </span>
      )}
      {/* Long labels (mostly Swedish) get a narrower width axis and up to two lines. */}
      <span
        className={`line-clamp-2 max-w-full px-0.5 text-center text-[10px] font-semibold leading-[11px] ${
          label.length > 9 ? "[font-variation-settings:'wdth'_78]" : ''
        }`}
      >
        {label}
      </span>
      {badge > 0 && <span className="sr-only">{t('nav.inboxWaiting', { count: badge })}</span>}
    </Link>
  );
}

function useToday(locale: string) {
  // Set after mount: the static export is rendered at build time, so a date in the
  // first render would not match the browser's and break hydration.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!now) return '';
  // en-GB reads "Fri 16 Oct", like the design; Swedish reads "fre 16 okt.".
  const tag = locale.startsWith('sv') ? 'sv-SE' : 'en-GB';
  return new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'short' }).format(now);
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : name.slice(0, 2)).toUpperCase();
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/';
  // The quick add window renders its page alone.
  if (pathname === '/quick-add') return <>{children}</>;
  return <Shell pathname={pathname}>{children}</Shell>;
}

function Shell({ children, pathname }: { children: ReactNode; pathname: string }) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const today = useToday(i18n.language);
  const { data: me } = useCluelessQuery(() => clueless.people.me(), []);
  const meLabel = t('people.me');
  const { data: waiting = 0 } = useCluelessQuery(() => clueless.suggestions.count(), []);

  const newTask = () => {
    if (NEW_TASK_PATHS.includes(pathname)) requestNewTask();
    else router.push('/?new=1');
  };

  // A task added from the quick add window: refresh and confirm here.
  useEffect(() => {
    const unlisten = listen<QuickAdded>(QUICK_ADDED_EVENT, ({ payload }) => {
      notifyDataChanged();
      toast(payload.boardName ? t('quickAdd.addedTo', { board: payload.boardName }) : t('quickAdd.added'), {
        style: payload.colorKey ? { ['--toast-block' as string]: `var(--board-${colorKey(payload.colorKey)})` } : undefined,
      });
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [t]);

  // Recording and transcription run in Rust. Refresh on their events, and open the
  // recording view when a new meeting starts (shortcut, tray or this window).
  const lastRecording = useRef<string | null>(null);
  useEffect(() => {
    if (!inDesktop()) return;
    // One event per stored live segment: refresh lists and counts at most every 2 s
    // (the meeting page reloads itself per event). The timer fires after the last event.
    let pending: number | undefined;
    const stops = [
      // Capture trouble while recording, and a failed start from the tray or shortcut.
      ...Object.entries(CAPTURE_ERROR_EVENTS).map(([event, key]) => listen(event, () => toast.error(t(`meetings.capture.${key}`), { id: event }))),
      ...Object.entries(CAPTURE_WARNING_EVENTS).map(([event, key]) =>
        // The event name as id: a repeat (one per failed chunk) replaces the toast instead of stacking.
        listen<Record<string, unknown>>(event, ({ payload }) => toast(t(`meetings.capture.${key}`, { ...payload }), { id: event })),
      ),
      listen<{ code: string; message: string }>(RECORDING_START_FAILED_EVENT, ({ payload }) =>
        toast.error(t(`errors.${payload.code}`, { defaultValue: t('errors.unknown') })),
      ),
      listen(MEETING_CHANGED_EVENT, () => {
        pending ??= window.setTimeout(() => {
          pending = undefined;
          notifyDataChanged();
        }, 2000);
      }),
      listen<RecordingStatus>(RECORDING_STATUS_EVENT, ({ payload }) => {
        notifyDataChanged();
        const id = payload.meetingId;
        if (!id || id === lastRecording.current) return;
        lastRecording.current = id;
        const here = /^\/meeting\/?$/.test(window.location.pathname) && new URLSearchParams(window.location.search).get('id') === id;
        if (!here) router.push(`/meeting?id=${id}`);
      }),
    ];
    return () => {
      window.clearTimeout(pending);
      stops.forEach((stop) => void stop.then((unlisten) => unlisten()));
    };
  }, [router, t]);

  useWindowKeydown((event) => {
    if (event.key.toLowerCase() !== 'n' || event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTypingTarget(event.target) || document.querySelector('[role="dialog"]')) return;
    event.preventDefault();
    newTask();
  });

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-canvas text-fg">
      <nav aria-label={t('nav.main')} className="relative flex w-16 shrink-0 flex-col items-center gap-1 pb-3">
        {/* Room for the macOS traffic lights; dragging here moves the window. */}
        <div data-tauri-drag-region className="h-[52px] w-full shrink-0" />
        {/* The rail's edge starts below the traffic lights; a full-height border would cut through the green one. */}
        <div aria-hidden className="pointer-events-none absolute bottom-0 right-0 top-[52px] w-px bg-surface-2" />
        {NAV.map((item) => (
          <RailLink key={item.href} item={item} pathname={pathname} badge={item.href === '/inbox' ? waiting : 0} />
        ))}
        <div className="flex-1" />
        {NAV_BOTTOM.map((item) => (
          <RailLink key={item.href} item={item} pathname={pathname} />
        ))}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <div data-tauri-drag-region className="flex h-11 shrink-0 items-center gap-2.5 px-4">
          <div data-tauri-drag-region className="flex-1 self-stretch" />
          <span className="text-[12px] text-fg-subtle tabular-nums">{today}</span>
          <button
            type="button"
            onClick={newTask}
            className="inline-flex h-[30px] items-center gap-1.5 rounded-full bg-brand pl-2.5 pr-1.5 font-[650] text-brand-fg hover:bg-brand-hover active:bg-brand-pressed"
          >
            <Plus aria-hidden className="h-4 w-4" strokeWidth={1.75} />
            {t('nav.newTask')}
            <kbd className="h-[18px] rounded-[5px] bg-ink px-[5px] font-sans text-[11px] font-bold leading-[18px] text-brand">N</kbd>
          </button>
          <Link
            href="/people?id=me"
            aria-label={t('nav.openMe')}
            title={meLabel}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-board-lemon text-[11px] font-bold text-board-lemon-on"
          >
            {initials(me && me.displayName ? me.displayName : meLabel)}
          </Link>
        </div>
        <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">{children}</main>
        <Suspense fallback={null}>
          <CommandPalette />
        </Suspense>
        <ShortcutSheet />
      </div>
    </div>
  );
}
