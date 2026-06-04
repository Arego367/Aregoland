// Smoke-Test für Aufgabe 199d — die FSK-Freischaltung ist gründer-pflichtig.
//
// Audit 6.22 (Modul FSK / Kinderschutz), Befund am Signaling-Server:
//   POST /fsk/heartbeat nahm jede bekannte space_id ungeprüft an — wer eine
//   space_id kannte, konnte eine FSK-Freischaltung beliebig am Leben halten und
//   so den Auto-Cleanup nach 30 Tagen Inaktivität aushebeln (bei einem Kinder-
//   schutz-System sicherheitsrelevant).
// Fix: /fsk/redeem bindet die gruender_id signiert (`fsk-redeem|<space_id>|
//   <gruender_id>|<ts>`), /fsk/heartbeat verlangt eine Gründer-Signatur
//   (`fsk-heartbeat|<space_id>|<gruender_id>|<ts>`, ±5 min, verifyIdentityOwner-
//   ship) und prüft sie gegen die beim Einlösen gespeicherte gruender_id.
//
// Lauf: `node signaling-server/fsk-heartbeat-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-fsk-heartbeat-smoke.db';
const TEST_PORT = '33757';
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { checksOk++; console.log(`✓ ${name}`); })
    .catch((err) => { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); });
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) {
  if (!cond) throw new Error(`${label}`);
}

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
}
async function deriveAregolandId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  return `AC-${toHex(hash.slice(0, 2))}-${toHex(hash.slice(2, 6))}`;
}
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const aregolandId = await deriveAregolandId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, aregolandId };
}

async function run() {
  // Aufgabe 366l: /fsk/generate ist jetzt CC-only (Bearer AREGOLAND_ADMIN_TOKEN).
  const ADMIN_TOKEN = 'smoke-admin-token-366l';
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '', AREGOLAND_ADMIN_TOKEN: ADMIN_TOKEN },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      process.stderr.write(`\nserver subprocess exited unexpectedly (code=${code})\n`);
      for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
    }
  });

  try {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      try { const r = await fetch(`${BASE}/api/health`); if (r.ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    const founder = await generateIdentity();
    const mallory = await generateIdentity();
    const spaceId = 'space-smoke-199d';
    const JSON_H = { 'Content-Type': 'application/json' };

    // Aufgabe 366l: /fsk/generate ist CC-only. Ohne Admin-Token → 401.
    await check('generate: ohne Admin-Token → 401', async () => {
      const res = await fetch(`${BASE}/fsk/generate`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, fsk_stufe: 12 }),
      });
      assertEq(res.status, 401, 'status');
    });

    // Aufgabe 366l: falscher Admin-Token → 403.
    await check('generate: falscher Admin-Token → 403', async () => {
      const res = await fetch(`${BASE}/fsk/generate`, {
        method: 'POST', headers: { ...JSON_H, Authorization: 'Bearer wrong-token' },
        body: JSON.stringify({ space_id: spaceId, fsk_stufe: 12 }),
      });
      assertEq(res.status, 403, 'status');
    });

    // Code als „CC" erzeugen — interner Generate-Endpoint mit Admin-Token.
    let code = null;
    await check('generate: Code wird erzeugt', async () => {
      const res = await fetch(`${BASE}/fsk/generate`, {
        method: 'POST', headers: { ...JSON_H, Authorization: `Bearer ${ADMIN_TOKEN}` },
        body: JSON.stringify({ space_id: spaceId, fsk_stufe: 12 }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertTrue(typeof data.code === 'string' && data.code.length > 0, 'code vergeben');
      code = data.code;
    });

    // ── POST /fsk/redeem ──────────────────────────────────────────────────────

    await check('redeem: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/fsk/redeem`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, code, gruender_id: founder.aregolandId }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('redeem: fremde Signatur → 401 invalid_signature', async () => {
      const ts = Date.now();
      const canonical = `fsk-redeem|${spaceId}|${founder.aregolandId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/redeem`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, code, gruender_id: founder.aregolandId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('redeem: gültiger Nachweis → 200, bindet Gründer', async () => {
      const ts = Date.now();
      const canonical = `fsk-redeem|${spaceId}|${founder.aregolandId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/redeem`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, code, gruender_id: founder.aregolandId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.ok, true, 'ok');
      assertEq(data.fsk_stufe, 12, 'fsk_stufe');
    });

    // ── POST /fsk/heartbeat ───────────────────────────────────────────────────

    await check('heartbeat: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, gruender_id: founder.aregolandId }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('heartbeat: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000;
      const canonical = `fsk-heartbeat|${spaceId}|${founder.aregolandId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, gruender_id: founder.aregolandId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'timestamp_skew', 'error');
    });

    await check('heartbeat: Fremder mit eigener gültiger Signatur → 403 (nicht der Gründer)', async () => {
      // Mallory kennt die space_id, signiert korrekt für SEINE ID — der Server
      // lehnt ab, weil die gespeicherte gruender_id dem Gründer gehört.
      const ts = Date.now();
      const canonical = `fsk-heartbeat|${spaceId}|${mallory.aregolandId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, gruender_id: mallory.aregolandId, signature, timestamp: ts, gruender_public_key_jwk: mallory.publicKeyJwk }),
      });
      assertEq(res.status, 403, 'status');
    });

    await check('heartbeat: gültiger Gründer-Nachweis → 200 ok', async () => {
      const ts = Date.now();
      const canonical = `fsk-heartbeat|${spaceId}|${founder.aregolandId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: spaceId, gruender_id: founder.aregolandId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).ok, true, 'ok');
    });

    await check('heartbeat: unbekannte space_id → 404 not_approved', async () => {
      const ts = Date.now();
      const unknownId = 'space-does-not-exist';
      const canonical = `fsk-heartbeat|${unknownId}|${founder.aregolandId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: unknownId, gruender_id: founder.aregolandId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 404, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'not_approved', 'error');
    });
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
