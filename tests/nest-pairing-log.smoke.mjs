// Smoke (6055): the Nest's pairing.log has a deletion time and holds no person
// identifier. Run: node tests/nest-pairing-log.smoke.mjs
//
// Card 10, 10.88. Checked here:
//   1. a pairing run writes its detail lines to <data>/pairing.log, and neither
//      the requesting device's name nor the AL-ID nor the account hash is in it
//      (those stand only in the terminal's last line);
//   2. the next run starts the file anew (the last run only);
//   3. the file goes once its last line is 7 days old, not before.

import assert from 'node:assert';
import { mkdtempSync, readFileSync, existsSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runNestPairing } from '../daemon/nest/account-pairing.js';
import {
  openPairingLog, prunePairingLog, PAIRING_LOG_KEEP_MS, PAIRING_LOG_NAME,
} from '../daemon/nest/pairing-log.js';

const dir = mkdtempSync(join(tmpdir(), 'nest-pairing-log-'));
const file = join(dir, PAIRING_LOG_NAME);
const identity = await testIdentity();
const cfg = { serverUrl: 'http://x', wsUrl: 'ws://x', deviceName: 'Nest (t)', pairingPollMs: 1000 };

async function run(anchors) {
  const said = [];
  const queue = [...anchors];
  await runNestPairing({
    cfg, identity, store: { saveAccount: () => {} },
    log: openPairingLog(dir), say: (l) => said.push(l),
    keepEveryMs: 60_000,
    register: async ({ log }) => { log('[nest-pairing] Code hinterlegt.'); return { code: 'K7M2QX', payload: 'p', sealed: 's' }; },
    collect: ({ log }) => ({
      next: async () => { log('[nest-pairing] Warte auf das Annehmen in der App …'); return queue.shift(); },
      close() {},
    }),
    link: async ({ eudiHash, log }) => {
      if (eudiHash === 'hash-bad') throw new Error('storage_proof_invalid');
      log('[nest-pairing] Nest als Speicher-Gerät verknüpft (dev-nest).');
    },
    ack: async ({ log }) => { log('[nest-pairing] Erfolgs-Bestätigung an die App gesendet.'); },
  });
  return said;
}

// 1. What goes in.
{
  const said = await run([
    { eudiHash: 'hash-bad', scannerName: 'Fremdes Handy', alId: 'AL-BAD1', from: 'd0' },
    { eudiHash: 'hash-acc', scannerName: 'Aras Pixel', alId: 'AL-7Q9Z', from: 'd1', ackNonce: 'n', material: { k: 1 } },
  ]);
  const text = readFileSync(file, 'utf8');
  assert.ok(text.includes('Code hinterlegt'), 'the run\'s lines are in the file');
  assert.ok(text.includes('Verknüpfen abgelehnt: storage_proof_invalid'), 'a failure text is in the file');
  for (const banned of ['Fremdes Handy', 'Aras Pixel', 'AL-BAD1', 'AL-7Q9Z', 'hash-acc', 'hash-bad']) {
    assert.ok(!text.includes(banned), `pairing.log holds „${banned}“:\n${text}`);
  }
  assert.ok(said.at(-1).includes('AL-7Q9Z'), 'the AL-ID stands on the terminal only');
  console.log('  ok  pairing.log: the run\'s lines, no device name, no AL-ID, no account hash');
}

// 2. The next run starts anew.
{
  await run([{ eudiHash: 'hash-acc', scannerName: 'Aras Pixel', alId: 'AL-7Q9Z', from: 'd1', ackNonce: 'n', material: { k: 1 } }]);
  const text = readFileSync(file, 'utf8');
  assert.ok(!text.includes('storage_proof_invalid'), 'the earlier run\'s lines are gone');
  assert.strictEqual(text.split('Code hinterlegt').length - 1, 1, 'one run in the file');
  console.log('  ok  each run starts the file anew');
}

// 3. Seven days.
{
  assert.strictEqual(PAIRING_LOG_KEEP_MS, 7 * 24 * 60 * 60 * 1000, 'the deadline card 10 names');
  const now = Date.now();
  const at = (ms) => utimesSync(file, new Date(ms), new Date(ms));
  at(now - PAIRING_LOG_KEEP_MS + 60_000);
  assert.strictEqual(prunePairingLog(dir, now), false);
  assert.ok(existsSync(file), 'kept before 7 days');
  at(now - PAIRING_LOG_KEEP_MS - 1000);
  assert.strictEqual(prunePairingLog(dir, now), true);
  assert.ok(!existsSync(file), 'gone after 7 days');
  assert.strictEqual(prunePairingLog(dir, now), false, 'no file, nothing to do');
  console.log('  ok  pairing.log goes 7 days after its last line');
}

rmSync(dir, { recursive: true, force: true });
console.log('nest-pairing-log: all green');

async function testIdentity() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { publicKeyJwk: { kty, crv, x, y }, privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}
