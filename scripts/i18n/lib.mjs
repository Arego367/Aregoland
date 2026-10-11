// Shared helpers for the locale maintenance tools in this folder.
// Paths resolve from this file, so the tools work in any checkout or worktree.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..', '..');
export const DIR = path.join(ROOT, 'src/i18n/locales');

// Scratch space for TSV dumps and patches. Override with I18N_WORK.
export const WORK = process.env.I18N_WORK || '/tmp/i18n-work';
fs.mkdirSync(WORK, { recursive: true });

// Flatten but keep arrays as atomic leaf values (i18next uses them whole).
export function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? prefix + '.' + k : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

export function deFlatOrdered() {
  const de = JSON.parse(fs.readFileSync(DIR + '/de.json', 'utf8'));
  const flat = flatten(de);            // insertion order == de.json order
  return { de, flat, keys: Object.keys(flat) };
}

// A plural form a language needs and de has no slot for (`_zero`, `_two`,
// `_few`, `_many`; card 0.26): it belongs to a de key when de has the same base
// with `_one` or `_other`. Such a key is not dead and must survive a rewrite.
const EXTRA_PLURAL = /^(.*)_(zero|two|few|many)$/;
export function isExtraPluralOf(key, deKeySet) {
  const m = EXTRA_PLURAL.exec(key);
  return !!m && (deKeySet.has(m[1] + '_one') || deKeySet.has(m[1] + '_other'));
}

export function setPath(root, dotted, value) {
  const parts = dotted.split('.');
  let o = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (typeof o[p] !== 'object' || o[p] === null || Array.isArray(o[p])) o[p] = {};
    o = o[p];
  }
  o[parts[parts.length - 1]] = value;
}

// tokens like {{name}} that must be preserved verbatim
export function tokens(s) {
  if (typeof s !== 'string') return [];
  return (s.match(/\{\{[^}]+\}\}/g) || []).sort();
}
