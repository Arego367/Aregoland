// Smoke-Test für Aufgabe 155b — /spaces/:id/calendar-broadcast ist gründer-pflichtig.
//
// Audit Modul 5.31 (155a): Die Adresse prüfte nur, ob der Raum öffentlich und
// nicht gesperrt ist — KEIN Absender-Nachweis. Jeder Fremde konnte mit einem
// anonymen HTTP-Aufruf den kompletten Termin-Feed JEDES öffentlichen Raums
// ersetzen (Feed leeren, gefälschte/öffentliche Termine einschleusen). Jetzt MUSS
// der Gründer (gruender_id aus public_spaces) den Snapshot signieren: ECDSA-
// Signatur über `calendar-broadcast|<spaceId>|<senderId>|<ts>|<events_json>`
// (±5 min gegen Replay, events_json bindet den exakten Snapshot), geprüft über den
// selbst-zertifizierenden Public-Key (deriveDeviceIdFromJwk) bzw. den
// Verzeichnis-Schlüssel.
//
// Geprüft wird:
//   1. alte/anonyme Form {events}   → 401 signature_required, kein Feed-Write.
//   2. Nicht-Gründer (gültig sign.) → 403 not_founder.
//   3. veralteter Zeitstempel       → 401 timestamp_skew.
//   4. manipulierte Events          → 401 invalid_signature (Snapshot-Bindung).
//   5. gültiger Gründer-Nachweis    → 200 ok, Feed übernommen.
//
// Lauf: `node signaling-server/calendar-broadcast-auth.smoke.mjs`.

import { spawn } from 'child_process';
import Database from 'better-sqlite3';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('calendar-broadcast-smoke.db');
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
// Public-Keys, damit der selbst-zertifizierende Pfad greift.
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

