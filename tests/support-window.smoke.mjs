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
import { mergeAnswers, readAnswers } from '../src/app/lib/support-tickets.ts';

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
  const T = 'a'.repeat(32);
  eq(supportResultFromResponse(200, undefined, T), { ok: true, ticket: T }, '200 with ticket');
  eq(supportResultFromResponse(200, undefined, 'nope'), { ok: true, ticket: null }, '200, malformed ticket dropped');
  eq(supportResultFromResponse(429, 'ticket_daily_limit'), { ok: false, reason: 'daily-limit' }, 'daily cap');
  eq(supportResultFromResponse(429, 'ticket_open_limit'), { ok: false, reason: 'open-limit' }, 'open cap');
  eq(supportResultFromResponse(403, 'no_al_id'), { ok: false, reason: 'no-session' }, 'no AL-ID yet');
  eq(supportResultFromResponse(400, 'text_too_long'), { ok: false, reason: 'too-long' }, '400 too long');
  eq(supportResultFromResponse(413, undefined), { ok: false, reason: 'too-long' }, '413');
  eq(supportResultFromResponse(429, 'rate_limited'), { ok: false, reason: 'rate-limited' }, '429');
  eq(supportResultFromResponse(401, 'session_required'), { ok: false, reason: 'no-session' }, '401');
  for (const s of [400, 410, 500, 502, 503]) eq(supportResultFromResponse(s, 'x'), { ok: false, reason: 'unavailable' }, String(s));
});

check('answers are read strictly: ticket form, text, https video only', () => {
  const got = readAnswers({ answers: [
    { ticket: 'b'.repeat(32), text: 'So geht das', video: 'https://v.example/1', answered_at: 5 },
    { ticket: 'c'.repeat(32), text: 'x', video: 'javascript:alert(1)', answered_at: 6 },
    { ticket: 'kurz', text: 'x' },
    { ticket: 'd'.repeat(32), text: '   ' },
  ] });
  eq(got.map(a => [a.ticket[0], a.video]), [['b', 'https://v.example/1'], ['c', null]], 'kept');
  eq(readAnswers(null), [], 'nothing');
});

check('merging: an answer fills its ticket once, an unknown ticket is asked elsewhere', () => {
  const list = [{ ticket: 'b'.repeat(32), text: 'Frage', sentAt: 1 }];
  const a = { ticket: 'b'.repeat(32), text: 'Antwort', video: null, answeredAt: 2 };
  const once = mergeAnswers(list, [a]);
  eq(once.neu, 1, 'new');
  eq(once.list[0].answer?.text, 'Antwort', 'filled');
  eq(mergeAnswers(once.list, [a]).neu, 0, 'the same answer again is not new');
  const other = mergeAnswers(list, [{ ...a, ticket: 'e'.repeat(32) }]);
  eq(other.list.length, 2, 'appended');
  eq(other.list[1].text, null, 'asked on another device');
  eq(list[0].answer, undefined, 'the input list is not changed');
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
check('the window takes no images or files (2729af)', () => {
  for (const zeichen of ['type="file"', "type='file'", 'accept=', 'capture', '<input', 'FileReader', 'getUserMedia']) {
    if (window.includes(zeichen)) throw new Error(`the window contains ${zeichen}`);
  }
  const send = readFileSync(new URL('../src/app/lib/support-message.ts', import.meta.url), 'utf8');
  const body = send.slice(send.indexOf('JSON.stringify({'), send.indexOf('}),', send.indexOf('JSON.stringify({')));
  for (const feld of ['text', 'version', 'platform', 'locale']) if (!body.includes(feld)) throw new Error(`${feld} missing in the request`);
  if (/image|screenshot|attachment|file|blob/i.test(body)) throw new Error(`the request carries more than text: ${body}`);
});

check('the answer\'s video goes only through the link block (0.1.43, 2729z)', () => {
  if (!/import ContentLink from "\.\/ContentLink"/.test(window)) throw new Error('ContentLink not used');
  if (/<a[\s>]/.test(window)) throw new Error('a bare <a> in the window');
  if (typeof de.help?.supportWindowVideo !== 'string') throw new Error('help.supportWindowVideo missing');
});

check('the help menu opens the window', () => {
  const help = readFileSync(new URL('../src/app/components/HelpScreen.tsx', import.meta.url), 'utf8');
  if (!/import\("\.\/SupportWindowTab"\)/.test(help)) throw new Error('SupportWindowTab not loaded');
  if (!/setActive\("support"\)/.test(help)) throw new Error('no menu entry opens it');
});

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
