// Check run: the test texts between test devices (3461g) — the partner's
// device answers only what has exactly this form, so a person's message can
// never be taken for one, and every scenario's nonce comes back unchanged.
//
// Runs as:  npx tsx tests/testmode-peer.smoke.mjs

import { testText, readTestText, receiptText, newNonce } from '../src/app/lib/testmode/test-text.ts';

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const n = newNonce();
ok(/^[a-z0-9]{4,16}$/.test(n), `a nonce is short and plain (${n})`);
const t = readTestText(testText('chat.text', n));
ok(t && t.scenario === 'chat.text' && t.nonce === n, 'a test text reads back scenario and nonce');
ok(receiptText(n) === `[Testlauf-Quittung] ${n}`, 'the receipt names the nonce');
for (const other of [
  'Hallo, wie geht es?',
  '[Testlauf] chat.text',
  '[Testlauf] chat.text abc',
  `[Testlauf] Chat.text ${n}`,
  `[Testlauf] chat.text ${n} und noch was`,
  `bitte: [Testlauf] chat.text ${n}`,
  receiptText(n),
]) {
  ok(readTestText(other) === null, `not a test text: ${JSON.stringify(other)}`);
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
