// Smoke-Test für Aufgabe 1197 — eine Sperre hält auch den LÄRM raus.
//
// Befund aus 1197d: Wer jemanden sperrte, bekam von genau dieser Person weiter
// „Neue Nachricht"-Meldungen. Die Nachricht selbst kam nie an (das Gerät des
// Sperrenden wirft sie vor dem Entschlüsseln weg), aber der Weck-Ruf davor ging
// durch — er fragte die Sperre nicht ab. Das ist die Sorte Sperre, die sich
// falsch anfühlt: sie hält den Inhalt raus und den Lärm nicht.
//
// DIE BEDINGUNG (CEO, 1197f): „Für den Absender muss alles gleich aussehen,
// gleiche Antwort und gleiches Zeitverhalten. Ein Wakeup, der bei Gesperrten
// anders antwortet oder schneller zurückkommt, ist ein größeres Loch als das,
// was wir stopfen."
//
// DIE BAUFORM, die das erfüllt: Beim Weckruf antwortet der Server einem
// fremden Absender seit 1763 VOR der Token-Abfrage und vor der Sperr-Frage —
// immer dasselbe `{ok:true}`. Es gibt nur einen Zweig, also keinen Zustand, aus
// dem sich „ich bin gesperrt" ablesen ließe. Der Riegel selbst sitzt weiter an
// der Token-Abfrage: ob ein Push rausgeht, misst darum dieser Lauf an einem
// lokalen Push-Endpunkt, nicht an der Antwort.
//
// Geprüft wird:
//   1. Vor der Sperre: Weckruf an das Opfer → Push kommt am Endpunkt an.
//   2. Ein Ziel OHNE Token → die Vergleichs-Antwort.
//   3. Nach der Sperre: KEIN Push, und die Antwort ist BYTE-GLEICH die aus (2).
//   4. Ein Unbeteiligter ist davon nicht betroffen.
//   5. Dasselbe für den Anruf-Weckruf (`/push/call`) — im Browser baut der
//      Service Worker die Anruf-Meldung und kennt die Sperr-Liste nicht.
//   6. Der Selbst-Test (`test: true`, an das EIGENE Gerät) läuft weiter.
//   7. Nach dem Aufheben ist alles wie vorher.
//
// Lauf: `node signaling-server/block-silences-push.smoke.mjs`.

import { spawn } from 'child_process';
import { createServer } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { subtle, createECDH, randomBytes } from 'crypto';
import { makeIdentity, online, pushSignedStringV2 } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('block-silences-push-smoke.db');
const TEST_PORT = await smokePort();
const MOCK_PORT = await smokePort();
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

