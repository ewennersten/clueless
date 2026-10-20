'use client';

/**
 * Quick add: one line that becomes a task. Tokens are recognized as you type and shown
 * as chips (#board, !priority, @person, a date); the text stays as typed until you
 * add, then the recognized tokens leave the title. Without #board the task goes to
 * the default board (the current or last one), which the chip lets you drop.
 * Typing "#" suggests boards: arrows pick, Tab or Enter completes the name.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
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

import { isWholeName, parseQuickAdd, suggestBoards } from './parse';

const KEYS = { enter: '↵', board: '#', priority: '!', person: '@' };

export function lastBoardId(): string | null {
  try {
    return window.localStorage.getItem('clueless.ui.lastBoard');
  } catch {
    return null;
  }
}

/** The word around the caret, with its bounds. */
function wordAt(text: string, caret: number) {
  const start = text.slice(0, caret).search(/\S*$/);
  const end = caret + text.slice(caret).search(/\s|$/);
  return { start, end, word: text.slice(start, end) };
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
  const listId = useId();
  const [caret, setCaret] = useState(text.length);
  const [picked, setPicked] = useState(0);
  // Esc closes the suggestions until the text changes.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const nextCaret = useRef<number | null>(null);

  const hash = wordAt(text, caret);
  const query = hash.word.startsWith('#') ? hash.word.slice(1) : null;
  const suggestions = useMemo(() => (query === null ? [] : suggestBoards(query, boards)), [query, boards]);
  const suggesting = suggestions.length > 0 && dismissed !== text;
  useEffect(() => setPicked(0), [query]);

  // Put the caret after a completed name once the text has been replaced.
  useLayoutEffect(() => {
    if (nextCaret.current === null) return;
    input.current?.setSelectionRange(nextCaret.current, nextCaret.current);
    setCaret(nextCaret.current);
    nextCaret.current = null;
  }, [text]);

  const complete = (target: Board) => {
    const after = text.slice(hash.end);
    const inserted = `#${target.name} `;
    const rest = after.startsWith(' ') ? after.slice(1) : after;
    nextCaret.current = hash.start + inserted.length;
    setText(text.slice(0, hash.start) + inserted + rest);
    setNoBoard(false);
  };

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
    <div data-color={colorKey(board?.colorKey)} className="flex w-full flex-col rounded-panel border border-line-hover bg-surface-1">
      {/* Not clipped (the board suggestions may reach past the panel): the ends round themselves. */}
      <div data-tauri-drag-region className="flex h-[34px] shrink-0 items-end rounded-t-panel bg-canvas px-4">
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
        <div className="relative flex flex-col">
          <input
            ref={input}
            autoFocus
            role="combobox"
            aria-label={t('quickAdd.input')}
            aria-autocomplete="list"
            aria-expanded={suggesting}
            aria-controls={suggesting ? listId : undefined}
            aria-activedescendant={suggesting ? `${listId}-${picked}` : undefined}
            placeholder={t('quickAdd.placeholder')}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart ?? e.target.value.length);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onKeyDown={(e) => {
              const choice = suggesting ? suggestions[picked] : undefined;
              if (choice && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault();
                const step = e.key === 'ArrowDown' ? 1 : -1;
                setPicked((picked + step + suggestions.length) % suggestions.length);
              } else if (choice && e.key === 'Tab') {
                e.preventDefault();
                complete(choice);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                // Enter completes a partly typed name; on a whole name it adds the task.
                if (choice && !isWholeName(query ?? '', choice)) complete(choice);
                else void add();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                if (choice) setDismissed(text);
                else onCancel();
              }
            }}
            className="bg-transparent text-[17px] font-medium leading-6 text-fg outline-none placeholder:text-fg-subtle"
          />
          {suggesting && (
            <ul
              id={listId}
              role="listbox"
              aria-label={t('quickAdd.boardSuggestions')}
              className="absolute left-0 top-full z-10 mt-1 flex w-64 flex-col rounded-xl border border-line-strong bg-surface-3 p-1 shadow-block"
            >
              {suggestions.map((b, i) => (
                <li
                  key={b.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === picked}
                  data-color={colorKey(b.colorKey)}
                  onMouseEnter={() => setPicked(i)}
                  onMouseDown={(e) => {
                    // Keep focus in the input.
                    e.preventDefault();
                    complete(b);
                  }}
                  className={`flex h-[26px] shrink-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-[13px] font-semibold ${
                    i === picked ? 'bg-surface-4 text-fg' : 'text-fg-muted'
                  }`}
                >
                  <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-[3px] bg-board-mark" />
                  <span className="truncate">{b.name}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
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
      <div className="flex h-11 shrink-0 items-center gap-2.5 rounded-b-panel border-t border-line bg-surface-2 pl-4 pr-2 text-[12px] text-fg-muted">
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
