'use client';

/**
 * ⌘K: search tasks, boards and people, and run commands. Opened on a board it is
 * scoped to that board ("In Hamnverket"); Backspace in an empty field drops the
 * scope. ↑↓ move, ↵ runs, Esc closes. "New task" opens quick add with the text.
 */
import * as Dialog from '@radix-ui/react-dialog';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, Columns3, Folder, FolderPlus, Keyboard, List, ListTodo, Plus, Search, Settings2, Tags, Users, X, Zap } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import type { BoardView } from '@/bindings/BoardView';
import type { TaskSummary } from '@/bindings/TaskSummary';
import { colorKey } from '@/features/colors';
import { useCluelessQuery } from '@/features/data';
import { useWindowKeydown } from '@/features/keyboard';
import { OPEN_SHORTCUTS_EVENT } from '@/features/shortcuts/ShortcutSheet';
import { lastBoardId, QuickAdd } from '@/features/quickadd/QuickAdd';
import { Avatar } from '@/features/tasks/TaskCard';
import { Kbd, personName } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';
import { inDesktop, quickAdd } from '@/lib/desktop';

const KEYS = { up: '↑', down: '↓', enter: '↵', tab: 'Tab', backspace: '⌫' };

interface Item {
  id: string;
  section: 'tasks' | 'boards' | 'people' | 'commands';
  label: string;
  icon?: ReactNode;
  meta?: ReactNode;
  hint?: ReactNode;
  run: () => void;
}

/** The label with every query word highlighted. */
function Highlight({ text, query }: { text: string; query: string }) {
  const words = query.trim().split(/\s+/).filter(Boolean).map((w) => w.toLowerCase());
  if (!words.length) return <>{text}</>;
  const lower = text.toLowerCase();
  const marks: [number, number][] = [];
  for (const w of words) {
    let at = lower.indexOf(w);
    while (at >= 0) {
      marks.push([at, at + w.length]);
      at = lower.indexOf(w, at + w.length);
    }
  }
  marks.sort((a, b) => a[0] - b[0]);
  const parts: ReactNode[] = [];
  let pos = 0;
  for (const [start, end] of marks) {
    if (start < pos) continue;
    parts.push(text.slice(pos, start));
    parts.push(
      <mark key={start} className="rounded-[3px] bg-focus px-px text-ink">
        {text.slice(start, end)}
      </mark>,
    );
    pos = end;
  }
  parts.push(text.slice(pos));
  return <>{parts}</>;
}

