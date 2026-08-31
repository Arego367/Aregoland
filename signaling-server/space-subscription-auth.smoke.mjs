// Smoke-Test für Aufgabe 338a — die Schreib-Endpoints des Raum-Abos sind
// gründer-pflichtig (Signatur), Lesen bleibt offen.
//
// Audit 6.59 (Modul Raum-Abo), Signaling-Server: POST /spaces/:id/subscription,
// POST /spaces/:id/pay und POST /spaces/:id/auto-renew prüften nur die Gleichheit
// der gruender_id im Body mit dem gespeicherten Wert. Folgen:
//   (a) Mitglieder kennen die gruender_id aus dem Space-Sync → Spoofing innerhalb
//       der Mitgliederschaft (fremder Auto-Renew-Schalter, fremdes Top-Up).
//   (b) init/pay legten für einen NOCH NICHT initialisierten Raum implizit eine
//       Zeile mit frei wählbarer gruender_id an → Owner-Squatting auf der Pay-Zeile.
// Fix: alle drei Endpoints verlangen jetzt einen Eigentümer-Nachweis (ECDSA-
// Signatur des Gründers, ±5 min, verifyIdentityOwnership), kanonische Strings
// space-sub-init / space-pay / space-autorenew | <space_id> | <gruender_id> | <ts>.
//
// Lauf: `node signaling-server/space-subscription-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-space-subscription-smoke.db';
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

// 1130a: Identitäten VOR dem Server-Start — ein Haus gründet nur, wer FSK 18
// hat, und die Hand-Freischalt-Liste liest der Server beim Hochfahren ein.
const founder = await generateIdentity();
const mallory = await generateIdentity();

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      // Mallory bleibt bewusst draußen: sie meldet sich nie an, ihre Versuche
      // scheitern an der Signatur — die Stufe braucht sie dafür nicht.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.deviceId]: 18 }),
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
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const spaceId = 'space-smoke-338a';
    const JSON_H = { 'Content-Type': 'application/json' };

    // 374: Der Server prüft signierte HTTP-Anfragen gegen den live im WS-Login
    // bewiesenen Schlüssel. Nur der legitime Signierer (Gründer) geht online;
    // Mallory bleibt offline (Negativfälle).
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }));

    const subUrl = `${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`;
    const payUrl = `${BASE}/spaces/${encodeURIComponent(spaceId)}/pay`;
    const renewUrl = `${BASE}/spaces/${encodeURIComponent(spaceId)}/auto-renew`;

    // ── POST /spaces/:id/subscription (init) ──────────────────────────────────

    await check('init: unsigniert → 401 signature_required', async () => {
      const res = await fetch(subUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('init: fremde Signatur (Squatting-Versuch) → 401 invalid_signature', async () => {
      // Mallory signiert mit SEINEM Schlüssel, behauptet aber, der Gründer zu sein,
      // um sich vor dem echten Gründer als Abo-Eigentümer einzutragen.
      const ts = Date.now();
      const canonical = `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(subUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('init: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000;
      const canonical = `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(subUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'timestamp_skew', 'error');
    });

    await check('init: gültiger Nachweis → 200, kostenlos-aktiv mit korrektem Gründer', async () => {
      const ts = Date.now();
      const canonical = `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(subUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.gruender_id, founder.deviceId, 'gruender_id');
      // Häuser sind kostenlos (SPACE_PAY_ENFORCEMENT = false): keine Probezeit
      // mehr, eine frische Zeile startet 'active' ohne Ablaufdatum. Die Zeile
      // selbst bleibt — sie ist zugleich der Gründer-Anker des Servers.
      assertEq(data.pay_status, 'active', 'pay_status');
      assertEq(data.paid_until, null, 'paid_until (kein Ablauf)');
    });

    // ── GET /spaces/:id/subscription (Lesen bleibt offen) ─────────────────────

    await check('get: Lesen ohne Nachweis → 200', async () => {
      const res = await fetch(subUrl);
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.gruender_id, founder.deviceId, 'gruender_id');
    });

    // ── POST /spaces/:id/pay ──────────────────────────────────────────────────

    await check('pay: unsigniert → 401 signature_required', async () => {
      const res = await fetch(payUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('pay: Mitglied mit bekannter gruender_id, fremde Signatur → 401', async () => {
      const ts = Date.now();
      const canonical = `space-pay|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(payUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('pay: gültiger Nachweis → 200, paid_until gesetzt, active', async () => {
      const ts = Date.now();
      const canonical = `space-pay|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(payUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.pay_status, 'active', 'pay_status');
      assertTrue(typeof data.paid_until === 'string' && data.paid_until.length > 0, 'paid_until gesetzt');
    });

    await check('pay (Squatting): unbekannter Raum, fremde Signatur → 401', async () => {
      // Der eigentliche Befund (b): pay legt für einen unbekannten Raum implizit
      // eine Zeile an. Ohne gültige Signatur kann Mallory das nicht mehr.
      const squatId = 'space-smoke-338a-squat';
      const squatUrl = `${BASE}/spaces/${encodeURIComponent(squatId)}/pay`;
      const ts = Date.now();
      const canonical = `space-pay|${squatId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(squatUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    // ── POST /spaces/:id/auto-renew ───────────────────────────────────────────

    await check('auto-renew: unsigniert → 401 signature_required', async () => {
      const res = await fetch(renewUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, auto_renew: false }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('auto-renew: fremde Signatur → 401 invalid_signature', async () => {
      const ts = Date.now();
      const canonical = `space-autorenew|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(renewUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, auto_renew: false, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('auto-renew: gültiger Nachweis → 200, Regler gesetzt', async () => {
      const ts = Date.now();
      const canonical = `space-autorenew|${spaceId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(renewUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, auto_renew: false, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).auto_renew, false, 'auto_renew');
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
