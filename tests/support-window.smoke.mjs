// 2729 — the support window, app side, without a server.
//
// What must hold:
//   * every server answer maps to its own refusal, success only for 2xx;
//   * the app's text limit is the server's (one number, two files);
//   * every text the window names exists in de.json (new texts are German
//     only, the other languages fill at build time);
//   * 2729bc: images and PDFs as the server takes them — the same limits, the
//     bytes only (no file name), never the camera;
//   * the help menu opens the window.
// Run: npx tsx tests/support-window.smoke.mjs
import { readFileSync } from 'node:fs';
import {
  SUPPORT_FILES_MAX, SUPPORT_FILES_SUM_MAX, SUPPORT_FILE_MAX, SUPPORT_TEXT_MAX as APP_MAX, checkSupportFiles, supportResultFromResponse,
} from '../src/app/lib/support-message.ts';
import { SUPPORT_TEXT_MAX as SERVER_MAX } from '../signaling-server/support-intake.js';
import { ANHANG_ANZAHL_MAX, ANHANG_DATEI_MAX, ANHANG_SUMME_MAX } from '../signaling-server/support-attachment.js';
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
  eq(supportResultFromResponse(200, undefined, T), { ok: true, ticket: T, filesMissing: 0 }, '200 with ticket');
  eq(supportResultFromResponse(200, undefined, 'nope'), { ok: true, ticket: null, filesMissing: 0 }, '200, malformed ticket dropped');
  eq(supportResultFromResponse(200, undefined, T, 2), { ok: true, ticket: T, filesMissing: 2 }, '200, two attachments missing');
  eq(supportResultFromResponse(400, 'attachment_type'), { ok: false, reason: 'file-type' }, 'type');
  eq(supportResultFromResponse(400, 'attachment_too_large'), { ok: false, reason: 'file-too-large' }, 'one too large');
  eq(supportResultFromResponse(413, 'attachments_too_large'), { ok: false, reason: 'files-too-large' }, 'too much together');
  eq(supportResultFromResponse(400, 'attachment_broken'), { ok: false, reason: 'file-broken' }, 'broken');
  eq(supportResultFromResponse(429, 'ticket_daily_limit'), { ok: false, reason: 'daily-limit' }, 'daily cap');
  eq(supportResultFromResponse(429, 'ticket_open_limit'), { ok: false, reason: 'open-limit' }, 'open cap');
  eq(supportResultFromResponse(403, 'no_al_id'), { ok: false, reason: 'no-session' }, 'no AL-ID yet');
  eq(supportResultFromResponse(400, 'text_too_long'), { ok: false, reason: 'too-long' }, '400 too long');
  eq(supportResultFromResponse(413, undefined), { ok: false, reason: 'too-long' }, '413');
  eq(supportResultFromResponse(429, 'rate_limited'), { ok: false, reason: 'rate-limited' }, '429');
  eq(supportResultFromResponse(401, 'session_required'), { ok: false, reason: 'no-session' }, '401');
  for (const s of [400, 410, 500, 502, 503]) eq(supportResultFromResponse(s, 'x'), { ok: false, reason: 'unavailable' }, String(s));
});

check('attachments: the app refuses what the server would refuse, by the same numbers (2729bc)', () => {
  eq([SUPPORT_FILE_MAX, SUPPORT_FILES_SUM_MAX, SUPPORT_FILES_MAX], [ANHANG_DATEI_MAX, ANHANG_SUMME_MAX, ANHANG_ANZAHL_MAX], 'limits');
  const MB = 1024 * 1024;
  eq(checkSupportFiles([{ type: 'image/jpeg', size: 3 * MB }, { type: 'application/pdf', size: 9 * MB }]), null, 'fine');
  eq(checkSupportFiles([{ type: 'image/gif', size: 1 }]), 'file-type', 'gif');
  eq(checkSupportFiles([{ type: 'image/svg+xml', size: 1 }]), 'file-type', 'svg');
  eq(checkSupportFiles([{ type: 'image/png', size: 10 * MB + 1 }]), 'file-too-large', 'one over 10 MB');
  eq(checkSupportFiles([{ type: 'image/png', size: 9 * MB }, { type: 'image/png', size: 9 * MB }, { type: 'image/png', size: 9 * MB }]), 'files-too-large', 'sum');
  eq(checkSupportFiles(Array.from({ length: 11 }, () => ({ type: 'image/png', size: 1 }))), 'files-too-large', 'eleven');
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
  const has = (k) => typeof de.help?.[k] === 'string' || (typeof de.help?.[`${k}_one`] === 'string' && typeof de.help?.[`${k}_other`] === 'string');
  const missing = keys.filter(k => !has(k.slice('help.'.length)));
  eq(missing, [], 'missing in de.json');
});
check('the confirmation is one fixed sentence without a placeholder', () => {
  const s = de.help.supportWindowConfirmation;
  if (!s || /\{\{/.test(s)) throw new Error(`not a fixed sentence: ${JSON.stringify(s)}`);
});
check('the window takes images and PDFs only, never the camera; the request carries no file name (2729bc)', () => {
  if (!window.includes('accept={SUPPORT_FILE_TYPES.join(",")}')) throw new Error('the picker does not take its types from SUPPORT_FILE_TYPES');
  for (const zeichen of ['capture', 'getUserMedia', 'FileReader']) {
    if (window.includes(zeichen)) throw new Error(`the window contains ${zeichen}`);
  }
  const send = readFileSync(new URL('../src/app/lib/support-message.ts', import.meta.url), 'utf8');
  const body = send.slice(send.indexOf('JSON.stringify({'), send.indexOf('}),', send.indexOf('JSON.stringify({')));
  for (const feld of ['text', 'version', 'platform', 'locale', 'attachments']) if (!body.includes(feld)) throw new Error(`${feld} missing in the request`);
  const map = send.match(/files\.map\(async \(f\) => \(\{([^}]*)\}\)\)/)?.[1];
  if (!map || map.trim() !== 'data: await base64Of(f)') throw new Error(`an attachment carries more than its bytes: ${map}`);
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
