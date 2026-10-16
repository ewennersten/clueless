/**
 * Board and option colors (`color_key`). The classes are safelisted in
 * tailwind.config.js because they are chosen at runtime.
 */
export const COLOR_KEYS = [
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'indigo',
  'purple',
  'pink',
  'red',
  'slate',
] as const;

export type ColorKey = (typeof COLOR_KEYS)[number];

function known(key: string | null | undefined): ColorKey {
  return (COLOR_KEYS as readonly string[]).includes(key ?? '') ? (key as ColorKey) : 'gray';
}

/** Solid fill with readable text, e.g. for a tag or a board badge. */
export function swatchClass(key: string | null | undefined): string {
  const k = known(key);
  return `bg-palette-${k} text-palette-${k}-fg`;
}

/** Just the fill, e.g. for a small color dot or band. */
export function fillClass(key: string | null | undefined): string {
  return `bg-palette-${known(key)}`;
}
