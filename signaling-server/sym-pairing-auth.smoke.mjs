// Smoke-Test für Aufgabe 306 — /sym-pairing und /sym-removal sind eigentümer-pflichtig.
//
// Audit Modul 4.17 (Index 4.20): Beide Endpoints lieferten ohne jeden Absender-
// Nachweis. Wer eine fremde Arego-ID kannte, konnte (a) sich per /sym-pairing als
// gegenseitiger Kontakt beim Opfer einschleusen (Impersonation/Phishing) und
// (b) per /sym-removal Kontakte des Opfers force-entfernen (Sabotage). Jetzt
// verlangen beide einen Eigentümer-Nachweis: ECDSA-Signatur über
// `sym-pairing|<senderId>|<targetId>|<ts>` bzw. `sym-removal|<senderId>|<targetId>|<ts>`
// (±5 min gegen Replay), geprüft über den selbst-zertifizierenden Public-Key
// (deriveDeviceIdFromJwk) bzw. den Verzeichnis-Schlüssel. Plus Rate-Limit
// 10/min pro Sender.
//
// Geprüft wird:
//   1. unsigniert                → 401 signature_required, keine Lieferung.
//   2. fremde/falsche Signatur   → 401 invalid_signature.
//   3. veralteter Zeitstempel    → 401 timestamp_skew.
//   4. gültiger Nachweis         → 202 (buffered, da Ziel offline).
//   5. über dem Limit (11. Call) → 429 rate_limit.
//
// 2943 (B): plus the shared cases of `test-contact-route-cases.mjs` — banned
// sender, stranger switch, forged relay over `inbox:`, malformed percent path.
//
// Lauf: `node signaling-server/sym-pairing-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { runContactRouteCases, ROUTE_CASES_ENV } from './test-contact-route-cases.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('sym-pairing-smoke.db');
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
// Public-Keys, damit der selbst-zertifizierende Pfad (Aufgabe 283/288) greift.
async function deriveDeviceId(publicKeyJwk) {
  const key = await globalThis.crypto.subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'],
  );
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', key));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', raw));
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
// ContactSharePayload, wie der Client ihn baut — der Server liest deviceId und
// publicKeyJwk daraus und prüft den Eigentümer-Nachweis dagegen.
function encodeSharePayload(id) {
  const share = {
    v: 1,
    deviceId: id.deviceId,
    displayName: 'Smoke',
    publicKeyJwk: id.publicKeyJwk,
    exp: Date.now() + 86_400_000,
    n: 'smoke-nonce',
  };
  return Buffer.from(JSON.stringify(share)).toString('base64');
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...ROUTE_CASES_ENV,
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

    const alice = await generateIdentity();   // der einschleusende/entfernende Sender
    const mallory = await generateIdentity();  // Angreifer ohne Alices Schlüssel
    const victim = 'AC-SMOKE-VICTIM';          // Opfer-Inbox (offline → buffered)
    const payload = encodeSharePayload(alice);

    // 374: signierte HTTP-Anfragen prüft der Server gegen den live im WS-Login
    // bewiesenen Schlüssel. Alice signiert /sym-pairing → online bringen, Socket
    // offen halten. Mallory bleibt offline (Negativfälle).
    sockets.push(await online(TEST_PORT, { id: alice.deviceId, jwk: alice.publicKeyJwk, priv: alice.privateKey }));

    // ── /sym-pairing ──────────────────────────────────────────────────────────

    await check('sym-pairing: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/sym-pairing/${encodeURIComponent(victim)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('sym-pairing: fremde Signatur → 401 invalid_signature', async () => {
      const ts = Date.now();
      const canonical = `sym-pairing|${alice.deviceId}|${victim}|${ts}`;
      // Angreifer signiert mit SEINEM Schlüssel, gibt aber Alices Payload aus.
      const sig = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/sym-pairing/${encodeURIComponent(victim)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_signature', 'error');
    });

    await check('sym-pairing: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000; // 6 min alt, außerhalb ±5 min
      const canonical = `sym-pairing|${alice.deviceId}|${victim}|${ts}`;
      const sig = await signCanonical(alice.privateKey, canonical);
      const res = await fetch(`${BASE}/sym-pairing/${encodeURIComponent(victim)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'timestamp_skew', 'error');
    });

    await check('sym-pairing: gültiger Nachweis → 202 (live-only, Ziel offline → nicht zugestellt)', async () => {
      // 371d: Live-only — Ziel offline → 202 ohne Zustellung, ohne Puffern.
      const ts = Date.now();
      const canonical = `sym-pairing|${alice.deviceId}|${victim}|${ts}`;
      const sig = await signCanonical(alice.privateKey, canonical);
      const res = await fetch(`${BASE}/sym-pairing/${encodeURIComponent(victim)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 202, 'status');
      const data = await res.json();
      // 1377f: ohne Grund für das Paar (hier: nur ein Schlüssel, keine Beziehung)
      // sagt der Server nicht, ob zugestellt wurde — `null` statt `false`.
      assertEq(data.delivered, null, 'delivered (ohne Grund: keine Auskunft)');
      assertEq(data.buffered, false, 'buffered (live-only)');
    });

    await check('sym-pairing: über dem Limit (11. Call) → 429', async () => {
      // 1 gültiger Call ist oben schon verbraucht → 9 weitere bis 10/min, der
      // 10. der Schleife ist insgesamt der 11. und muss 429 liefern.
      let last;
      for (let i = 0; i < 10; i++) {
        const ts = Date.now();
        const canonical = `sym-pairing|${alice.deviceId}|${victim}|${ts}`;
        const sig = await signCanonical(alice.privateKey, canonical);
        last = await fetch(`${BASE}/sym-pairing/${encodeURIComponent(victim)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payload, signature: sig, timestamp: ts }),
        });
      }
      assertEq(last.status, 429, 'letzter Call über Limit');
      const data = await last.json().catch(() => ({}));
      assertEq(data.error, 'rate_limit', 'error');
    });

    // ── /sym-removal ──────────────────────────────────────────────────────────
    // Eigener Sender (bob), damit das Rate-Limit unabhängig von Alice zählt.
    const bob = await generateIdentity();
    const victim2 = 'AC-SMOKE-VICTIM2';
    // bob signiert /sym-removal → ebenfalls online bringen.
    sockets.push(await online(TEST_PORT, { id: bob.deviceId, jwk: bob.publicKeyJwk, priv: bob.privateKey }));

    await check('sym-removal: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/sym-removal/${encodeURIComponent(victim2)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: bob.deviceId, publicKeyJwk: bob.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('sym-removal: fremde Signatur → 401 invalid_signature', async () => {
      const ts = Date.now();
      const canonical = `sym-removal|${bob.deviceId}|${victim2}|${ts}`;
      // Angreifer entfernt im Namen von bob, signiert aber mit eigenem Schlüssel.
      const sig = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/sym-removal/${encodeURIComponent(victim2)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: bob.deviceId, publicKeyJwk: bob.publicKeyJwk, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_signature', 'error');
    });

    await check('sym-removal: gültiger Nachweis → 202 (live-only, Ziel offline → nicht zugestellt)', async () => {
      // 371d: Live-only — Ziel offline → 202 ohne Zustellung, ohne Puffern.
      const ts = Date.now();
      const canonical = `sym-removal|${bob.deviceId}|${victim2}|${ts}`;
      const sig = await signCanonical(bob.privateKey, canonical);
      const res = await fetch(`${BASE}/sym-removal/${encodeURIComponent(victim2)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: bob.deviceId, publicKeyJwk: bob.publicKeyJwk, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 202, 'status');
      const data = await res.json();
      // 1377f: `/sym-removal` sagt gar nichts mehr über die Zustellung — kein
      // Leser in der App, und das Feld verriet jedem mit Schlüssel „ist online".
      assertEq(data.delivered, undefined, 'kein delivered mehr');
      assertEq(data.ok, true, 'angenommen');
    });

    // 2943 (B): the shared cases (see the head of test-contact-route-cases.mjs).
    await runContactRouteCases({ base: BASE, port: TEST_PORT, route: 'sym-pairing', check, assertEq, assertTrue });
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
