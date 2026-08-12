// Smoke-Test für Aufgabe 185e — die JoinRequest-Endpoints sind eigentümer-pflichtig.
//
// Audit 185a (Modul 6.7): Zwei Lecks am JoinRequest-Server, gleiche Klasse wie
// sym-pairing (306) und /prekeys (312a):
//   (1) POST /join-request/respond prüfte NICHT, ob der Absender der Gründer ist
//       — jeder mit Nutzer-ID + Raum-ID konnte eine gefälschte ANNAHME (Phishing-
//       Platzhalter-Raum, auch auf Kind-Geräten) oder ABLEHNUNG einschleusen.
//   (2) GET /join-requests/<gruender_id> gab ungeprüft alle offenen Anfragen
//       (Nutzer-ID + Anzeigename) heraus — Metadaten-Leck.
// Beide verlangen jetzt einen Eigentümer-Nachweis: ECDSA-Signatur des Gründers
// über `join-respond|<gruender>|<user>|<space>|<action>|<ts>` bzw.
// `join-requests|<gruender>|<ts>` (±5 min gegen Replay), geprüft über den
// selbst-zertifizierenden Public-Key (deriveDeviceIdFromJwk).
//
// Geprüft wird je Endpoint:
//   1. unsigniert              → 401 signature_required.
//   2. fremde Signatur         → 401 invalid_signature.
//   3. veralteter Zeitstempel  → 401 timestamp_skew.
//   4. gültiger Nachweis       → 200 (GET: liefert die Anfrage; respond: ok).
//
// Lauf: `node signaling-server/join-request-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-join-request-smoke.db';
const TEST_PORT = '30753';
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

async function run() {
  // 1129a: Der Anfragende braucht eine echte Identität mit Stufe — unter FSK 12
  // weist `/join-request` jeden ab, der keinen Verwalter hat. Die Stufe kommt aus
  // der geprüften Hand-Liste (1056c) und greift beim WS-Login, also müssen die
  // Identitäten VOR dem Server-Start feststehen.
  const founder = await generateIdentity();   // Gründer des Raums
  const mallory = await generateIdentity();   // Angreifer ohne Gründer-Schlüssel
  const joinerIdent = await generateIdentity(); // anfragender Nutzer
  const joiner = joinerIdent.deviceId;
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB,
      PORT: TEST_PORT,
      NODE_ENV: 'test',
      S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.deviceId]: 18, [joiner]: 18 }),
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

    const spaceId = 'space-smoke-185e';

    // 374: signierte HTTP-Anfragen prüft der Server gegen den live im WS-Login
    // bewiesenen Schlüssel. Der Gründer signiert list/respond → online bringen,
    // Socket offen halten. Mallory bleibt offline (Negativfälle).
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }));
    // 1129a: Der Anfragende muss sich einmal anmelden, damit seine Stufe aus der
    // Hand-Liste in seine Konto-Zeile wandert — sonst steht er auf 0 und die
    // Beitrittsanfrage prallt an der Verwalter-Grenze ab.
    sockets.push(await online(TEST_PORT, { id: joiner, jwk: joinerIdent.publicKeyJwk, priv: joinerIdent.privateKey }));

    // Eine echte Beitrittsanfrage anlegen (kein Auth nötig — das ist Phase 1).
    await check('setup: Beitrittsanfrage stellen → 200', async () => {
      const res = await fetch(`${BASE}/join-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: joiner, user_name: 'Smoke Joiner', space_id: spaceId, gruender_id: founder.deviceId }),
      });
      assertEq(res.status, 200, 'status');
    });

    // ── GET /join-requests/:gruender_id ───────────────────────────────────────

    await check('list: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.deviceId)}`);
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('list: fremde Signatur → 401 invalid_signature', async () => {
      const ts = Date.now();
      const canonical = `join-requests|${founder.deviceId}|${ts}`;
      // Mallory signiert mit eigenem Schlüssel, gibt aber den Gründer-Pubkey aus.
      const sig = await signCanonical(mallory.privateKey, canonical);
      const params = new URLSearchParams({ sig, ts: String(ts), pubkey: JSON.stringify(founder.publicKeyJwk) });
      const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.deviceId)}?${params}`);
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_signature', 'error');
    });

    await check('list: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000;
      const canonical = `join-requests|${founder.deviceId}|${ts}`;
      const sig = await signCanonical(founder.privateKey, canonical);
      const params = new URLSearchParams({ sig, ts: String(ts), pubkey: JSON.stringify(founder.publicKeyJwk) });
      const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.deviceId)}?${params}`);
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'timestamp_skew', 'error');
    });

    await check('list: gültiger Nachweis → 200, liefert die Anfrage', async () => {
      const ts = Date.now();
      const canonical = `join-requests|${founder.deviceId}|${ts}`;
      const sig = await signCanonical(founder.privateKey, canonical);
      const params = new URLSearchParams({ sig, ts: String(ts), pubkey: JSON.stringify(founder.publicKeyJwk) });
      const res = await fetch(`${BASE}/join-requests/${encodeURIComponent(founder.deviceId)}?${params}`);
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertTrue(Array.isArray(data.requests) && data.requests.some((r) => r.user_id === joiner), 'Anfrage enthalten');
    });

    // ── POST /join-request/respond ────────────────────────────────────────────

    await check('respond: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: joiner, space_id: spaceId, gruender_id: founder.deviceId, action: 'approve' }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('respond: fremde Signatur → 401 invalid_signature', async () => {
      const timestamp = Date.now();
      const canonical = `join-respond|${founder.deviceId}|${joiner}|${spaceId}|approve|${timestamp}`;
      // Angreifer fälscht die Annahme im Namen des Gründers.
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: joiner, space_id: spaceId, gruender_id: founder.deviceId, action: 'approve', signature, timestamp, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_signature', 'error');
    });

    await check('respond: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const timestamp = Date.now() - 6 * 60 * 1000;
      const canonical = `join-respond|${founder.deviceId}|${joiner}|${spaceId}|approve|${timestamp}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: joiner, space_id: spaceId, gruender_id: founder.deviceId, action: 'approve', signature, timestamp, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'timestamp_skew', 'error');
    });

    await check('respond: gültiger Nachweis → 200 ok', async () => {
      const timestamp = Date.now();
      const canonical = `join-respond|${founder.deviceId}|${joiner}|${spaceId}|approve|${timestamp}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: joiner, space_id: spaceId, gruender_id: founder.deviceId, action: 'approve', signature, timestamp, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertEq(data.ok, true, 'ok');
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
