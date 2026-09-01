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
// DIE BAUFORM, die das erfüllt: Der Riegel sitzt an der TOKEN-ABFRAGE, nicht als
// eigener Zweig. Ein gesperrter Absender bekommt damit Wort für Wort dieselbe
// Antwort wie bei einem Ziel, das gar keine Weckrufe angemeldet hat
// (`{ok:true, pushed:0, reason:"no_tokens"}`) — und das ist der häufigste
// Normalfall überhaupt (Desktop, Push nie erlaubt). Es gibt also keinen Zustand,
// aus dem sich „ich bin gesperrt" ablesen ließe.
//
// Geprüft wird:
//   1. Vor der Sperre: Weckruf an ein Ziel MIT Token → Antwort OHNE `reason`.
//   2. Ein Ziel OHNE Token → `reason: "no_tokens"` (die Vergleichs-Antwort).
//   3. Nach der Sperre: der Gesperrte bekommt BYTE-GLEICH die Antwort aus (2).
//   4. Ein Unbeteiligter ist davon nicht betroffen.
//   5. Dasselbe für den Anruf-Weckruf (`/push/call`) — im Browser baut der
//      Service Worker die Anruf-Meldung und kennt die Sperr-Liste nicht.
//   6. Der Selbst-Test (`test: true`, an das EIGENE Gerät) läuft weiter.
//   7. Nach dem Aufheben ist alles wie vorher.
//
// Lauf: `node signaling-server/block-silences-push.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { subtle } from 'crypto';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('block-silences-push-smoke.db');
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

async function signCanonical(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}

/** Ein Web-Push-Abo anmelden — reicht, damit das Ziel „Tokens hat". */
async function registerPush(id) {
  const token = JSON.stringify({
    endpoint: `https://push.example/${id.id}`,
    keys: { p256dh: 'BOTest', auth: 'AuthTest' },
  });
  const timestamp = Date.now();
  const signature = await signCanonical(id.priv, id.id + token + timestamp);
  const res = await fetch(`${BASE}/push/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: id.id, token, provider: 'webpush', signature, timestamp, public_key_jwk: id.jwk }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function wakeup(sender, targetId, extra = {}) {
  const timestamp = Date.now();
  const signature = await signCanonical(sender.priv, sender.id + targetId + timestamp);
  const res = await fetch(`${BASE}/push/wakeup`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device_id: sender.id, target_device_id: targetId, signature, timestamp,
      kind: 'message', public_key_jwk: sender.jwk, ...extra,
    }),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function callPush(caller, targetId) {
  const timestamp = Date.now();
  const room = [caller.id, targetId].sort().join(':');
  const signature = await signCanonical(caller.priv, caller.id + targetId + room + timestamp);
  const res = await fetch(`${BASE}/push/call`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      device_id: caller.id, target_device_id: targetId, room, signature, timestamp,
      public_key_jwk: caller.jwk, callType: 'audio',
    }),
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
    await check('Ziel OHNE Weckruf-Abo → reason "no_tokens" (die Vergleichs-Antwort)', async () => {
      const { status, data } = await wakeup(blocked, silent.id);
      assertEq(status, 200, 'status');
      assertEq(data.reason, 'no_tokens', 'reason');
      noTokensBody = JSON.stringify(data);
    });

    await check('Vor der Sperre: Weckruf an das Opfer → Antwort OHNE reason (Tokens vorhanden)', async () => {
      const { status, data } = await wakeup(blocked, victim.id);
      assertEq(status, 200, 'status');
      assertEq(data.ok, true, 'ok');
      assertEq(data.reason, undefined, 'reason');
    });

    await check('Sperre setzen → 200', async () => {
      const { status, data } = await setContactBan(victim, blocked.id);
      assertEq(status, 200, 'status');
      assertEq(data.ok, true, 'ok');
    });

    await check('Nach der Sperre: der Gesperrte weckt niemanden mehr', async () => {
      const { status, data } = await wakeup(blocked, victim.id);
      assertEq(status, 200, 'status');
      assertEq(data.reason, 'no_tokens', 'reason');
    });

    await check('… und zwar BYTE-GLEICH wie bei einem Ziel ohne Weckruf-Abo (kein ableitbarer Unterschied)', async () => {
      const { data } = await wakeup(blocked, victim.id);
      assertEq(JSON.stringify(data), noTokensBody, 'Antwort-Rumpf');
    });

    await check('Der Unbeteiligte weckt weiter (die Sperre gilt nur für den Gesperrten)', async () => {
      const { status, data } = await wakeup(mallory, victim.id);
      assertEq(status, 200, 'status');
      assertEq(data.reason, undefined, 'reason');
    });

    await check('Anruf-Weckruf: der Gesperrte klingelt nicht mehr durch', async () => {
      const { status, data } = await callPush(blocked, victim.id);
      assertEq(status, 200, 'status');
      assertEq(data.reason, 'no_tokens', 'reason');
    });

    await check('Anruf-Weckruf: der Unbeteiligte schon', async () => {
      const { status, data } = await callPush(mallory, victim.id);
      assertEq(status, 200, 'status');
      assertEq(data.reason, undefined, 'reason');
    });

    await check('Der Selbst-Test an das EIGENE Gerät läuft weiter (er kann keine Sperre treffen)', async () => {
      const { status, data } = await wakeup(victim, victim.id, { test: true });
      assertEq(status, 200, 'status');
      assertEq(data.ok, true, 'ok');
      assertEq(data.reason, undefined, 'reason');
    });

    await check('Nach dem Aufheben ist alles wie vorher', async () => {
      const rev = await revokeContactBan(victim, blocked.id);
      assertEq(rev.status, 200, 'revoke status');
      const { status, data } = await wakeup(blocked, victim.id);
      assertEq(status, 200, 'status');
      assertEq(data.reason, undefined, 'reason');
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
