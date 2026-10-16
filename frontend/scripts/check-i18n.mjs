#!/usr/bin/env node
/**
 * Every translation key must exist in every locale (src/i18n/locales/*.json).
 * Run with `pnpm check:i18n` (also part of CI).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'i18n', 'locales');

function keys(obj, prefix = '') {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

const locales = Object.fromEntries(
  readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => [f.replace('.json', ''), new Set(keys(JSON.parse(readFileSync(join(dir, f), 'utf8'))))]),
);

let failed = false;
const all = new Set(Object.values(locales).flatMap((s) => [...s]));
for (const [locale, set] of Object.entries(locales)) {
  const missing = [...all].filter((k) => !set.has(k));
  if (missing.length) {
    failed = true;
    console.error(`${locale}.json is missing ${missing.length} key(s):\n  ${missing.join('\n  ')}`);
  }
}
if (failed) process.exit(1);
console.log(`i18n check passed (${Object.keys(locales).join(', ')}; ${all.size} keys)`);
