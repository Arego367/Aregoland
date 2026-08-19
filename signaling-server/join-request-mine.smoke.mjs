// Smoke-Test für 1220 — der Antragsteller darf seinen EIGENEN Anfrage-Stand
// nachlesen (GET /join-requests/mine/:user_id).
//
// Warum es den Endpunkt gibt: Eine Zusage des Gründers wird GENAU EINMAL
// zugestellt — `/join-request/respond` löscht erst die Anfrage-Zeile und
// schickt dann den `notify`; gepuffert wird seit 379a nichts mehr. War der
// Antragsteller in diesem Moment offline, ist die Antwort für immer weg. Der
// Rückweg über den Gründer ist ebenfalls zu: seine Liste kommt aus genau der
// gelöschten Zeile, und ein Antwort-Versuch von Hand prallt seit 1157 an der
// Adressaten-Prüfung ab (403 no_pending_request). Auf dem Gerät des
// Antragstellers blieb die Marke liegen — die Kachel stand dauerhaft auf
// „Angefragt", ohne Grund und ohne Ausweg (P14).
//
// Was der Endpunkt sagen darf, ist genau eine Tatsache: ob die eigene Anfrage
// beim Haus noch offen steht. Nichts wird dafür neu gespeichert (S2) — gelesen
// wird allein die Zeile, die die eigene Anfrage ohnehin angelegt hat.
//
// Geprüft wird:
//   1. unsigniert             → 401 signature_required.
//   2. fremde Signatur        → 401 invalid_signature (sonst läse jeder, der
//      eine Kennung kennt, mit, in welche Häuser dieser Mensch gerade will —
//      dasselbe Metadaten-Leck, das 185e am Gründer-Endpunkt zugemacht hat).
//   3. veralteter Zeitstempel → 401 timestamp_skew (Replay).
//   4. gültiger Nachweis      → 200, die eigene Anfrage steht drin.
//   5. NUR die eigenen: die Anfrage eines anderen Kontos taucht nicht auf.
//   6. Herausgegeben wird nur die Haus-Kennung — kein Gründer, kein Name, kein
//      Zeitstempel (Datensparsamkeit; das alles steht dem Antragsteller ohnehin
//      auf seinem eigenen Gerät).
//   7. Der eigentliche Fall: Gründer antwortet, während der Antragsteller
//      offline ist → die Zusage ist weg UND die Anfrage ist nicht mehr offen.
//      Genau daran erkennt das Gerät, dass es nicht mehr wartet.
//
// Lauf: `node signaling-server/join-request-mine.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-join-request-mine-smoke.db';
const TEST_PORT = '31178';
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
// Public-Keys, damit der selbst-zertifizierende Pfad greift.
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
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const publicKeyJwk = { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y };
  const deviceId = await deriveDeviceId(publicKeyJwk);
  return { privateKey: keyPair.privateKey, publicKeyJwk, deviceId };
}

