'use client';

/**
 * The selection of a task view. Only ids the view still shows count: a filter that hides
 * a selected row takes it out of `ids`, so no action reaches rows the user can't see.
 * A new `resetKey` (another board, view or filter set) starts empty; Escape clears it.
 */
import { useState } from 'react';

import { isTypingTarget, useWindowKeydown } from '@/features/keyboard';

export interface Selection {
  ids: string[];
  isSelected: (id: string) => boolean;
  toggle: (id: string) => void;
  setAll: (on: boolean) => void;
  clear: () => void;
  allSelected: boolean;
  someSelected: boolean;
}

export function useSelection(visibleIds: string[], resetKey: string): Selection {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [key, setKey] = useState(resetKey);
  if (key !== resetKey) {
    setKey(resetKey);
    setPicked(new Set());
  }

  const ids = visibleIds.filter((id) => picked.has(id));
  const clear = () => setPicked(new Set());

  useWindowKeydown((event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !ids.length) return;
    // A checkbox is an INPUT but not a place for typing; Esc must work right after ticking one.
    const target = event.target;
    const ticking = target instanceof HTMLInputElement && target.type === 'checkbox';
    if (!ticking && isTypingTarget(target)) return;
    if (document.querySelector('[data-radix-popper-content-wrapper], [role="dialog"]')) return;
    // Esc clears the selection first; an open drawer keeps its own Esc for the next press.
    event.preventDefault();
    clear();
  });

  return {
    ids,
    // Called for rendered rows only, so no visibility check (that would be O(n) per row).
    isSelected: (id) => picked.has(id),
    toggle: (id) =>
      setPicked((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    setAll: (on) => setPicked(on ? new Set(visibleIds) : new Set()),
    clear,
    allSelected: visibleIds.length > 0 && ids.length === visibleIds.length,
    someSelected: ids.length > 0,
  };
}
