'use client';

/**
 * One suggestion in the inbox (mockup A): checkbox, title, assignee / due / board chips
 * (a dashed chip where the model was unsure) and the quote with a link to the meeting.
 */
import Link from 'next/link';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar, Check, ChevronDown, User } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import type { MeetingSpeaker } from '@/bindings/MeetingSpeaker';
import type { Person } from '@/bindings/Person';
import type { Suggestion } from '@/bindings/Suggestion';
import { DateCell, Picker } from '@/features/boards/ListCells';
import { colorKey } from '@/features/colors';
import { speakerLabel, stampLabel } from '@/features/meetings/format';
import { Avatar, DueChip } from '@/features/tasks/TaskCard';
import { Kbd, personName } from '@/features/ui';

const CHIP = 'inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[11px] font-semibold hover:brightness-110';
const FILLED = `${CHIP} bg-surface-3 text-fg`;
const EMPTY = `${CHIP} border border-dashed border-line-strong text-fg-subtle`;

export interface SuggestionRowProps {
  suggestion: Suggestion;
  boards: Board[];
  people: Person[];
  /** The speaker when only the speaker is known ("Talare n", "Rummet n"). */
  speaker: Pick<MeetingSpeaker, 'channel' | 'ordinal'> | null;
  focused: boolean;
  marked: boolean;
  editing: boolean;
  rowRef: (el: HTMLLIElement | null) => void;
  /** Focus goes back to the row when a picker closes. */
  focusRow: () => void;
  onFocus: () => void;
  onToggleMark: () => void;
  onAssignee: (personId: string | null) => void;
  onDue: (date: string | null) => void;
  onBoard: (boardId: string) => void;
  /** Resolves to false when saving failed (the editor stays open). */
  onSave: (title: string, description: string) => Promise<boolean>;
  onCancelEdit: () => void;
}

