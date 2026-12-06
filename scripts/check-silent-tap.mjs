// A tap never ends in silence (task 6008).
//
// What it guards: `try { await … } finally { … }` with no `catch`. When the
// awaited call throws, the `finally` resets the busy flag and the rejection
// goes nowhere: the button comes back and nothing is shown. 6008 found this
// on the web first run — „Neues Konto anlegen" did nothing when the stored
// identity could not be read. Vision Regel 180: the error stands under the
// button until the reason is gone.
//
// How it reads: every `try {` in src/app/**/*.tsx whose block holds an
// `await` and is followed directly by `finally` (no `catch`) is refused.
//
// An exception stands at the `try`: a comment `silent-ok:` with a reason of at
// least 20 characters in the 4 lines above it — for background runs no person
// waits on, or wrappers whose caller catches.
//
// What it does not see: `.ts` files, `void action()` from a handler without a
// try at all, promise chains without `.catch`.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const SRC = join(ROOT, 'src/app');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

/** Index just past the brace that closes the one at `open` (strings/comments skipped roughly). */
function closeOf(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') { i = text.indexOf('\n', i); if (i < 0) return -1; continue; }
    if (c === '/' && text[i + 1] === '*') { i = text.indexOf('*/', i + 2) + 1; if (i <= 0) return -1; continue; }
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

const faults = [];
for (const file of walk(SRC)) {
  const text = readFileSync(file, 'utf8');
  const TRY = /\btry\s*\{/g;
  let m;
  while ((m = TRY.exec(text))) {
    const open = m.index + m[0].length - 1;
    const end = closeOf(text, open);
    if (end < 0) continue;
    if (!/^\s*finally\b/.test(text.slice(end, end + 40))) continue;
    if (!/\bawait\b/.test(text.slice(open, end))) continue;
    const line = text.slice(0, m.index).split('\n').length;
    const above = text.split('\n').slice(Math.max(0, line - 5), line).join('\n');
    const ok = /silent-ok:\s*(.{20,})/.exec(above);
    if (ok) continue;
    faults.push(`${relative(ROOT, file)}:${line}`);
  }
}

if (faults.length) {
  console.error('check-silent-tap: try { await … } finally without catch — a failure would end in silence (6008, Regel 180).');
  console.error('Catch it and show the error under the button, or mark a background run with `// silent-ok: <reason>` above the try:');
  for (const f of faults) console.error('  ' + f);
  process.exit(1);
}
console.log('check-silent-tap: ok');
