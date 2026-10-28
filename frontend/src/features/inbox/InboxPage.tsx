'use client';

/**
 * The inbox (mockup A, "list per meeting"): suggestions from meetings grouped per
 * meeting, newest first, triaged from the keyboard (see useInboxKeys). `?meeting=<id>`
 * shows one group.
 */
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import type { Suggestion } from '@/bindings/Suggestion';
import { colorKey } from '@/features/colors';
import { useCluelessQuery, useMutate } from '@/features/data';
import { durationLabel, formatWhen, meetingTitle } from '@/features/meetings/format';
import { Button, Empty, Kbd, PageHeader } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { SuggestionRow } from './SuggestionRow';
import { useInboxKeys } from './useInboxKeys';

/** Key caps and the `inbox.keys.*` label of what they do (the footer legend). */
const LEGEND = [
  ['↵', 'accept'],
  ['B', 'board'],
  ['E', 'edit'],
  ['⌫', 'dismiss'],
  ['↑↓', 'move'],
  ['X', 'mark'],
] as const;

export function InboxPage() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const mutate = useMutate();
  const meetingFilter = useSearchParams().get('meeting');

  const { data: suggestions = [] } = useCluelessQuery(() => clueless.suggestions.list(meetingFilter), [meetingFilter]);
  const { data: meetings = [] } = useCluelessQuery(() => clueless.meetings.list(), []);
  const { data: allBoards = [] } = useCluelessQuery(() => clueless.boards.list(false), []);
  const { data: people = [] } = useCluelessQuery(() => clueless.people.list(), []);
  const boards = useMemo(() => allBoards.filter((b) => !b.archivedAt), [allBoards]);

  // The list arrives newest meeting first, so a meeting's suggestions are contiguous.
  const groups = useMemo(() => {
    const byMeeting = new Map<string, Suggestion[]>();
    for (const s of suggestions) byMeeting.set(s.meetingId, [...(byMeeting.get(s.meetingId) ?? []), s]);
    return [...byMeeting.entries()].map(([meetingId, rows]) => ({ meetingId, rows, meeting: meetings.find((m) => m.id === meetingId) }));
  }, [suggestions, meetings]);

  // "Talare n": a suggestion may know only the speaker, whose number is in the meeting.
  const meetingKey = groups.map((g) => g.meetingId).join(',');
  const { data: ordinals = new Map<string, number>() } = useCluelessQuery(async () => {
    const details = await Promise.all(groups.map((g) => clueless.meetings.get(g.meetingId)));
    return new Map(details.flatMap((d) => d.speakers.map((sp) => [sp.id, sp.ordinal] as const)));
  }, [meetingKey]);

  const [focusId, setFocusId] = useState<string | null>(null);
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const rowEls = useRef(new Map<string, HTMLLIElement>());
  /** A suggestion without a board: Enter opened the picker, and choosing a board accepts it. */
  const acceptAfterPick = useRef<string | null>(null);

  const current = suggestions.find((s) => s.id === focusId);
  const markedRows = suggestions.filter((s) => marked.has(s.id));

  // The first row has focus on load; a removed row hands it on (see `focusAfter`).
  useEffect(() => {
    if (suggestions.length && !current) setFocusId(suggestions[0].id);
  }, [suggestions, current]);

  useEffect(() => {
    const el = focusId && !editingId ? rowEls.current.get(focusId) : undefined;
    if (el && !el.contains(document.activeElement)) el.focus();
  }, [focusId, editingId]);

  /** Focus the next row that stays, or the previous one when the last rows go. */
  const focusAfter = (removed: Suggestion[]) => {
    const gone = new Set(removed.map((s) => s.id));
    const from = Math.max(0, suggestions.findIndex((s) => s.id === focusId));
    const next = suggestions.slice(from).find((s) => !gone.has(s.id)) ?? [...suggestions.slice(0, from)].reverse().find((s) => !gone.has(s.id));
    setFocusId(next?.id ?? null);
  };

  const accepted = (boardId: string, taskId: string) => {
    const board = boards.find((b) => b.id === boardId);
    toast(t('inbox.added', { board: board?.name ?? '' }), {
      duration: 6000,
      style: board ? { ['--toast-block' as string]: `var(--board-${colorKey(board.colorKey)})` } : undefined,
      action: { label: t('inbox.open'), onClick: () => router.push(`/board?id=${boardId}&task=${taskId}`) },
    });
  };

  const openBoardPicker = (id: string) => rowEls.current.get(id)?.querySelector<HTMLElement>('[data-board-chip]')?.click();

  const acceptOne = async (s: Suggestion, boardId = s.boardId) => {
    if (!boardId) {
      acceptAfterPick.current = s.id;
      openBoardPicker(s.id);
      return;
    }
    focusAfter([s]);
    const detail = await mutate(() => clueless.suggestions.accept(s.id));
    if (detail) accepted(boardId, detail.task.id);
  };

  const acceptMany = async (rows: Suggestion[]) => {
    const withBoard = rows.filter((s) => s.boardId);
    focusAfter(withBoard);
    let added = 0;
    for (const s of withBoard) if (await mutate(() => clueless.suggestions.accept(s.id))) added += 1;
    setMarked(new Set());
    toast(rows.length > added ? t('inbox.addedSkipped', { added, skipped: rows.length - added }) : t('inbox.addedMany', { added }));
  };

  const dismiss = async (rows: Suggestion[]) => {
    focusAfter(rows);
    for (const s of rows) await mutate(() => clueless.suggestions.dismiss(s.id));
    setMarked(new Set());
    if (rows.length > 1) toast(t('inbox.dismissedMany', { count: rows.length }));
  };

  const setBoard = async (s: Suggestion, boardId: string) => {
    const thenAccept = acceptAfterPick.current === s.id;
    acceptAfterPick.current = null;
    const saved = await mutate(() => clueless.suggestions.update(s.id, { boardId }));
    if (saved && thenAccept) await acceptOne(s, boardId);
  };

  const save = async (s: Suggestion, title: string, description: string) => {
    const saved = await mutate(() => clueless.suggestions.update(s.id, { title, descriptionMd: description.trim() || null }));
    if (saved) setEditingId(null);
    return !!saved;
  };

  const acceptAll = async (meetingId: string, count: number) => {
    const done = await mutate(() => clueless.suggestions.acceptAll(meetingId));
    if (!done) return;
    toast(count > done.length ? t('inbox.addedSkipped', { added: done.length, skipped: count - done.length }) : t('inbox.addedMany', { added: done.length }));
  };

  useInboxKeys({
    move: (delta) => {
      const index = suggestions.findIndex((s) => s.id === focusId);
      const next = suggestions[Math.min(suggestions.length - 1, Math.max(0, index + delta))];
      if (next) setFocusId(next.id);
    },
    accept: () => {
      if (markedRows.length) void acceptMany(markedRows);
      else if (current) void acceptOne(current);
    },
    dismiss: () => {
      if (markedRows.length) void dismiss(markedRows);
      else if (current) void dismiss([current]);
    },
    board: () => {
      if (!current) return;
      acceptAfterPick.current = null;
      openBoardPicker(current.id);
    },
    edit: () => current && setEditingId(current.id),
    mark: () => {
      if (!current) return;
      setMarked((prev) => {
        const next = new Set(prev);
        if (!next.delete(current.id)) next.add(current.id);
        return next;
      });
    },
  });

  return (
    <div className="flex h-full flex-col">
      <PageHeader title={t('inbox.title')}>
        {meetingFilter && (
          <Link href="/inbox" className="text-link underline hover:text-link-hover">
            {t('inbox.showAll')}
          </Link>
        )}
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {groups.map(({ meetingId, rows, meeting }) => {
          const title = meeting ? meetingTitle(meeting, t, i18n.language) : '';
          return (
            <section key={meetingId} aria-labelledby={`inbox-${meetingId}`} className="mb-6">
              <div className="mb-2 flex items-baseline justify-between gap-4 border-b border-line pb-2">
                <div className="flex min-w-0 flex-col">
                  <h2 id={`inbox-${meetingId}`} className="truncate text-[15px] font-[650]">
                    <Link href={`/meeting?id=${meetingId}`} className="text-fg hover:underline">
                      {title}
                    </Link>
                  </h2>
                  <span className="text-[12px] text-fg-muted">
                    {meeting && `${formatWhen(meeting.startedAt, i18n.language)} · ${durationLabel(meeting.startedAt, meeting.endedAt, t)} · `}
                    {t('meetings.pending', { count: rows.length })}
                  </span>
                </div>
                <Button size="sm" aria-label={t('inbox.acceptAllIn', { title })} onClick={() => void acceptAll(meetingId, rows.length)}>
                  {t('inbox.acceptAll')}
                </Button>
              </div>
              <ul role="list" aria-label={title} className="flex flex-col gap-0.5">
                {rows.map((s) => (
                  <SuggestionRow
                    key={s.id}
                    suggestion={s}
                    boards={boards}
                    people={people}
                    speakerOrdinal={(s.assigneeSpeakerId && ordinals.get(s.assigneeSpeakerId)) || null}
                    focused={s.id === focusId}
                    marked={marked.has(s.id)}
                    editing={s.id === editingId}
                    rowRef={(el) => {
                      if (el) rowEls.current.set(s.id, el);
                      else rowEls.current.delete(s.id);
                    }}
                    focusRow={() => {
                      acceptAfterPick.current = null;
                      rowEls.current.get(s.id)?.focus();
                    }}
                    onFocus={() => setFocusId(s.id)}
                    onToggleMark={() =>
                      setMarked((prev) => {
                        const next = new Set(prev);
                        if (!next.delete(s.id)) next.add(s.id);
                        return next;
                      })
                    }
                    onAssignee={(personId) => void mutate(() => clueless.suggestions.update(s.id, { assigneePersonId: personId }))}
                    onDue={(date) => void mutate(() => clueless.suggestions.update(s.id, { dueAt: date }))}
                    onBoard={(boardId) => void setBoard(s, boardId)}
                    onSave={(title, description) => save(s, title, description)}
                    onCancelEdit={() => setEditingId(null)}
                  />
                ))}
              </ul>
            </section>
          );
        })}
        {suggestions.length === 0 && <Empty>{t('inbox.empty')}</Empty>}
      </div>

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-6 py-2 text-[11px] text-fg-muted">
        {markedRows.length > 0 && (
          <span role="status" className="flex items-center gap-2 rounded-full bg-surface-3 px-2.5 py-0.5 text-fg">
            <span className="font-semibold">{t('inbox.marked', { count: markedRows.length })}</span>
            {LEGEND.filter(([, label]) => label === 'accept' || label === 'dismiss').map(([key, label]) => (
              <span key={label} className="flex items-center gap-1">
                <Kbd>{key}</Kbd> {t(`inbox.keys.${label}`)}
              </span>
            ))}
          </span>
        )}
        {LEGEND.map(([key, label]) => (
          <span key={label} className="flex items-center gap-1">
            <Kbd>{key}</Kbd> {t(`inbox.keys.${label}`)}
          </span>
        ))}
      </footer>
    </div>
  );
}
