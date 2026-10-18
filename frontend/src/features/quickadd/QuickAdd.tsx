'use client';

/**
 * Quick add: one line that becomes a task. Tokens are recognized as you type and shown
 * as chips (#board, !priority, @person, a date); the text stays as typed until you
 * add, then the recognized tokens leave the title. Without #board the task goes to
 * the default board (the current or last one), which the chip lets you drop.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar, Folder, User, X } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import type { TaskDetail } from '@/bindings/TaskDetail';
import { TabShape } from '@/features/boards/FolderTab';
import { colorKey, swatchClass } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { CHIP } from '@/features/tasks/PropertyValue';
import { Kbd, personName } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { parseQuickAdd } from './parse';

const KEYS = { enter: '↵', board: '#', priority: '!', person: '@' };

export function lastBoardId(): string | null {
  try {
    return window.localStorage.getItem('clueless.ui.lastBoard');
  } catch {
    return null;
  }
}

export function QuickAdd({
  defaultBoardId,
  initialText = '',
  draftKey,
  focusSignal,
  onAdded,
  onCancel,
}: {
  defaultBoardId: string | null;
  initialText?: string;
  /** Keep the text in localStorage under this key (the quick add window). */
  draftKey?: string;
  /** Changes when the input should take focus again (the window was shown). */
  focusSignal?: number;
  onAdded: (detail: TaskDetail, board: Board | null) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const mutate = useMutate();
  const { data: boards = [] } = useCluelessQuery(() => clueless.boards.list(false), []);
  const { data: people = [] } = useCluelessQuery(() => clueless.people.list(), []);
  const { data: properties = [] } = useCluelessQuery(() => clueless.properties.list(false), []);
  const [text, setText] = useState(() => {
    if (initialText || !draftKey) return initialText;
    try {
      return window.localStorage.getItem(draftKey) ?? '';
    } catch {
      return '';
    }
  });
  const [noBoard, setNoBoard] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, [focusSignal]);
  useEffect(() => {
    if (!draftKey) return;
    try {
      window.localStorage.setItem(draftKey, text);
    } catch {
      // Drafts are a convenience only.
    }
  }, [draftKey, text]);

  const parsed = useMemo(() => parseQuickAdd(text, { boards, people, properties }), [text, boards, people, properties]);
  const board = boards.find((b) => b.id === (parsed.board?.id ?? (noBoard ? null : defaultBoardId))) ?? null;
  const { data: view } = useCluelessQuery(() => (board ? clueless.boards.view(board.id) : Promise.resolve(undefined)), [board?.id]);
  const column = view?.columns.find((c) => !c.marksComplete) ?? view?.columns[0];
  const option = parsed.option ? properties.find((p) => p.id === parsed.option!.propertyId)?.options.find((o) => o.id === parsed.option!.optionId) : undefined;
  const person = parsed.person ? people.find((p) => p.id === parsed.person!.id) : undefined;
  const dueLabel = parsed.due
    ? new Intl.DateTimeFormat(i18n.language.startsWith('sv') ? 'sv-SE' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).format(
        new Date(`${parsed.due.date}T00:00:00`),
      )
    : null;
  const recognized = [parsed.due?.token, parsed.option?.token, parsed.board?.token, parsed.person?.token].filter(Boolean) as string[];

  const add = async () => {
    const title = parsed.title.trim() || text.trim();
    if (!title) return;
    const created = await mutate(async () => {
      const detail = await clueless.tasks.create({
        title,
        dueAt: parsed.due?.date,
        dueHasTime: false,
        assigneePersonId: parsed.person?.id,
        boards: board ? [{ boardId: board.id, placement: { kind: 'end' } }] : [],
      });
      if (parsed.option) await clueless.properties.setValue(detail.task.id, parsed.option.propertyId, parsed.option.optionId);
      return detail;
    });
    if (!created) return;
    setText('');
    setNoBoard(false);
    onAdded(created, board);
  };

  return (
    <div data-color={colorKey(board?.colorKey)} className="flex w-full flex-col overflow-hidden rounded-panel border border-line-hover bg-surface-1">
      <div data-tauri-drag-region className="flex h-[34px] shrink-0 items-end bg-canvas px-4">
        {board ? (
          <span className="flex items-end">
            <TabShape height={26} fill="fill-board" body="bg-board text-board-on">
              <span className="max-w-[220px] truncate font-display text-[13px] font-bold [font-variation-settings:'wdth'_85]">{board.name}</span>
            </TabShape>
          </span>
        ) : (
          <span className="pb-2 text-[12px] text-fg-subtle">{t('quickAdd.noBoard')}</span>
        )}
        <span data-tauri-drag-region className="flex-1" />
        <span className="pb-[7px] text-[11px] text-fg-subtle">{t('quickAdd.title')}</span>
      </div>
      <div className={`h-1 shrink-0 ${board ? 'bg-board' : 'bg-line'}`} />
      <div className="flex flex-col gap-2.5 px-4 pb-2.5 pt-3.5">
        <input
          ref={input}
          autoFocus
          aria-label={t('quickAdd.input')}
          placeholder={t('quickAdd.placeholder')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void add();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              onCancel();
            }
          }}
          className="bg-transparent text-[17px] font-medium leading-6 text-fg outline-none placeholder:text-fg-subtle"
        />
        <div className="flex min-h-6 flex-wrap gap-1.5">
          {board && (
            <span className="inline-flex h-6 items-center gap-[5px] rounded-full bg-board pl-2.5 pr-1 text-[12px] font-[650] text-board-on">
              <Folder aria-hidden className="h-3 w-3" strokeWidth={1.75} />
              {column ? t('quickAdd.boardColumn', { board: board.name, column: column.name }) : board.name}
              <button
                type="button"
                aria-label={t('quickAdd.removeBoard')}
                onClick={() => {
                  setNoBoard(true);
                  if (parsed.board) setText(text.replace(parsed.board.token, '').replace(/\s+/g, ' ').trim());
                }}
                className="flex h-4 w-4 items-center justify-center rounded-full hover:bg-board-on hover:text-board"
              >
                <X aria-hidden className="h-3 w-3" strokeWidth={2} />
              </button>
            </span>
          )}
          {dueLabel && (
            <span className="inline-flex h-6 items-center gap-[5px] rounded-full border border-line-strong bg-surface-3 px-2.5 text-[12px] font-semibold">
              <Calendar aria-hidden className="h-3 w-3" strokeWidth={1.75} />
              {dueLabel}
            </span>
          )}
          {option && <span className={`${CHIP} h-6 px-2.5 text-[12px] ${swatchClass(option.colorKey)}`}>{option.label}</span>}
          {person && (
            <span className="inline-flex h-6 items-center gap-[5px] rounded-full border border-line-strong bg-surface-3 px-2.5 text-[12px] font-semibold">
              <User aria-hidden className="h-3 w-3" strokeWidth={1.75} />
              {personName(person, t('people.me'))}
            </span>
          )}
        </div>
        <span className="min-h-4 text-[12px] text-fg-subtle">
          {recognized.length > 0 ? t('quickAdd.recognized', { tokens: recognized.map((r) => `"${r}"`).join(', ') }) : t('quickAdd.hint')}
        </span>
      </div>
      <div className="flex h-11 shrink-0 items-center gap-2.5 border-t border-line bg-surface-2 pl-4 pr-2 text-[12px] text-fg-muted">
        <span className="flex items-center gap-1">
          <Kbd>{KEYS.board}</Kbd>
          {t('quickAdd.keyBoard')}
        </span>
        <span className="flex items-center gap-1">
          <Kbd>{KEYS.priority}</Kbd>
          {t('quickAdd.keyPriority')}
        </span>
        <span className="flex items-center gap-1">
          <Kbd>{KEYS.person}</Kbd>
          {t('quickAdd.keyPerson')}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          disabled={!text.trim()}
          onClick={() => void add()}
          className="flex h-[30px] items-center gap-1.5 rounded-full bg-brand pl-3 pr-1.5 font-[650] text-brand-fg hover:bg-brand-hover disabled:bg-surface-3 disabled:text-fg-disabled"
        >
          {t('quickAdd.add')}
          <span className="h-[18px] rounded-[5px] bg-ink px-[5px] text-[11px] leading-[18px] text-brand">{KEYS.enter}</span>
        </button>
      </div>
    </div>
  );
}
