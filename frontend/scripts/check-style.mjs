#!/usr/bin/env node
/**
 * Token-only styling check.
 *
 * Components must use the semantic tokens (bg-surface, text-fg, border-line,
 * bg-palette-blue, ...) — never raw Tailwind palette classes, hex/rgb/hsl literals or
 * `dark:` variants. Legacy Meetily files are listed in scripts/style-baseline.json
 * with their current violation counts; a count may only go down.
 *
 *   node scripts/check-style.mjs            check (CI / pnpm check:style)
 *   node scripts/check-style.mjs --update   rewrite the baseline after removing violations
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const baselinePath = join(root, 'scripts', 'style-baseline.json');
const update = process.argv.includes('--update');

const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const UTILITIES =
  'bg|text|border|border-[trblxy]|ring|ring-offset|outline|fill|stroke|from|via|to|divide|placeholder|caret|accent|decoration|shadow';
const RULES = [
  { name: 'raw palette class', re: new RegExp(`(?<![\\w-])(?:${UTILITIES})-(?:${PALETTE})-\\d{2,3}(?:\\/\\d+)?(?![\\w-])`, 'g') },
  { name: 'black/white class', re: new RegExp(`(?<![\\w-])(?:${UTILITIES})-(?:black|white)(?:\\/\\d+)?(?![\\w-])`, 'g') },
  { name: 'hex color', re: /#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?:[0-9a-fA-F]{2})?\b(?=[^\w-]|$)/g },
  { name: 'rgb/hsl color', re: /\b(?:rgba?|hsla?)\(/g },
  { name: 'dark: variant', re: /(?<![\w-])dark:/g },
];

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry === 'bindings' || entry === 'node_modules') continue;
      yield* walk(path);
    } else if (/\.(tsx|ts)$/.test(entry) && !/\.d\.ts$/.test(entry)) {
      yield path;
    }
  }
}

function violations(source) {
  const found = [];
  const lines = source.split('\n');
  lines.forEach((line, i) => {
    // Comments and URLs fragments like "#section" in strings are rare; skip comment lines.
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return;
    for (const rule of RULES) {
      for (const match of line.matchAll(rule.re)) {
        found.push({ line: i + 1, rule: rule.name, text: match[0] });
      }
    }
  });
  return found;
}

const counts = {};
const details = {};
for (const file of walk(join(root, 'src'))) {
  const found = violations(readFileSync(file, 'utf8'));
  if (found.length) {
    const rel = relative(root, file);
    counts[rel] = found.length;
    details[rel] = found;
  }
}

if (update) {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(baselinePath, JSON.stringify(sorted, null, 2) + '\n');
  console.log(`style baseline updated: ${Object.keys(sorted).length} legacy files`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
let failed = false;
for (const [file, count] of Object.entries(counts)) {
  const allowed = baseline[file] ?? 0;
  if (count > allowed) {
    failed = true;
    console.error(`\n${file}: ${count} raw-color violation(s) (baseline ${allowed})`);
    for (const v of details[file].slice(0, 20)) console.error(`  ${v.line}: ${v.rule}: ${v.text}`);
  }
}
const improved = Object.entries(baseline).filter(([file, allowed]) => (counts[file] ?? 0) < allowed);
if (improved.length) {
  console.log(`${improved.length} legacy file(s) improved — run with --update to lock in the lower counts.`);
}
if (failed) {
  console.error('\nUse semantic tokens (see tailwind.config.js and src/app/globals.css) instead of raw colors.');
  process.exit(1);
}
console.log('style check passed');
