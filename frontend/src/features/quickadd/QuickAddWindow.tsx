'use client';

import { emit, listen } from '@tauri-apps/api/event';
import { useEffect, useState } from 'react';

import { notifyDataChanged } from '@/features/data';
import { QUICK_ADD_SHOWN_EVENT, QUICK_ADDED_EVENT, quickAdd, type QuickAdded } from '@/lib/desktop';

import { lastBoardId, QuickAdd } from './QuickAdd';

/**
 * The quick add window: adding closes it and tells the main window (which shows the
 * confirmation and refreshes); Esc closes it and keeps the draft for next time.
 */
export function QuickAddWindow() {
  const [shown, setShown] = useState(0);
  const [defaultBoard, setDefaultBoard] = useState<string | null>(null);

  useEffect(() => {
    setDefaultBoard(lastBoardId());
    const unlisten = listen(QUICK_ADD_SHOWN_EVENT, () => {
      setDefaultBoard(lastBoardId());
      // The window stays alive while hidden; boards and people may have changed since.
      notifyDataChanged();
      setShown((n) => n + 1);
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, []);

  return (
    <div className="flex h-screen items-start bg-canvas">
      <QuickAdd
        defaultBoardId={defaultBoard}
        draftKey="clueless.ui.quickAddDraft"
        focusSignal={shown}
        onAdded={(detail, board) => {
          const payload: QuickAdded = { taskId: detail.task.id, boardName: board?.name ?? null, colorKey: board?.colorKey ?? null };
          void emit(QUICK_ADDED_EVENT, payload);
          void quickAdd.hideSelf();
        }}
        onCancel={() => void quickAdd.hideSelf()}
      />
    </div>
  );
}