async function signCanonical(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

// Der lokale Push-Endpunkt: zählt, was bei ihm ankommt. Er entschlüsselt nicht —
// hier zählt nur OB, nicht WAS (das prüft web-push-vapid.smoke.mjs).
const arrivals = [];
const mock = createServer((req, res) => {
  req.resume();
  req.on('end', () => { arrivals.push(req.url); res.writeHead(201); res.end(); });
});

/** Wie viele Pushes kommen binnen `ms` am Endpunkt an? Zählt ab JETZT. */
async function pushesWithin(fn, ms = 800) {
  arrivals.length = 0;
  const out = await fn();
  await new Promise((r) => setTimeout(r, ms));
  return { ...out, pushes: arrivals.length };
}

/** Ein Web-Push-Abo anmelden, das auf den lokalen Endpunkt zeigt. */
async function registerPush(id) {
  const ua = createECDH('prime256v1'); ua.generateKeys();
  const token = JSON.stringify({
    endpoint: `http://127.0.0.1:${MOCK_PORT}/push/${id.id}`,
    keys: {
      p256dh: ua.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  });
  const timestamp = Date.now();
  const signature = await signCanonical(id.priv, pushSignedStringV2('push-register', [id.id, 'webpush', timestamp, token]));
  const res = await fetch(`${BASE}/push/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: id.id, token, provider: 'webpush', signature, timestamp, sig_v: 2, public_key_jwk: id.jwk }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function wakeup(sender, targetId, extra = {}) {
  const timestamp = Date.now();
  const signature = await signCanonical(sender.priv, pushSignedStringV2('push-wakeup',
    [sender.id, targetId, timestamp, 'message', extra.test === true ? '1' : '0', 0]));
  const res = await fetch(`${BASE}/push/wakeup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device_id: sender.id, target_device_id: targetId, signature, timestamp, sig_v: 2,
      kind: 'message', public_key_jwk: sender.jwk, ...extra,
    }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function callPush(caller, targetId) {
  const timestamp = Date.now();
  const room = [caller.id, targetId].sort().join(':');
  const signature = await signCanonical(caller.priv, pushSignedStringV2('push-call', [caller.id, targetId, room, 'audio', timestamp]));
  const res = await fetch(`${BASE}/push/call`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device_id: caller.id, target_device_id: targetId, room, signature, timestamp, sig_v: 2,
      public_key_jwk: caller.jwk, callType: 'audio',
    }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

// 2943: the call-signal pushes (cancel / reject / accept) share one tail.
async function cancelPush(caller, targetId) {
  const timestamp = new Date().toISOString();
  const room = [caller.id, targetId].sort().join(':');
  const signature = await signCanonical(caller.priv, pushSignedStringV2('push-cancel', [caller.id, targetId, room, timestamp]));
  const res = await fetch(`${BASE}/push/cancel`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: caller.id, target_device_id: targetId, room, signature, timestamp, sig_v: 2, public_key_jwk: caller.jwk }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function setContactBan(blocker, targetId) {
  const timestamp = Date.now();
  const signature = await signCanonical(blocker.priv, `contact-ban-set|${blocker.id}|${targetId}|${timestamp}`);
  const res = await fetch(`${BASE}/contact-ban`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': blocker.id },
    body: JSON.stringify({ target_id: targetId, timestamp, signature, blocker_public_key_jwk: blocker.jwk }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function revokeContactBan(blocker, targetId) {
  const timestamp = Date.now();
  const signature = await signCanonical(blocker.priv, `contact-ban-revoke|${blocker.id}|${targetId}|${timestamp}`);
  const res = await fetch(`${BASE}/contact-ban/revoke`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': blocker.id },
    body: JSON.stringify({ target_id: targetId, timestamp, signature, blocker_public_key_jwk: blocker.jwk }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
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

  const sockets = [];
  await new Promise((r) => mock.listen(MOCK_PORT, r));
  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const victim = await makeIdentity();   // sperrt — sein Handy soll Ruhe haben
    const blocked = await makeIdentity();  // der Gesperrte
    const mallory = await makeIdentity();  // Unbeteiligter
    const silent = await makeIdentity();   // meldet NIE Weckrufe an (Vergleichsfall)

    sockets.push(await online(TEST_PORT, victim, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, blocked, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, mallory, { fsk: 18 }));

    await check('Weckruf-Abo des Opfers angemeldet', async () => {
      const { status, data } = await registerPush(victim);
      assertEq(status, 200, 'status');
      assertEq(data.ok, true, 'ok');
    });

    // Die Vergleichs-Antwort: ein Ziel, das gar keine Weckrufe angemeldet hat.
    // Genau so muss ein gesperrter Absender es später sehen.
    let noTokensBody = null;
    await check('Ziel OHNE Weckruf-Abo → die Vergleichs-Antwort, kein Push', async () => {
      const { status, data, pushes } = await pushesWithin(() => wakeup(blocked, silent.id));
      assertEq(status, 200, 'status');
      assertEq(pushes, 0, 'pushes');
      noTokensBody = JSON.stringify(data);
    });

    await check('Vor der Sperre: Weckruf an das Opfer → Push kommt an, Antwort gleich der Vergleichs-Antwort', async () => {
      const { status, data, pushes } = await pushesWithin(() => wakeup(blocked, victim.id));
      assertEq(status, 200, 'status');
      assertEq(pushes, 1, 'pushes');
      assertEq(JSON.stringify(data), noTokensBody, 'Antwort-Rumpf');
    });

    await check('Sperre setzen → 200', async () => {
      const { status, data } = await setContactBan(victim, blocked.id);
      assertEq(status, 200, 'status');
      assertEq(data.ok, true, 'ok');
    });

    await check('Nach der Sperre: der Gesperrte weckt niemanden mehr', async () => {
      const { status, pushes } = await pushesWithin(() => wakeup(blocked, victim.id));
      assertEq(status, 200, 'status');
      assertEq(pushes, 0, 'pushes');
    });

    await check('… und zwar BYTE-GLEICH wie bei einem Ziel ohne Weckruf-Abo (kein ableitbarer Unterschied)', async () => {
      const { data } = await wakeup(blocked, victim.id);
      assertEq(JSON.stringify(data), noTokensBody, 'Antwort-Rumpf');
    });

    await check('Der Unbeteiligte weckt weiter (die Sperre gilt nur für den Gesperrten)', async () => {
      const { status, pushes } = await pushesWithin(() => wakeup(mallory, victim.id));
      assertEq(status, 200, 'status');
      assertEq(pushes, 1, 'pushes');
    });

    // 2912v: /push/call answers EVERY caller the same `{ ok: true }` before it
    // asks anything about the target (the 1763 pattern) — no `reason`, no
    // `pushed`. What counts is what arrives at the push endpoint.
    let callAnswerBlocked = null;
    await check('Anruf-Weckruf: der Gesperrte klingelt nicht mehr durch', async () => {
      const { status, data, pushes } = await pushesWithin(() => callPush(blocked, victim.id));
      assertEq(status, 200, 'status');
      assertEq(pushes, 0, 'pushes');
      callAnswerBlocked = JSON.stringify(data);
    });

    await check('Anruf-Weckruf: der Unbeteiligte schon — mit derselben Antwort', async () => {
      const { status, data, pushes } = await pushesWithin(() => callPush(mallory, victim.id));
      assertEq(status, 200, 'status');
      assertEq(pushes, 1, 'pushes');
      assertEq(JSON.stringify(data), callAnswerBlocked, 'same answer as for the blocked caller');
    });

    await check('Der Selbst-Test an das EIGENE Gerät läuft weiter (er kann keine Sperre treffen)', async () => {
      const { status, data, pushes } = await pushesWithin(() => wakeup(victim, victim.id, { test: true }));
      assertEq(status, 200, 'status');
      assertEq(data.ok, true, 'ok');
      assertEq(data.reason, undefined, 'reason');
      assertEq(pushes, 1, 'pushes');
    });

    await check('Nach dem Aufheben ist alles wie vorher', async () => {
      const rev = await revokeContactBan(victim, blocked.id);
      assertEq(rev.status, 200, 'revoke status');
      const { status, pushes } = await pushesWithin(() => wakeup(blocked, victim.id));
      assertEq(status, 200, 'status');
      assertEq(pushes, 1, 'pushes');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    try { for (const s of sockets) s.close(); } catch {}
    child.kill('SIGTERM');
    mock.close();
    await new Promise((r) => setTimeout(r, 200));
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke runner crashed:', err);
  process.exit(2);
});
