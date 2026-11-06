'use client';

import type { Board } from '@/bindings/Board';
import type { Membership } from '@/bindings/Membership';
import { colorKey } from '@/features/colors';

/** The boards a task is on, as coloured chips (All tasks and the trash). */
export function BoardChips({ memberships, boardById }: { memberships: Pick<Membership, 'boardId'>[]; boardById: Map<string, Board> }) {
  return (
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
  );
}
