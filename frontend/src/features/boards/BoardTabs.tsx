'use client';

import { useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import { colorKey } from '@/features/colors';

import { TAB_HEIGHT, TabShape } from './FolderTab';

export const BOARD_PANEL_ID = 'board-panel';

export const tabId = (boardId: string) => `board-tab-${boardId}`;

/**
 * The row of folder tabs, one per board, above the active board's folder. Earlier
 * tabs sit in front of later ones; the active tab is tallest and in front of all.
 * Arrow keys move between tabs (roving tabindex), Enter or Space opens one.
 */
export function BoardTabs({
  boards,
  activeId,
  openCounts,
  onSelect,
  onNewBoard,
  trailing,
}: {
  boards: Board[];
  activeId: string | null;
  openCounts: Record<string, number>;
  onSelect: (boardId: string) => void;
  onNewBoard: () => void;
  trailing?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const focusTab = (index: number) => {
    const count = boards.length;
    if (!count) return;
    refs.current[(index + count) % count]?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowRight') focusTab(index + 1);
    else if (event.key === 'ArrowLeft') focusTab(index - 1);
    else if (event.key === 'Home') focusTab(0);
    else if (event.key === 'End') focusTab(boards.length - 1);
    else return;
    event.preventDefault();
  };

  return (
    <div className="relative z-[1] flex h-[38px] shrink-0 items-end pl-5 pr-3">
      <div role="tablist" aria-label={t('boards.tabs')} className="flex min-w-0 items-end">
        {boards.map((board, index) => {
          const active = board.id === activeId;
          const height = active ? TAB_HEIGHT.active : TAB_HEIGHT.inactive;
          const open = openCounts[board.id] ?? 0;
          return (
            <button
              key={board.id}
              ref={(el) => {
                refs.current[index] = el;
              }}
              id={tabId(board.id)}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={active ? BOARD_PANEL_ID : undefined}
              tabIndex={active || (activeId === null && index === 0) ? 0 : -1}
              title={`${board.name}, ${t('boards.openTasks', { count: open })}`}
              data-color={colorKey(board.colorKey)}
              onClick={() => onSelect(board.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={`relative flex min-w-0 shrink items-end ${index === 0 ? '' : '-ml-[18px]'} ${
                active
                  ? ''
                  : 'transition-transform duration-[160ms] ease-snap hover:-translate-y-1 focus-visible:-translate-y-1'
              }`}
              style={{ zIndex: active ? boards.length + 1 : boards.length - index, height }}
            >
              <TabShape
                height={height}
                fill="fill-board"
                body={`bg-board text-board-on ${active ? 'text-[14px] font-bold' : 'text-[13px] font-semibold'}`}
              >
                <span className="truncate font-display leading-4 [font-variation-settings:'wdth'_85,'opsz'_14]">{board.name}</span>
                <span className="text-[12px] font-bold tabular-nums">{open}</span>
              </TabShape>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onNewBoard}
        className={`relative z-0 flex shrink-0 items-end transition-transform duration-[160ms] ease-snap hover:-translate-y-1 focus-visible:-translate-y-1 ${
          boards.length ? 'ml-0.5' : ''
        }`}
        style={{ height: TAB_HEIGHT.inactive }}
      >
        <TabShape height={TAB_HEIGHT.inactive} fill="fill-surface-2" body="bg-surface-2 text-fg-muted text-[12px] font-semibold gap-1">
          <Plus aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
          {t('boards.newBoard')}
        </TabShape>
      </button>
      <div className="flex-1" />
      {trailing}
    </div>
  );
}
