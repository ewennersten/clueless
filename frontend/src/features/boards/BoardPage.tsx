'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Columns3, List, Settings2 } from 'lucide-react';

import { fillClass } from '@/features/colors';
import { useCluelessQuery } from '@/features/data';
import { TaskPanel } from '@/features/tasks/TaskPanel';
import { Button, Empty } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { BoardSettings } from './BoardSettings';
import { KanbanView } from './KanbanView';
import { ListView } from './ListView';

export function BoardPage() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useSearchParams();
  const boardId = params.get('id') ?? '';
  const mode = params.get('view') === 'list' ? 'list' : 'kanban';
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const { data: view, error } = useCluelessQuery(() => clueless.boards.view(boardId), [boardId]);
  const { data: boards = [] } = useCluelessQuery(() => clueless.boards.list(true), []);
  const { data: people = [] } = useCluelessQuery(() => clueless.people.list(), []);

  if (!boardId || error) return <Empty>{t('board.notFound')}</Empty>;
  if (!view) return null;

  const setMode = (next: 'kanban' | 'list') =>
    router.replace(`/board?id=${boardId}${next === 'list' ? '&view=list' : ''}`);

  return (
    <div className="flex h-full flex-col">
      <div aria-hidden className={`h-1.5 shrink-0 ${fillClass(view.board.colorKey)}`} />
      <header className="flex items-center justify-between gap-4 border-b border-line px-6 pb-3 pt-6">
        <h1 className="text-xl font-semibold">
          {view.board.name}
          {view.board.archivedAt && <span className="ml-2 text-sm font-normal text-fg-subtle">{t('boards.archived')}</span>}
        </h1>
        <div className="flex items-center gap-1" role="group" aria-label={t('board.viewMode')}>
          <Button variant={mode === 'kanban' ? 'primary' : 'ghost'} size="sm" aria-pressed={mode === 'kanban'} onClick={() => setMode('kanban')}>
            <Columns3 aria-hidden className="h-4 w-4" />
            {t('board.kanban')}
          </Button>
          <Button variant={mode === 'list' ? 'primary' : 'ghost'} size="sm" aria-pressed={mode === 'list'} onClick={() => setMode('list')}>
            <List aria-hidden className="h-4 w-4" />
            {t('board.list')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSettingsOpen(true)}>
            <Settings2 aria-hidden className="h-4 w-4" />
            {t('board.settings')}
          </Button>
        </div>
      </header>
      <div className="min-h-0 flex-1">
        {mode === 'kanban' ? (
          <KanbanView view={view} boards={boards} people={people} onOpen={setOpenTask} />
        ) : (
          <ListView view={view} people={people} onOpen={setOpenTask} />
        )}
      </div>
      {openTask && <TaskPanel taskId={openTask} onClose={() => setOpenTask(null)} />}
      {settingsOpen && <BoardSettings view={view} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