// 1057c: Gründer-Identität VOR dem Server-Start — ihre ID muss in die
// Hand-Freischalt-Liste, die der Server beim Hochfahren einliest.
const founder = await generateIdentity();   // Gründer des öffentlichen Raums
const mallory = await generateIdentity();    // Angreifer ohne Gründer-Schlüssel

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB,
      PORT: TEST_PORT,
      NODE_ENV: 'test',
      S3_BUCKET: '',
      // 1057c: Ein öffentliches Haus veröffentlicht nur, wer FSK 16 hat.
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
      try {
        const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const spaceId = gebundeneHausKennung(founder.deviceId, 'smoke-155b');

    // 374: signierte HTTP-Anfragen werden gegen den live im WS-Login bewiesenen
    // Schlüssel geprüft. Nur der Gründer signiert (register-space + calendar-
    // broadcast) — er muss online sein (Erwachsener, fsk 18). Mallory wird in
    // Fall 2 schon bei senderId !== gruenderId (403 not_founder) abgewiesen, bevor
    // seine Signatur geprüft wird → bleibt offline (Angreifer).
    let founderSession = '';
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey },
      { fsk: 18, onAuthOk: (m) => { founderSession = m.session_token ?? ''; } }));

    // Raum öffentlich registrieren — gruender_id = Fingerabdruck des Gründer-Keys,
    // damit der selbst-zertifizierende Verify-Pfad ohne Verzeichnis-Eintrag greift.
    await check('setup: öffentlichen Raum registrieren', async () => {
      // Aufgabe 193b: POST /spaces verlangt jetzt einen Gründer-Nachweis.
      const ts = Date.now();
      const sig = await signCanonical(founder.privateKey, `register-space|${spaceId}|${founder.deviceId}|${ts}`);
      const res = await fetch(`${BASE}/spaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ space_id: spaceId, name: 'Smoke-Raum', gruender_id: founder.deviceId, signature: sig, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
    });

    const events = [{ post_id: 'post-mufa0001', title: 'Fest', event_date: '2026-07-01', public: true }];
    const eventsJson = JSON.stringify(events);

    await check('1. alte/anonyme Form {events} → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar-broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('2. Nicht-Gründer (gültig signiert) → 403 not_founder', async () => {
      const ts = Date.now();
      const canonical = `calendar-broadcast|${spaceId}|${mallory.deviceId}|${ts}|${eventsJson}`;
      const sig = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar-broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events_json: eventsJson, sender_id: mallory.deviceId, signature: sig, timestamp: ts, public_key_jwk: mallory.publicKeyJwk }),
      });
      assertEq(res.status, 403, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'not_founder', 'error');
    });

    await check('3. veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000; // 6 min alt, außerhalb ±5 min
      const canonical = `calendar-broadcast|${spaceId}|${founder.deviceId}|${ts}|${eventsJson}`;
      const sig = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar-broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events_json: eventsJson, sender_id: founder.deviceId, signature: sig, timestamp: ts, public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'timestamp_skew', 'error');
    });

    await check('4. manipulierte Events → 401 invalid_signature', async () => {
      const ts = Date.now();
      // Gründer signiert den echten Snapshot, Angreifer hängt einen anderen
      // events_json an dieselbe Signatur — Snapshot-Bindung muss das fangen.
      const canonical = `calendar-broadcast|${spaceId}|${founder.deviceId}|${ts}|${eventsJson}`;
      const sig = await signCanonical(founder.privateKey, canonical);
      const tampered = JSON.stringify([{ post_id: 'post-mufa0666', title: 'Fake', event_date: '2026-12-31', public: true }]);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar-broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events_json: tampered, sender_id: founder.deviceId, signature: sig, timestamp: ts, public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_signature', 'error');
    });

    await check('5. gültiger Gründer-Nachweis → 200 ok', async () => {
      const ts = Date.now();
      const canonical = `calendar-broadcast|${spaceId}|${founder.deviceId}|${ts}|${eventsJson}`;
      const sig = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar-broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events_json: eventsJson, sender_id: founder.deviceId, signature: sig, timestamp: ts, public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      const data = await res.json();
      assertTrue(data.ok === true, 'ok');
    });

    // Aufgabe 366f: Der Feed darf NUR is_public = 1 herausgeben. Ein bösartiger/
    // alter Client könnte trotzdem nicht-öffentliche Events pushen — der Server
    // muss sie beim Abruf (Subscribe-Response UND JSON-Feed) unterdrücken, genau
    // wie der ICS-Feed. Wir pushen ein gemischtes Snapshot und prüfen beide Wege.
    await check('6. is_public-Filter: nur öffentliche Events im Feed', async () => {
      const mixed = [
        { post_id: 'post-mufa0002', title: 'Sommerfest', event_date: '2026-07-01', public: true },
        { post_id: 'post-mufa0003', title: 'Internes Treffen', event_date: '2026-07-02', description: 'geheim', public: false },
      ];
      const mixedJson = JSON.stringify(mixed);
      const ts = Date.now();
      const canonical = `calendar-broadcast|${spaceId}|${founder.deviceId}|${ts}|${mixedJson}`;
      const sig = await signCanonical(founder.privateKey, canonical);
      const pushRes = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar-broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events_json: mixedJson, sender_id: founder.deviceId, signature: sig, timestamp: ts, public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(pushRes.status, 200, 'push status');

      // a) Subscribe-Response trägt nur das öffentliche Event.
      const subRes = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscribe`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-session-token': founderSession }, body: '{}',
      });
      assertEq(subRes.status, 200, 'subscribe status');
      const subData = await subRes.json();
      const subIds = (subData.events ?? []).map(e => e.post_id).sort();
      assertEq(JSON.stringify(subIds), JSON.stringify(['post-mufa0002']), 'subscribe events only public');

      // b) JSON-Feed über den Token trägt ebenfalls nur das öffentliche Event.
      const feedRes = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar-feed?token=${encodeURIComponent(subData.sub_token)}`);
      assertEq(feedRes.status, 200, 'feed status');
      const feedData = await feedRes.json();
      const feedIds = (feedData.events ?? []).map(e => e.post_id).sort();
      assertEq(JSON.stringify(feedIds), JSON.stringify(['post-mufa0002']), 'feed events only public');

      // c) 3399a: the members-only event is not even stored on the server.
      const ro = new Database(TEST_DB, { readonly: true, fileMustExist: true });
      try {
        const stored = ro.prepare('SELECT post_id FROM calendar_feed WHERE space_id = ? ORDER BY post_id').all(spaceId).map(r => r.post_id);
        assertEq(JSON.stringify(stored), JSON.stringify(['post-mufa0002']), 'only public events stored');
      } finally { ro.close(); }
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
