// Smoke-Test für Aufgabe 343b — /contact-share ist eigentümer-pflichtig.
//
// Die Kontakt-Empfehlung („Teilen", Weg A) liefert (wie /contact-request,
// Aufgabe 306) nur mit Eigentümer-Nachweis: ECDSA-Signatur über
// `contact-share|<senderId>|<targetId>|<ts>` (±5 min gegen Replay), geprüft über
// den selbst-zertifizierenden Public-Key (deriveDeviceIdFromJwk) bzw. den
// Verzeichnis-Schlüssel. Plus Rate-Limit 10/min pro Sender. So kann niemand mit
// fremder Arego-ID Empfehlungs-Spam unter falschem Namen verschicken.
//
// Geprüft wird:
//   1. fehlende empfohlene Karte → 400 invalid_recommended.
//   2. unsigniert                → 401 signature_required, keine Lieferung.
//   3. fremde/falsche Signatur   → 401 invalid_signature.
//   4. veralteter Zeitstempel    → 401 timestamp_skew.
//   5. gültiger Nachweis         → 202 (buffered, da Ziel offline).
//   6. über dem Limit (11. Call) → 429 rate_limit.
//   7. ein Kind unter 12 mit Verwalter → 403 child_locked; ab 12 → 202 (2943 C MED 6).
//   8. 3409: die Klartext-Karte (`recommended`) geht noch durch, aber gezählt —
//      die Zeile `legacy contact-share-plaintext` steht im Server-Log.
//
// 2943 (B): plus the shared cases of `test-contact-route-cases.mjs` — banned
// sender, stranger switch, forged relay over `inbox:`, malformed percent path.
//
// Lauf: `node signaling-server/contact-share-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { online, makeIdentity, signChildLink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { runContactRouteCases, ROUTE_CASES_ENV } from './test-contact-route-cases.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('contact-share-smoke.db');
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

