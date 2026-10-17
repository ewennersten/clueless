/**
 * Board and option colors (`color_key`): the design's ten board colors, in picker
 * order. Keep in sync with `COLOR_KEYS` in crates/clueless-core/src/repo/mod.rs.
 *
 * Prefer scoping: put `data-color={key}` on an element and use `bg-board`,
 * `text-board-on` and `bg-board-mark` inside it. The per-key classes below are
 * safelisted in tailwind.config.js because they are chosen at runtime.
 */
export const COLOR_KEYS = [
  'plum',
  'tangerine',
  'pine',
  'signal',
  'grape',
  'cobalt',
  'orchid',
  'lemon',
  'indigo',
  'lime',
] as const;

export type ColorKey = (typeof COLOR_KEYS)[number];

export const DEFAULT_COLOR: ColorKey = 'cobalt';

export function colorKey(key: string | null | undefined): ColorKey {
  return (COLOR_KEYS as readonly string[]).includes(key ?? '') ? (key as ColorKey) : DEFAULT_COLOR;
}

/** Solid fill with its readable label color, e.g. for a chip or a board badge. */
export function swatchClass(key: string | null | undefined): string {
  const k = colorKey(key);
  return `bg-board-${k} text-board-${k}-on`;
}

/** Just the fill, e.g. for the board band. */
export function fillClass(key: string | null | undefined): string {
  return `bg-board-${colorKey(key)}`;
}

/** The lighter "mark" fill for small marks on dark surfaces (card index tabs, dots). */
export function markClass(key: string | null | undefined): string {
  return `bg-board-${colorKey(key)}-mark`;
}