export function SuggestionRow(props: SuggestionRowProps) {
  const { suggestion: s, boards, people, focused, marked, editing } = props;
  const { t, i18n } = useTranslation();
  const assignee = people.find((p) => p.id === s.assigneePersonId);
  const board = boards.find((b) => b.id === s.boardId);
  const returnFocus = (event: Event) => {
    event.preventDefault();
    props.focusRow();
  };
  const field = (name: string, value: string) => t('inbox.fieldValue', { field: name, value });

  const speaker = props.speaker ? speakerLabel(t, props.speaker) : null;
  const assigneeLabel = field(t('inbox.assignee'), assignee ? personName(assignee, t('people.me')) : (speaker ?? t('inbox.noAssignee')));
  const dueText = s.dueAt
    ? new Intl.DateTimeFormat(i18n.language.startsWith('sv') ? 'sv-SE' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(
        new Date(`${s.dueAt}T00:00:00`),
      )
    : t('inbox.noDue');
  const dueLabel = field(t('inbox.dueDate'), dueText);
  const boardLabel = field(t('inbox.board'), board ? board.name : t('inbox.noBoard'));

  return (
    <li
      ref={props.rowRef}
      role="listitem"
      tabIndex={focused ? 0 : -1}
      data-suggestion-id={s.id}
      onFocus={props.onFocus}
      className={`grid grid-cols-[18px_1fr_auto] gap-2.5 rounded-lg px-2 py-2.5 ${
        focused ? 'bg-surface-2 outline outline-2 outline-focus' : 'hover:bg-surface-1'
      }`}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={marked}
        aria-label={t('inbox.mark', { title: s.title })}
        onClick={(event) => {
          event.stopPropagation();
          props.onToggleMark();
          props.focusRow();
        }}
        className={`mt-0.5 flex h-4 w-4 items-center justify-center rounded-[4px] ${
          marked ? 'bg-brand text-brand-fg' : 'border-[1.5px] border-line-strong'
        }`}
      >
        {marked && <Check aria-hidden className="h-2.5 w-2.5" strokeWidth={3} />}
      </button>

      <div className="flex min-w-0 flex-col gap-1.5">
        {editing ? (
          <Editor suggestion={s} onSave={props.onSave} onCancel={props.onCancelEdit} />
        ) : (
          <>
            <span className="font-semibold">{s.title}</span>
            {s.descriptionMd && <span className="whitespace-pre-wrap text-[12px] text-fg-muted">{s.descriptionMd}</span>}
          </>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <Picker
            label={t('inbox.assignee')}
            allowNone
            selected={assignee ? [assignee.id] : []}
            items={people.map((p) => ({
              id: p.id,
              label: personName(p, t('people.me')),
              render: (
                <span className="flex items-center gap-1.5">
                  <Avatar person={p} size={18} />
                  {personName(p, t('people.me'))}
                </span>
              ),
            }))}
            onPick={([id]) => props.onAssignee(id ?? null)}
            onCloseAutoFocus={returnFocus}
            trigger={
              <button type="button" aria-label={assigneeLabel} className={assignee || speaker ? FILLED : EMPTY}>
                {assignee ? (
                  <>
                    <Avatar person={assignee} size={16} />
                    {personName(assignee, t('people.me'))}
                  </>
                ) : speaker ? (
                  <>
                    <User aria-hidden className="h-3 w-3" strokeWidth={1.75} />
                    {speaker}
                  </>
                ) : (
                  t('inbox.noAssignee')
                )}
              </button>
            }
          />
          <DateCell
            label={dueLabel}
            value={s.dueAt}
            onSave={props.onDue}
            onCloseAutoFocus={returnFocus}
            className={s.dueAt ? 'rounded-full hover:brightness-110' : EMPTY}
            display={
              s.dueAt ? (
                <DueChip dueAt={s.dueAt} done={false} />
              ) : (
                <>
                  <Calendar aria-hidden className="h-3 w-3" strokeWidth={1.75} />
                  {t('inbox.noDue')}
                </>
              )
            }
          />
          <Picker
            label={t('inbox.board')}
            selected={board ? [board.id] : []}
            items={boards.map((b) => ({
              id: b.id,
              label: b.name,
              render: (
                <span data-color={colorKey(b.colorKey)} className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-board" />
                  {b.name}
                </span>
              ),
            }))}
            onPick={([id]) => id && props.onBoard(id)}
            onCloseAutoFocus={returnFocus}
            trigger={
              <button
                type="button"
                data-board-chip
                aria-label={boardLabel}
                data-color={board ? colorKey(board.colorKey) : undefined}
                className={board ? `${CHIP} bg-board text-board-on` : EMPTY}
              >
                {board ? board.name : t('inbox.noBoard')}
                <ChevronDown aria-hidden className="h-3 w-3" strokeWidth={2} />
              </button>
            }
          />
        </div>
        <Quote suggestion={s} />
      </div>

      <span className="pt-0.5">{focused && !editing && <Kbd>↵</Kbd>}</span>
    </li>
  );
}

function Quote({ suggestion: s }: { suggestion: Suggestion }) {
  const { t } = useTranslation();
  const fromTranscript = s.quote.source === 'transcript' && s.quote.startMs !== null;
  const href = fromTranscript ? `/meeting?id=${s.meetingId}&t=${s.quote.startMs}` : `/meeting?id=${s.meetingId}`;
  return (
    <p className="border-l-2 border-line-strong pl-2 text-[12px] italic text-fg-muted">
      “{s.quote.text}”
      <Link href={href} className="ml-1.5 whitespace-nowrap not-italic text-fg-subtle hover:text-fg">
        {fromTranscript ? stampLabel(s.quote.startMs as number) : t('inbox.fromNotes')} ↗
      </Link>
    </p>
  );
}

/** Title and description; Enter saves, Esc cancels (Shift+Enter is a new line in the description). */
function Editor({
  suggestion: s,
  onSave,
  onCancel,
}: {
  suggestion: Suggestion;
  onSave: (title: string, description: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(s.title);
  const [description, setDescription] = useState(s.descriptionMd ?? '');
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    titleRef.current?.focus();
    titleRef.current?.select();
  }, []);
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void onSave(title, description);
    }
  };
  const field =
    'rounded-input border border-line-strong bg-surface-1 px-2 text-[13px] text-fg focus:border-focus focus-visible:outline-1 focus-visible:outline-offset-0';
  return (
    <div className="flex flex-col gap-1.5" onKeyDown={keys}>
      <input
        ref={titleRef}
        aria-label={t('inbox.titleLabel')}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        className={`${field} h-8 font-semibold`}
      />
      <textarea
        aria-label={t('inbox.descriptionLabel')}
        value={description}
        rows={2}
        onChange={(e) => setDescription(e.target.value)}
        className={`${field} py-1.5 text-[12px]`}
      />
      <span className="text-[11px] text-fg-subtle">{t('inbox.editHint')}</span>
    </div>
  );
}
