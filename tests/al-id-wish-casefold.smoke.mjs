// Guard for normalizeWishAlId's character test (task 2912ab, landed with
// 2912bw; review 3006a) in signaling-server/al-id-policy.js.
//
// A wished AL-ID may only hold A–Z and 0–9. Before 2912ab the input was
// upper-cased FIRST and tested afterwards — and toUpperCase() turns the
// dotless ı into I, the long ſ into S, the ligature ﬁ into FI, ß into SS. Those
// passed as A–Z although they are exactly the characters that are refused, and
// the length test ran on the folded string (ﬁ counts 1 typed, 2 folded). Now
// the character test runs on the typed input, the upper-casing after it.
//
// Checks:
//   1. Plain ASCII in any case is accepted and upper-cased; the AL- prefix is
//      stripped in any case, once.
//   2. ı, ſ, ﬁ, ß, ǅ and other non-ASCII letters are refused as 'invalid' —
//      also where upper-casing would map them onto A–Z.
//   3. Length bounds count the typed core: too short / too long; a ligature
//      cannot lift a short wish over the minimum.
//   4. Empty, whitespace, hyphen, a doubled AL- prefix → 'invalid'.
//
// Runs as:  node tests/al-id-wish-casefold.smoke.mjs

import { normalizeWishAlId, AL_ID_WISH_MIN_LEN, AL_ID_WISH_MAX_LEN } from '../signaling-server/al-id-policy.js';

let passed = 0;
let failed = 0;
function ok(cond, msg, extra = '') {
  if (cond) { passed++; console.log(`  ok   ${msg}`); }
  else { failed++; console.error(`  FAIL ${msg}${extra ? `\n       ${extra}` : ''}`); }
}
const show = (v) => JSON.stringify(v);

console.log('1. ASCII accepted and upper-cased');
for (const [raw, core] of [
  ['MEINID', 'MEINID'],
  ['meinid', 'MEINID'],
  ['MeinId42', 'MEINID42'],
  ['AL-meinid', 'MEINID'],
  ['al-MEINID', 'MEINID'],
  ['Al-meinid', 'MEINID'],
  ['  aL-meinid  ', 'MEINID'],
]) {
  const r = normalizeWishAlId(raw);
  ok(r.core === core && !r.error, `1 ${show(raw)} → ${core}`, show(r));
}

console.log('2. non-ASCII letters refused before upper-casing');
for (const raw of [
  'ıNFOx',        // dotless i → I
  'AL-ıNFOx',
  'ſONNE',        // long s → S
  'al-ſonne',
  'ﬁNDER',        // ﬁ ligature → FI
  'STRAßE',       // ß → SS
  'ǅEMAL',        // titlecase digraph
  'MÜNCHEN',
  'ﬀﬀﬀ',          // three ligatures, six letters once folded
]) {
  const r = normalizeWishAlId(raw);
  ok(r.error === 'invalid' && r.core === undefined, `2 ${show(raw)} → invalid`, show(r));
}

console.log('3. length bounds on the typed core');
{
  const short = 'A'.repeat(AL_ID_WISH_MIN_LEN - 1);
  ok(normalizeWishAlId(short).error === 'too_short', `3a ${AL_ID_WISH_MIN_LEN - 1} letters → too_short`);
  ok(normalizeWishAlId('AL-' + short.toLowerCase()).error === 'too_short', '3b same with the prefix, lower case');
  ok(normalizeWishAlId('A'.repeat(AL_ID_WISH_MIN_LEN)).core === 'A'.repeat(AL_ID_WISH_MIN_LEN), `3c ${AL_ID_WISH_MIN_LEN} letters accepted`);
  ok(normalizeWishAlId('a'.repeat(AL_ID_WISH_MAX_LEN)).core === 'A'.repeat(AL_ID_WISH_MAX_LEN), `3d ${AL_ID_WISH_MAX_LEN} letters accepted`);
  ok(normalizeWishAlId('a'.repeat(AL_ID_WISH_MAX_LEN + 1)).error === 'too_long', `3e ${AL_ID_WISH_MAX_LEN + 1} letters → too_long`);
  ok(normalizeWishAlId('ABﬁ').error === 'invalid', '3f a ligature cannot fold a short wish over the minimum', show(normalizeWishAlId('ABﬁ')));
}

console.log('4. refused forms');
for (const raw of ['', '   ', 'AL-', 'al-', 'MEIN-ID', 'AL-AL-MEINID', 'MEIN ID', null, undefined]) {
  const r = normalizeWishAlId(raw);
  ok(r.error === 'invalid', `4 ${show(raw)} → invalid`, show(r));
}

console.log(`\nal-id-wish-casefold: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
