// An edit sheet never saves with a create word (task 5958).
//
// What it guards: a sheet that serves both "create" and "edit" picks its
// heading with a ternary, `editingX ? t('…edit…') : t('…create…')`. Its save
// button must follow the same switch. 5958 found the chat sheet heading
// „Chat bearbeiten" over a button that always said „Chat erstellen"
// (spaces.createChat) — the heading had the ternary, the button had not.
//
// How it reads: for every heading ternary whose THEN key names "edit" (any
// case), it takes the ELSE key (the create text) and looks at the first
// `<Button …>…</Button>` within the next 200 lines whose label uses that ELSE
// key. If that label carries the key with no `?` (no switch) → refused.
//
// An exception stands at the button: a comment `edit-sheet-label-ok:` with a
// reason of at least 20 characters in the 4 lines above `<Button`.
//
// What it does not see: buttons outside the 200 lines, labels built from a
// variable, sheets whose heading has no ternary.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const SRC = join(ROOT, 'src/app');
const WINDOW = 200;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

const HEADING = /\?\s*t\('([^']*[eE]dit[^']*)'\)\s*:\s*t\('([^']+)'\)/g;
const faults = [];

for (const file of walk(SRC)) {
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    HEADING.lastIndex = 0;
    let m;
    while ((m = HEADING.exec(lines[i]))) {
      const createKey = m[2];
      const needle = `t('${createKey}')`;
      // Scan following lines for <Button … </Button> blocks using the create key.
      for (let j = i + 1; j < Math.min(lines.length, i + WINDOW); j++) {
        if (!/<Button\b/.test(lines[j])) continue;
        let k = j;
        let block = '';
        while (k < lines.length && k < j + 40) {
          block += lines[k] + '\n';
          if (/<\/Button>/.test(lines[k])) break;
          k++;
        }
        // Label = the part after the opening tag's closing `>`.
        const open = block.search(/<Button\b/);
        const labelStart = block.indexOf('>', open);
        const label = block.slice(labelStart + 1);
        if (!label.includes(needle)) { j = k; continue; }
        const switched = /\?/.test(label);
        const before = lines.slice(Math.max(0, j - 4), j).join('\n');
        const excused = /edit-sheet-label-ok:\s*.{20,}/.test(before);
        if (!switched && !excused) {
          faults.push(
            `${file.slice(ROOT.length)}:${j + 1}  heading at line ${i + 1} switches to '${m[1]}', ` +
              `but the button always says '${createKey}'`,
          );
        }
        break;
      }
    }
  }
}

if (faults.length) {
  console.error('check-edit-sheet-label: an edit sheet saves with a create word (5958):');
  for (const f of faults) console.error('  ' + f);
  console.error("Fix: switch the button like the heading, e.g. `editingX ? t('common.save') : t('…create…')`.");
  process.exit(1);
}
console.log('check-edit-sheet-label: ok');
