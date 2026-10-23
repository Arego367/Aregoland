// Smoke test: the „Lizenzen" page's logic (3640m, src/app/lib/licences.ts;
// card 2.3.11, building block 0.1.112).
//
//   * The search finds a row by name or licence, any case; an empty search
//     shows all; nothing else matches.
//   * A licence card's head names the right licence: the expression's one id;
//     for „MIT OR Apache-2.0" the file LICENSE-APACHE is Apache-2.0 and
//     LICENSE-MIT is MIT, a lone LICENSE by its first lines; a NOTICE keeps
//     its file name.
//   * A licence text reflows: hard line breaks joined, a blank line is a new
//     paragraph, no empty paragraphs.
//   * „Derselbe Text gilt für <n> weitere Bausteine": only rows with exactly
//     that text count, never the row itself; Aregoland's own Apache text
//     counts for a crate that carries the standard text.
//   * The shells read the list from their own bundle: `/licences.json` is a
//     local path (no rewrite to the server).
//
// Runs as:  npx tsx tests/licences-page.smoke.mjs
// Mutant:   tests/mutants/tests/licences-page.smoke.mjs.patch (a row counts
//           itself as sharing its text)

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const L = await import(path.join(repo, 'src/app/lib/licences.ts'));

let failed = 0;
const ok = (cond, what) => {
  console.log(`${cond ? '✓' : '✗'} ${what}`);
  if (!cond) failed++;
};

// ── search ──
ok(L.rowMatches('', 'vodozemac', 'Apache-2.0'), 'search: empty shows all');
ok(L.rowMatches('VODO', 'vodozemac', 'Apache-2.0'), 'search: name, any case');
ok(L.rowMatches('apache', 'vodozemac', 'Apache-2.0'), 'search: by licence');
ok(!L.rowMatches('react', 'vodozemac', 'Apache-2.0'), 'search: no match');
ok(L.rowMatches('  ofl ', 'OpenDyslexic', 'OFL-1.1'), 'search: spaces around the word do not count');

// ── licence per file ──
const f = (file) => ({ file, text: 'h' });
ok(L.licenceOfFile('BSD-3-Clause', f('LICENSE'), 'Copyright …') === 'BSD-3-Clause', 'head: one licence → its id');
ok(L.licenceOfFile('MIT OR Apache-2.0', f('LICENSE-APACHE'), 'Apache License\nVersion 2.0') === 'Apache-2.0', 'head: LICENSE-APACHE → Apache-2.0');
ok(L.licenceOfFile('MIT OR Apache-2.0', f('LICENSE-MIT'), 'Permission is hereby granted') === 'MIT', 'head: LICENSE-MIT → MIT');
ok(L.licenceOfFile('Apache-2.0 OR MIT', f('LICENSE'), 'MIT License\n\nCopyright (c) 2020') === 'MIT', 'head: a lone LICENSE by its first lines');
ok(L.licenceOfFile('Apache-2.0', f('NOTICE'), 'This product includes …') === 'NOTICE', 'head: a NOTICE keeps its file name');
ok(L.licenceOfFile('(MIT OR Apache-2.0) AND Unicode-3.0', f('LICENSE-UNICODE'), 'UNICODE LICENSE V3') === 'Unicode-3.0', 'head: a compound expression');

// ── reflow ──
const paras = L.reflowParagraphs('Apache License\n   Version 2.0\r\n\r\n\nTERMS AND\nCONDITIONS\n\n\n');
ok(paras.length === 2 && paras[0] === 'Apache License Version 2.0' && paras[1] === 'TERMS AND CONDITIONS', 'reflow: lines joined, blank line = paragraph, none empty');

// ── shared text count ──
const list = {
  v: 1, commit: 'c', own: { name: 'Aregoland', license: 'Apache-2.0', text: 'A' },
  core: [{ name: 'x', version: '1', license: 'Apache-2.0', repository: '', files: [{ file: 'LICENSE (standard text)', text: 'A' }] }],
  web: [
    { name: 'y', version: '1', license: 'MIT', repository: '', files: [{ file: 'LICENSE', text: 'M1' }] },
    { name: 'z', version: '1', license: 'MIT OR Apache-2.0', repository: '', files: [{ file: 'LICENSE-MIT', text: 'M2' }, { file: 'LICENSE-APACHE', text: 'A' }] },
  ],
  texts: { A: 'apache', M1: 'mit one', M2: 'mit two' },
};
ok(L.othersWithText(list, 'A', 'own') === 2, 'shared: Aregoland’s text, two others carry it');
ok(L.othersWithText(list, 'A', list.core[0]) === 2, 'shared: from a crate, Aregoland and one package count');
ok(L.othersWithText(list, 'M1', list.web[0]) === 0, 'shared: an MIT text with its own holder is not shared');

// ── the shells read their own bundle's list ──
const base = readFileSync(path.join(repo, 'src/app/lib/server-base.ts'), 'utf-8');
ok(/LOCAL_ASSET_PATHS = \[[^\]]*'\/licences\.json'/.test(base), 'server-base: /licences.json stays local in the shells');

console.log(failed ? `\n${failed} check(s) red` : '\nall checks passed');
process.exit(failed ? 1 : 0);
