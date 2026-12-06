// Smoke (5927k): a Nest links with ONE code. Run: node tests/nest-one-code.smoke.mjs
//
// Aras chose „Nur der eine Code“ (5927i, Q1411): after the install the terminal
// shows only the code and the way in the app; the phone that redeems it links
// the Nest at once — no Code A typed back. Checked here:
//   1. the terminal lines are exactly the designer's (no „Code A“, no „5 Minuten“);
//   2. the first anchor that opens links the Nest, nothing is asked at the terminal;
//   3. a link the server refuses does not end the pairing — the next anchor links;
//   4. the code is laid again while the Nest waits (no time limit), and stops after;
//   5. the last line names who it belongs to: „✓ Verbunden mit {Name} ({AL-ID}).“
//      — text from the anchor, control characters out;
//   6. „Neu mit deinem Konto verbinden? [J/n]“: Enter and j are yes, n is no,
//      no terminal is no; NEST_PAIR_AGAIN answers ahead.

import assert from 'node:assert';
import {
  runNestPairing, pairingCodeLines, linkedLine, keepCode, pairAgainAnswer, NEST_APP_PATH,
} from '../daemon/nest/account-pairing.js';

// 1. The lines.
{
  const lines = pairingCodeLines('K7M2QX', 'P3R4ST');
  const text = lines.join('\n');
  assert.ok(text.includes('Das Nest ist installiert.'));
  assert.ok(text.includes('Gib diesen Code in der Aregoland-App ein'));
  assert.ok(lines.includes(NEST_APP_PATH) && NEST_APP_PATH === '(Wolke → Hinzufügen → Nest hinzufügen):');
  assert.ok(text.includes('K 7 M 2 Q X – P 3 R 4 S T'), 'the 12 characters, 6 – 6');
  assert.ok(text.includes('Warte auf die App …'));
  assert.ok(!/Code A|Code S|Minuten|Kopfzeile|Schritt/.test(text), `no old words: ${text}`);
  console.log('  ok  terminal lines are the designer\'s, nothing else');
}

// 2.–5. The run.
const identity = await testIdentity();
const cfg = { serverUrl: 'http://x', wsUrl: 'ws://x', deviceName: 'Nest (t)', pairingPollMs: 1000 };
{
  const said = [];
  const linked = [];
  const posts = [];
  const saved = [];
  const queue = [
    { eudiHash: 'bad', scannerName: 'X', from: 'd0' },
    { eudiHash: 'acc', scannerName: 'Aras\u001b[2J', alId: 'AL-7Q', from: 'd1', ackNonce: 'n', material: { k: 1 } },
  ];
  let closed = false;
  const account = await runNestPairing({
    cfg, identity, store: { saveAccount: (a) => saved.push(a) },
    log: () => {}, say: (l) => said.push(l),
    keepEveryMs: 10,
    register: async () => ({ code: 'K7M2QX', payload: 'p', sealed: 's' }),
    collect: () => ({
      next: async () => { await new Promise((r) => setTimeout(r, 40)); return queue.shift(); },
      close() { closed = true; },
    }),
    link: async ({ eudiHash }) => { linked.push(eudiHash); if (eudiHash === 'bad') throw new Error('storage_proof_invalid'); },
    ack: async () => {},
  });
  assert.deepStrictEqual(linked, ['bad', 'acc'], 'refused link → waited for the next anchor');
  assert.strictEqual(account?.eudiHash, 'acc');
  assert.strictEqual(saved.length, 1);
  assert.ok(closed, 'listening ended');
  assert.ok(said.some((l) => l.includes('Der Code gilt weiter')), 'refusal said plainly');
  const last = said[said.length - 1];
  assert.strictEqual(last, '✓ Verbunden mit Aras?[2J (AL-7Q).', `last line: ${last}`);
  console.log('  ok  first fitting anchor links, a refused link waits on, last line names who');
}
{
  // 4. keepCode lays the code again until stopped.
  const posts = [];
  const kept = keepCode({
    serverUrl: 'http://x', code: 'K7M2QX', payload: 'p', sealed: 's', log: () => {}, everyMs: 10,
    post: async (url, path, body) => { posts.push(body.code); return { ok: true, status: 200, json: { kept: true } }; },
  });
  await new Promise((r) => setTimeout(r, 55));
  kept.stop();
  const n = posts.length;
  assert.ok(n >= 3, `laid again while waiting (${n})`);
  await new Promise((r) => setTimeout(r, 40));
  assert.strictEqual(posts.length, n, 'nothing laid after stop');
  console.log('  ok  the code is laid again while waiting, and not after');
}
{
  // 5. Without name and AL-ID.
  assert.strictEqual(linkedLine(null, null), '✓ Verbunden mit deinem Konto.');
  console.log('  ok  last line without name');
}

// 6. The question to a linked Nest.
{
  const ask = (answer) => async () => answer;
  assert.strictEqual(await pairAgainAnswer(null, ask('')), true, 'Enter is yes');
  assert.strictEqual(await pairAgainAnswer(null, ask('j')), true);
  assert.strictEqual(await pairAgainAnswer(null, ask('N')), false);
  assert.strictEqual(await pairAgainAnswer(null, ask('nein')), false);
  assert.strictEqual(await pairAgainAnswer(null, ask(null)), false, 'no terminal → stays');
  assert.strictEqual(await pairAgainAnswer('yes', ask('n')), true, 'answered ahead');
  assert.strictEqual(await pairAgainAnswer('no', ask('')), false);
  console.log('  ok  „Neu mit deinem Konto verbinden? [J/n]“ answers');
}

console.log('nest-one-code: all green');

async function testIdentity() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { publicKeyJwk: { kty, crv, x, y }, privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}