export function CommandPalette() {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname() ?? '/';
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [adding, setAdding] = useState<string | null>(null);
  const currentBoard = pathname === '/board' ? params.get('id') : null;

  useWindowKeydown((event) => {
    if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey) && !event.altKey) {
      event.preventDefault();
      setOpen((was) => !was);
    }
  });

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    setScope(currentBoard);
  }, [open, currentBoard]);

  const { data: boards = [] } = useCluelessQuery(() => (open ? clueless.boards.list(false) : Promise.resolve([] as Board[])), [open]);
  const { data: people = [] } = useCluelessQuery(() => (open ? clueless.people.list() : Promise.resolve([])), [open]);
  const { data: tasks = [] } = useCluelessQuery(() => (open ? clueless.tasks.list({}) : Promise.resolve([] as TaskSummary[])), [open]);
  const boardIds = boards.map((b) => b.id).join(',');
  const { data: views = [] } = useCluelessQuery<BoardView[]>(() => Promise.all(boards.map((b) => clueless.boards.view(b.id))), [boardIds]);
  const { data: hits = [] } = useCluelessQuery(() => (open && query.trim() ? clueless.search.tasks(query, 20) : Promise.resolve([])), [open, query]);

  const scopeBoard = boards.find((b) => b.id === scope) ?? null;
  const columnName = (columnId: string) => views.flatMap((v) => v.columns).find((c) => c.id === columnId)?.name ?? '';

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  const items = useMemo<Item[]>(() => {
    const q = query.trim().toLowerCase();
    const list: Item[] = [];
    const byId = new Map(tasks.map((s) => [s.task.id, s]));
    if (q) {
      for (const hit of hits) {
        const summary = byId.get(hit.taskId);
        if (!summary) continue;
        if (scope && !summary.memberships.some((m) => m.boardId === scope)) continue;
        const membership = summary.memberships.find((m) => m.boardId === scope) ?? summary.memberships[0];
        const done = summary.task.completedAt !== null;
        list.push({
          id: `task:${hit.taskId}`,
          section: 'tasks',
          label: hit.title,
          icon: (
            <span
              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full ${
                done ? 'bg-success text-success-fg' : 'border-[1.5px] border-line-hover'
              }`}
            >
              {done && <Check aria-hidden className="h-2.5 w-2.5" strokeWidth={3} />}
            </span>
          ),
          meta: (
            <>
              <span className="flex items-end gap-[3px]">
                {summary.memberships.map((m) => {
                  const b = boards.find((x) => x.id === m.boardId);
                  return b ? <span key={b.id} title={b.name} data-color={colorKey(b.colorKey)} className="h-2 w-4 rounded-t bg-board-mark" /> : null;
                })}
              </span>
              {membership && <span className="text-[12px] text-fg-muted">{columnName(membership.columnId)}</span>}
            </>
          ),
          run: () => go(membership ? `/board?id=${membership.boardId}&task=${hit.taskId}` : `/?task=${hit.taskId}`),
        });
      }
    }
    if (!scope) {
      for (const b of boards.filter((b) => !q || b.name.toLowerCase().includes(q)).slice(0, q ? 5 : 9)) {
        list.push({
          id: `board:${b.id}`,
          section: 'boards',
          label: b.name,
          icon: <span data-color={colorKey(b.colorKey)} className="h-3 w-3 shrink-0 rounded-[3px] bg-board" />,
          run: () => go(`/board?id=${b.id}`),
        });
      }
      if (q) {
        for (const p of people.filter((p) => personName(p, t('people.me')).toLowerCase().includes(q) || p.aliases.some((a) => a.toLowerCase().includes(q))).slice(0, 5)) {
          list.push({
            id: `person:${p.id}`,
            section: 'people',
            label: personName(p, t('people.me')),
            icon: <Avatar person={p} size={18} />,
            meta: p.organization ? <span className="text-[12px] text-fg-muted">{p.organization}</span> : undefined,
            run: () => go(`/people?id=${p.id}`),
          });
        }
      }
    }
    const icon = (Icon: typeof Plus) => <Icon aria-hidden className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.75} />;
    const commands: Item[] = [
      {
        id: 'cmd:new-task',
        section: 'commands',
        label: q ? t('palette.newTaskNamed', { title: query.trim(), board: scopeBoard?.name ?? t('palette.noBoard') }) : t('palette.newTask'),
        icon: icon(Plus),
        hint: <Kbd>{KEYS.enter}</Kbd>,
        run: () => setAdding(query.trim()),
      },
      ...(inDesktop()
        ? [{ id: 'cmd:quick-add', section: 'commands' as const, label: t('palette.quickAddWindow'), icon: icon(Zap), run: () => { setOpen(false); void quickAdd.show(); } }]
        : []),
      { id: 'cmd:new-board', section: 'commands', label: t('palette.newBoard'), icon: icon(FolderPlus), run: () => go('/boards?new=1') },
      ...(currentBoard
        ? [
            { id: 'cmd:kanban', section: 'commands' as const, label: t('palette.kanban'), icon: icon(Columns3), run: () => go(`/board?id=${currentBoard}`) },
            { id: 'cmd:list', section: 'commands' as const, label: t('palette.list'), icon: icon(List), run: () => go(`/board?id=${currentBoard}&view=list`) },
            { id: 'cmd:settings', section: 'commands' as const, label: t('palette.boardSettings'), icon: icon(Settings2), run: () => go(`/board?id=${currentBoard}&settings=1`) },
          ]
        : []),
      { id: 'cmd:all', section: 'commands', label: t('palette.goAllTasks'), icon: icon(ListTodo), run: () => go('/') },
      { id: 'cmd:boards', section: 'commands', label: t('palette.goBoards'), icon: icon(Folder), run: () => go('/boards') },
      { id: 'cmd:people', section: 'commands', label: t('palette.goPeople'), icon: icon(Users), run: () => go('/people') },
      { id: 'cmd:library', section: 'commands', label: t('palette.goLibrary'), icon: icon(Tags), run: () => go('/properties') },
      { id: 'cmd:app-settings', section: 'commands', label: t('palette.goSettings'), icon: icon(Settings2), run: () => go('/settings') },
      {
        id: 'cmd:shortcuts',
        section: 'commands',
        label: t('palette.shortcuts'),
        icon: icon(Keyboard),
        run: () => {
          setOpen(false);
          window.dispatchEvent(new CustomEvent(OPEN_SHORTCUTS_EVENT));
        },
      },
    ];
    list.push(...commands.filter((c, i) => i === 0 || !q || c.label.toLowerCase().includes(q)));
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, hits, tasks, boards, people, views, scope, currentBoard, t]);

  useEffect(() => setActive(0), [query, scope]);
  const run = (item: Item | undefined) => item?.run();

  const sections: { key: Item['section']; label: string }[] = [
    { key: 'tasks', label: t('palette.tasks') },
    { key: 'boards', label: t('palette.boards') },
    { key: 'people', label: t('palette.people') },
    { key: 'commands', label: t('palette.commands') },
  ];

  return (
    <>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed left-1/2 top-[120px] z-50 flex w-[620px] max-w-[calc(100vw-32px)] -translate-x-1/2 animate-[palette-in_140ms_ease-out] flex-col overflow-hidden rounded-panel border border-line-hover bg-surface-1 text-fg shadow-[8px_8px_0_0_var(--canvas)]"
          >
            <Dialog.Title className="sr-only">{t('palette.title')}</Dialog.Title>
            <div className="flex h-[52px] items-center gap-2.5 border-b border-line px-4">
              <Search aria-hidden className="h-[18px] w-[18px] text-fg-muted" strokeWidth={1.75} />
              <input
                autoFocus
                role="combobox"
                aria-expanded
                aria-controls="palette-results"
                aria-activedescendant={items[active] ? `palette-${items[active].id}` : undefined}
                aria-label={t('palette.search')}
                placeholder={t('palette.placeholder')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setActive((i) => Math.min(i + 1, items.length - 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setActive((i) => Math.max(i - 1, 0));
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    run(items[active]);
                  } else if (e.key === 'Backspace' && !query && scope) {
                    setScope(null);
                  }
                }}
                className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-fg-subtle"
              />
              {scopeBoard && (
                <span data-color={colorKey(scopeBoard.colorKey)} className="inline-flex h-6 items-center gap-1 rounded-full bg-board pl-[9px] pr-1 text-[12px] font-[650] text-board-on">
                  {t('palette.inBoard', { board: scopeBoard.name })}
                  <button type="button" aria-label={t('palette.clearScope')} onClick={() => setScope(null)} className="flex h-4 w-4 items-center justify-center rounded-full hover:bg-board-on hover:text-board">
                    <X aria-hidden className="h-3 w-3" strokeWidth={2} />
                  </button>
                </span>
              )}
            </div>
            <div id="palette-results" role="listbox" aria-label={t('palette.results')} className="flex max-h-[520px] flex-col gap-0.5 overflow-y-auto p-2">
              {sections.map(({ key, label }) => {
                const inSection = items.filter((i) => i.section === key);
                if (!inSection.length) return null;
                return (
                  <div key={key} role="group" aria-label={label} className="flex flex-col gap-0.5">
                    <span className="px-2 pb-1 pt-1.5 text-[12px] font-[650] text-fg-subtle">{label}</span>
                    {inSection.map((item) => {
                      const index = items.indexOf(item);
                      const on = index === active;
                      return (
                        <div
                          key={item.id}
                          id={`palette-${item.id}`}
                          role="option"
                          aria-selected={on}
                          onMouseMove={() => setActive(index)}
                          onClick={() => run(item)}
                          className={`flex min-h-9 cursor-pointer items-center gap-2.5 rounded-card px-2.5 py-1.5 ${on ? 'bg-surface-3' : ''}`}
                        >
                          {item.icon}
                          <span className={`min-w-0 flex-1 truncate ${item.section === 'tasks' && item.icon && tasks.find((s) => `task:${s.task.id}` === item.id)?.task.completedAt ? 'text-fg-subtle' : ''}`}>
                            <Highlight text={item.label} query={item.section === 'commands' ? '' : query} />
                          </span>
                          {item.meta}
                          {on && (item.hint ?? <Kbd>{KEYS.enter}</Kbd>)}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
            <div className="flex h-[38px] items-center gap-3.5 border-t border-line bg-surface-2 px-4 text-[12px] text-fg-muted">
              <span className="flex items-center gap-1">
                <Kbd>{KEYS.up}</Kbd>
                <Kbd>{KEYS.down}</Kbd>
                {t('palette.move')}
              </span>
              <span className="flex items-center gap-1">
                <Kbd>{KEYS.enter}</Kbd>
                {t('palette.open')}
              </span>
              <span className="flex-1" />
              {scopeBoard && (
                <span className="flex items-center gap-1">
                  <Kbd>{KEYS.backspace}</Kbd>
                  {t('palette.clearScope')}
                </span>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={adding !== null} onOpenChange={(o) => !o && setAdding(null)}>
        <Dialog.Portal>
          <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-[120px] z-50 w-[480px] max-w-[calc(100vw-32px)] -translate-x-1/2 shadow-[8px_8px_0_0_var(--canvas)]">
            <Dialog.Title className="sr-only">{t('quickAdd.title')}</Dialog.Title>
            {adding !== null && (
              <QuickAdd
                initialText={adding}
                defaultBoardId={scope ?? currentBoard ?? lastBoardId()}
                onCancel={() => setAdding(null)}
                onAdded={(_detail, board) => {
                  setAdding(null);
                  setOpen(false);
                  toast(board ? t('quickAdd.addedTo', { board: board.name }) : t('quickAdd.added'), {
                    style: board ? { ['--toast-block' as string]: `var(--board-${colorKey(board.colorKey)})` } : undefined,
                  });
                }}
              />
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
