'use client';

import { motion } from 'framer-motion';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar, Columns3, List, Settings2 } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import { colorKey } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { isTypingTarget, useNewTaskRequest, useWindowKeydown } from '@/features/keyboard';
import { TaskPanel } from '@/features/tasks/TaskPanel';
import { Button, Empty, Modal } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { BOARD_PANEL_ID, BoardTabs, tabId, TabOverlay } from './BoardTabs';
import { BoardSettings } from './BoardSettings';
import { FirstRun } from './FirstRun';
import { KanbanDnd } from './KanbanDnd';
import { KanbanView, OverlayCard, OverlayColumn } from './KanbanView';
import { ListView } from './ListView';
import { NewBoardDialog } from './NewBoardDialog';

const LAST_BOARD_KEY = 'clueless.ui.lastBoard';
const KEY_ESC = 'Esc';

function rememberBoard(id: string) {
  try {
    window.localStorage.setItem(LAST_BOARD_KEY, id);
  } catch {
    // A UI convenience only; ignore storage errors.
  }
}

function lastBoard(): string | null {
  try {
    return window.localStorage.getItem(LAST_BOARD_KEY);
  } catch {
    return null;
  }
}

/**
 * The Boards area: folder tabs for every board and the active board's folder (its
 * color band and the workspace). Without an id it opens the last board, or shows the
 * first-run screen when there are no boards yet.
 */
