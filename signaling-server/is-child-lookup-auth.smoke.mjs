// Smoke-Test für Aufgabe 298 — /is-child/lookup ist ausweis-pflichtig.
//
// Audit Modul 4.10: GET-bzw-POST /is-child/lookup gab den Kind-Status beliebiger
// Aregoland-IDs ganz ohne Anmeldung heraus. Jetzt verlangt der Endpoint einen
// x-aregoland-id-Header + ECDSA-Signatur über `is-child-lookup|<callerId>|<ts>`
// und begrenzt auf 30 Anfragen/Minute pro Aufrufer.
//
// Geprüft wird (CEO-Vorgabe, Verlauf Aufgabe 298):
//   1. unsigniert / ohne Header  → 401, KEIN Kind-Status.
//   2. falsche Signatur          → 401, KEIN Kind-Status.
//   3. gültiger Ausweis          → 200 + Status-Map (Privacy entsteht über die
//                                   selbst mitgeschickten IDs, kein Raum-Check).
//   4. über dem Limit (31. Call) → 429.
//
// Lauf: `node signaling-server/is-child-lookup-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from 'ws';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-is-child-lookup-smoke.db';
const TEST_PORT = '33751';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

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
// Spiegelt server.js deriveAregolandIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys, damit der selbst-zertifizierende WS-Auth-Pfad (Aufgabe 283/288)
// greift und der Schlüssel im user_directory landet (Voraussetzung für
// verifyEcdsaSignature beim Lookup).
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
// Aufgabe 288: WS-Auth schreibt den Verzeichnis-Schlüssel nur mit Eigentümer-
// Nachweis (Signatur über `<id>auth<ts>`). Ohne den landet die ID nicht im
// user_directory und der Lookup-Signaturcheck schlüge fehl.
async function registerUserPubkey(id) {
  const ws = new WebSocket(WS_URL);
  await new Promise((r) => ws.once('open', r));
  const ts = Date.now();
  const signature = await signCanonical(id.privateKey, `${id.aregolandId}auth${ts}`);
  ws.send(JSON.stringify({
    type: 'auth', aregolandId: id.aregolandId, publicKeyJwk: id.publicKeyJwk,
    signature, timestamp: ts,
  }));
  await new Promise((r) => setTimeout(r, 300));
  ws.close();
  await new Promise((r) => setTimeout(r, 100));
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB,
      PORT: TEST_PORT,
      NODE_ENV: 'test',
      S3_BUCKET: '',
    },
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
      try {
        const r = await fetch(`${BASE}/api/health`);
        if (r.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }

    const alice = await generateIdentity();
    const aliceId = alice.aregolandId;
    await registerUserPubkey(alice);
    const targets = ['ARGSMK298-T1', 'ARGSMK298-T2'];

    await check('Ohne Header/Signatur → 401, kein Kind-Status', async () => {
      const res = await fetch(`${BASE}/is-child/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aregolandIds: targets }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'aregoland_id_header_required', 'error');
      assertTrue(!Object.prototype.hasOwnProperty.call(data, targets[0]), 'kein Status in Antwort');
    });

    await check('Header aber keine Signatur → 401', async () => {
      const res = await fetch(`${BASE}/is-child/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ aregolandIds: targets }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('Falsche Signatur → 401, kein Kind-Status', async () => {
      const ts = Date.now();
      // Signatur über einen FALSCHEN Canonical-String → Verifikation scheitert.
      const sig = await signCanonical(alice.privateKey, `is-child-lookup|${aliceId}|${ts + 1}`);
      const res = await fetch(`${BASE}/is-child/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ aregolandIds: targets, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_signature', 'error');
      assertTrue(!Object.prototype.hasOwnProperty.call(data, targets[0]), 'kein Status in Antwort');
    });

    await check('Veralteter Zeitstempel → 401 (timestamp_skew)', async () => {
      const ts = Date.now() - 120_000; // 2 min alt, außerhalb ±60 s
      const sig = await signCanonical(alice.privateKey, `is-child-lookup|${aliceId}|${ts}`);
      const res = await fetch(`${BASE}/is-child/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ aregolandIds: targets, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'timestamp_skew', 'error');
    });

    await check('Gültiger Ausweis → 200 + Status-Map', async () => {
      const ts = Date.now();
      const sig = await signCanonical(alice.privateKey, `is-child-lookup|${aliceId}|${ts}`);
      const res = await fetch(`${BASE}/is-child/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ aregolandIds: targets, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      // Beide angefragten IDs sind unbekannt → false (kein Kind-Kriterium).
      assertEq(data[targets[0]], false, 'target1 status');
      assertEq(data[targets[1]], false, 'target2 status');
    });

    await check('Über dem Limit (31. Anfrage) → 429', async () => {
      // Wir haben oben schon 1 gültige Anfrage verbraucht → 29 weitere bleiben
      // bis zum Limit (30/min), die 31. insgesamt muss 429 liefern.
      let last;
      for (let i = 0; i < 30; i++) {
        const ts = Date.now();
        const sig = await signCanonical(alice.privateKey, `is-child-lookup|${aliceId}|${ts}`);
        last = await fetch(`${BASE}/is-child/lookup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
          body: JSON.stringify({ aregolandIds: targets, signature: sig, timestamp: ts }),
        });
      }
      assertEq(last.status, 429, 'letzter Call über Limit');
      const data = await last.json().catch(() => ({}));
      assertEq(data.error, 'rate_limit', 'error');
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
