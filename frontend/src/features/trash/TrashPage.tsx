'use client';

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { colorKey } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { ConfirmDeleteForever } from '@/features/tasks/ConfirmDeleteForever';
import { SelectionBar } from '@/features/tasks/SelectionBar';
import { TaskPanel } from '@/features/tasks/TaskPanel';
import { useSelection } from '@/features/tasks/useSelection';
import { Button, Checkbox, Empty, PageHeader } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

export function TrashPage() {
  const { t, i18n } = useTranslation();
  const mutate = useMutate();
  const [openTask, setOpenTask] = useState<string | null>(null);
  // `ids` stays while the dialog closes, so its title does not flicker to another count.
  const [confirm, setConfirm] = useState({ open: false, ids: [] as string[], all: false });

  const { data: trashed = [], loading } = useCluelessQuery(() => clueless.trash.list(), []);
  const { data: boards = [] } = useCluelessQuery(() => clueless.boards.list(true), []);
  const boardById = useMemo(() => new Map(boards.map((b) => [b.id, b])), [boards]);
  const selection = useSelection(
    trashed.map((s) => s.task.id),
    'trash',
  );

  const tag = i18n.language.startsWith('sv') ? 'sv-SE' : 'en-GB';
  const dateFormat = new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'short' });

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('trash.title')}>
        <span className="text-[13px] text-fg-muted">{t('trash.count', { count: trashed.length })}</span>
        <Button size="sm" disabled={trashed.length === 0} onClick={() => setConfirm({ open: true, ids: trashed.map((s) => s.task.id), all: true })}>
          {t('trash.emptyTrash')}
        </Button>
      </PageHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-2 p-2">
        <div className="min-h-0 flex-1 overflow-y-auto rounded-t-[14px] bg-surface-1">
          {!loading && trashed.length === 0 ? (
            <Empty>{t('trash.emptyState')}</Empty>
          ) : (
            <table className="w-full border-collapse">
              <thead className="sticky top-0 z-[1] bg-surface-1 text-left text-[12px] font-semibold text-fg-muted">
                <tr className="h-8 border-b border-line">
                  <th scope="col" className="w-8 pl-3">
                    <Checkbox aria-label={t('selection.selectAll')} checked={selection.allSelected} onCheckedChange={selection.setAll} />
                  </th>
                  <th scope="col" className="font-semibold">{t('list.field.title')}</th>
                  <th scope="col" className="w-[260px] font-semibold">{t('task.boards')}</th>
                  <th scope="col" className="w-[180px] pr-3" aria-hidden />
                </tr>
              </thead>
              <tbody>
                {trashed.map(({ task, memberships }) => (
                  <tr key={task.id} className={`h-9 border-b border-surface-3 hover:bg-surface-2 ${openTask === task.id ? 'bg-surface-2' : ''}`}>
                    <td className="pl-3">
                      <Checkbox
                        aria-label={t('selection.select', { title: task.title })}
                        checked={selection.isSelected(task.id)}
                        onCheckedChange={() => selection.toggle(task.id)}
                      />
                    </td>
                    <td className="max-w-0 pr-3">
                      <button type="button" className="block max-w-full truncate text-left font-medium" onClick={() => setOpenTask(task.id)}>
                        {task.title}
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
                    <td className="pr-3 text-[12px] text-fg-muted">
                      {task.deletedAt && t('trash.deletedOn', { date: dateFormat.format(new Date(task.deletedAt)) })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <SelectionBar count={selection.ids.length} onClear={selection.clear}>
        <Button
          size="sm"
          onClick={() => {
            void mutate(() => clueless.tasks.restore(selection.ids));
            selection.clear();
          }}
        >
          {t('task.restore')}
        </Button>
        <Button size="sm" variant="danger" onClick={() => setConfirm({ open: true, ids: selection.ids, all: false })}>
          {t('task.deleteForever')}
        </Button>
      </SelectionBar>

      <ConfirmDeleteForever
        open={confirm.open}
        count={confirm.ids.length}
        onOpenChange={(open) => setConfirm((c) => ({ ...c, open }))}
        onConfirm={async () => {
          await mutate(() => (confirm.all ? clueless.trash.empty() : clueless.tasks.deleteForever(confirm.ids)));
          selection.clear();
        }}
      />
      {openTask && <TaskPanel taskId={openTask} onClose={() => setOpenTask(null)} />}
    </div>
  );
}