// 2943 (step C MED 6, 3041l): a guardian (confirmed adult) and a child for
// the locked-child case; the guardian's level stands in the hand list.
const lockGuardian = await makeIdentity();
const lockChild = await makeIdentity();

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...ROUTE_CASES_ENV,
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ ...JSON.parse(ROUTE_CASES_ENV.AREGOLAND_ACCOUNT_FSK), [lockGuardian.id]: 18 }),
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

    const alice = await generateIdentity();   // der Empfehlende
    const mallory = await generateIdentity();  // Angreifer ohne Alices Schlüssel

    // 374: signierte HTTP-Anfragen werden gegen den live im WS-Login bewiesenen
    // Schlüssel geprüft. Nur Alice signiert gültig (sie ist die Absenderin im
    // payload) — sie muss online sein (Erwachsene, fsk 18). Mallory ist der
    // Angreifer und bleibt offline; seine Fälschung scheitert ohnehin an Alices
    // selbst-zertifizierendem Schlüssel.
    sockets.push(await online(TEST_PORT, { id: alice.deviceId, jwk: alice.publicKeyJwk, priv: alice.privateKey }, { fsk: 18 }));
    const victim = 'AC-SMOKE-VICTIM';          // Ziel-Inbox (offline → buffered)
    const recommended = { deviceId: 'AC-REC-OMMEND', displayName: 'Charlie' };
    const payload = encodeSharePayload(alice);
    const url = `${BASE}/contact-share/${encodeURIComponent(victim)}`;

    await check('contact-share: ohne empfohlene Karte → 400 invalid_recommended', async () => {
      const ts = Date.now();
      const canonical = `contact-share|${alice.deviceId}|${victim}|${ts}`;
      const sig = await signCanonical(alice.privateKey, canonical);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 400, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_recommended', 'error');
    });

    await check('contact-share: unsigniert → 401 signature_required', async () => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, recommended }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'signature_required', 'error');
    });

    await check('contact-share: fremde Signatur → 401 invalid_signature', async () => {
      const ts = Date.now();
      const canonical = `contact-share|${alice.deviceId}|${victim}|${ts}`;
      const sig = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, recommended, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'invalid_signature', 'error');
    });

    await check('contact-share: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000;
      const canonical = `contact-share|${alice.deviceId}|${victim}|${ts}`;
      const sig = await signCanonical(alice.privateKey, canonical);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, recommended, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 401, 'status');
      const data = await res.json().catch(() => ({}));
      assertEq(data.error, 'timestamp_skew', 'error');
    });

    await check('contact-share: gültiger Nachweis → 202 (live-only, Ziel offline → nicht zugestellt)', async () => {
      // 371d: Live-only — Ziel offline → 202 ohne Zustellung, ohne Puffern.
      const ts = Date.now();
      const canonical = `contact-share|${alice.deviceId}|${victim}|${ts}`;
      const sig = await signCanonical(alice.privateKey, canonical);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload, recommended, signature: sig, timestamp: ts }),
      });
      assertEq(res.status, 202, 'status');
      const data = await res.json();
      // 1377f: ohne Grund für das Paar (hier: nur ein Schlüssel, keine Beziehung)
      // sagt der Server nicht, ob zugestellt wurde — `null` statt `false`.
      assertEq(data.delivered, null, 'delivered (ohne Grund: keine Auskunft)');
      assertEq(data.buffered, false, 'buffered (live-only)');
    });

    await check('contact-share: Klartext-Karte wird gezählt (3409)', async () => {
      await new Promise((r) => setTimeout(r, 100));
      const log = childOutput.map(([, l]) => l).join('');
      assertTrue(/legacy contact-share-plaintext accepted: \d+ since start/.test(log), 'Zähler-Zeile im Server-Log');
    });

    await check('contact-share: über dem Limit (11. Call) → 429', async () => {
      let last;
      for (let i = 0; i < 10; i++) {
        const ts = Date.now();
        const canonical = `contact-share|${alice.deviceId}|${victim}|${ts}`;
        const sig = await signCanonical(alice.privateKey, canonical);
        last = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payload, recommended, signature: sig, timestamp: ts }),
        });
      }
      assertEq(last.status, 429, 'letzter Call über Limit');
      const data = await last.json().catch(() => ({}));
      assertEq(data.error, 'rate_limit', 'error');
    });

    // 2943 (step C MED 6, 3041l): a locked child recommends nobody — the app
    // hides the button, the server says it a second time. From 12 the child
    // decides itself and the recommendation goes through.
    await check('contact-share: ein Kind unter 12 mit Verwalter → 403 child_locked; ab 12 → 202', async () => {
      sockets.push(await online(TEST_PORT, lockGuardian));
      sockets.push(await online(TEST_PORT, lockChild, { fsk: 0 }));
      const link = await fetch(`${BASE}/child-link`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(await signChildLink(lockChild, lockGuardian)),
      });
      assertEq(link.status, 200, 'Aufbau: /child-link');
      const target = 'AC-SMOKE-LOCK-TARGET';
      const share = async () => {
        const ts = Date.now();
        const sig = await signCanonical(lockChild.priv, `contact-share|${lockChild.id}|${target}|${ts}`);
        return fetch(`${BASE}/contact-share/${encodeURIComponent(target)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payload: encodeSharePayload({ deviceId: lockChild.id, publicKeyJwk: lockChild.jwk }), recommended, signature: sig, timestamp: ts }),
        });
      };
      const locked = await share();
      assertEq(locked.status, 403, 'unter 12: status');
      assertEq((await locked.json().catch(() => ({}))).error, 'child_locked', 'unter 12: error');
      const sdb = new Database(TEST_DB);
      try { sdb.prepare('UPDATE user_auth SET fsk_stufe = 12 WHERE device_id = ?').run(lockChild.id); } finally { sdb.close(); }
      assertEq((await share()).status, 202, 'ab 12: die Empfehlung geht durch (Gegenprobe)');
    });

    // 2943 (B): the shared cases (see the head of test-contact-route-cases.mjs).
    await runContactRouteCases({ base: BASE, port: TEST_PORT, route: 'contact-share', check, assertEq, assertTrue });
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