export function BoardPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const mutate = useMutate();
  const params = useSearchParams();
  const boardId = params.get('id') ?? '';
  const mode = params.get('view') === 'list' ? 'list' : 'kanban';
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newBoardOpen, setNewBoardOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const viewChord = useRef(0);

  const { data: allBoards } = useCluelessQuery(() => clueless.boards.list(true), []);
  const { data: openTasks = [] } = useCluelessQuery(() => clueless.tasks.list({ includeCompleted: false }), []);
  const { data: view, error } = useCluelessQuery(
    () => (boardId ? clueless.boards.view(boardId) : Promise.resolve(undefined)),
    [boardId],
  );
  const { data: people = [] } = useCluelessQuery(() => clueless.people.list(), []);
  const { data: library = [] } = useCluelessQuery(() => clueless.properties.list(), []);

  const boards = useMemo(() => (allBoards ?? []).filter((b) => !b.archivedAt), [allBoards]);
  const archived = useMemo(() => (allBoards ?? []).filter((b) => b.archivedAt), [allBoards]);
  // An archived board stays reachable: it gets a tab while it is open.
  const tabs = view?.board.archivedAt ? [...boards, view.board] : boards;

  const openCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const summary of openTasks) {
      if (summary.task.deletedAt) continue;
      for (const m of summary.memberships) counts[m.boardId] = (counts[m.boardId] ?? 0) + 1;
    }
    return counts;
  }, [openTasks]);

  const go = (id: string, nextMode: 'kanban' | 'list' = 'kanban') => {
    setSettingsOpen(false);
    router.replace(`/board?id=${id}${nextMode === 'list' ? '&view=list' : ''}`);
  };

  // Without an id, open the last board (or the first one).
  useEffect(() => {
    if (boardId || !allBoards || !boards.length) return;
    const last = lastBoard();
    go(boards.find((b) => b.id === last)?.id ?? boards[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId, allBoards]);

  useEffect(() => {
    if (view) rememberBoard(view.board.id);
  }, [view]);

  // Links from the palette: ?task= opens a task, ?settings=1 the settings, ?new=1 a new board.
  const taskParam = params.get('task');
  const settingsParam = params.get('settings');
  const newParam = params.get('new');
  useEffect(() => {
    if (taskParam) setOpenTask(taskParam);
    if (settingsParam) setSettingsOpen(true);
    if (newParam) setNewBoardOpen(true);
  }, [taskParam, settingsParam, newParam]);

  // New task (N or the title bar button): open the composer in the first open column.
  const [addRequest, setAddRequest] = useState(0);
  useNewTaskRequest(() => {
    if (!view) return;
    setAddRequest((n) => n + 1);
    if (mode === 'list') go(view.board.id, 'kanban');
  });

  useWindowKeydown((event) => {
    if (event.key === 'Escape' && settingsOpen && !openTask && !document.querySelector('[data-radix-popper-content-wrapper], [role="dialog"]')) {
      setSettingsOpen(false);
      return;
    }
    if (isTypingTarget(event.target) || !tabs.length) return;
    const index = tabs.findIndex((b) => b.id === boardId);
    if (event.metaKey && !event.altKey && !event.ctrlKey) {
      if (/^[1-9]$/.test(event.key)) {
        const target = tabs[Number(event.key) - 1];
        if (target) {
          event.preventDefault();
          go(target.id, mode);
        }
      } else if (event.key === '[' || event.key === ']') {
        event.preventDefault();
        const step = event.key === ']' ? 1 : -1;
        go(tabs[(index + step + tabs.length) % tabs.length].id, mode);
      } else if (event.key === ',' && view) {
        event.preventDefault();
        setSettingsOpen(true);
      }
      return;
    }
    if (event.altKey || event.ctrlKey || !view) return;
    const key = event.key.toLowerCase();
    if (key === 'v') {
      viewChord.current = Date.now();
    } else if ((key === 'k' || key === 'l') && Date.now() - viewChord.current < 1000) {
      viewChord.current = 0;
      event.preventDefault();
      go(view.board.id, key === 'l' ? 'list' : 'kanban');
    }
  });

  const onCreated = (board: Board) => {
    setNewBoardOpen(false);
    go(board.id);
  };

  const newBoardDialog = <NewBoardDialog open={newBoardOpen} onOpenChange={setNewBoardOpen} onCreated={onCreated} />;

  const archivedButton = archived.length ? (
    <Button variant="ghost" size="sm" className="mb-1" onClick={() => setArchivedOpen(true)}>
      {t('boards.archivedCount', { count: archived.length })}
    </Button>
  ) : null;

  const archivedDialog = (
    <Modal open={archivedOpen} onOpenChange={setArchivedOpen} title={t('boards.archivedBoards')} closeLabel={t('common.close')}>
      <ul className="flex flex-col gap-1">
        {archived.map((board) => (
          <li key={board.id} data-color={colorKey(board.colorKey)} className="flex items-center gap-2 rounded-card px-2 py-1.5 hover:bg-surface-2">
            <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-[3px] bg-board-mark" />
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-left font-medium"
              onClick={() => {
                setArchivedOpen(false);
                go(board.id);
              }}
            >
              {board.name}
            </button>
            <Button size="sm" onClick={() => mutate(() => clueless.boards.setArchived(board.id, false))}>
              {t('boards.unarchive')}
            </Button>
          </li>
        ))}
      </ul>
    </Modal>
  );

  if (!allBoards) return null;

  // First run: only the "New board" tab and an empty, neutral folder.
  if (!boardId && !boards.length) {
    return (
      <div className="flex h-full flex-col">
        <BoardTabs boards={[]} activeId={null} openCounts={{}} onSelect={go} onNewBoard={() => setNewBoardOpen(true)} trailing={archivedButton} />
        <div className="mx-2 flex min-h-0 flex-1 flex-col rounded-t-2xl bg-surface-2 px-1.5 pt-1.5">
          <div className="min-h-0 flex-1 rounded-t-xl bg-canvas">
            <FirstRun onCreated={onCreated} onNewBoard={() => setNewBoardOpen(true)} />
          </div>
        </div>
        {newBoardDialog}
        {archivedDialog}
      </div>
    );
  }

  if (!boardId) return null;
  if (error) return <Empty>{t('board.notFound')}</Empty>;
  if (!view) return null;

  const board = view.board;
  const open = openCounts[board.id] ?? 0;
  const pill = (active: boolean) =>
    `inline-flex h-7 items-center rounded-full border-[1.5px] border-board-on ${active ? 'bg-board-on text-board' : 'bg-board text-board-on'}`;
  const segment = (active: boolean) => `${pill(active)} gap-[5px] px-[11px] text-[12px] font-[650]`;

  return (
    <div className="flex h-full flex-col">
      <KanbanDnd
        view={view}
        boards={allBoards}
        renderOverlay={(card) => <OverlayCard card={card} view={view} boards={allBoards} people={people} library={library} />}
        renderColumnOverlay={(column) => <OverlayColumn column={column} view={view} />}
        renderTabOverlay={(tab) => <TabOverlay board={tab} open={openCounts[tab.id] ?? 0} />}
      >
        <BoardTabs
          dropTargets={mode === 'kanban'}
          boards={tabs}
          activeId={board.id}
          openCounts={openCounts}
          onSelect={(id) => go(id, mode)}
          onNewBoard={() => setNewBoardOpen(true)}
          trailing={archivedButton}
        />
        <section
          id={BOARD_PANEL_ID}
          role="tabpanel"
          aria-labelledby={tabId(board.id)}
          data-color={colorKey(board.colorKey)}
          className="relative z-[2] mx-2 flex min-h-0 flex-1 flex-col rounded-t-2xl bg-board"
        >
          {/* Switching boards opens the folder: the band settles to its height on a spring. */}
          {/* Distinct keys: siblings sharing one key leave stale copies behind on a switch. */}
          <motion.header
            key={`band:${board.id}`}
            initial={{ height: 46 }}
            animate={{ height: 54 }}
            transition={{ type: 'spring', stiffness: 520, damping: 34 }}
            className="flex shrink-0 items-center gap-3 pl-[18px] pr-3.5 text-board-on"
          >
            <h1 className="truncate font-display text-[22px] font-[750] leading-[26px] [font-variation-settings:'wdth'_85,'opsz'_24]">{board.name}</h1>
            <span className="whitespace-nowrap text-[12px] font-semibold">
              {board.archivedAt ? `${t('boards.archived')}, ` : ''}
              {t('board.openCount', { count: open })}, {t('board.columnCount', { count: view.columns.length })}
            </span>
            {settingsOpen && <span className="text-[12px] font-semibold">{t('boardSettings.title')}</span>}
            <div className="flex-1" />
            {settingsOpen ? (
              <button type="button" className={`${segment(true)} gap-1.5`} onClick={() => setSettingsOpen(false)}>
                {t('boardSettings.done')}
                <span className="text-[11px] font-semibold opacity-80">{KEY_ESC}</span>
              </button>
            ) : (
              <>
              <div role="group" aria-label={t('board.viewMode')} className="flex gap-1">
                <button type="button" aria-pressed={mode === 'kanban'} className={segment(mode === 'kanban')} onClick={() => go(board.id, 'kanban')}>
                  <Columns3 aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
                  {t('board.kanban')}
                </button>
                <button type="button" aria-pressed={mode === 'list'} className={segment(mode === 'list')} onClick={() => go(board.id, 'list')}>
                  <List aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
                  {t('board.list')}
                </button>
                <button type="button" disabled title={t('board.calendarLater')} className={`${segment(false)} cursor-not-allowed border-dashed`}>
                  <Calendar aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
                  {t('board.calendar')}
                </button>
              </div>
              <span aria-hidden className="h-5 w-px bg-board-on" />
              <button
                type="button"
                aria-label={t('board.settings')}
                title={t('board.settings')}
                className={`${pill(false)} w-7 justify-center`}
                onClick={() => setSettingsOpen(true)}
              >
                <Settings2 aria-hidden className="h-4 w-4" strokeWidth={1.75} />
              </button>
              </>
            )}
          </motion.header>
          <div
            key={`body:${board.id}`}
            className="mx-1.5 flex min-h-0 flex-1 animate-[folder-reveal_220ms_var(--ease-snap)_60ms_both] flex-col rounded-t-[14px] bg-canvas px-2 pt-2"
          >
            <div className="min-h-0 flex-1">
              {settingsOpen ? (
                <BoardSettings view={view} />
              ) : mode === 'kanban' ? (
                <KanbanView
                view={view}
                boards={allBoards}
                people={people}
                library={library}
                openTaskId={openTask}
                onOpen={setOpenTask}
                addRequest={addRequest}
              />
              ) : (
                <ListView view={view} boards={allBoards} people={people} openTaskId={openTask} onOpen={setOpenTask} />
              )}
            </div>
          </div>
        </section>
      </KanbanDnd>
      {openTask && <TaskPanel taskId={openTask} boardId={board.id} onClose={() => setOpenTask(null)} />}
      {newBoardDialog}
      {archivedDialog}
    </div>
  );
}
