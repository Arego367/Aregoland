#!/usr/bin/env node
/**
 * 3998: what may live in src/app/lib beside the core (card 0 App Module.md
 * 0.134.7). W1 (Native-Umbau.md 1.3) puts the whole app model into the core;
 * the web keeps adapters — declarations, reasons, events, callbacks — and the
 * platform: network, timers, IndexedDB/localStorage I/O, WebCrypto, WebRTC,
 * DOM, the shells, painting for the screens.
 *
 * Every .ts/.tsx under src/app/lib outside src/app/lib/core/ is one of two:
 *   - ON THE CORE: it imports the core (`…/core/…` or a `…-core` module);
 *   - ON THE LEDGER: a row in scripts/lib-core-ledger.tsv with its class and
 *     a reason. Classes: GLUE (platform, I/O), VIEW (screens only), TEST (test
 *     mode, diagnostics), ADAPTER (hands its decisions to a file on the core),
 *     and LOGIC / MIXED (app rules not yet in the core — the list the rest of
 *     N2 works off; it only shrinks).
 *
 * It refuses, exit 1 with the file named:
 *   N  a file neither on the core nor on the ledger — a new logic file goes
 *      into core/; a new platform file gets its row with class and reason;
 *   S  a row whose file is gone (the move is done: drop the row);
 *   C  a row whose file is on the core now (drop the row);
 *   R  a row with an unknown class, or a reason shorter than 12 characters;
 *   L  the LOGIC/MIXED rows are not exactly OPEN_LOGIC_MAX — the list may not
 *      grow, and a move that drops a row lowers the number in the same change
 *      (the run names it), so a later row cannot take the freed place.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIB = 'src/app/lib';
const LEDGER = 'scripts/lib-core-ledger.tsv';
export const CLASSES = new Set(['GLUE', 'VIEW', 'TEST', 'ADAPTER', 'LOGIC', 'MIXED']);
export const OPEN = new Set(['LOGIC', 'MIXED']);
/** The LOGIC/MIXED rows of the audit (3998, 07.11.2026). Only ever lowered, with the row it drops. */
export const OPEN_LOGIC_MAX = 142;
const REASON_MIN = 12;

const SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;

/** Does this source import the core — `…/core/…` or a module named `…-core`? */
export function importsCore(source) {
  for (const m of source.matchAll(SPEC)) {
    const spec = m[1];
    if (!spec.startsWith('.') && !spec.startsWith('@/')) continue;
    const bare = spec.replace(/\.(m?[jt]sx?)$/, '');
    if (/(^|\/)core(\/|$)/.test(bare) || /-core$/.test(bare)) return true;
  }
  return false;
}

export function parseLedger(text) {
  const rows = [];
  text.split('\n').forEach((line, i) => {
    if (!line.trim() || line.startsWith('#')) return;
    const [file, cls, lines, ...rest] = line.split('\t');
    rows.push({ file, cls, lines: Number(lines) || 0, reason: rest.join('\t').trim(), line: i + 1 });
  });
  return rows;
}

/**
 * The verdict over a tree: `files` = repo-relative paths under src/app/lib
 * (outside core/), `read(file)` = its source, `rows` = the parsed ledger.
 */
export function judge(files, read, rows, max = OPEN_LOGIC_MAX) {
  const found = [];
  const byFile = new Map();
  for (const r of rows) {
    if (byFile.has(r.file)) found.push({ form: 'R', file: r.file, why: `row twice (line ${r.line})` });
    byFile.set(r.file, r);
    if (!CLASSES.has(r.cls)) found.push({ form: 'R', file: r.file, why: `unknown class "${r.cls}" (line ${r.line})` });
    if (r.reason.length < REASON_MIN) found.push({ form: 'R', file: r.file, why: `reason shorter than ${REASON_MIN} characters (line ${r.line})` });
  }
  const present = new Set(files);
  for (const f of files) {
    const onCore = importsCore(read(f));
    const row = byFile.get(f);
    if (onCore && row) found.push({ form: 'C', file: f, why: 'imports the core now — drop its ledger row' });
    if (!onCore && !row) found.push({ form: 'N', file: f, why: 'not on the core and not on the ledger — app rules go into core/ (card 0.134.7); a platform-only file gets a ledger row with class and reason' });
  }
  for (const r of rows) if (!present.has(r.file)) found.push({ form: 'S', file: r.file, why: 'file is gone — drop its ledger row' });
  const open = rows.filter((r) => OPEN.has(r.cls)).length;
  if (open > max) found.push({ form: 'L', file: LEDGER, why: `${open} LOGIC/MIXED rows, at most ${max} — the list of rules still to move may not grow` });
  if (open < max) found.push({ form: 'L', file: 'scripts/check-lib-core.mjs', why: `${open} LOGIC/MIXED rows — set OPEN_LOGIC_MAX to ${open} in the same change` });
  return { found, open };
}

function listLib(root) {
  const out = [];
  const walk = (rel) => {
    for (const e of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) { if (r !== `${LIB}/core`) walk(r); }
      else if (/\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(r);
    }
  };
  walk(LIB);
  return out.sort();
}

export function run(root = ROOT) {
  const ledgerPath = path.join(root, LEDGER);
  const rows = existsSync(ledgerPath) ? parseLedger(readFileSync(ledgerPath, 'utf8')) : [];
  return judge(listLib(root), (f) => readFileSync(path.join(root, f), 'utf8'), rows);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { found, open } = run();
  if (found.length) {
    for (const f of found) console.error(`lib-core ${f.form}: ${f.file}: ${f.why}`);
    console.error(`lib-core: ${found.length} finding(s) — card 0 App Module.md 0.134.7`);
    process.exit(1);
  }
  console.log(`lib-core: green, ${open} LOGIC/MIXED rows still to move`);
}
