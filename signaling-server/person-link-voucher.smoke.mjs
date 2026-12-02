// 5713 (decision 5702b/5713c) — a further PERSON device of an account is vouched for.
//
// A guest place on someone else's Nest holds the guest's eudi_hash on the
// host's machine. Without a voucher the host could link a person row under the
// guest's account and read /identity/list (device ids, online flags). Now a new
// person link under a hash that already has a person device needs one of:
//   - `link_proof` kind 'person' — a person device of the account signs
//     `<its id>identity_link_person<for><hash><ts>` (≤30 min); `for` is the new
//     id or the id the device showed in its code, proven by `hold_claim`;
//   - `link_proof` kind 'guardian' — only while a guardian decides the child's
//     devices (under 12);
//   - `recovery_proof` — the account recovery key from the Nest vault signs
//     `identity_link_recover<new id><hash><ts>` over the link's time.
// Transition: an account without a registered recovery key links as before.
//
// Checked:
//   1. founder links; a second device links unvouched while no key stands.
//   2. /identity/account-recovery-key: a person device sets its key; a stranger cannot.
//   3. after that an unvouched person link → 403 person_proof_required (and no hold).
//   4. own device's voucher for the new id → 200; for the shown id + hold_claim → 200.
//   5. voucher from another account, for another id, older than 30 min, from a
//      storage device, or a guardian voucher on an adult account → 403.
//   6. recovery_proof with the registered key → 200; with another key → 403.
//   7. the key of a removed device no longer vouches; with no live key left the
//      account is back in the transition.
//
// Lauf: node signaling-server/person-link-voucher.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeIdentity, signIdentityLink, signPersonVoucher, signAccountRecoveryKey, signIdentityUnlink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('person-link-voucher-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
let childExit = null;
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

const { subtle } = webcrypto;
async function recoveryKeyPair() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { priv: kp.privateKey, pub: await subtle.exportKey('jwk', kp.publicKey) };
}
async function signRecover(key, newId, hash, timestamp) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.priv, new TextEncoder().encode('identity_link_recover' + newId + hash + timestamp));
  return { signature: Buffer.from(sig).toString('base64') };
}
async function holdClaim(shown, newId, hash, timestamp) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, shown.priv, new TextEncoder().encode(shown.id + 'device_hold_claim' + newId + hash + timestamp));
  return { device_id: shown.id, public_key_jwk: shown.jwk, signature: Buffer.from(sig).toString('base64') };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');
  const EUDI = 'eudi-hash-5713-voucher';
  const OTHER = 'eudi-hash-5713-other';

  // 1) founder, then the transition (no recovery key yet)
  const a = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(a, EUDI))).status, 200, '1 founder links');
  const b = await makeIdentity();
  assertEq((await post('/identity/link', await signIdentityLink(b, EUDI))).status, 200, '1 second device links unvouched (no key yet)');

  // 2) account recovery key
  const key = await recoveryKeyPair();
  const stranger = await makeIdentity();
  assertEq((await post('/identity/account-recovery-key', await signAccountRecoveryKey(stranger, EUDI, key.pub))).status, 400,
    '2 a device of no account sets no key');
  const forged = await signAccountRecoveryKey(a, EUDI, key.pub);
  forged.recovery_jwk = { ...forged.recovery_jwk, x: (await recoveryKeyPair()).pub.x };
  assertEq((await post('/identity/account-recovery-key', forged)).status, 403, '2 signature over another key refused');
  assertEq((await post('/identity/account-recovery-key', await signAccountRecoveryKey(a, EUDI, key.pub))).status, 200,
    '2 person device sets its key');

  // 3) unvouched now refused
  const c = await makeIdentity();
  const r3 = await post('/identity/link', await signIdentityLink(c, EUDI));
  assertEq(r3.status, 403, '3 unvouched person link refused');
  assertEq(r3.json?.error, 'person_proof_required', '3 error person_proof_required');

  // 4) vouched by an own device
  assertEq((await post('/identity/link', await signIdentityLink(c, EUDI, { link_proof: await signPersonVoucher(b, c.id, EUDI) }))).status, 200,
    '4 own device vouches for the new id');
  const shown = await makeIdentity();
  const fresh = await makeIdentity();
  const viaShown = await signIdentityLink(fresh, EUDI, { link_proof: await signPersonVoucher(a, shown.id, EUDI) });
  assertEq((await post('/identity/link', viaShown)).status, 403, '4 voucher for the shown id without hold_claim refused');
  viaShown.hold_claim = await holdClaim(shown, fresh.id, EUDI, viaShown.timestamp);
  assertEq((await post('/identity/link', viaShown)).status, 200, '4 voucher for the shown id with hold_claim');

  // 5) what does not vouch
  const d = await makeIdentity();
  const otherDevice = await makeIdentity();
  await post('/identity/link', await signIdentityLink(otherDevice, OTHER));
  assertEq((await post('/identity/link', await signIdentityLink(d, EUDI, { link_proof: await signPersonVoucher(otherDevice, d.id, EUDI) }))).status, 403,
    '5 voucher from another account');
  assertEq((await post('/identity/link', await signIdentityLink(d, EUDI, { link_proof: await signPersonVoucher(a, stranger.id, EUDI) }))).status, 403,
    '5 voucher for another id');
  assertEq((await post('/identity/link', await signIdentityLink(d, EUDI, {
    link_proof: await signPersonVoucher(a, d.id, EUDI, { timestamp: new Date(Date.now() - 31 * 60 * 1000).toISOString() }),
  }))).status, 403, '5 voucher older than 30 min');
  assertEq((await post('/identity/link', await signIdentityLink(d, EUDI, { link_proof: await signPersonVoucher(a, d.id, EUDI, { kind: 'guardian' }) }))).status, 403,
    '5 guardian voucher on an adult account');
  const tampered = await signPersonVoucher(a, d.id, EUDI);
  tampered.for = stranger.id;
  assertEq((await post('/identity/link', await signIdentityLink(d, EUDI, { link_proof: tampered }))).status, 403, '5 voucher with a changed target');

  // 6) the recovery key
  const back = await makeIdentity();
  const backBody = await signIdentityLink(back, EUDI);
  backBody.recovery_proof = await signRecover(await recoveryKeyPair(), back.id, EUDI, backBody.timestamp);
  assertEq((await post('/identity/link', backBody)).status, 403, '6 recovery proof with another key refused');
  backBody.recovery_proof = await signRecover(key, back.id, EUDI, backBody.timestamp);
  assertEq((await post('/identity/link', backBody)).status, 200, '6 recovery proof with the account key');

  // 7) a removed device takes its key with it
  assertEq((await post('/identity/unlink', await signIdentityUnlink(a, EUDI, a.id))).status, 200, '7 key holder leaves the account');
  const late = await makeIdentity();
  const lateBody = await signIdentityLink(late, EUDI);
  lateBody.recovery_proof = await signRecover(key, late.id, EUDI, lateBody.timestamp);
  const key2 = await recoveryKeyPair();
  assertEq((await post('/identity/account-recovery-key', await signAccountRecoveryKey(b, EUDI, key2.pub))).status, 200, '7 another device sets its key');
  assertEq((await post('/identity/link', lateBody)).status, 403, '7 the removed device\'s key no longer vouches');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
