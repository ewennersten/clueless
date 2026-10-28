'use client';

import { isTypingTarget, useWindowKeydown } from '@/features/keyboard';

export interface InboxActions {
  move: (delta: 1 | -1) => void;
  accept: () => void;
  board: () => void;
  edit: () => void;
  dismiss: () => void;
  mark: () => void;
}

/**
 * The inbox keys: arrows move, Enter accepts, B picks a board, E edits, Backspace
 * dismisses, x marks. Ignored while typing, with a dialog or a picker open, and with
 * modifiers. Enter also needs the row (or nothing) to have focus, so it never fires
 * together with the click of a focused chip.
 */
export function useInboxKeys(actions: InboxActions) {
  useWindowKeydown((event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isTypingTarget(event.target) || document.querySelector('[role="dialog"], [data-radix-popper-content-wrapper]')) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const onRow = !target || target === document.body || target.hasAttribute('data-suggestion-id');
    const run = (action: () => void) => {
      event.preventDefault();
      action();
    };
    switch (event.key) {
      case 'ArrowDown':
        return run(() => actions.move(1));
      case 'ArrowUp':
        return run(() => actions.move(-1));
      case 'Enter':
        return onRow ? run(actions.accept) : undefined;
      case 'Backspace':
        return run(actions.dismiss);
      case 'b':
      case 'B':
        return run(actions.board);
      case 'e':
      case 'E':
        return run(actions.edit);
      case 'x':
      case 'X':
        return run(actions.mark);
    }
  });
}
