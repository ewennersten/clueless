'use client';

/**
 * The task drawer: slides in from the right over the board (which does not dim or
 * move). Board tabs and a band in the board's color on top, then the title, every
 * field, description, checklist, boards, source, comments and activity.
 */
import * as Popover from '@radix-ui/react-popover';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArchiveRestore, ChevronDown, Clock, Eye, EyeOff, MessageSquareQuote, Mic, MoreHorizontal, Plus, RotateCcw, Trash2, X } from 'lucide-react';

import type { ActivityEntry } from '@/bindings/ActivityEntry';
import type { Board } from '@/bindings/Board';
import type { BoardView } from '@/bindings/BoardView';
import type { CardField } from '@/bindings/CardField';
import type { Comment } from '@/bindings/Comment';
import type { Membership } from '@/bindings/Membership';
import type { PropertyDef } from '@/bindings/PropertyDef';
import type { TaskSummary } from '@/bindings/TaskSummary';
import { Cell, Picker } from '@/features/boards/ListCells';
import { propertyField, type Field } from '@/features/boards/listFields';
import { TabShape } from '@/features/boards/FolderTab';
import { colorKey } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { meetingTitle } from '@/features/meetings/format';
import { isTypingTarget, useWindowKeydown } from '@/features/keyboard';
import { Button, Kbd } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { cardShows, NO_BOARD, type CardDefaults } from './cardFields';
import { Checklist } from './Checklist';
import { ConfirmDeleteForever } from './ConfirmDeleteForever';
import { Avatar, CompleteCheck } from './TaskCard';
import { useSetCompleted } from './useSetCompleted';
import { useTrashTasks } from './useTrashTasks';

const KEY_B = 'B';

function useWhen() {
  const { i18n } = useTranslation();
  return useMemo(() => {
    const tag = i18n.language.startsWith('sv') ? 'sv-SE' : 'en-GB';
    const day = new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'short' });
    const time = new Intl.DateTimeFormat(tag, { hour: '2-digit', minute: '2-digit' });
    return (iso: string) => {
      const d = new Date(iso);
      return `${day.format(d)}, ${time.format(d)}`;
    };
  }, [i18n.language]);
}

function Heading({ id, children }: { id?: string; children: React.ReactNode }) {
  return (
    <h3 id={id} className="text-[13px] font-[650] text-fg-muted">
      {children}
    </h3>
  );
}

