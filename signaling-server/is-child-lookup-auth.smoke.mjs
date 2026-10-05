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
//   3. gültiger Ausweis          → 200 + Status-Map, 2945: NUR für IDs, die mit
//                                   dem Aufrufer ein Haus teilen (Gründer-Anker +
//                                   `__call__`-Liste). Eine fremde ID fehlt in der
//                                   Antwort (kein `false`, kein Orakel).
//   4. über dem Limit (31. Call) → 429.
//
// Lauf: `node signaling-server/is-child-lookup-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung, verankereHaus, publiziereAnwesenheitsListe } from './test-space-anchor.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('is-child-lookup-smoke.db');
const TEST_PORT = await smokePort();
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
// Spiegelt server.js deriveDeviceIdFromJwk — die ID ist der Fingerabdruck des
// Public-Keys, damit der selbst-zertifizierende WS-Auth-Pfad (Aufgabe 283/288)
// greift und der Schlüssel im user_directory landet (Voraussetzung für
// verifyEcdsaSignature beim Lookup).
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
  // 374: Server zertifiziert nur noch die volle 96-Bit-ID (12 Byte, 24 Hex).
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < 12; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}
async function generateIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}
async function run() {
  // 2945: Alice gründet unten ein Haus — dafür braucht ihr Konto die Stufe 16
  // schon beim Server-Start (Hand-Freischaltung wird einmal gelesen).
  const alice = await generateIdentity();
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB,
      PORT: TEST_PORT,
      NODE_ENV: 'test',
      S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [alice.deviceId]: 18 }),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  const sockets = [];
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
      // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
      // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
      // wird weder die Gesamtfrist noch childExit je wieder geprueft.
      try {
        const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const aliceId = alice.deviceId;
    // 374: /is-child/lookup prüft die Aufrufer-Signatur gegen den LIVE im WS-Login
    // bewiesenen Schlüssel (onlineIdentityKeys) — kein mitgelieferter pubkey, kein
    // Verzeichnis-Schlüssel mehr. Alice muss online sein UND die Verbindung bis
    // Testende offen halten (früher reichte ein kurzer WS-Login, der den Schlüssel
    // im user_directory ablegte). Erwachsene Aufruferin → fsk 18.
    sockets.push(await online(TEST_PORT, { id: alice.deviceId, jwk: alice.publicKeyJwk, priv: alice.privateKey }, { fsk: 18 }));
    const targets = ['ARGSMK298-T1', 'ARGSMK298-T2'];
    // 2945: Alice gründet ein Haus, T1 steht in dessen Liste, T2 nirgends.
    const aliceKeys = { privateKey: alice.privateKey, publicKeyJwk: alice.publicKeyJwk };
    const HAUS = gebundeneHausKennung(aliceId, '2945-ischild');
    await verankereHaus(BASE, HAUS, aliceId, aliceKeys);
    await publiziereAnwesenheitsListe(BASE, HAUS, aliceId, aliceKeys, [targets[0]]);

    await check('Ohne Header/Signatur → 401, kein Kind-Status', async () => {
      const res = await fetch(`${BASE}/is-child/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceIds: targets }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'device_id_header_required', 'error');
      assertTrue(!Object.prototype.hasOwnProperty.call(data, targets[0]), 'kein Status in Antwort');
    });

    await check('Header aber keine Signatur → 401', async () => {
      const res = await fetch(`${BASE}/is-child/lookup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-aregoland-id': aliceId },
        body: JSON.stringify({ deviceIds: targets }),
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
        body: JSON.stringify({ deviceIds: targets, signature: sig, timestamp: ts }),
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
        body: JSON.stringify({ deviceIds: targets, signature: sig, timestamp: ts }),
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
        body: JSON.stringify({ deviceIds: targets, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      // T1 teilt ein Haus mit Alice und ist unbekannt → false (kein Kind-Kriterium).
      assertEq(data[targets[0]], false, 'target1 status');
      // 2945: T2 teilt kein Haus mit Alice → fehlt in der Antwort ganz.
      assertTrue(!Object.prototype.hasOwnProperty.call(data, targets[1]), 'target2 (kein gemeinsames Haus) fehlt in der Antwort');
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
          body: JSON.stringify({ deviceIds: targets, signature: sig, timestamp: ts }),
        });
      }
      assertEq(last.status, 429, 'letzter Call über Limit');
      const data = await last.json().catch(() => ({}));
      assertEq(data.error, 'rate_limit', 'error');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    try { for (const s of sockets) s.close(); } catch {}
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