async function run() {
  // 1129a: Der Anfragende braucht eine Stufe ab 12 — darunter weist
  // `/join-request` jeden ab, der keinen Verwalter hat. Die Stufe kommt aus der
  // geprüften Hand-Liste (1056c) und greift beim WS-Login, die Identitäten
  // müssen also VOR dem Server-Start feststehen.
  const founder = await generateIdentity();
  const joinerIdent = await generateIdentity();
  const otherIdent = await generateIdentity();  // zweiter Antragsteller
  const mallory = await generateIdentity();     // Angreifer
  const joiner = joinerIdent.deviceId;

  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB,
      PORT: TEST_PORT,
      NODE_ENV: 'test',
      S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [founder.deviceId]: 18, [joiner]: 18, [otherIdent.deviceId]: 18,
      }),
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
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      try {
        const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const spaceId = 'space-smoke-1220';
    const otherSpace = 'space-smoke-1220-fremd';

    // 374: signierte HTTP-Anfragen prüft der Server gegen den live im WS-Login
    // bewiesenen Schlüssel — alle Beteiligten einmal anmelden.
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }));
    const joinerSocket = await online(TEST_PORT, { id: joiner, jwk: joinerIdent.publicKeyJwk, priv: joinerIdent.privateKey });
    sockets.push(joinerSocket);
    sockets.push(await online(TEST_PORT, { id: otherIdent.deviceId, jwk: otherIdent.publicKeyJwk, priv: otherIdent.privateKey }));

    async function signedJoinRequest({ ident, spaceId: sid, gruenderId }) {
      const timestamp = Date.now();
      const canonical = `join-request|${ident.deviceId}|${sid}|${gruenderId}|${timestamp}`;
      const signature = await signCanonical(ident.privateKey, canonical);
      return fetch(`${BASE}/join-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: ident.deviceId, user_name: '', space_id: sid, gruender_id: gruenderId,
          signature, timestamp, user_public_key_jwk: ident.publicKeyJwk,
        }),
      });
    }
    async function askMine({ userId, privateKey, publicKeyJwk, ts = Date.now() }) {
      const canonical = `join-requests-mine|${userId}|${ts}`;
      const sig = await signCanonical(privateKey, canonical);
      const params = new URLSearchParams({ sig, ts: String(ts), pubkey: JSON.stringify(publicKeyJwk) });
      return fetch(`${BASE}/join-requests/mine/${encodeURIComponent(userId)}?${params}`);
    }

    await check('setup: zwei Beitrittsanfragen stellen → 200', async () => {
      const a = await signedJoinRequest({ ident: joinerIdent, spaceId, gruenderId: founder.deviceId });
      assertEq(a.status, 200, 'status eigene Anfrage');
      const b = await signedJoinRequest({ ident: otherIdent, spaceId: otherSpace, gruenderId: founder.deviceId });
      assertEq(b.status, 200, 'status fremde Anfrage');
    });

    await check('mine: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/join-requests/mine/${encodeURIComponent(joiner)}`);
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('mine: fremde Signatur → 401 invalid_signature', async () => {
      // Mallory signiert mit eigenem Schlüssel, gibt aber den Pubkey des Opfers
      // aus — er will lesen, in welche Häuser das Opfer gerade will.
      const ts = Date.now();
      const canonical = `join-requests-mine|${joiner}|${ts}`;
      const sig = await signCanonical(mallory.privateKey, canonical);
      const params = new URLSearchParams({ sig, ts: String(ts), pubkey: JSON.stringify(joinerIdent.publicKeyJwk) });
      const res = await fetch(`${BASE}/join-requests/mine/${encodeURIComponent(joiner)}?${params}`);
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_signature', 'error');
    });

    await check('mine: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const res = await askMine({
        userId: joiner, privateKey: joinerIdent.privateKey,
        publicKeyJwk: joinerIdent.publicKeyJwk, ts: Date.now() - 6 * 60 * 1000,
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'timestamp_skew', 'error');
    });

    await check('mine: gültiger Nachweis → 200, die eigene Anfrage steht drin', async () => {
      const res = await askMine({ userId: joiner, privateKey: joinerIdent.privateKey, publicKeyJwk: joinerIdent.publicKeyJwk });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertTrue(Array.isArray(data.space_ids), 'space_ids ist eine Liste');
      assertTrue(data.space_ids.includes(spaceId), 'eigenes Haus enthalten');
    });

    await check('mine: die Anfrage eines anderen Kontos taucht NICHT auf', async () => {
      const res = await askMine({ userId: joiner, privateKey: joinerIdent.privateKey, publicKeyJwk: joinerIdent.publicKeyJwk });
      const data = await res.json();
      assertEq(data.space_ids.length, 1, 'genau die eigene');
      assertTrue(!data.space_ids.includes(otherSpace), 'fremdes Haus nicht enthalten');
    });

    await check('mine: nur Haus-Kennungen, sonst nichts', async () => {
      // Der Gründer, der Name und der Zeitpunkt stehen dem Antragsteller auf
      // seinem eigenen Gerät. Der Server soll hier nicht mehr sagen, als die
      // eine Tatsache, um die es geht.
      const res = await askMine({ userId: joiner, privateKey: joinerIdent.privateKey, publicKeyJwk: joinerIdent.publicKeyJwk });
      const data = await res.json();
      assertEq(Object.keys(data).join(','), 'space_ids', 'nur ein Feld in der Antwort');
      assertTrue(data.space_ids.every((v) => typeof v === 'string'), 'nur Zeichenketten');
    });

    await check('mine: Gründer antwortet offline → Anfrage ist nicht mehr offen', async () => {
      // Der eigentliche Fall aus 1220: Der Antragsteller ist weg, wenn die
      // Zusage kommt. Der Server löscht die Zeile und schickt sie einmal ins
      // Leere — genau daran erkennt das Gerät später, dass es nicht mehr wartet.
      joinerSocket.close();
      await new Promise((r) => setTimeout(r, 300));

      const timestamp = Date.now();
      const canonical = `join-respond|${founder.deviceId}|${joiner}|${spaceId}|approve|${timestamp}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/join-request/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user_id: joiner, space_id: spaceId, gruender_id: founder.deviceId, action: 'approve',
          signature, timestamp, gruender_public_key_jwk: founder.publicKeyJwk,
        }),
      });
      assertEq(res.status, 200, 'respond status');

      // Wieder online — und nachfragen. Der Server hat die Zusage nicht
      // aufgehoben (379a), aber er kann sagen, dass nichts mehr offen ist.
      sockets.push(await online(TEST_PORT, { id: joiner, jwk: joinerIdent.publicKeyJwk, priv: joinerIdent.privateKey }));
      const mine = await askMine({ userId: joiner, privateKey: joinerIdent.privateKey, publicKeyJwk: joinerIdent.publicKeyJwk });
      assertEq(mine.status, 200, 'mine status');
      const data = await mine.json();
      assertEq(data.space_ids.length, 0, 'nichts mehr offen');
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
