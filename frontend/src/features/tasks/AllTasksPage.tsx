'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { colorKey } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { useNewTaskRequest } from '@/features/keyboard';
import { Checkbox, Empty, PageHeader, personName, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { DeleteSelectionBar } from './SelectionBar';
import { Avatar, CompleteCheck, DueChip, StrikeText } from './TaskCard';
import { TaskPanel } from './TaskPanel';
import { useSelection } from './useSelection';
import { useSetCompleted } from './useSetCompleted';

export function AllTasksPage() {
  const { t } = useTranslation();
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
  const setCompleted = useSetCompleted();
  // The completed filter only prunes the selection (hidden rows drop out of it); the other one starts over.
  const selection = useSelection(
    tasks.map((s) => s.task.id),
    String(onlyWithoutBoard),
  );

  const toggle = (on: boolean) =>
    `inline-flex h-[26px] items-center rounded-full border px-2.5 text-[13px] font-semibold ${
      on ? 'border-fg bg-fg text-ink' : 'border-line-strong bg-surface-1 text-fg-muted hover:text-fg'
    }`;

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('allTasks.title')}>
        <button type="button" aria-pressed={showCompleted} className={toggle(showCompleted)} onClick={() => setShowCompleted(!showCompleted)}>
          {t('allTasks.showCompleted')}
        </button>
        <button type="button" aria-pressed={onlyWithoutBoard} className={toggle(onlyWithoutBoard)} onClick={() => setOnlyWithoutBoard(!onlyWithoutBoard)}>
          {t('allTasks.withoutBoard')}
        </button>
      </PageHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-2 p-2">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newTitle.trim()) return;
            const created = await mutate(() => clueless.tasks.create({ title: newTitle, dueHasTime: false, boards: [] }));
            if (created) setNewTitle('');
          }}
        >
          <TextInput
            ref={quickAdd}
            className="h-9 w-full rounded-card text-[14px]"
            aria-label={t('allTasks.quickAdd')}
            placeholder={t('allTasks.quickAdd')}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
          />
        </form>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-t-[14px] bg-surface-1">
          {!loading && tasks.length === 0 ? (
            <Empty>{t('allTasks.empty')}</Empty>
          ) : (
            <table className="w-full border-collapse">
              <thead className="sticky top-0 z-[1] bg-surface-1 text-left text-[12px] font-semibold text-fg-muted">
                <tr className="h-8 border-b border-line">
                  <th scope="col" className="w-8 pl-3">
                    <Checkbox aria-label={t('selection.selectAll')} checked={selection.allSelected} onCheckedChange={selection.setAll} />
                  </th>
                  <th scope="col" className="w-10 pl-1">
                    <span className="sr-only">{t('task.completed')}</span>
                  </th>
                  <th scope="col" className="font-semibold">{t('list.field.title')}</th>
                  <th scope="col" className="w-[260px] font-semibold">{t('task.boards')}</th>
                  <th scope="col" className="w-[180px] font-semibold">{t('task.assignee')}</th>
                  <th scope="col" className="w-[120px] pr-3 font-semibold">{t('task.due')}</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map(({ task, memberships }) => {
                  const assignee = people.find((p) => p.id === task.assigneePersonId);
                  return (
                    <tr key={task.id} className={`h-9 border-b border-surface-3 hover:bg-surface-2 ${openTask === task.id ? 'bg-surface-2' : ''}`}>
                      <td className="pl-3">
                        <Checkbox
                          aria-label={t('selection.select', { title: task.title })}
                          checked={selection.isSelected(task.id)}
                          onCheckedChange={() => selection.toggle(task.id)}
                        />
                      </td>
                      <td className="w-10 pl-1">
                        <CompleteCheck done={task.completedAt !== null} title={task.title} onToggle={() => void setCompleted(task.id, task.title, task.completedAt === null)} />
                      </td>
                      <td className="max-w-0 pr-3">
                        <button
                          type="button"
                          className={`block max-w-full truncate text-left font-medium ${task.completedAt ? 'text-fg-subtle' : ''}`}
                          onClick={() => setOpenTask(task.id)}
                        >
                          <StrikeText taskId={task.id} done={task.completedAt !== null}>
                            {task.title}
                          </StrikeText>
                        </button>
                      </td>
                      <td>
                        <span className="flex flex-wrap gap-1">
                          {memberships.map((m) => {
                            const board = boardById.get(m.boardId);
                            return board ? (
                              <span
                                key={m.boardId}
                                data-color={colorKey(board.colorKey)}
                                className="inline-flex h-5 items-center rounded-full bg-board px-2 text-[11px] font-[650] text-board-on"
                              >
                                {board.name}
                              </span>
                            ) : null;
                          })}
                        </span>
                      </td>
                      <td>
                        {assignee && (
                          <span className="flex items-center gap-1.5 text-[12px]">
                            <Avatar person={assignee} />
                            <span className="truncate">{personName(assignee, t('people.me'))}</span>
                          </span>
                        )}
                      </td>
                      <td className="pr-3">{task.dueAt && <DueChip dueAt={task.dueAt} done={task.completedAt !== null} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <DeleteSelectionBar selection={selection} />
      {openTask && <TaskPanel taskId={openTask} onClose={() => setOpenTask(null)} />}
    </div>
  );
}
