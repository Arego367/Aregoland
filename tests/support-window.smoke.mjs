// 2729 — the support window, app side, without a server.
//
// What must hold:
//   * every server answer maps to its own refusal, success only for 2xx;
//   * the app's text limit is the server's (one number, two files);
//   * every text the window names exists in de.json (new texts are German
//     only, the other languages fill at build time);
//   * the help menu opens the window.
// Run: npx tsx tests/support-window.smoke.mjs
import { readFileSync } from 'node:fs';
import { SUPPORT_TEXT_MAX as APP_MAX, supportResultFromResponse } from '../src/app/lib/support-message.ts';
import { SUPPORT_TEXT_MAX as SERVER_MAX } from '../signaling-server/support-intake.js';

let ok = 0;
let fail = 0;
function check(name, fn) {
  try { fn(); ok++; console.log(`✓ ${name}`); }
  catch (e) { fail++; console.error(`✗ ${name} — ${e?.message || e}`); }
}
function eq(a, b, label) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
}

check('server answers map to results', () => {
  eq(supportResultFromResponse(200, undefined), { ok: true }, '200');
  eq(supportResultFromResponse(400, 'text_too_long'), { ok: false, reason: 'too-long' }, '400 too long');
  eq(supportResultFromResponse(413, undefined), { ok: false, reason: 'too-long' }, '413');
  eq(supportResultFromResponse(429, 'rate_limited'), { ok: false, reason: 'rate-limited' }, '429');
  eq(supportResultFromResponse(401, 'session_required'), { ok: false, reason: 'no-session' }, '401');
  for (const s of [400, 410, 500, 502, 503]) eq(supportResultFromResponse(s, 'x'), { ok: false, reason: 'unavailable' }, String(s));
});

check('the app limit is the server limit', () => eq(APP_MAX, SERVER_MAX, 'SUPPORT_TEXT_MAX'));

const window = readFileSync(new URL('../src/app/components/SupportWindowTab.tsx', import.meta.url), 'utf8');
const de = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
check('every text the window names stands in de.json', () => {
  const keys = [...new Set(window.match(/help\.supportWindow\w*/g) ?? [])];
  if (keys.length < 10) throw new Error(`only ${keys.length} keys found — the pattern no longer matches the file`);
  const missing = keys.filter(k => typeof de.help?.[k.slice('help.'.length)] !== 'string');
  eq(missing, [], 'missing in de.json');
});
check('the confirmation is one fixed sentence without a placeholder', () => {
  const s = de.help.supportWindowConfirmation;
  if (!s || /\{\{/.test(s)) throw new Error(`not a fixed sentence: ${JSON.stringify(s)}`);
});
check('the help menu opens the window', () => {
  const help = readFileSync(new URL('../src/app/components/HelpScreen.tsx', import.meta.url), 'utf8');
  if (!/import\("\.\/SupportWindowTab"\)/.test(help)) throw new Error('SupportWindowTab not loaded');
  if (!/setActive\("support"\)/.test(help)) throw new Error('no menu entry opens it');
});

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
