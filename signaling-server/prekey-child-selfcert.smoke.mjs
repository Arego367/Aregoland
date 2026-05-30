// Sicherheits-/Funktions-Regression Audit 135 (B5) — Pre-Key-Bundles für Konten
// OHNE Verzeichnis-Eintrag (Kinder stehen nie im user_directory).
//
// Vorher: POST /prekeys, /prekeys/replenish und DELETE /prekeys/:id prüften die
// Signatur nur gegen den Verzeichnis-Schlüssel (verifyEcdsaSignature). Ein Kind
// hat keinen → 403, konnte also gar kein Bundle hochladen → Erstkontakte über
// libsignal unmöglich. Jetzt: selbst-zertifizierender Pfad (verifyIdentityOwnership
// + Anker, Aufgabe 283), genau wie /child-link, /whoami, /fsk/eudi-upgrade.
//
// Geprüft:
//   1. Kind lädt Bundle mit public_key_jwk hoch                 → 200.
//   2. Upload OHNE public_key_jwk und ohne Verzeichnis-Eintrag  → 403.
//   3. Fremder Public-Key (hasht nicht zur ID)                  → 403.
//   4. Self-cert-Replenish füllt den OTP-Pool                   → 200, Pool wächst.
//   5. Anker-Schutz: ein ANDERES Schlüsselpaar kann nicht in die verankerte ID
//      hineinschreiben (id-Hash würde sowieso abweichen → 403).
//   6. Self-cert-DELETE löscht das eigene Bundle                → 200, dann 404.
//
// Lauf: node signaling-server/prekey-child-selfcert.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { makeChildIdentity } from './test-child-identity.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-prekey-child-selfcert-smoke.db';
const TEST_PORT = '33891';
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
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function req(method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function sign(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

// Baut einen gültigen /prekeys-Upload-Body. identity_key (libsignal-Curve25519)
// ist hier ein Platzhalter-Base64 — die Signatur prüft der Server über die
// ECDSA-Identität, nicht über den Curve25519-Key.
async function makeUploadBody(identity, { withPubkey = true, otpCount = 5 } = {}) {
  const timestamp = new Date().toISOString();
  const identity_key = Buffer.from('dummy-curve25519-pub').toString('base64');
  const signature = await sign(identity.priv, identity.id + identity_key + timestamp);
  return {
    aregoland_id: identity.id,
    identity_key,
    registration_id: 1234,
    signed_pre_key_id: 1,
    signed_pre_key: Buffer.from('dummy-spk-pub').toString('base64'),
    signed_pre_key_signature: Buffer.from('dummy-spk-sig').toString('base64'),
    one_time_pre_keys: Array.from({ length: otpCount }, (_, i) => ({
      id: 100 + i, key: Buffer.from('otp' + i).toString('base64'),
    })),
    ...(withPubkey ? { public_key_jwk: identity.jwk } : {}),
    signature,
    timestamp,
  };
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const kid = await makeChildIdentity();   // Kind, NICHT im Verzeichnis

  // 1) Self-cert-Upload → 200 (vorher 403, weil kein Verzeichnis-Schlüssel).
  const r1 = await req('POST', '/prekeys', await makeUploadBody(kid, { otpCount: 5 }));
  assertEq(r1.status, 200, '1 Kind-Upload mit public_key_jwk');
  assertEq(r1.json?.one_time_pre_key_count, 5, '1 OTP-Anzahl gespeichert');

  // 2) Upload OHNE public_key_jwk und ohne Verzeichnis-Eintrag → 403.
  const kid2 = await makeChildIdentity();
  const r2 = await req('POST', '/prekeys', await makeUploadBody(kid2, { withPubkey: false }));
  assertEq(r2.status, 403, '2 Upload ohne Self-cert + ohne Verzeichnis abgewiesen');
  assertEq(r2.json?.error, 'invalid_signature', '2 Fehlertext');

  // 3) Fremder Public-Key (gehört nicht zur beanspruchten ID) → 403.
  const attacker = await makeChildIdentity();
  const ts3 = new Date().toISOString();
  const ik3 = Buffer.from('x').toString('base64');
  const forged = {
    aregoland_id: kid2.id,            // fremde ID beansprucht
    identity_key: ik3,
    registration_id: 1,
    signed_pre_key_id: 1,
    signed_pre_key: Buffer.from('s').toString('base64'),
    signed_pre_key_signature: Buffer.from('s').toString('base64'),
    one_time_pre_keys: [],
    public_key_jwk: attacker.jwk,      // hasht NICHT zu kid2.id
    signature: await sign(attacker.priv, kid2.id + ik3 + ts3),
    timestamp: ts3,
  };
  const r3 = await req('POST', '/prekeys', forged);
  assertEq(r3.status, 403, '3 fremder Public-Key abgewiesen');

  // 5) Anker-Schutz: derselbe Angreifer kann auch mit eigener (echter) ID nicht
  //    in kids verankerte ID schreiben — die ID-Ableitung passt nicht. Bestätigt,
  //    dass nur der echte Schlüssel-Inhaber schreibt.
  const ts5 = new Date().toISOString();
  const ik5 = Buffer.from('y').toString('base64');
  const r5 = await req('POST', '/prekeys', {
    aregoland_id: kid.id,             // verankerte Kind-ID
    identity_key: ik5,
    registration_id: 1,
    signed_pre_key_id: 1,
    signed_pre_key: Buffer.from('s').toString('base64'),
    signed_pre_key_signature: Buffer.from('s').toString('base64'),
    one_time_pre_keys: [],
    public_key_jwk: attacker.jwk,
    signature: await sign(attacker.priv, kid.id + ik5 + ts5),
    timestamp: ts5,
  });
  assertEq(r5.status, 403, '5 fremder Schlüssel gegen verankerte ID abgewiesen');

  // 4) Self-cert-Replenish füllt den OTP-Pool des Kindes auf.
  const tsR = new Date().toISOString();
  const newOtps = Array.from({ length: 10 }, (_, i) => ({ id: 200 + i, key: Buffer.from('n' + i).toString('base64') }));
  const replenish = {
    aregoland_id: kid.id,
    one_time_pre_keys: newOtps,
    public_key_jwk: kid.jwk,
    signature: await sign(kid.priv, kid.id + 'replenish' + tsR),
    timestamp: tsR,
  };
  const r4 = await req('POST', '/prekeys/replenish', replenish);
  assertEq(r4.status, 200, '4 Self-cert-Replenish');
  assertEq(r4.json?.one_time_pre_key_count, 15, '4 Pool 5+10 gewachsen');

  // 6) Self-cert-DELETE löscht das eigene Bundle → danach kein Bundle mehr.
  const tsD = new Date().toISOString();
  const del = {
    public_key_jwk: kid.jwk,
    signature: await sign(kid.priv, kid.id + 'delete' + tsD),
    timestamp: tsD,
  };
  const r6 = await req('DELETE', `/prekeys/${encodeURIComponent(kid.id)}`, del);
  assertEq(r6.status, 200, '6 Self-cert-DELETE');
  const status = await req('GET', `/prekeys/${encodeURIComponent(kid.id)}/status`);
  assertEq(status.status, 404, '6 Bundle nach DELETE weg');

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
