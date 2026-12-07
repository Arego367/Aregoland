// Smoke 5356aw — the sealed recovery copy at our server, and the v:2 mark of a suspension.
//
// The server keeps, per account and opaque tag, one blob it cannot open: the
// account secret and the Nest addresses sealed on a device to the recovery
// PUBLIC key (form 2: always 16478 bytes, first byte 2; form 1 of older apps:
// 4190 bytes, first byte 1 — 5931d). It checks only the
// form and who writes; the content is never looked at.
//
// Checked:
//   1. an own device deposits a copy (signed) → 200, the row stands.
//   2. the same tag again replaces it (one row); a form-1 blob is still taken.
//   3. a wrong length, another version byte, padded base64, a bad tag → 400.
//   4. a broken signature, a signature over another blob → 403.
//   5. a device of another account cannot write under this account (its
//      own hash is used) — the row lands under ITS account, never ours.
//   6. a storage device (Nest) → 403 not_own_device.
//   7. more than 16 tags → 409; replacing a held tag still goes.
//   7b. `replaces` (5356bl): a new tag with the old one named takes its row's
//      place even at 16; naming the same tag or a malformed one → 400; another
//      account's tag is never touched.
//   8. a suspension flag with proof_v 2 is signed with `v2` at the end: the
//      check hands proof_v 2 back; the same flag without the mark, or one
//      signed without `v2` but sent as 2, fails; proof_v 3 → 400; an old flag
//      without proof_v stays 1.
//   3b. without the Argon2id record, or a foreign one → 400 (5356bf).
//  10. the fetch door (5356bf): a fresh device asks with the anchor → handed out
//      24 h later; before that it waits; the own devices list the request; a
//      second and third request wait 48 h and 96 h; an own device's „Nein"
//      (signed) cancels it, the requester and a storage device cannot; after
//      the release the requester gets the copies with their record, another
//      key gets nothing; no copy → found:false.
//   9. the account is deleted → its copies and requests go, the other account's stay.
//
// Run: node signaling-server/recovery-copy.smoke.mjs

