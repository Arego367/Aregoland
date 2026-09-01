// Smoke-Test für Aufgabe 247b (Audit 6.72) — die Erben-Übernahme-Endpoints
// sind besitz-pflichtig (Signatur), die Status-Abfrage gibt nichts ungefiltert
// preis.
//
// Audit 247a (Modul 6.72), Signaling-Server: Vor dem Fix verlangten
// POST /spaces/:id/heir-accept und /heir-decline nur {device_id} im Body —
// keine Signatur, keine Mitgliedschaft, kein Erbe-Rang. Folgen:
//   (a) jeder, der die space_id kennt, konnte eine fremde ID server-seitig zum
//       Gründer schwenken (gruender_id in public_spaces/space_subscriptions =
//       Abo-Kontrolle) oder per decline-Spam die ganze Erbfolge leeren (DoS).
//   (b) GET /spaces/founder-deletion-status OHNE space_ids gab ALLE Räume in
//       Übergabe inkl. old_founder_id ungefiltert aus → Enumeration.
// Fix: accept/decline verlangen jetzt einen Besitz-Nachweis (ECDSA-Signatur,
// ±5 min, verifyIdentityOwnership), kanonische Strings
// space-heir-accept / space-heir-decline | <space_id> | <device_id> | <ts>.
// Die Erbfolge-Reihenfolge prüfen die Clients lokal (P2P) — siehe
// empfängerseitige Validierung in src/app/hooks/use-inbox-listener.ts.
// founder-deletion-status antwortet nur noch für explizit abgefragte space_ids.
//
// Lauf: `node signaling-server/heir-takeover-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('heir-takeover-smoke.db');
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
  // 374: nur noch die VOLLE 96-Bit-ID (12 Byte, 24 Hex) zertifiziert sich selbst —
  // Spiegelbild von deriveDeviceIdFromJwk in server.js. heir-accept/decline prüfen
  // den mitgelieferten public_key_jwk selbst-zertifizierend (verifyIdentityOwnership),
  // also genügt die 96-Bit-ID — kein online() nötig, da der Schlüssel mitreist.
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
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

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

    const heir = await generateIdentity();
    const mallory = await generateIdentity();
    const spaceId = 'space-smoke-247b';
    const JSON_H = { 'Content-Type': 'application/json' };

    const acceptUrl = `${BASE}/spaces/${encodeURIComponent(spaceId)}/heir-accept`;
    const declineUrl = `${BASE}/spaces/${encodeURIComponent(spaceId)}/heir-decline`;

    // ── POST /spaces/:id/heir-accept ──────────────────────────────────────────

    await check('accept: nur {device_id} (alter Exploit) → 401 signature_required', async () => {
      const res = await fetch(acceptUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ device_id: heir.deviceId }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('accept: fremde Signatur (ID-Spoofing) → 401 invalid_signature', async () => {
      // Mallory behauptet, der Erbe zu sein, signiert aber mit SEINEM Schlüssel.
      const ts = Date.now();
      const canonical = `space-heir-accept|${spaceId}|${heir.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(acceptUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ device_id: heir.deviceId, signature, timestamp: ts, public_key_jwk: heir.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('accept: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000;
      const canonical = `space-heir-accept|${spaceId}|${heir.deviceId}|${ts}`;
      const signature = await signCanonical(heir.privateKey, canonical);
      const res = await fetch(acceptUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ device_id: heir.deviceId, signature, timestamp: ts, public_key_jwk: heir.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'timestamp_skew', 'error');
    });

    await check('accept: gültiger Nachweis passiert das Auth-Tor (kein 401)', async () => {
      // Ohne angelegte Übergabe-Zeile antwortet acceptHeirOnServer mit 404
      // not_found — das beweist, dass die Signatur akzeptiert wurde und der
      // Code hinter dem Auth-Gate weiterläuft.
      const ts = Date.now();
      const canonical = `space-heir-accept|${spaceId}|${heir.deviceId}|${ts}`;
      const signature = await signCanonical(heir.privateKey, canonical);
      const res = await fetch(acceptUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ device_id: heir.deviceId, signature, timestamp: ts, public_key_jwk: heir.publicKeyJwk }),
      });
      assertTrue(res.status !== 401, `kein 401 (war ${res.status})`);
      assertEq(res.status, 404, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'not_found', 'error');
    });

    // ── POST /spaces/:id/heir-decline ─────────────────────────────────────────

    await check('decline: unsigniert (DoS-Spam) → 401 signature_required', async () => {
      const res = await fetch(declineUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ device_id: heir.deviceId }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('decline: fremde Signatur → 401 invalid_signature', async () => {
      const ts = Date.now();
      const canonical = `space-heir-decline|${spaceId}|${heir.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(declineUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ device_id: heir.deviceId, signature, timestamp: ts, public_key_jwk: heir.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'invalid_signature', 'error');
    });

    await check('decline: gültiger Nachweis passiert das Auth-Tor (kein 401)', async () => {
      const ts = Date.now();
      const canonical = `space-heir-decline|${spaceId}|${heir.deviceId}|${ts}`;
      const signature = await signCanonical(heir.privateKey, canonical);
      const res = await fetch(declineUrl, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ device_id: heir.deviceId, signature, timestamp: ts, public_key_jwk: heir.publicKeyJwk }),
      });
      assertTrue(res.status !== 401, `kein 401 (war ${res.status})`);
      assertEq(res.status, 404, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'not_found', 'error');
    });

    // ── GET /spaces/founder-deletion-status (Enumeration-Leck) ────────────────

    await check('status: ohne space_ids → leeres deletions (kein Dump)', async () => {
      const res = await fetch(`${BASE}/spaces/founder-deletion-status`);
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertTrue(data && typeof data.deletions === 'object', 'deletions-Objekt');
      assertEq(Object.keys(data.deletions).length, 0, 'deletions leer');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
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
