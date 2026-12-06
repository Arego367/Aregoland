#!/usr/bin/env node
// 5927k guard: the way the Nest's terminal names („(Wolke → Hinzufügen → Nest
// hinzufügen):“, NEST_APP_PATH in daemon/nest/account-pairing.js) must be the
// app's own words. Before 5927 the terminal said „Wolke → oben in der Kopfzeile
// auf „+““ — a place the app no longer had, and Aras could not find it.
// Red when one of the three words in the app changed and the terminal did not.
//
//   node scripts/check-nest-pair-text.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const de = JSON.parse(readFileSync(join(REPO, 'src/i18n/locales/de.json'), 'utf8'));
const src = readFileSync(join(REPO, 'daemon/nest/account-pairing.js'), 'utf8');
const m = /export const NEST_APP_PATH = '([^']*)';/.exec(src);
const fail = (why) => { console.error(`check-nest-pair-text: ${why}`); process.exit(1); };
if (!m) fail('NEST_APP_PATH not found in daemon/nest/account-pairing.js');
// The words the person follows: the tab (cloud.title), the row „Hinzufügen“
// (cloud.add.title, CloudAddPage) and its row „Nest hinzufügen“ (cloud.nest.addEntry).
const words = [de?.cloud?.title, de?.cloud?.add?.title, de?.cloud?.nest?.addEntry];
if (words.some((w) => typeof w !== 'string' || !w)) fail('cloud.title / cloud.add.title / cloud.nest.addEntry missing in de.json');
const want = `(${words.join(' → ')}):`;
if (m[1] !== want) fail(`the terminal says ${JSON.stringify(m[1])}, the app's way is ${JSON.stringify(want)} — change NEST_APP_PATH (and the README) to the app's words`);
console.log(`check-nest-pair-text: ok — ${want}`);