import { spawn } from 'child_process';
import { webcrypto, createHash, randomBytes } from 'crypto';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { unlinkSync, existsSync } from 'fs';
import {
  makeIdentity, signEudiRegister, signIdentityLink, signStorageLink, signPersonVoucher,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('recovery-copy-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(b.toString()));
child.stderr.on('data', (b) => childOutput.push(b.toString()));
{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) { console.error(`server not listening on ${BASE}`); child.kill(); process.exit(1); }
}
const { openDb } = await import('./db.js');
const db = openDb(TEST_DB);

let failures = 0;
function check(ok, label) {
  if (ok) console.log(`  ok: ${label}`);
  else { failures++; console.log(`  FAIL: ${label}`); }
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function sign(key, data) {
  const buf = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
  return Buffer.from(buf).toString('base64');
}
const LEN = 16478;
const LEN_V1 = 4190;
function blobOf({ len = LEN, version = 2 } = {}) {
  const b = randomBytes(len);
  if (len) b[0] = version;
  return b;
}
// Mirror of the app's deposit: signature over `<id>recovery_copy<hash><tag><sha256 hex><ts>`.
const KDF = { alg: 'argon2id', v: 19, m: 65536, t: 3, p: 4, salt: 'dhe3G52caqYF-q1ZGzgdbQ' };
async function deposit(dev, hash, tag, bytes, { breakSig = false, signedBytes = null, blobText = null, kdf = KDF, replaces, resume } = {}) {
  const timestamp = new Date().toISOString();
  const digest = createHash('sha256').update(signedBytes ?? bytes).digest('hex');
  const signature = await sign(dev.priv, dev.id + 'recovery_copy' + hash + tag + digest + timestamp);
  return post('/identity/recovery-copy', {
    device_id: dev.id, tag, blob: blobText ?? Buffer.from(bytes).toString('base64url'), kdf, ...(replaces !== undefined ? { replaces } : {}), ...(resume !== undefined ? { resume } : {}),
    signature: breakSig ? 'AAAA' + signature.slice(4) : signature, timestamp, public_key_jwk: dev.jwk,
  });
}
async function drop(dev, hash, tag, { breakSig = false } = {}) {
  const timestamp = new Date().toISOString();
  const signature = await sign(dev.priv, dev.id + 'recovery_copy_drop' + hash + tag + timestamp);
  return post('/identity/recovery-copy/drop', { device_id: dev.id, tag, timestamp,
    signature: breakSig ? 'AAAA' + signature.slice(4) : signature, public_key_jwk: dev.jwk });
}
const offRows = (hash) => db.exec(`SELECT tag FROM account_recovery_copy_off WHERE eudi_hash = ?`, [hash])[0]?.values?.length ?? 0;
function rows(hash) {
  return (db.exec(`SELECT tag, blob FROM account_recovery_copy WHERE eudi_hash = ? ORDER BY tag`, [hash])[0]?.values ?? [])
    .map(([tag, blob]) => ({ tag, blob }));
}

try {
  const HASH = 'eudi-hash-5356aw-copy';
  const OTHER = 'eudi-hash-5356aw-other';
  const A = await makeIdentity();
  check((await post('/eudi/register', await signEudiRegister(A, HASH))).status === 200, 'setup: A registered');
  check((await post('/identity/link', await signIdentityLink(A, HASH, { device_name: 'Handy A' }))).status === 200, 'setup: A linked');
  const B = await makeIdentity();
  const bl = await post('/identity/link', await signIdentityLink(B, HASH, { device_name: 'PC B', link_proof: await signPersonVoucher(A, B.id, HASH) }));
  check(bl.status === 200, `setup: B linked (${bl.status} ${JSON.stringify(bl.json)})`);
  const X = await makeIdentity();
  check((await post('/eudi/register', await signEudiRegister(X, OTHER))).status === 200, 'setup: X registered (other account)');
  check((await post('/identity/link', await signIdentityLink(X, OTHER, { device_name: 'X' }))).status === 200, 'setup: X linked');

  const TAG = 'tagMainProfile_0001';
  console.log('--- 1) an own device deposits ---');
  const first = blobOf();
  const r1 = await deposit(A, HASH, TAG, first);
  check(r1.status === 200, `1 deposit 200 (${r1.status} ${JSON.stringify(r1.json)})`);
  check(rows(HASH).length === 1 && rows(HASH)[0].blob === first.toString('base64url'), '1 the blob stands as sent');

  console.log('--- 2) the same tag replaces ---');
  const formOne = blobOf({ len: LEN_V1, version: 1 });
  check((await deposit(A, HASH, TAG, formOne)).status === 200, '2 a form-1 blob of an older app → 200');
  check(rows(HASH).length === 1 && rows(HASH)[0].blob === formOne.toString('base64url'), '2 the form-1 blob stands');
  const second = blobOf();
  check((await deposit(B, HASH, TAG, second)).status === 200, '2 replace 200');
  check(rows(HASH).length === 1 && rows(HASH)[0].blob === second.toString('base64url'), '2 one row, the newer blob');

  console.log('--- 3) form refusals ---');
  check((await deposit(A, HASH, TAG, blobOf({ len: LEN - 1 }))).status === 400, '3 one byte short → 400');
  check((await deposit(A, HASH, TAG, blobOf({ len: LEN + 1 }))).status === 400, '3 one byte long → 400');
  check((await deposit(A, HASH, TAG, blobOf({ version: 1 }))).status === 400, '3 version byte 1 on a form-2 length → 400');
  check((await deposit(A, HASH, TAG, blobOf({ len: LEN_V1, version: 2 }))).status === 400, '3 version byte 2 on a form-1 length → 400');
  check((await deposit(A, HASH, TAG, blobOf({ version: 3 }))).status === 400, '3 version byte 3 → 400');
  const third = blobOf();
  check((await deposit(A, HASH, TAG, third, { blobText: third.toString('base64') })).status === 400, '3 standard base64 with padding → 400');
  check((await deposit(A, HASH, 'short', blobOf())).status === 400, '3 tag too short → 400');
  check((await deposit(A, HASH, 'bad tag with spaces!', blobOf())).status === 400, '3 tag with other signs → 400');
  check((await deposit(A, HASH, TAG, blobOf(), { kdf: null })).status === 400, '3b without the Argon2id record → 400');
  check((await deposit(A, HASH, TAG, blobOf(), { kdf: { ...KDF, alg: 'pbkdf2' } })).status === 400, '3b a foreign record → 400');
  check((await deposit(A, HASH, TAG, blobOf(), { kdf: { ...KDF, salt: 'short' } })).status === 400, '3b a short salt → 400');
  check(rows(HASH)[0].blob === second.toString('base64url'), '3 nothing replaced by a refused one');

  console.log('--- 4) signature ---');
  const r4a = await deposit(A, HASH, TAG, blobOf(), { breakSig: true });
  check(r4a.status === 403, `4 broken signature → 403 (${r4a.status})`);
  const r4b = await deposit(A, HASH, TAG, blobOf(), { signedBytes: blobOf() });
  check(r4b.status === 403, `4 signature over another blob → 403 (${r4b.status})`);
  check(rows(HASH)[0].blob === second.toString('base64url'), '4 nothing replaced');

  console.log('--- 5) another account writes under its own hash only ---');
  const rx = await deposit(X, HASH, TAG, blobOf());
  check(rx.status === 403, `5 signed over our hash by a device of another account → 403 (${rx.status})`);
  check(rows(HASH)[0].blob === second.toString('base64url'), '5 our copy untouched');
  const xBlob = blobOf();
  check((await deposit(X, OTHER, 'tagOtherAccount_0001', xBlob)).status === 200, '5 X deposits under its own account');
  check(rows(OTHER).length === 1, '5 the row lands under X\'s account');

  console.log('--- 6) a storage device ---');
  const N = await makeIdentity();
  const nl = await post('/identity/link', await signStorageLink(N, HASH, A, { device_name: 'Nest' }));
  check(nl.status === 200, `6 setup: Nest linked as storage (${nl.status})`);
  const rn = await deposit(N, HASH, 'tagNestTry_000001', blobOf());
  check(rn.status === 403 && rn.json?.error === 'not_own_device', `6 storage device → 403 not_own_device (${rn.status} ${JSON.stringify(rn.json)})`);
  check(!rows(HASH).some((r) => r.tag === 'tagNestTry_000001'), '6 no row from it');

  console.log('--- 7) at most 16 tags ---');
  for (let i = 1; i < 16; i++) {
    const s = await deposit(A, HASH, `tagProfile_${String(i).padStart(8, '0')}`, blobOf());
    if (s.status !== 200) { check(false, `7 tag ${i} → ${s.status}`); break; }
  }
  check(rows(HASH).length === 16, `7 16 tags held (${rows(HASH).length})`);
  const r7 = await deposit(A, HASH, 'tagProfile_99999999', blobOf());
  check(r7.status === 409 && r7.json?.error === 'too_many_copies', `7 the 17th → 409 too_many_copies (${r7.status})`);
  check((await deposit(A, HASH, TAG, blobOf())).status === 200, '7 replacing a held tag still goes');
  const OLD = 'tagProfile_00000001';
  const NEW = 'tagProfileNewKey_0001';
  const r7b = await deposit(A, HASH, NEW, blobOf(), { replaces: OLD });
  check(r7b.status === 200, `7b a new tag replacing a held one goes even at 16 (${r7b.status})`);
  check(rows(HASH).some((r) => r.tag === NEW) && !rows(HASH).some((r) => r.tag === OLD) && rows(HASH).length === 16, '7b the old row is gone, the new one stands');
  check((await deposit(A, HASH, NEW, blobOf(), { replaces: NEW })).status === 400, '7b naming the same tag → 400');
  check((await deposit(A, HASH, NEW, blobOf(), { replaces: 'bad tag!' })).status === 400, '7b a malformed one → 400');
  check((await deposit(A, HASH, NEW, blobOf(), { replaces: TAG.replace('0001', '0009') + '' })).status === 200, '7b naming a tag the account does not hold changes nothing else');
  const xTag = rows(OTHER)[0]?.tag;
  check((await deposit(A, HASH, NEW, blobOf(), { replaces: xTag })).status === 200 && rows(OTHER).length === 1, '7b another account\'s tag is never touched');

  console.log('--- 7c) „Rettung entfernen" (5356bu) ---');
  check((await drop(A, HASH, NEW, { breakSig: true })).status === 403, '7c a broken signature → 403');
  check((await drop(X, OTHER, NEW)).status === 200 && rows(HASH).some((r) => r.tag === NEW) && offRows(HASH) === 0, '7c another account\'s device touches nothing here (it marks only its own)');
  check((await drop(N, HASH, NEW)).status === 403, '7c a storage device cannot remove');
  check((await drop(A, HASH, NEW)).status === 200 && !rows(HASH).some((r) => r.tag === NEW) && offRows(HASH) === 1, '7c an own device removes the copy and marks the tag off');
  check((await deposit(B, HASH, NEW, blobOf())).status === 409 && !rows(HASH).some((r) => r.tag === NEW), '7c then no device deposits under it again (409 copy_off)');
  check((await deposit(B, HASH, 'tagProfileNewer_0001', blobOf(), { replaces: NEW })).status === 409, '7c nor under a tag that replaces it');
  check(rows(HASH).some((r) => r.tag === TAG), '7c the other profiles\' copies stay');
  check((await deposit(A, HASH, NEW, blobOf(), { resume: true })).status === 200 && rows(HASH).some((r) => r.tag === NEW) && offRows(HASH) === 0, '7c „Rettung hinterlegen" (resume) takes it again and lifts the mark');
  check((await drop(A, HASH, NEW)).status === 200, '7c removed once more (for §9)');

  console.log('--- 8) the v:2 mark of a suspension ---');
  const FP = 'c'.repeat(64);
  async function suspend(v, { signV = v, omit = false } = {}) {
    const issuedAt = new Date().toISOString();
    const data = B.id + 'device-suspend' + A.id + issuedAt + FP + (signV === 2 ? 'v2' : '');
    const body = { target_device_id: B.id, issuer_device_id: A.id, action: 'suspend', issued_at: issuedAt,
      proof_fingerprint: FP, signature: await sign(A.priv, data), public_key_jwk: A.jwk };
    if (!omit) body.proof_v = v;
    return post('/identity/suspend', body);
  }
  async function flagOfB() {
    const timestamp = new Date().toISOString();
    const r = await post('/identity/suspension-check', { device_id: B.id, timestamp,
      signature: await sign(B.priv, B.id + 'device-suspension-check' + timestamp), public_key_jwk: B.jwk });
    return r.json?.suspension ?? null;
  }
  const s1 = await suspend(1, { omit: true });
  check(s1.status === 200, `8 old flag without proof_v → 200 (${s1.status})`);
  check((await flagOfB())?.proof_v === 1, '8 it reads back as proof_v 1');
  await new Promise((r) => setTimeout(r, 5));
  const s2 = await suspend(2);
  check(s2.status === 200, `8 flag v2 signed with v2 → 200 (${s2.status})`);
  check((await flagOfB())?.proof_v === 2, '8 it reads back as proof_v 2');
  const s3 = await suspend(2, { signV: 1 });
  check(s3.status === 403, `8 sent as 2, signed without v2 → 403 (${s3.status})`);
  const s4 = await suspend(1, { signV: 2 });
  check(s4.status === 403, `8 signed with v2, sent as 1 → 403 (${s4.status})`);
  const s5 = await suspend(3);
  check(s5.status === 400 && s5.json?.error === 'bad_proof_v', `8 proof_v 3 → 400 bad_proof_v (${s5.status})`);

  console.log('--- 10) the fetch door ---');
  const H = 60 * 60 * 1000;
  async function ask(dev, hash) {
    const timestamp = new Date().toISOString();
    return post('/recovery-copy/request', { eudi_hash: hash, device_id: dev.id, public_key_jwk: dev.jwk, timestamp,
      signature: await sign(dev.priv, dev.id + 'recovery_copy_request' + hash + timestamp) });
  }
  async function fetchCopy(dev, rid) {
    const timestamp = new Date().toISOString();
    return post('/recovery-copy/fetch', { request_id: rid, device_id: dev.id, public_key_jwk: dev.jwk, timestamp,
      signature: await sign(dev.priv, dev.id + 'recovery_copy_fetch' + rid + timestamp) });
  }
  async function listOf(dev) {
    const timestamp = new Date().toISOString();
    return post('/recovery-copy/requests', { device_id: dev.id, public_key_jwk: dev.jwk, timestamp,
      signature: await sign(dev.priv, dev.id + 'recovery_copy_requests' + timestamp) });
  }
  async function cancel(dev, rid) {
    const timestamp = new Date().toISOString();
    return post('/recovery-copy/cancel', { device_id: dev.id, request_id: rid, public_key_jwk: dev.jwk, timestamp,
      signature: await sign(dev.priv, dev.id + 'recovery_copy_cancel' + rid + timestamp) });
  }
  const near = (iso, ms) => Math.abs(Date.parse(iso) - Date.now() - ms) < 60_000;
  const R = await makeIdentity();
  const q1 = await ask(R, HASH);
  check(q1.status === 200 && q1.json?.found === true && /^[0-9a-f]{32}$/.test(q1.json?.request_id ?? ''), `10 a fresh device asks → request (${q1.status})`);
  check(near(q1.json?.release_at, 24 * H), '10 handed out 24 h later');
  const w1 = await fetchCopy(R, q1.json.request_id);
  check(w1.json?.waiting === true && !('copies' in (w1.json ?? {})), '10 before that it waits, no copy');
  await ask(R, HASH); // the second request of the account within 30 days
  const q3 = (await listOf(A)).json?.requests ?? [];
  check(q3.length === 2 && near(q3[0].release_at, 48 * H), `10 the second request waits 48 h; the own device lists both (${q3.length})`);
  const q4 = await ask(R, HASH);
  check(near(q4.json?.release_at, 96 * H), '10 the third waits 96 h');
  check((await listOf(N)).status === 403, '10 a storage device does not list');
  check((await cancel(R, q1.json.request_id)).status === 403, '10 the requester cannot say „Nein" itself (not an own device)');
  check((await cancel(N, q1.json.request_id)).status === 403, '10 a storage device cannot say „Nein"');
  check((await cancel(X, q1.json.request_id)).status === 404 || (await cancel(X, q1.json.request_id)).status === 403, '10 another account\'s device cannot');
  const brokenCancel = await (async () => {
    const timestamp = new Date().toISOString();
    return post('/recovery-copy/cancel', { device_id: B.id, request_id: q4.json.request_id, public_key_jwk: B.jwk, timestamp,
      signature: await sign(B.priv, B.id + 'recovery_copy_cancel' + q1.json.request_id + timestamp) });
  })();
  check(brokenCancel.status === 403, '10 a „Nein" signed for another request does not count');
  check((await cancel(B, q4.json.request_id)).status === 200, '10 an own device says „Nein" (signed)');
  check((await fetchCopy(R, q4.json.request_id)).json?.cancelled === true, '10 then the copy never comes on it');
  const listed = (await listOf(B)).json?.requests ?? [];
  check(listed.find((r) => r.request_id === q4.json.request_id)?.cancelled_at, '10 the list shows the „Nein"');
  // The 24 h pass: release_at moved into the past in the database.
  db.run(`UPDATE account_recovery_copy_request SET release_at = ? WHERE request_id = ?`, [new Date(Date.now() - 1000).toISOString(), q1.json.request_id]);
  const got = await fetchCopy(R, q1.json.request_id);
  const latest = rows(HASH).find((r) => r.tag === TAG);
  check(Array.isArray(got.json?.copies) && got.json.copies.some((c) => c.tag === TAG && c.blob === latest.blob && c.kdf?.salt === KDF.salt),
    `10 after the wait the requester gets the copies with their record (${got.json?.copies?.length})`);
  const Y = await makeIdentity();
  check((await fetchCopy(Y, q1.json.request_id)).status === 403, '10 another key gets nothing');
  const none = await ask(R, 'eudi-hash-without-copy');
  check(none.status === 200 && none.json?.found === false, '10 no copy → found:false');

  console.log('--- 9) deleted with the account ---');
  const timestamp = new Date().toISOString();
  const del = await post('/account/delete', { device_id: A.id, timestamp,
    signature: await sign(A.priv, A.id + 'delete-account' + timestamp), public_key_jwk: A.jwk });
  check(del.status === 200, `9 account deleted (${del.status} ${JSON.stringify(del.json)})`);
  check(rows(HASH).length === 0, `9 its copies are gone (${rows(HASH).length})`);
  check(rows(OTHER).length === 1, '9 the other account\'s copy stays');
  check((db.exec(`SELECT COUNT(*) FROM account_recovery_copy_request WHERE eudi_hash = ?`, [HASH])[0]?.values?.[0]?.[0] ?? 0) === 0, '9 its requests are gone');
  check(offRows(HASH) === 0, '9 its „removed" marks are gone');
} catch (e) {
  failures++;
  console.log('  FAIL: thrown', e?.stack ?? e);
}

child.kill();
if (failures) console.log(childOutput.join('').split('\n').filter((l) => /error|Error/.test(l)).slice(-10).join('\n'));
console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
