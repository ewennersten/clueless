'use client';

import { useEffect, useRef } from 'react';

/** True when the event comes from somewhere the user types (inputs, editors, dropdowns). */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  // The house Select: its trigger, or the open menu (letters there are type-ahead). Page lists
  // with role="listbox" (People, Library) stay outside, so shortcuts still work from them.
  // The date picker's field and calendar too: its days are buttons, arrows move between them.
  return target.closest('[role="combobox"], [data-radix-popper-content-wrapper] [role="listbox"], [data-date-picker]') !== null;
}

/**
 * A window keydown listener that stays subscribed once and always calls the latest
 * handler. The handler decides what to ignore (see `isTypingTarget`).
 */
export function useWindowKeydown(handler: (event: KeyboardEvent) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const listener = (event: KeyboardEvent) => ref.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
}

/** Ask the current view to start a new task (its quick add or first column). */
export const NEW_TASK_EVENT = 'clueless:new-task';

export function requestNewTask() {
  window.dispatchEvent(new CustomEvent(NEW_TASK_EVENT));
}

export function useNewTaskRequest(handler: () => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const listener = () => ref.current();
    window.addEventListener(NEW_TASK_EVENT, listener);
    return () => window.removeEventListener(NEW_TASK_EVENT, listener);
  }, []);
}
