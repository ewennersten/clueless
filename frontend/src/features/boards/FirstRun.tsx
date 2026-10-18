'use client';

import { useTranslation } from 'react-i18next';
import { Lock } from 'lucide-react';

import type { Board } from '@/bindings/Board';
import type { ColorKey } from '@/features/colors';
import { useMutate } from '@/features/data';
import { isTypingTarget, useWindowKeydown } from '@/features/keyboard';
import { Kbd } from '@/features/ui';
import { clueless } from '@/lib/api/clueless';

import { TabShape } from './FolderTab';

type Template = 'client' | 'personal' | 'blank';

const TEMPLATES: { key: Template; color: ColorKey }[] = [
  { key: 'client', color: 'cobalt' },
  { key: 'personal', color: 'orchid' },
  { key: 'blank', color: 'lime' },
];

const FAN: ColorKey[] = ['lemon', 'orchid', 'pine', 'tangerine', 'cobalt'];

/** No boards yet: a fan of folders and three ways to start. */
export function FirstRun({ onCreated, onNewBoard }: { onCreated: (board: Board) => void; onNewBoard: () => void }) {
  const { t } = useTranslation();
  const mutate = useMutate();

  const start = async (template: Template, color: ColorKey) => {
    if (template === 'blank') {
      onNewBoard();
      return;
    }
    const columns = t(`firstRun.${template}.columns`, { returnObjects: true }) as string[];
    const board = await mutate(() =>
      clueless.boards.create({
        name: t(`firstRun.${template}.name`),
        colorKey: color,
        columns: columns.map((name, index) => ({ name, marksComplete: index === columns.length - 1 })),
        placement: { kind: 'end' },
      }),
    );
    if (board) onCreated(board);
  };

  useWindowKeydown((event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
    const template = TEMPLATES[Number(event.key) - 1];
    if (!template) return;
    event.preventDefault();
    void start(template.key, template.color);
  });

  return (
    <div className="flex h-full flex-col items-center justify-center gap-7 overflow-y-auto p-6">
      <div aria-hidden className="relative h-[150px] w-[360px]">
        {FAN.map((color, i) => (
          <div
            key={color}
            data-color={color}
            className="absolute"
            style={{ left: i * 10, right: (4 - i) * 10, top: i * 14, zIndex: i }}
          >
            <div className="flex items-end" style={{ paddingLeft: 12 + i * 34 }}>
              <TabShape height={22} fill="fill-board" body="bg-board w-11">
                {null}
              </TabShape>
            </div>
            <div className="h-[70px] rounded-[0_14px_14px_14px] bg-board" />
          </div>
        ))}
      </div>

      <div className="flex max-w-[520px] flex-col items-center gap-2 text-center">
        <h1 className="font-display text-[40px] font-[750] leading-[44px] [font-variation-settings:'wdth'_85,'opsz'_48]">{t('firstRun.title')}</h1>
        <p className="text-[15px] leading-[22px] text-fg-muted">{t('firstRun.body')}</p>
      </div>

      <div className="grid grid-cols-[repeat(3,260px)] gap-4">
        {TEMPLATES.map(({ key, color }, index) => {
          const columns = t(`firstRun.${key}.columns`, { returnObjects: true }) as string[];
          return (
            <button
              key={key}
              type="button"
              data-color={color}
              onClick={() => start(key, color)}
              className="flex flex-col text-left transition-transform duration-[160ms] ease-snap hover:-translate-y-1 focus-visible:-translate-y-1"
            >
              <span className="flex items-end pl-3.5">
                <TabShape height={28} fill="fill-board" body="bg-board text-board-on">
                  <span className="font-display text-[14px] font-bold [font-variation-settings:'wdth'_85]">{t(`firstRun.${key}.name`)}</span>
                </TabShape>
              </span>
              <span className="flex rounded-[14px] bg-board p-1.5">
                <span className="flex min-h-[120px] flex-1 flex-col gap-2 rounded-[10px] bg-surface-1 p-3">
                  <span className="type-small font-normal text-fg-muted">{t(`firstRun.${key}.desc`)}</span>
                  <span className="flex flex-wrap gap-1">
                    {columns.map((column) => (
                      <span key={column} className="inline-flex h-5 items-center rounded-md bg-surface-3 px-[7px] text-[11px] font-semibold">
                        {column}
                      </span>
                    ))}
                  </span>
                  <span className="mt-auto flex items-center gap-1.5 font-[650]">
                    {key === 'blank' ? t('boards.newBoard') : t('firstRun.start')}
                    <Kbd>{index + 1}</Kbd>
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <span className="flex items-center gap-1.5 text-fg-muted">
        <Lock aria-hidden className="h-4 w-4" strokeWidth={1.75} />
        {t('firstRun.local')}
      </span>
    </div>
  );
}
