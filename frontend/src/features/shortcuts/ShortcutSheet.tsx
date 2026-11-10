'use client';

/** "?" opens the list of keyboard shortcuts (only the ones that exist). */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isTypingTarget, useWindowKeydown } from '@/features/keyboard';
import { Kbd, Modal } from '@/features/ui';
import { quickAdd, shortcutLabel } from '@/lib/desktop';

export const OPEN_SHORTCUTS_EVENT = 'clueless:shortcuts';

type Row = [keys: string[], labelKey: string];

const GROUPS: { titleKey: string; rows: Row[] }[] = [
  {
    titleKey: 'shortcuts.everywhere',
    rows: [
      [['⌘', 'K'], 'shortcuts.palette'],
      [['N'], 'shortcuts.newTask'],
      [['QUICK_ADD'], 'shortcuts.quickAdd'],
      [['?'], 'shortcuts.sheet'],
    ],
  },
  {
    titleKey: 'shortcuts.boards',
    rows: [
      [['⌘', '1–9'], 'shortcuts.switchBoard'],
      [['⌘', '[', '⌘', ']'], 'shortcuts.prevNextBoard'],
      [['⌥', '←', '⌥', '→'], 'shortcuts.moveBoard'],
      [['V', 'K'], 'shortcuts.kanban'],
      [['V', 'L'], 'shortcuts.list'],
      [['⌘', ','], 'shortcuts.boardSettings'],
    ],
  },
  {
    titleKey: 'shortcuts.cards',
    rows: [
      [['↑', '↓', '←', '→'], 'shortcuts.moveFocus'],
      [['↵'], 'shortcuts.open'],
      [['⌘', '↵'], 'shortcuts.complete'],
      [['Space'], 'shortcuts.lift'],
      [['Esc'], 'shortcuts.cancelDrag'],
    ],
  },
  {
    titleKey: 'shortcuts.tasks',
    rows: [
      [['B'], 'shortcuts.addToBoard'],
      [['F2'], 'shortcuts.rename'],
      [['1–9'], 'shortcuts.pickOption'],
      [['Esc'], 'shortcuts.close'],
    ],
  },
  {
    titleKey: 'shortcuts.inbox',
    rows: [
      [['↑', '↓'], 'inbox.keys.move'],
      [['↵'], 'inbox.keys.accept'],
      [['B'], 'inbox.keys.board'],
      [['E'], 'inbox.keys.edit'],
      [['⌫'], 'inbox.keys.dismiss'],
      [['X'], 'inbox.keys.mark'],
    ],
  },
];

export function ShortcutSheet() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [quick, setQuick] = useState('');

  useEffect(() => {
    void quickAdd.getShortcut().then(setQuick);
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_SHORTCUTS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SHORTCUTS_EVENT, onOpen);
  }, []);

  useWindowKeydown((event) => {
    if (event.key !== '?' || event.metaKey || event.ctrlKey || isTypingTarget(event.target)) return;
    event.preventDefault();
    setOpen(true);
  });

  return (
    <Modal open={open} onOpenChange={setOpen} title={t('shortcuts.title')} closeLabel={t('common.close')} className="w-[720px]">
      <div className="grid grid-cols-2 gap-x-8 gap-y-5">
        {GROUPS.map((group) => (
          <section key={group.titleKey} className="flex flex-col gap-1.5">
            <h3 className="text-[13px] font-[650] text-fg-muted">{t(group.titleKey)}</h3>
            {group.rows.map(([keys, label]) => (
              <div key={label} className="flex items-center gap-3">
                <span className="flex-1 first-letter:uppercase">{t(label)}</span>
                <span className="flex gap-1">
                  {keys.map((key, i) => (
                    <Kbd key={i}>{key === 'QUICK_ADD' ? shortcutLabel(quick) : key}</Kbd>
                  ))}
                </span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  );
}
