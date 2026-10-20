'use client';

/**
 * The task card from the design: a round completion check, the title, the description
 * when shown, and a meta row with the card's properties, due date, checklist progress
 * and assignee. Which fields show is the board's choice unless the task overrides it
 * (cardFields.ts); a shown field without a value keeps a dashed place. Tasks on more
 * than one board carry small index tabs in each board's mark color.
 */
import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar, Check, ListChecks, User } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import type { Person } from '@/bindings/Person';
import type { PropertyDef } from '@/bindings/PropertyDef';
import type { TaskSummary } from '@/bindings/TaskSummary';
import { COLOR_KEYS, colorKey } from '@/features/colors';
import { PropertyValueView } from '@/features/tasks/PropertyValue';
import { justCompleted } from '@/features/tasks/useSetCompleted';
import { cardProperties, cardShows, type CardDefaults } from '@/features/tasks/cardFields';
import { personName } from '@/features/ui';

/** Max index tabs on a card before "+n". */
const MAX_INDEX_TABS = 4;

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase();
}

/** A stable palette color per person; Me is always lemon. */
function personColor(person: Person): string {
  if (person.isMe) return 'lemon';
  let hash = 0;
  for (const ch of person.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const choices = COLOR_KEYS.filter((k) => k !== 'lemon');
  return choices[hash % choices.length];
}

export function Avatar({ person, size = 20 }: { person: Person; size?: number }) {
  const { t } = useTranslation();
  const name = personName(person, t('people.me'));
  return (
    <span
      title={name}
      aria-label={name}
      data-color={personColor(person)}
      className="flex shrink-0 items-center justify-center rounded-full bg-board font-bold text-board-on"
      style={{ width: size, height: size, fontSize: size < 22 ? 8.5 : size < 30 ? 9 : Math.round(size * 0.34) }}
    >
      {person.isMe ? 'ME' : initials(person.displayName)}
    </span>
  );
}

type DueState = 'overdue' | 'today' | 'later';

function dueInfo(dueAt: string, locale: string): { label: string; state: DueState } | null {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(dueAt);
  const due = new Date(dateOnly ? `${dueAt}T00:00:00` : dueAt);
  if (Number.isNaN(due.getTime())) return null;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const dueDay = new Date(due);
  dueDay.setHours(0, 0, 0, 0);
  const state: DueState = dueDay < startOfToday ? 'overdue' : dueDay.getTime() === startOfToday.getTime() ? 'today' : 'later';
  const tag = locale.startsWith('sv') ? 'sv-SE' : 'en-GB';
  const label = new Intl.DateTimeFormat(tag, { weekday: 'short', day: 'numeric', month: 'short' }).format(due);
  return { label, state };
}

export function DueChip({ dueAt, done }: { dueAt: string; done: boolean }) {
  const { t, i18n } = useTranslation();
  const info = dueInfo(dueAt, i18n.language);
  if (!info) return null;
  const label = info.state === 'today' ? t('board.dueToday') : info.label;
  const tone =
    done || info.state === 'later'
      ? 'text-fg-muted'
      : info.state === 'overdue'
        ? 'bg-danger px-1.5 text-danger-fg'
        : 'bg-warning px-1.5 text-warning-fg';
  return (
    <span className={`inline-flex h-[18px] items-center gap-[3px] rounded-full text-[11px] font-[650] ${tone}`}>
      <Calendar aria-hidden className="h-3 w-3" strokeWidth={1.75} />
      {label}
      {!done && info.state === 'overdue' && <span className="sr-only">{t('board.overdue')}</span>}
    </span>
  );
}

export function CompleteCheck({
  done,
  title,
  onToggle,
  size = 14,
}: {
  done: boolean;
  title: string;
  onToggle: () => void;
  size?: number;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={done ? t('board.markIncompleteNamed', { title }) : t('board.markCompleteNamed', { title })}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      className={`relative z-10 mt-0.5 flex shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors duration-[120ms] ${
        done ? 'animate-[check-pop_200ms_var(--ease-pop)] border-success bg-success text-success-fg' : 'border-line-strong text-transparent hover:border-line-hover'
      }`}
      style={{ width: size, height: size }}
    >
      <Check aria-hidden strokeWidth={3} style={{ width: size * 0.7, height: size * 0.7 }} />
    </button>
  );
}

export interface TaskCardProps extends HTMLAttributes<HTMLElement> {
  card: TaskSummary;
  boardId: string;
  boards: Board[];
  people: Person[];
  /** The board's choice of fields; the task's own settings override it. */
  fields: CardDefaults;
  /** The property library, for properties the task shows that the board doesn't. */
  library: PropertyDef[];
  /** The card whose drawer is open gets a light border. */
  selected?: boolean;
  /** Lifted while dragging (rendered in the drag overlay). */
  lifted?: boolean;
  onToggleComplete: () => void;
  /** The title control: a button that opens the task (and carries drag listeners). */
  titleSlot: ReactNode;
}

export const TaskCard = forwardRef<HTMLElement, TaskCardProps>(function TaskCard(
  { card, boardId, boards, people, fields, library, selected, lifted, onToggleComplete, titleSlot, className = '', ...rest },
  ref,
) {
  const { t } = useTranslation();
  const task = card.task;
  const done = task.completedAt !== null;
  const assignee = people.find((p) => p.id === task.assigneePersonId);
  const shows = (field: string) => cardShows(card.cardFields, fields, field);
  // Done cards keep only the due date and assignee they have, without empty places.
  const properties = done ? [] : cardProperties(card.cardFields, fields, library);
  const showDue = shows('due') && (!done || !!task.dueAt);
  const showChecklist = shows('checklist') && !done;
  const showAssignee = shows('assignee') && (!done || !!assignee);
  const description = task.descriptionMd.trim();
  const showDescription = shows('description') && (!done || !!description);

  // Index tabs only when the task is on more than one board; this board first.
  const onBoards = card.memberships
    .map((m) => boards.find((b) => b.id === m.boardId))
    .filter((b): b is Board => !!b)
    .sort((a, b) => (a.id === boardId ? -1 : b.id === boardId ? 1 : 0));
  const tabs = onBoards.length > 1 ? onBoards : [];

  return (
    <article
      ref={ref}
      className={`group/card relative flex shrink-0 flex-col gap-[7px] rounded-card border py-2 pl-2 pr-2.5 transition-colors duration-[90ms] ${
        lifted
          ? 'animate-card-lift border-line-strong bg-surface-3'
          : `${done ? 'bg-surface-1' : 'bg-surface-2'} ${selected ? 'border-fg' : 'border-line'} hover:border-line-strong hover:bg-surface-3`
      } ${className}`}
      {...rest}
    >
      {tabs.length > 0 && (
        <div className="absolute -top-1.5 right-2.5 flex gap-[3px]" aria-label={t('board.onBoards', { boards: tabs.map((b) => b.name).join(', ') })}>
          {tabs.slice(0, MAX_INDEX_TABS).map((b) => (
            <span
              key={b.id}
              title={t('board.onBoard', { board: b.name })}
              data-color={colorKey(b.colorKey)}
              className="h-1.5 w-5 rounded-t bg-board-mark"
            />
          ))}
          {tabs.length > MAX_INDEX_TABS && (
            <span className="-mt-1 text-[10px] font-bold leading-3 text-fg-muted">+{tabs.length - MAX_INDEX_TABS}</span>
          )}
        </div>
      )}
      <div className="flex items-start gap-[7px]">
        <CompleteCheck done={done} title={task.title} onToggle={onToggleComplete} />
        {titleSlot}
      </div>
      {showDescription && (
        <p className={`ml-[21px] whitespace-pre-wrap break-words text-[12px] leading-4 ${description ? 'text-fg-muted' : 'italic text-fg-subtle'}`}>
          {description || t('card.noDescription')}
        </p>
      )}
      {(properties.length > 0 || showDue || showChecklist || showAssignee) && (
        <div className="flex min-h-[18px] flex-wrap items-center gap-[5px]">
          {properties.map((property) =>
            card.values[property.id] != null ? (
              <PropertyValueView key={property.id} property={property} value={card.values[property.id]} people={people} />
            ) : (
              <EmptyPlace key={property.id} label={t('card.emptyField', { field: property.name })}>
                {property.name}
              </EmptyPlace>
            ),
          )}
          {showDue &&
            (task.dueAt ? (
              <DueChip dueAt={task.dueAt} done={done} />
            ) : (
              <EmptyPlace label={t('card.noDue')}>
                <Calendar aria-hidden className="h-3 w-3" strokeWidth={1.75} />
              </EmptyPlace>
            ))}
          {showChecklist &&
            (card.checklistTotal > 0 ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-fg-muted" title={t('checklist.title')}>
                <span className="flex h-1 w-[22px] rounded-sm bg-surface-4">
                  <span className="h-1 rounded-sm bg-fg-muted" style={{ width: `${(22 * card.checklistDone) / card.checklistTotal}px` }} />
                </span>
                <span className="tabular-nums">
                  {card.checklistDone}/{card.checklistTotal}
                </span>
              </span>
            ) : (
              <EmptyPlace label={t('card.noChecklist')}>
                <ListChecks aria-hidden className="h-3 w-3" strokeWidth={1.75} />
              </EmptyPlace>
            ))}
          <span className="flex-1" />
          {showAssignee &&
            (assignee ? (
              <Avatar person={assignee} />
            ) : (
              <span
                title={t('card.noAssignee')}
                aria-label={t('card.noAssignee')}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-dashed border-line-strong text-fg-subtle"
              >
                <User aria-hidden className="h-3 w-3" strokeWidth={1.75} />
              </span>
            ))}
        </div>
      )}
    </article>
  );
});

