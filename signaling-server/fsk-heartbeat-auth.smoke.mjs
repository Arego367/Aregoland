// Smoke-Test für die FSK-Freigabe eines Hauses (366ad + Gründer-Nachweis 199d).
//
// 366ad (Aras): Eine FSK-Senkung ist NICHT mehr selbst-freischaltbar.
//   - /fsk/generate und /fsk/redeem sind ENTFERNT (→ 404).
//   - Freigaben setzt allein die Hand-Liste MANUAL_FSK_APPROVALS (hier per
//     ENV AREGOLAND_FSK_APPROVALS injiziert) — reconcileFskApprovals legt beim
//     Start die Lebenszeichen-Zeile an.
//   - GET /fsk/status liefert die freigegebene Stufe nur, solange das Haus ein
//     Lebenszeichen sendet; sonst FSK 18.
//
// 199d (Audit 6.22): Das Lebenszeichen (POST /fsk/heartbeat) ist gründer-
//   pflichtig — wer nur die space_id kennt, darf eine fremde Freigabe NICHT am
//   Leben halten. Die seedete Zeile hat gruender_id NULL → der erste gültig
//   signierte Heartbeat bindet den Gründer (Trust-on-first-use).
//
// Lauf: `node signaling-server/fsk-heartbeat-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-fsk-heartbeat-smoke.db';
const TEST_PORT = '30757';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const SPACE_ID = 'space-smoke-366ad';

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
  // 366ad: Die Freigabe wird über die Hand-Liste gesetzt — im Test per ENV.
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_FSK_APPROVALS: JSON.stringify({ [SPACE_ID]: 12 }),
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

    const founder = await generateIdentity();
    const mallory = await generateIdentity();
    const JSON_H = { 'Content-Type': 'application/json' };

    // 374: signierte HTTP-Anfragen werden gegen den live im WS-Login bewiesenen
    // Schlüssel geprüft. Der Gründer hält die Freigabe per Lebenszeichen am Leben
    // → er muss online sein (Erwachsener, fsk 18). Mallory liefert in seinem Fall
    // den eigenen, selbst-zertifizierenden Schlüssel mit und wird erst NACH der
    // gültigen Signaturprüfung als „nicht der gebundene Gründer" (403) abgewiesen.
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }, { fsk: 18 }));

    // ── 366ad: Selbst-Freischalten ist weg ────────────────────────────────────

    await check('generate: Endpoint entfernt → 404', async () => {
      const res = await fetch(`${BASE}/fsk/generate`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, fsk_stufe: 12 }),
      });
      assertEq(res.status, 404, 'status');
    });

    await check('redeem: Endpoint entfernt → 404', async () => {
      const res = await fetch(`${BASE}/fsk/redeem`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, code: 'X', gruender_id: founder.deviceId }),
      });
      assertEq(res.status, 404, 'status');
    });

    // ── POST /fsk/heartbeat — Lebenszeichen, gründer-pflichtig ─────────────────

    await check('heartbeat: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, gruender_id: founder.deviceId }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('heartbeat: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000;
      const canonical = `fsk-heartbeat|${SPACE_ID}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'timestamp_skew', 'error');
    });

    await check('heartbeat: gültiger Gründer-Nachweis → 200 (bindet Gründer)', async () => {
      const ts = Date.now();
      const canonical = `fsk-heartbeat|${SPACE_ID}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).ok, true, 'ok');
    });

    await check('heartbeat: Fremder mit eigener gültiger Signatur → 403 (nicht der Gründer)', async () => {
      // Mallory kennt die space_id, signiert korrekt für SEINE ID — der Server
      // lehnt ab, weil der Gründer bereits gebunden ist.
      const ts = Date.now();
      const canonical = `fsk-heartbeat|${SPACE_ID}|${mallory.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, gruender_id: mallory.deviceId, signature, timestamp: ts, gruender_public_key_jwk: mallory.publicKeyJwk }),
      });
      assertEq(res.status, 403, 'status');
    });

    await check('heartbeat: nicht freigegebene space_id → 404 not_approved', async () => {
      const ts = Date.now();
      const unknownId = 'space-not-approved';
      const canonical = `fsk-heartbeat|${unknownId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: unknownId, gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 404, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'not_approved', 'error');
    });

    // ── GET /fsk/status ───────────────────────────────────────────────────────

    await check('status: freigegebenes Haus mit Lebenszeichen → approved, FSK 12', async () => {
      const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(SPACE_ID)}`);
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.approved, true, 'approved');
      assertEq(data.fsk_stufe, 12, 'fsk_stufe');
    });

    await check('status: nicht freigegebenes Haus → not approved, FSK 18', async () => {
      const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent('space-not-approved')}`);
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.approved, false, 'approved');
      assertEq(data.fsk_stufe, 18, 'fsk_stufe');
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
