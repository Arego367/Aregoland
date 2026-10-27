// Smoke test for 3791 — the house calendar no longer lies on our server.
//
// Until 3791 the founder pushed the house's public events to
// POST /spaces/:id/calendar-broadcast (signed, 155b) into `calendar_feed`, and
// third-party calendar apps read them at GET /spaces/:id/calendar.ics?token=…
// (1161); the app subscribed to houses through /subscribe and /calendar-feed.
// Aras 3400fd: Aregoland keeps nothing of houses — the events go to the
// house's node, which serves `<page address>/calendar.ics` itself (card 6.54).
// Since 3791's second step (3791q) none of the old addresses exists any more.
//
// Checked:
//   1. a valid founder-signed snapshot → plain 404, and the old tables and
//      columns are gone from the database.
//   2. the old ICS address → 404 (GET and HEAD), no redirect anywhere.
//   3. every other old calendar address (caldav-token, subscribe,
//      calendar-feed, the guardian's approve-calendar-subscription) → 404.
//
// Run: `node signaling-server/calendar-broadcast-auth.smoke.mjs`.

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
    // Schlüssel geprüft — der Gründer muss online sein (Erwachsener, fsk 18).
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }, { fsk: 18 }));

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

    await check('1. founder-signed snapshot → 404, old tables and columns gone', async () => {
      const ts = Date.now();
      const canonical = `calendar-broadcast|${spaceId}|${founder.deviceId}|${ts}|${eventsJson}`;
      const sig = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar-broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events_json: eventsJson, sender_id: founder.deviceId, signature: sig, timestamp: ts, public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 404, 'status');
      const ro = new Database(TEST_DB, { readonly: true, fileMustExist: true });
      try {
        const tables = ro.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('calendar_feed', 'calendar_subscriptions')`).all();
        assertEq(tables.length, 0, 'old calendar tables');
        const cols = ro.prepare(`PRAGMA table_info(public_spaces)`).all().map((c) => c.name);
        for (const c of ['caldav_token', 'caldav_last_ts', 'calendar_broadcast_ts']) assertTrue(!cols.includes(c), `public_spaces.${c} is gone`);
      } finally { ro.close(); }
    });

    await check('2. old ICS address → 404, no redirect', async () => {
      const url = `${BASE}/spaces/${encodeURIComponent(spaceId)}/calendar.ics?token=${'a'.repeat(32)}`;
      const res = await fetch(url, { redirect: 'manual' });
      assertEq(res.status, 404, 'GET status');
      assertTrue(!res.headers.get('location'), 'no Location header');
      const head = await fetch(url, { method: 'HEAD', redirect: 'manual' });
      assertEq(head.status, 404, 'HEAD status');
    });

    await check('3. the other old calendar addresses → 404', async () => {
      const sid = encodeURIComponent(spaceId);
      const json = { 'Content-Type': 'application/json' };
      const body = JSON.stringify({ gruender_id: founder.deviceId, timestamp: Date.now() });
      const calls = [
        ['GET', `/spaces/${sid}/caldav-token?gruender_id=${encodeURIComponent(founder.deviceId)}`],
        ['POST', `/spaces/${sid}/caldav-token`, body],
        ['DELETE', `/spaces/${sid}/caldav-token`, body],
        ['POST', `/spaces/${sid}/subscribe`, '{}'],
        ['DELETE', `/spaces/${sid}/subscribe/${'b'.repeat(32)}`],
        ['GET', `/spaces/${sid}/calendar-feed?token=${'b'.repeat(32)}`],
        ['POST', '/child-settings/approve-calendar-subscription', JSON.stringify({ parent_id: founder.deviceId, child_id: founder.deviceId, space_id: spaceId, signature: 'x', timestamp: new Date().toISOString() })],
      ];
      for (const [method, path, b] of calls) {
        const res = await fetch(`${BASE}${path}`, { method, headers: b ? json : undefined, body: b, redirect: 'manual' });
        assertEq(res.status, 404, `${method} ${path.split('?')[0]}`);
      }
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