/** A field shown on the card that has no value yet: a dashed place. */
function EmptyPlace({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span
      title={label}
      aria-label={label}
      className="inline-flex h-[18px] items-center gap-1 rounded-full border border-dashed border-line-strong px-1.5 text-[11px] font-semibold text-fg-subtle"
    >
      {children}
    </span>
  );
}

/**
 * A title that is struck through when done. The strike draws left to right when the
 * task was just completed here, and is simply there otherwise.
 */
export function StrikeText({ taskId, done, children }: { taskId: string; done: boolean; children: ReactNode }) {
  return <span className={done ? `title-strike ${justCompleted(taskId) ? 'title-strike-draw' : ''}` : ''}>{children}</span>;
}

/** The title as a button stretched over the whole card, so the card opens on click. */
export const CardTitle = forwardRef<HTMLButtonElement, HTMLAttributes<HTMLButtonElement> & { taskId: string; done: boolean; text: string }>(
  function CardTitle({ taskId, done, text, className = '', ...rest }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        className={`min-w-0 text-left font-medium leading-[18px] after:absolute after:inset-0 after:rounded-card after:content-[''] focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus ${
          done ? 'text-fg-subtle' : 'text-fg'
        } ${className}`}
        {...rest}
      >
        <StrikeText taskId={taskId} done={done}>
          {text}
        </StrikeText>
      </button>
    );
  },
);
