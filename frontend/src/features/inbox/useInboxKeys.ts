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
 * modifiers. The action keys also need the row (or nothing) to have focus, so they never
 * fire from a chip, the checkbox or "Accept all" (Enter would also click it), and they
 * ignore key repeat.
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
    // Only the arrows repeat: holding Backspace must not dismiss a whole meeting.
    const act = (action: () => void) => (onRow && !event.repeat ? run(action) : undefined);
    switch (event.key) {
      case 'ArrowDown':
        return run(() => actions.move(1));
      case 'ArrowUp':
        return run(() => actions.move(-1));
      case 'Enter':
        return act(actions.accept);
      case 'Backspace':
        return act(actions.dismiss);
      case 'b':
      case 'B':
        return act(actions.board);
      case 'e':
      case 'E':
        return act(actions.edit);
      case 'x':
      case 'X':
        return act(actions.mark);
    }
  });
}
