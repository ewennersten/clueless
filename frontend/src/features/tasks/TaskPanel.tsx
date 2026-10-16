'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, ArchiveRestore, Trash2, X } from 'lucide-react';

import type { ActivityEntry } from '@/bindings/ActivityEntry';
import type { Board } from '@/bindings/Board';
import type { BoardView } from '@/bindings/BoardView';
import { fillClass } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { Button, Field, personName, Select, TextInput } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { Checklist } from './Checklist';
import { PropertyValueEditor } from './PropertyValue';

function useLocaleTime() {
  const { i18n } = useTranslation();
  return useMemo(() => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }), [i18n.language]);
}

function ActivityList({ taskId }: { taskId: string }) {
  const { t } = useTranslation();
  const time = useLocaleTime();
  const { data: entries } = useCluelessQuery(() => clueless.activity.forTask(taskId, 100), [taskId]);
  const label = (e: ActivityEntry) =>
    t(`activity.${e.entityType}.${e.action}`, { defaultValue: t('activity.generic', { entity: e.entityType, action: e.action }) });
  return (
    <section aria-labelledby="activity-heading" className="space-y-2">
      <h3 id="activity-heading" className="text-sm font-semibold">
        {t('task.activity')}
      </h3>
      <ol className="space-y-1 text-xs text-fg-secondary">
        {(entries ?? []).map((e) => (
          <li key={e.id} className="flex justify-between gap-2">
            <span>{label(e)}</span>
            <time className="shrink-0 text-fg-muted" dateTime={e.createdAt}>
              {time.format(new Date(e.createdAt))}
            </time>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Comments({ taskId, comments }: { taskId: string; comments: { id: string; bodyMd: string; createdAt: string }[] }) {
  const { t } = useTranslation();
  const time = useLocaleTime();
  const mutate = useMutate();
  const [body, setBody] = useState('');
  return (
    <section aria-labelledby="comments-heading" className="space-y-2">
      <h3 id="comments-heading" className="text-sm font-semibold">
        {t('task.comments')}
      </h3>
      <ul className="space-y-2">
        {comments.map((c) => (
          <li key={c.id} className="rounded border border-line bg-surface-raised p-2 text-sm">
            <div className="mb-1 flex items-center justify-between text-xs text-fg-muted">
              <time dateTime={c.createdAt}>{time.format(new Date(c.createdAt))}</time>
              <Button size="sm" variant="ghost" aria-label={t('common.delete')} onClick={() => mutate(() => clueless.comments.delete(c.id))}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
            <p className="whitespace-pre-wrap">{c.bodyMd}</p>
          </li>
        ))}
      </ul>
      <form
        className="flex flex-col gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!body.trim()) return;
          if (await mutate(() => clueless.comments.add(taskId, body))) setBody('');
        }}
      >
        <textarea
          aria-label={t('task.newComment')}
          placeholder={t('task.newComment')}
          className="min-h-16 rounded border border-line-strong bg-surface-sunken p-2 text-sm text-fg placeholder:text-fg-muted"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <Button type="submit" className="self-end">
          {t('task.addComment')}
        </Button>
      </form>
    </section>
  );
}

function Memberships({ taskId, memberships, boards }: { taskId: string; memberships: { boardId: string; columnId: string }[]; boards: Board[] }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const boardIds = memberships.map((m) => m.boardId).join(',');
  const { data: views } = useCluelessQuery<BoardView[]>(
    () => Promise.all(memberships.map((m) => clueless.boards.view(m.boardId))),
    [boardIds],
  );
  const available = boards.filter((b) => !b.archivedAt && !memberships.some((m) => m.boardId === b.id));

  return (
    <section aria-labelledby="boards-heading" className="space-y-2">
      <h3 id="boards-heading" className="text-sm font-semibold">
        {t('task.boards')}
      </h3>
      {memberships.length === 0 && <p className="text-xs text-fg-muted">{t('task.noBoards')}</p>}
      <ul className="space-y-1">
        {memberships.map((m) => {
          const view = views?.find((v) => v.board.id === m.boardId);
          return (
            <li key={m.boardId} className="flex items-center gap-2">
              <span aria-hidden className={`h-2.5 w-2.5 rounded-sm ${fillClass(view?.board.colorKey)}`} />
              <span className="min-w-0 flex-1 truncate text-sm">{view?.board.name ?? ''}</span>
              <Select
                aria-label={t('task.column')}
                value={m.columnId}
                onChange={(e) => mutate(() => clueless.tasks.move(taskId, m.boardId, e.target.value))}
              >
                {(view?.columns ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Button size="sm" variant="ghost" aria-label={t('task.removeFromBoard')} title={t('task.removeFromBoard')} onClick={() => mutate(() => clueless.tasks.removeFromBoard(taskId, m.boardId))}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </li>
          );
        })}
      </ul>
      {available.length > 0 && (
        <Select
          aria-label={t('task.addToBoard')}
          value=""
          onChange={(e) =>
            e.target.value &&
            mutate(() => clueless.tasks.addToBoard(taskId, { boardId: e.target.value, placement: { kind: 'end' } }))
          }
        >
          <option value="">{t('task.addToBoard')}</option>
          {available.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      )}
    </section>
  );
}

export function TaskPanel({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const { data: detail } = useCluelessQuery(() => clueless.tasks.get(taskId), [taskId]);
  const { data: people = [] } = useCluelessQuery(() => clueless.people.list(), []);
  const { data: properties = [] } = useCluelessQuery(() => clueless.properties.list(), []);
  const { data: boards = [] } = useCluelessQuery(() => clueless.boards.list(true), []);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');

  useEffect(() => {
    if (!detail) return;
    setTitle(detail.task.title);
    setDescription(detail.task.descriptionMd);
  }, [detail]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!detail) return null;
  const task = detail.task;
  const values = new Map(detail.values.map((v) => [v.propertyId, v.value]));
  // Timed due dates are stored in UTC; show them in local time.
  const dueLocal = task.dueAt && task.dueHasTime ? new Date(task.dueAt) : null;
  const pad = (n: number) => String(n).padStart(2, '0');
  const dueDate = dueLocal
    ? `${dueLocal.getFullYear()}-${pad(dueLocal.getMonth() + 1)}-${pad(dueLocal.getDate())}`
    : (task.dueAt ?? '');
  const dueTime = dueLocal ? `${pad(dueLocal.getHours())}:${pad(dueLocal.getMinutes())}` : '';
  const setDue = (date: string, time: string) =>
    mutate(() =>
      clueless.tasks.update(task.id, {
        dueAt: date ? (time ? new Date(`${date}T${time}`).toISOString() : date) : null,
        dueHasTime: Boolean(date && time),
      }),
    );

  return (
    <aside
      aria-label={t('task.panel')}
      className="absolute inset-y-0 right-0 z-20 flex w-[30rem] max-w-full flex-col border-l border-line bg-surface-panel"
    >
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <input
          type="checkbox"
          aria-label={t('task.completed')}
          checked={task.completedAt !== null}
          onChange={(e) => mutate(() => clueless.tasks.setCompleted(task.id, e.target.checked))}
        />
        <TextInput
          aria-label={t('task.title')}
          className="flex-1 border-transparent bg-transparent text-base font-semibold"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title !== task.title && mutate(() => clueless.tasks.update(task.id, { title }))}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <Button
          size="sm"
          variant="ghost"
          aria-label={task.archivedAt ? t('task.unarchive') : t('task.archive')}
          title={task.archivedAt ? t('task.unarchive') : t('task.archive')}
          onClick={() => mutate(() => clueless.tasks.setArchived(task.id, !task.archivedAt))}
        >
          {task.archivedAt ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
        </Button>
        <Button size="sm" variant="ghost" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto p-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('task.assignee')} htmlFor="task-assignee">
            <Select
              id="task-assignee"
              value={task.assigneePersonId ?? ''}
              onChange={(e) => mutate(() => clueless.tasks.update(task.id, { assigneePersonId: e.target.value || null }))}
            >
              <option value="">{t('common.none')}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {personName(p, t('people.me'))}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('task.due')} htmlFor="task-due">
            <div className="flex min-w-0 gap-1">
              <TextInput id="task-due" type="date" className="min-w-0 flex-1" value={dueDate} onChange={(e) => setDue(e.target.value, dueTime)} />
              <TextInput
                className="w-24 shrink-0"
                type="time"
                aria-label={t('task.dueTime')}
                disabled={!dueDate}
                value={dueTime}
                onChange={(e) => setDue(dueDate, e.target.value)}
              />
            </div>
          </Field>
        </div>

        <Field label={t('task.description')} htmlFor="task-description">
          <textarea
            id="task-description"
            className="min-h-24 rounded border border-line-strong bg-surface-sunken p-2 text-sm text-fg"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => description !== task.descriptionMd && mutate(() => clueless.tasks.update(task.id, { descriptionMd: description }))}
          />
        </Field>

        <Memberships taskId={task.id} memberships={detail.memberships} boards={boards} />

        {properties.length > 0 && (
          <section aria-labelledby="properties-heading" className="space-y-2">
            <h3 id="properties-heading" className="text-sm font-semibold">
              {t('task.properties')}
            </h3>
            <div className="grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-2">
              {properties.map((p) => (
                <div key={p.id} className="contents">
                  <label htmlFor={`prop-${p.id}`} className="truncate text-sm text-fg-secondary">
                    {p.name}
                  </label>
                  <PropertyValueEditor
                    id={`prop-${p.id}`}
                    property={p}
                    value={values.get(p.id)}
                    people={people}
                    onChange={(value) => mutate(() => clueless.properties.setValue(task.id, p.id, value))}
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        <Checklist taskId={task.id} items={detail.checklist} />

        <section aria-labelledby="source-heading" className="space-y-1">
          <h3 id="source-heading" className="text-sm font-semibold">
            {t('task.source')}
          </h3>
          {task.sourceQuote ? (
            <blockquote className="border-l-2 border-line-strong pl-3 text-sm italic">{task.sourceQuote}</blockquote>
          ) : (
            <p className="text-xs text-fg-muted">{t('task.noSource')}</p>
          )}
        </section>

        <Comments taskId={task.id} comments={detail.comments} />
        <ActivityList taskId={task.id} />
      </div>
    </aside>
  );
}
