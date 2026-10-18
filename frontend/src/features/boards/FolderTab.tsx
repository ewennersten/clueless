'use client';

/**
 * The folder tab shape from the design handoff: a 26 px left shoulder with a long,
 * soft slope, a flexible body and a mirrored right shoulder, all in one fill so the
 * curve never stretches sideways. Neighbours overlap by 18 px (`-ml-[18px]`).
 */
import type { ReactNode } from 'react';

const LEFT = 'M0 34C6 34 8.5 31.8 10 28L15.5 7.5C17 2.5 19.5 0 26 0V34Z';
const RIGHT = 'M26 34C20 34 17.5 31.8 16 28L10.5 7.5C9 2.5 6.5 0 0 0V34Z';

export const TAB_HEIGHT = { active: 34, inactive: 28 } as const;

/**
 * Renders the shape at `height` px. `fill` and `body` are class names: the fill for
 * the shoulders (an SVG fill such as `fill-board`) and the body (a background plus
 * text color such as `bg-board text-board-on`).
 */
export function TabShape({
  height,
  fill,
  body,
  children,
}: {
  height: number;
  fill: string;
  body: string;
  children: ReactNode;
}) {
  return (
    <>
      <svg viewBox="0 0 26 34" preserveAspectRatio="none" aria-hidden className={`block w-[26px] shrink-0 transition-[height] duration-[120ms] ease-snap ${fill}`} style={{ height }}>
        <path d={LEFT} />
      </svg>
      <span className={`flex min-w-0 items-center gap-[7px] px-[3px] transition-[height] duration-[120ms] ease-snap ${body}`} style={{ height }}>
        {children}
      </span>
      <svg viewBox="0 0 26 34" preserveAspectRatio="none" aria-hidden className={`block w-[26px] shrink-0 transition-[height] duration-[120ms] ease-snap ${fill}`} style={{ height }}>
        <path d={RIGHT} />
      </svg>
    </>
  );
}