function ActivityList({ taskId }: { taskId: string }) {
  const { t } = useTranslation();
  const when = useWhen();
  const { data: entries } = useCluelessQuery(() => clueless.activity.forTask(taskId, 50), [taskId]);
  const label = (e: ActivityEntry) =>
    t(`activity.${e.entityType}.${e.action}`, { defaultValue: t('activity.generic', { entity: e.entityType, action: e.action }) });
  return (
    <section aria-labelledby="activity-heading" className="flex flex-col gap-1.5">
      <Heading id="activity-heading">{t('task.activity')}</Heading>
      <ol className="flex flex-col gap-1.5">
        {(entries ?? []).map((e) => (
          <li key={e.id} className="grid grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-2 text-[12px] text-fg-muted">
            <span aria-hidden className="h-1.5 w-1.5 justify-self-center rounded-[2px] bg-line-strong" />
            <span>{label(e)}</span>
            <time className="text-fg-subtle" dateTime={e.createdAt}>
              {when(e.createdAt)}
            </time>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Comments({ taskId, comments, meName }: { taskId: string; comments: Comment[]; meName: string }) {
  const { t } = useTranslation();
  const when = useWhen();
  const mutate = useMutate();
  const { data: me } = useCluelessQuery(() => clueless.people.me(), []);
  const [body, setBody] = useState('');
  return (
    <section aria-labelledby="comments-heading" className="flex flex-col gap-2">
      <Heading id="comments-heading">{t('task.comments')}</Heading>
      {comments.map((c) => (
        <div key={c.id} className="group flex gap-2">
          {me && <Avatar person={me} size={22} />}
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-center gap-2 text-[12px] text-fg-muted">
              <strong className="text-fg">{meName}</strong>
              <time dateTime={c.createdAt}>{when(c.createdAt)}</time>
              <button
                type="button"
                aria-label={t('task.deleteComment')}
                title={t('common.delete')}
                onClick={() => mutate(() => clueless.comments.delete(c.id))}
                className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-fg-muted opacity-0 hover:bg-surface-3 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100"
              >
                <Trash2 aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            </span>
            <p className="whitespace-pre-wrap leading-[19px]">{c.bodyMd}</p>
          </div>
        </div>
      ))}
      <textarea
        aria-label={t('task.newComment')}
        placeholder={t('task.newComment')}
        rows={1}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={async (e) => {
          // Enter sends, Shift+Enter starts a new line.
          if (e.key !== 'Enter' || e.shiftKey) return;
          e.preventDefault();
          if (body.trim() && (await mutate(() => clueless.comments.add(taskId, body)))) setBody('');
        }}
        className="min-h-8 resize-none rounded-input border border-line-strong bg-surface-2 px-2.5 py-1.5 text-fg placeholder:text-fg-subtle focus:border-focus focus-visible:outline-1 focus-visible:outline-offset-0"
      />
    </section>
  );
}

function OnBoards({
  taskId,
  memberships,
  boards,
  views,
  addOpen,
  onAddOpen,
}: {
  taskId: string;
  memberships: Membership[];
  boards: Board[];
  /** The views of the task's boards, in membership order. */
  views: BoardView[] | undefined;
  addOpen: boolean;
  onAddOpen: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const available = boards.filter((b) => !b.archivedAt && !memberships.some((m) => m.boardId === b.id));
  const swatch = (key: string | null, done: boolean) => (key ? 'bg-board' : done ? 'bg-success' : 'bg-line-strong');

  return (
    <section aria-labelledby="boards-heading" className="flex flex-col gap-1.5">
      <Heading id="boards-heading">{t('task.onBoards')}</Heading>
      {memberships.length === 0 && <p className="text-[12px] text-fg-subtle">{t('task.noBoards')}</p>}
      {memberships.map((m) => {
        const view = views?.find((v) => v.board.id === m.boardId);
        const board = boards.find((b) => b.id === m.boardId);
        const column = view?.columns.find((c) => c.id === m.columnId);
        return (
          <div key={m.boardId} className="flex h-[34px] items-center gap-2 rounded-lg bg-surface-2 pr-1.5">
            <span aria-hidden data-color={colorKey(board?.colorKey)} className="w-1.5 self-stretch rounded-l-lg bg-board" />
            <span className="min-w-0 flex-1 truncate font-semibold">{board?.name}</span>
            {view && (
              <Picker
                label={t('task.columnOn', { board: board?.name ?? '' })}
                selected={[m.columnId]}
                items={view.columns.map((c) => ({
                  id: c.id,
                  label: c.name,
                  render: (
                    <span className="flex items-center gap-1.5" data-color={c.colorKey ?? undefined}>
                      <span className={`h-2 w-2 rounded-sm ${swatch(c.colorKey, c.marksComplete)}`} />
                      {c.name}
                    </span>
                  ),
                }))}
                onPick={([id]) => id && id !== m.columnId && mutate(() => clueless.tasks.move(taskId, m.boardId, id))}
                trigger={
                  <button
                    type="button"
                    aria-label={t('task.columnOn', { board: board?.name ?? '' })}
                    data-color={column?.colorKey ?? undefined}
                    className="flex h-6 items-center gap-1.5 rounded-input border border-line-strong bg-surface-1 pl-2 pr-1.5 text-[12px] hover:border-line-hover"
                  >
                    <span className={`h-2 w-2 rounded-sm ${swatch(column?.colorKey ?? null, column?.marksComplete ?? false)}`} />
                    {column?.name}
                    <ChevronDown aria-hidden className="h-3 w-3" strokeWidth={1.75} />
                  </button>
                }
              />
            )}
            <button
              type="button"
              aria-label={t('task.removeFromNamed', { board: board?.name ?? '' })}
              title={t('task.removeFromBoard')}
              onClick={() => mutate(() => clueless.tasks.removeFromBoard(taskId, m.boardId))}
              className="flex h-6 w-6 items-center justify-center rounded-md text-fg-muted hover:bg-surface-3 hover:text-fg"
            >
              <X aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        );
      })}
      {available.length > 0 && <AddToBoard taskId={taskId} available={available} open={addOpen} onOpenChange={onAddOpen} />}
    </section>
  );
}

/** "Add to board" with B as its shortcut; the task goes to the board's default column. */
function AddToBoard({ taskId, available, open, onOpenChange }: { taskId: string; available: Board[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (open) setQuery('');
  }, [open]);
  const shown = available.filter((b) => b.name.toLowerCase().includes(query.toLowerCase()));
  const add = (board: Board) => {
    onOpenChange(false);
    void mutate(() => clueless.tasks.addToBoard(taskId, { boardId: board.id, placement: { kind: 'end' } }));
  };
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button type="button" className="flex h-7 w-max items-center gap-2 rounded-input px-1.5 font-semibold text-fg-subtle hover:bg-surface-2 hover:text-fg">
          <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
          {t('task.addToBoardButton')}
          <Kbd>{KEY_B}</Kbd>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} className="z-50 flex w-[220px] flex-col gap-0.5 rounded-card border border-line-strong bg-surface-2 p-1.5 shadow-block">
          <input
            autoFocus
            aria-label={t('task.addToBoardButton')}
            placeholder={t('list.searchOptions')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && shown[0]) add(shown[0]);
            }}
            className="mb-1 h-[26px] rounded-input border border-line-strong bg-surface-1 px-2 text-[12px] text-fg placeholder:text-fg-subtle focus:border-focus"
          />
          {shown.map((b) => (
            <button key={b.id} type="button" onClick={() => add(b)} className="flex h-7 items-center gap-2 rounded-input px-1.5 text-left hover:bg-surface-3">
              <span aria-hidden data-color={colorKey(b.colorKey)} className="h-2.5 w-2.5 rounded-[3px] bg-board-mark" />
              <span className="truncate">{b.name}</span>
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Source({ quote, meetingId, startMs }: { quote: string | null; meetingId: string | null; startMs: number | null }) {
  const { t, i18n } = useTranslation();
  const { data: meetings } = useCluelessQuery(() => (meetingId ? clueless.meetings.list() : Promise.resolve([])), [meetingId]);
  const meeting = meetingId ? meetings?.find((m) => m.id === meetingId) : undefined;
  return (
    <section aria-labelledby="source-heading" className="flex flex-col gap-1.5">
      <Heading id="source-heading">{t('task.source')}</Heading>
      {quote ? (
        <div className="flex flex-col gap-2 rounded-tab border border-line bg-surface-2 p-3">
          <span className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface-4">
              <Mic aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
            </span>
            {meeting ? (
              <Link
                href={`/meeting?id=${meeting.id}${startMs === null ? '' : `&t=${startMs}`}`}
                className="font-semibold hover:underline"
              >
                {t('task.fromMeetingTitle', { title: meetingTitle(meeting, t, i18n.language) })}
              </Link>
            ) : (
              <span className="font-semibold">{t('task.fromMeeting')}</span>
            )}
          </span>
          <blockquote className="rounded-lg bg-surface-1 px-2.5 py-2 leading-[19px]">“{quote}”</blockquote>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-tab border border-dashed border-line-strong p-3 text-[12px] text-fg-muted">
          <MessageSquareQuote aria-hidden className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          {t('task.noSource')}
        </div>
      )}
    </section>
  );
}

const DESCRIPTION: CardField = 'description';
const CHECKLIST: CardField = 'checklist';

/**
 * Whether a field shows on the task's cards: the eye follows this board unless the task
 * has its own setting (for every board), which a reset button clears.
 */
function CardToggle({ taskId, own, board, field, label }: { taskId: string; own: Record<string, boolean>; board: CardDefaults; field: string; label: string }) {
  const { t } = useTranslation();
  const mutate = useMutate();
  const shown = cardShows(own, board, field);
  const set = own[field] !== undefined;
  const button = 'flex h-6 w-6 items-center justify-center rounded-lg hover:bg-surface-2 hover:text-fg';
  return (
    <span className="flex items-center">
      {set && (
        <button
          type="button"
          aria-label={t('card.followBoards', { field: label })}
          title={t('card.followBoards', { field: label })}
          onClick={() => void mutate(() => clueless.tasks.setCardField(taskId, field, null))}
          className={`${button} text-fg-subtle`}
        >
          <RotateCcw aria-hidden className="h-3 w-3" strokeWidth={1.75} />
        </button>
      )}
      <button
        type="button"
        aria-pressed={shown}
        aria-label={t(shown ? 'card.hideOnCard' : 'card.showOnCard', { field: label })}
        title={`${t(shown ? 'card.hideOnCard' : 'card.showOnCard', { field: label })}${set ? ` (${t('card.setForTask')})` : ''}`}
        onClick={() => void mutate(() => clueless.tasks.setCardField(taskId, field, !shown))}
        className={`${button} ${set ? 'text-fg' : 'text-fg-subtle'}`}
      >
        {shown ? <Eye aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} /> : <EyeOff aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />}
      </button>
    </span>
  );
}

export function TaskPanel({ taskId, onClose, boardId }: { taskId: string; onClose: () => void; boardId?: string }) {
  const { t, i18n } = useTranslation();
  const mutate = useMutate();
  const { data: detail } = useCluelessQuery(() => clueless.tasks.get(taskId), [taskId]);
  const { data: people = [] } = useCluelessQuery(() => clueless.people.list(), []);
  const { data: properties = [] } = useCluelessQuery(() => clueless.properties.list(), []);
  const { data: boards = [] } = useCluelessQuery(() => clueless.boards.list(true), []);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [addBoardOpen, setAddBoardOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [confirmForever, setConfirmForever] = useState(false);
  const trashTasks = useTrashTasks();
  // Properties picked with "Add property" for this task while the drawer is open.
  const [extra, setExtra] = useState<string[]>([]);
  useEffect(() => setExtra([]), [taskId]);
  const memberships = detail?.memberships ?? [];
  const { data: views } = useCluelessQuery<BoardView[]>(
    () => Promise.all(memberships.map((m) => clueless.boards.view(m.boardId))),
    [memberships.map((m) => m.boardId).join(',')],
  );
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const setCompleted = useSetCompleted();
  // Closing slides the drawer out first (160 ms, ease-in), unless motion is reduced.
  const [closing, setClosing] = useState(false);
  const close = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) onClose();
    else setClosing(true);
  };

  useEffect(() => {
    if (!detail) return;
    setTitle(detail.task.title);
    setDescription(detail.task.descriptionMd);
  }, [detail]);

  // Esc closes (unless a menu or picker is open, which takes Esc first); B adds to a board.
  useWindowKeydown((event) => {
    // A Radix dialog (the delete-for-good confirmation) takes Esc itself and marks it handled;
    // it has already unmounted by the time this runs, so the DOM can't tell.
    if (event.defaultPrevented || document.querySelector('[data-radix-popper-content-wrapper]')) return;
    if (event.key === 'Escape') close();
    else if (event.key.toLowerCase() === 'b' && !event.metaKey && !event.ctrlKey && !event.altKey && !isTypingTarget(event.target)) {
      event.preventDefault();
      setAddBoardOpen(true);
    }
  });

  // Keep the title textarea as tall as its text.
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  }, [title]);

  if (!detail) return null;
  const task = detail.task;
  const done = task.completedAt !== null;
  const onBoards = detail.memberships.map((m) => boards.find((b) => b.id === m.boardId)).filter((b): b is Board => !!b);
  const current = onBoards.find((b) => b.id === boardId) ?? onBoards[0];
  const tabs = current ? [current, ...onBoards.filter((b) => b.id !== current.id)] : [];

  // The drawer edits fields with the list view's cells; they read a task summary.
  const summary: TaskSummary = {
    task,
    memberships: detail.memberships,
    values: Object.fromEntries(detail.values.map((v) => [v.propertyId, v.value])),
    checklistTotal: detail.checklist.length,
    checklistDone: detail.checklist.filter((i) => i.done).length,
    checklist: detail.checklist,
    cardFields: detail.cardFields,
  };
  // The eyes compare against this board's choice; a setting made here holds on every board.
  const board: CardDefaults = views?.find((v) => v.board.id === current?.id) ?? NO_BOARD;
  const toggle = (field: string, label: string) => (
    <CardToggle taskId={task.id} own={detail.cardFields} board={board} field={field} label={label} />
  );
  // The properties the task's boards show (this board's first), then any the task has a
  // value for, then those added here; the rest of the library is one click away.
  const ordered = [...(views ?? [])].sort((a, b) => Number(b.board.id === current?.id) - Number(a.board.id === current?.id));
  const shownIds = [
    ...new Set([
      ...ordered.flatMap((v) => v.properties.map((p) => p.property.id)),
      ...detail.values.filter((v) => v.value !== null).map((v) => v.propertyId),
      // Properties the task shows on its cards.
      ...Object.keys(detail.cardFields)
        .filter((field) => detail.cardFields[field] && field.startsWith('property:'))
        .map((field) => field.slice('property:'.length)),
      ...extra,
    ]),
  ];
  const shown = shownIds.map((id) => properties.find((p) => p.id === id)).filter((p): p is PropertyDef => !!p);
  const others = properties.filter((p) => !shownIds.includes(p.id));
  const fields: { field: Field; label: string }[] = [
    { field: { key: 'assignee', kind: 'assignee' }, label: t('task.assignee') },
    { field: { key: 'due', kind: 'due' }, label: t('task.due') },
    ...shown.map((p) => ({ field: { key: propertyField(p.id), kind: p.type, property: p } as Field, label: p.name })),
  ];

  return (
    <aside
      aria-label={t('task.panel')}
      onAnimationEnd={(e) => closing && e.target === e.currentTarget && onClose()}
      className={`absolute bottom-0 right-0 top-0 z-40 flex w-[468px] max-w-full ${
        closing ? 'animate-[drawer-out_160ms_ease-in_forwards]' : 'animate-[drawer-in_220ms_var(--ease-snap)]'
      } flex-col rounded-tl-panel border-l border-t border-line-strong bg-surface-1 shadow-[-6px_0_0_0_var(--canvas)]`}
    >
      <div
        data-color={colorKey(current?.colorKey)}
        className={`flex h-[30px] shrink-0 items-end px-4 ${current ? 'border-b-4 border-board' : 'border-b border-line'}`}
      >
        {tabs.map((b, i) => (
          <span key={b.id} data-color={colorKey(b.colorKey)} className="-mr-3 flex items-end" style={{ zIndex: tabs.length - i }}>
            <TabShape height={22} fill="fill-board" body="bg-board text-board-on">
              <span className="max-w-[140px] truncate font-display text-[12px] font-[650] [font-variation-settings:'wdth'_85]">{b.name}</span>
            </TabShape>
          </span>
        ))}
        <span className="flex-1" />
        <div className="flex gap-0.5 self-center pt-1.5">
          <Popover.Root open={moreOpen} onOpenChange={setMoreOpen}>
            <Popover.Trigger asChild>
              <button
                type="button"
                aria-label={t('task.moreActions')}
                title={t('task.moreActions')}
                className="flex h-[26px] w-[26px] items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg"
              >
                <MoreHorizontal aria-hidden className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" sideOffset={4} className="z-50 flex w-[200px] flex-col rounded-card border border-line-strong bg-surface-2 p-1.5 shadow-block">
                <button
                  type="button"
                  className="flex h-7 items-center gap-2 rounded-input px-1.5 text-left hover:bg-surface-3"
                  onClick={() => {
                    setMoreOpen(false);
                    if (task.deletedAt) void mutate(() => clueless.tasks.restore([task.id]));
                    else {
                      void trashTasks([task.id]);
                      close();
                    }
                  }}
                >
                  {task.deletedAt ? (
                    <ArchiveRestore aria-hidden className="h-4 w-4" strokeWidth={1.75} />
                  ) : (
                    <Trash2 aria-hidden className="h-4 w-4" strokeWidth={1.75} />
                  )}
                  {task.deletedAt ? t('task.restore') : t('task.delete')}
                </button>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
          <button
            type="button"
            aria-label={t('common.close')}
            title={t('common.close')}
            onClick={close}
            className="flex h-[26px] w-[26px] items-center justify-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg"
          >
            <X aria-hidden className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 pb-6 pt-4">
        <div className="flex items-start gap-2.5">
          <CompleteCheck done={done} title={task.title} size={20} onToggle={() => void setCompleted(task.id, task.title, !done)} />
          <textarea
            ref={titleRef}
            rows={1}
            aria-label={t('task.title')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => title.trim() && title !== task.title && mutate(() => clueless.tasks.update(task.id, { title }))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                (e.target as HTMLTextAreaElement).blur();
              }
            }}
            className={`min-w-0 flex-1 resize-none overflow-hidden rounded-input bg-transparent text-[19px] font-semibold leading-[25px] outline-none focus-visible:outline-1 focus-visible:outline-offset-2 ${
              done ? 'text-fg-subtle line-through' : ''
            }`}
          />
        </div>
        {task.deletedAt && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-[12px] text-fg-muted">
            <Trash2 aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span className="mr-auto">{t('task.trashedNote')}</span>
            <Button size="sm" onClick={() => void mutate(() => clueless.tasks.restore([task.id]))}>
              {t('task.restore')}
            </Button>
            <Button size="sm" variant="danger" onClick={() => setConfirmForever(true)}>
              {t('task.deleteForever')}
            </Button>
          </div>
        )}
        <ConfirmDeleteForever
          open={confirmForever}
          count={1}
          onOpenChange={setConfirmForever}
          onConfirm={async () => {
            const gone = await mutate(async () => {
              await clueless.tasks.deleteForever([task.id]);
              return true;
            });
            if (gone) close();
          }}
        />

        <div className="grid grid-cols-[96px_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
          {fields.map(({ field, label }) => (
            <div key={field.key} className="contents">
              <span className="truncate text-fg-muted">{label}</span>
              <span className="flex min-h-[30px] min-w-0 items-center">
                <Cell card={summary} field={field} fieldLabel={label} boards={boards} people={people} />
              </span>
              {toggle(field.key, label)}
            </div>
          ))}
          {others.length > 0 && (
            <span className="col-start-2">
              <Picker
                label={t('task.addProperty')}
                selected={[]}
                items={others.map((p) => ({
                  id: p.id,
                  label: p.name,
                  render: (
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate">{p.name}</span>
                      <span className="truncate text-[12px] text-fg-subtle">{t(`propertyTypes.${p.type}`)}</span>
                    </span>
                  ),
                }))}
                onPick={([id]) => id && setExtra((current) => [...current, id])}
                trigger={
                  <button
                    type="button"
                    className="flex h-[26px] items-center gap-1.5 rounded-lg px-1.5 text-[12px] font-semibold text-fg-subtle hover:bg-surface-2 hover:text-fg"
                  >
                    <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
                    {t('task.addProperty')}
                  </button>
                }
              />
            </span>
          )}
        </div>

        <section className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="task-description" className="text-[13px] font-[650] text-fg-muted">
              {t('task.description')}
            </label>
            {toggle(DESCRIPTION, t('task.description'))}
          </div>
          <textarea
            id="task-description"
            placeholder={t('task.descriptionPlaceholder')}
            className="min-h-20 resize-y rounded-input border border-transparent bg-transparent px-0 py-0.5 leading-[19px] text-fg placeholder:text-fg-subtle hover:border-line focus:border-focus focus:px-2 focus-visible:outline-1 focus-visible:outline-offset-0"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onBlur={() => description !== task.descriptionMd && mutate(() => clueless.tasks.update(task.id, { descriptionMd: description }))}
          />
        </section>

        <Checklist taskId={task.id} items={detail.checklist} headerAction={toggle(CHECKLIST, t('checklist.title'))} />
        <OnBoards taskId={task.id} memberships={detail.memberships} boards={boards} views={views} addOpen={addBoardOpen} onAddOpen={setAddBoardOpen} />
        <Source quote={task.sourceQuote} meetingId={task.sourceMeetingId} startMs={task.sourceStartMs} />
        <Comments taskId={task.id} comments={detail.comments} meName={t('people.me')} />
        <ActivityList taskId={task.id} />
        <p className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
          <Clock aria-hidden className="h-3 w-3" strokeWidth={1.75} />
          {t('task.created', {
            when: new Date(task.createdAt).toLocaleDateString(i18n.language.startsWith('sv') ? 'sv-SE' : 'en-GB', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            }),
          })}
        </p>
      </div>
    </aside>
  );
}
