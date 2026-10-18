'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { markClass } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { useNewTaskRequest } from '@/features/keyboard';
import { Empty, PageHeader, personName, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { TaskPanel } from './TaskPanel';

export function AllTasksPage() {
  const { t, i18n } = useTranslation();
  const mutate = useMutate();
  const [showCompleted, setShowCompleted] = useState(true);
  const [onlyWithoutBoard, setOnlyWithoutBoard] = useState(false);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const quickAdd = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const params = useSearchParams();

  useNewTaskRequest(() => quickAdd.current?.focus());
  // Arriving from "New task" elsewhere (/?new=1): focus quick add, then drop the flag.
  useEffect(() => {
    const task = params.get('task');
    if (task) setOpenTask(task);
  }, [params]);
  useEffect(() => {
    if (params.get('new') !== '1') return;
    quickAdd.current?.focus();
    router.replace('/');
  }, [params, router]);

  const { data: tasks = [], loading } = useCluelessQuery(
    () => clueless.tasks.list({ includeCompleted: showCompleted, withoutBoard: onlyWithoutBoard }),
    [showCompleted, onlyWithoutBoard],
  );
  const { data: boards = [] } = useCluelessQuery(() => clueless.boards.list(true), []);
  const { data: people = [] } = useCluelessQuery(() => clueless.people.list(), []);
  const boardById = useMemo(() => new Map(boards.map((b) => [b.id, b])), [boards]);
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }), [i18n.language]);

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('allTasks.title')}>
        <label className="flex items-center gap-1.5 text-sm text-fg-muted">
          <input type="checkbox" checked={showCompleted} onChange={(e) => setShowCompleted(e.target.checked)} />
          {t('allTasks.showCompleted')}
        </label>
        <label className="flex items-center gap-1.5 text-sm text-fg-muted">
          <input type="checkbox" checked={onlyWithoutBoard} onChange={(e) => setOnlyWithoutBoard(e.target.checked)} />
          {t('allTasks.withoutBoard')}
        </label>
      </PageHeader>

      <form
        className="border-b border-line px-6 py-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!newTitle.trim()) return;
          const created = await mutate(() => clueless.tasks.create({ title: newTitle, dueHasTime: false, boards: [] }));
          if (created) setNewTitle('');
        }}
      >
        <TextInput
          ref={quickAdd}
          className="w-full"
          aria-label={t('allTasks.quickAdd')}
          placeholder={t('allTasks.quickAdd')}
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
        />
      </form>

      <div className="flex-1 overflow-y-auto">
        {!loading && tasks.length === 0 ? (
          <Empty>{t('allTasks.empty')}</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-surface-1 text-left text-xs uppercase tracking-wide text-fg-subtle">
              <tr>
                <th scope="col" className="w-8 px-6 py-2">
                  <span className="sr-only">{t('task.completed')}</span>
                </th>
                <th scope="col" className="py-2">{t('task.title')}</th>
                <th scope="col" className="py-2">{t('task.boards')}</th>
                <th scope="col" className="py-2">{t('task.assignee')}</th>
                <th scope="col" className="py-2 pr-6">{t('task.due')}</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map(({ task, memberships }) => (
                <tr
                  key={task.id}
                  className={`border-b border-line hover:bg-surface-3 ${openTask === task.id ? 'bg-surface-4' : ''}`}
                >
                  <td className="px-6 py-2">
                    <input
                      type="checkbox"
                      aria-label={t('task.completeNamed', { title: task.title })}
                      checked={task.completedAt !== null}
                      onChange={(e) => mutate(() => clueless.tasks.setCompleted(task.id, e.target.checked))}
                    />
                  </td>
                  <td className="py-2">
                    <button
                      type="button"
                      className={`text-left hover:underline ${task.completedAt ? 'text-fg-subtle line-through' : ''}`}
                      onClick={() => setOpenTask(task.id)}
                    >
                      {task.title}
                    </button>
                  </td>
                  <td className="py-2">
                    <span className="flex flex-wrap gap-1">
                      {memberships.map((m) => {
                        const board = boardById.get(m.boardId);
                        return board ? (
                          <span key={m.boardId} className="inline-flex items-center gap-1 text-xs text-fg-muted">
                            <span aria-hidden className={`h-2 w-2 rounded-sm ${markClass(board.colorKey)}`} />
                            {board.name}
                          </span>
                        ) : null;
                      })}
                    </span>
                  </td>
                  <td className="py-2 text-fg-muted">
                    {personName(people.find((p) => p.id === task.assigneePersonId), t('people.me'))}
                  </td>
                  <td className="py-2 pr-6 text-fg-muted">
                    {task.dueAt ? dateFormat.format(new Date(task.dueHasTime ? task.dueAt : `${task.dueAt}T00:00:00`)) : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {openTask && <TaskPanel taskId={openTask} onClose={() => setOpenTask(null)} />}
    </div>
  );
}
