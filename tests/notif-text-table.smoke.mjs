// Check run (2958): the notification-text table holds together.
//
// The table in src/app/lib/notif-text-table.ts is keyed by the Android string
// resource names; the shell finds a pushed text by the name of the resource it
// would otherwise read. A resource renamed on one side only would silently
// leave that text German forever. So: every shell key names a real resource
// with the same German text, every i18n key exists in de.json, and the
// placeholders match.
//
// Runs as:  npx tsx tests/notif-text-table.smoke.mjs

import { readFileSync, readdirSync } from 'fs';
import {
  NOTIF_TEXT_TABLE,
  NOTIF_TEXT_DEFAULTS,
  fillNotifText,
  withGermanFallback,
} from '../src/app/lib/notif-text-table.ts';
// 4454bd: the merge is the core's; the page pushes its outcome.
const { mergeNotifTexts } = await import('../src/app/lib/notif-texts.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const RES = new URL('../desktop/tauri-plugin-aregolandnative/android/src/main/res/values/', import.meta.url);
const resources = new Map();
for (const f of readdirSync(RES).filter((n) => n.endsWith('.xml'))) {
  const xml = readFileSync(new URL(f, RES), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  for (const m of xml.matchAll(/<string name="([^"]+)"[^>]*>([\s\S]*?)<\/string>/g)) {
    resources.set(m[1], m[2].replace(/\\'/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  }
}
const de = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
const deText = (key) => key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), de);

console.log('\n— Every shell key is a resource with the same German —');
for (const [key, src] of Object.entries(NOTIF_TEXT_TABLE)) {
  if (key.startsWith('sw_')) continue;
  ok(resources.has(key), `${key} exists as a string resource`);
  ok(resources.get(key) === src.de, `${key}: German fallback equals the resource („${resources.get(key)}")`);
}

console.log('\n— Every i18n key exists, placeholders line up —');
for (const [key, src] of Object.entries(NOTIF_TEXT_TABLE)) {
  const text = deText(src.i18n);
  ok(typeof text === 'string', `${key} → ${src.i18n} exists in de.json`);
  if (typeof text !== 'string') continue;
  if (src.arg) {
    ok(text.includes(`{{${src.arg}}}`) && src.de.includes('%1$s'), `${key}: {{${src.arg}}} in de.json, %1$s in the fallback`);
    ok(text.replace(`{{${src.arg}}}`, '%1$s') === src.de, `${key}: de.json and fallback say the same`);
  } else {
    ok(!/\{\{/.test(text) && !src.de.includes('%1$s'), `${key}: no placeholder on either side`);
    ok(text === src.de, `${key}: de.json and fallback say the same („${text}")`);
  }
}

console.log('\n— What the receivers accept —');
{
  const m = mergeNotifTexts({ wakeup_text_message: 'New message', call_accept: '', unknown_key: 'x', wakeup_test_body: 'Just a test', missed_call_from: 'Missed call from %1$s', sw_quiet_body: 'y'.repeat(301) });
  ok(m.wakeup_text_message === 'New message', 'a pushed text wins');
  ok(m.call_accept === NOTIF_TEXT_DEFAULTS.call_accept, 'an empty text keeps the German');
  ok(!('unknown_key' in m), 'an unknown key is dropped');
  ok(m.wakeup_test_body === NOTIF_TEXT_DEFAULTS.wakeup_test_body, 'a text that lost its placeholder keeps the German');
  ok(m.missed_call_from === 'Missed call from %1$s', 'a text with its placeholder is taken');
  ok(m.sw_quiet_body === NOTIF_TEXT_DEFAULTS.sw_quiet_body, 'an overlong text keeps the German');
  ok(mergeNotifTexts(null).call_accept === 'Annehmen' && mergeNotifTexts('x').call_accept === 'Annehmen', 'nothing stored → German');
  ok(fillNotifText(m.missed_call_from, 'Ana') === 'Missed call from Ana', 'the placeholder is filled');
  // 4454bd: the worker takes the pushed (already merged) table as it is; German only where nothing readable stands
  const w = withGermanFallback({ call_accept: 'Accept', call_decline: 7, unknown_key: 'x' });
  ok(w.call_accept === 'Accept' && w.call_decline === NOTIF_TEXT_DEFAULTS.call_decline && !('unknown_key' in w), 'the worker takes the pushed table, German per missing key');
  ok(withGermanFallback(null).call_accept === 'Annehmen', 'the worker before the first push: German');
}

console.log('\n— The service worker builds from the table, not from fixed German —');
{
  const sw = readFileSync(new URL('../src/sw.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const [key, src] of Object.entries(NOTIF_TEXT_TABLE)) {
    if (key.startsWith('wakeup_') && key.includes('channel')) continue;
    if (key.startsWith('call_') || key.startsWith('missed_')) continue;
    ok(!sw.includes(`"${src.de}"`), `sw.ts carries no fixed „${src.de}"`);
  }
  ok(!sw.includes('"Eingehender Anruf"') && !sw.includes('"Eingehender Videoanruf"'), 'sw.ts carries no fixed call title');
}

console.log(failed === 0 ? '\n— Notification texts: table OK —' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
