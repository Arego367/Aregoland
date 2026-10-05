// Smoke-Test 2941g — die Kategorien von `POST /child-settings/update` sind
// dieselben wie die, die das Kind kennt.
//
// Der Server nimmt seit 2941g nur noch die Kategorien aus
// `GUARDIAN_SETTING_KATEGORIEN` (server.js) an. Das ist ein Spiegel von
// `GUARDIAN_SETTING_CATEGORIES` (src/app/lib/guardian-settings.ts). Läuft der
// eine ohne den anderen weiter, weist der Server eine neue Einstellung mit
// `400 unknown_category` ab — und der Verwalter sieht seinen Schalter nie beim
// Kind ankommen. Dieser Lauf liest beide Listen aus dem Quelltext und verlangt,
// dass sie gleich sind.
//
// Gegenprobe: eine Kategorie in nur einer der beiden Listen streichen → rot.
//
// Lauf: node signaling-server/guardian-setting-categories.smoke.mjs

import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const serverSrc = readFileSync(resolve(__dirname, 'server.js'), 'utf8');
const clientSrc = readFileSync(resolve(__dirname, '../src/app/lib/guardian-settings.ts'), 'utf8');

function strings(block) {
  // Kommentare raus, dann jede Zeichenkette in '…' oder "…".
  const clean = block.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...clean.matchAll(/['"]([a-z_]+)['"]/g)].map((m) => m[1]);
}

const serverBlock = serverSrc.match(/const GUARDIAN_SETTING_KATEGORIEN = new Set\(\[([\s\S]*?)\]\)/);
const clientBlock = clientSrc.match(/export const GUARDIAN_SETTING_CATEGORIES = \[([\s\S]*?)\]/);

let failed = false;
function check(ok, label) {
  if (ok) { console.log(`  ok: ${label}`); return; }
  failed = true;
  console.error(`  FAIL: ${label}`);
}

check(!!serverBlock, 'server.js trägt GUARDIAN_SETTING_KATEGORIEN');
check(!!clientBlock, 'guardian-settings.ts trägt GUARDIAN_SETTING_CATEGORIES');
if (serverBlock && clientBlock) {
  const server = new Set(strings(serverBlock[1]));
  const client = new Set(strings(clientBlock[1]));
  check(client.size > 0, `die App-Liste ist nicht leer (${client.size})`);
  const nurApp = [...client].filter((k) => !server.has(k));
  const nurServer = [...server].filter((k) => !client.has(k));
  check(nurApp.length === 0, `jede App-Kategorie nimmt der Server an${nurApp.length ? ` — fehlt: ${nurApp.join(', ')}` : ''}`);
  check(nurServer.length === 0, `der Server nimmt keine Kategorie an, die die App nicht kennt${nurServer.length ? ` — zu viel: ${nurServer.join(', ')}` : ''}`);
}

if (failed) {
  console.error('\n✗ guardian-setting-categories: die beiden Listen laufen auseinander');
  process.exit(1);
}
console.log('\nALL PASS');
