'use client';

import { useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import { colorKey } from '@/features/colors';

import { TAB_HEIGHT, TabShape } from './FolderTab';
import { useTabDrop } from './KanbanDnd';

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
  dropTargets = false,
}: {
  boards: Board[];
  activeId: string | null;
  openCounts: Record<string, number>;
  onSelect: (boardId: string) => void;
  onNewBoard: () => void;
  trailing?: React.ReactNode;
  /** Tabs accept dropped cards (inside <KanbanDnd>). */
  dropTargets?: boolean;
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
          const props = {
            board,
            index,
            active,
            count: boards.length,
            open: openCounts[board.id] ?? 0,
            focusable: active || (activeId === null && index === 0),
            onSelect: () => onSelect(board.id),
            onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => onKeyDown(event, index),
            buttonRef: (el: HTMLButtonElement | null) => {
              refs.current[index] = el;
            },
          };
          return dropTargets ? <DroppableTab key={board.id} {...props} /> : <Tab key={board.id} {...props} />;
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

interface TabProps {
  board: Board;
  index: number;
  active: boolean;
  count: number;
  open: number;
  focusable: boolean;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  buttonRef: (el: HTMLButtonElement | null) => void;
  /** A card is dragged over this tab: lift it, light its top edge, say what happens. */
  dropOver?: boolean;
  dropRef?: (el: HTMLElement | null) => void;
  /** Just received a card: bump. */
  bumped?: boolean;
}

function Tab({ board, index, active, count, open, focusable, onSelect, onKeyDown, buttonRef, dropOver, dropRef, bumped }: TabProps) {
  const { t } = useTranslation();
  const height = active ? TAB_HEIGHT.active : TAB_HEIGHT.inactive;
  return (
    <span
      ref={dropRef}
      className={`relative flex min-w-0 shrink items-end ${index === 0 ? '' : '-ml-[18px]'} ${bumped ? 'animate-[tab-bump_320ms_var(--ease-snap)]' : ''}`} style={{ zIndex: active ? count + 1 : count - index }}>
      <button
        ref={buttonRef}
        id={tabId(board.id)}
        type="button"
        role="tab"
        aria-selected={active}
        aria-controls={active ? BOARD_PANEL_ID : undefined}
        tabIndex={focusable ? 0 : -1}
        title={`${board.name}, ${t('boards.openTasks', { count: open })}`}
        data-color={colorKey(board.colorKey)}
        onClick={onSelect}
        onKeyDown={onKeyDown}
        className={`relative flex min-w-0 items-end ${
          active ? '' : 'transition-transform duration-[160ms] ease-snap hover:-translate-y-1 focus-visible:-translate-y-1'
        } ${dropOver ? '-translate-y-1' : ''}`}
        style={{ height }}
      >
        <TabShape
          height={height}
          fill="fill-board"
          body={`bg-board text-board-on ${active ? 'text-[14px] font-bold' : 'text-[13px] font-semibold'} ${
            dropOver ? 'shadow-[inset_0_2px_0_0_var(--text)]' : ''
          }`}
        >
          <span className="truncate font-display leading-4 [font-variation-settings:'wdth'_85,'opsz'_14]">{board.name}</span>
          <span className="text-[12px] font-bold tabular-nums">{open}</span>
        </TabShape>
      </button>
      {dropOver && (
        <span
          role="status"
          className="pointer-events-none absolute left-1/2 top-full z-[70] mt-1 -translate-x-1/2 whitespace-nowrap rounded-full bg-fg px-2.5 py-1 text-[12px] font-semibold text-ink"
        >
          {t('board.dropToAdd', { board: board.name })}
        </span>
      )}
    </span>
  );
}

function DroppableTab(props: TabProps) {
  const { setNodeRef, isOver, bumped } = useTabDrop(props.board.id, props.active);
  return <Tab {...props} dropRef={setNodeRef} dropOver={isOver} bumped={bumped} />;
}
