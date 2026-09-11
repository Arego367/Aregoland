// Smoke-Test für Aufgabe 467b — Identitäts-Schlüssel-Lieferung an Beobachter,
// auch wenn das Ziel VERSTECKT ist (seit 469 der Default für ALLE Konten).
//
// Hintergrund: 374 liefert den self-zertifizierenden Identitäts-Schlüssel eines
// beobachteten Ziels live mit, damit ein Erstkontakt-Absender (kennt das Ziel nur
// aus dem Verzeichnis) den Namen für die Kontakt-Anfrage sealen kann (es gibt
// keinen Server-Schlüssel-Vorrat). Vor 467b gatete der Server diese Lieferung an
// `!hiddenPresenceUsers.has(target)` — seit 469 ist aber JEDER versteckt, also kam
// nie ein Schlüssel an: die Verzeichnis-Kontakt-Anfrage blieb ungesealt hängen
// ("ich sende die Anfrage, aber die kommt nie an"). Der Fix entkoppelt: sichtbarer
// Online-Status bleibt für Versteckte null, der Schlüssel eines ONLINE Ziels reist
// trotzdem mit.
//
// Geprüft (Server-Seite, die beiden Snapshot-Pfade, über die der Schlüssel
// tatsächlich beim Beobachter ankommt):
//   1. auth_ok-Snapshot: A meldet sich mit watchIds:[B] an → bekommt B's Schlüssel,
//      Status B = null (versteckt).
//   2. update_presence(hide)-Snapshot: A schickt erneut update_presence mit
//      watchIds:[B] → bekommt B's Schlüssel, Status null.
//
// 1377f: Der Schlüssel geht nur noch an einen Beobachter, für den der Server
// einen GRUND kennt. Hier ist es der Paar-Raum: B sitzt darin mit A, also hat
// B's App A als Chat. Ohne diesen Aufbau bekäme A gar nichts — das hält
// `presence-answer-gate.smoke.mjs` fest (H5), dieser Lauf prüft weiter nur,
// dass VERSTECKT kein Grund ist, den Schlüssel zu verweigern.
//
// Lauf: `node signaling-server/presence-key-hidden.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('presence-key-hidden-smoke.db');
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
  if (!cond) throw new Error(label);
}

// Wartet auf den nächsten presence_update mit keys ODER status zum Ziel.
function nextPresenceFor(ws, targetId, timeoutMs = 3000) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('timeout warten auf presence_update')), timeoutMs);
    const onMsg = (m) => {
      try {
        const msg = JSON.parse(m.toString());
        if (msg.type === 'presence_update' && msg.statuses && targetId in msg.statuses) {
          clearTimeout(t);
          ws.off('message', onMsg);
          res(msg);
        }
      } catch {}
    };
    ws.on('message', onMsg);
  });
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

    const alice = await makeIdentity({ idBytes: 12 }); // Beobachter/Sender
    const bob = await makeIdentity({ idBytes: 12 });   // Ziel (Verzeichnis-Treffer)

    // Bob ist online, aber VERSTECKT (469-Default).
    const bobWs = await online(TEST_PORT, bob, { hideOnlineStatus: true });
    sockets.push(bobWs);
    // 1377f: der Grund — Bob sitzt im Paar-Raum mit Alice (seine App hat sie als
    // Chat). Quittung abwarten, sonst fragt Alice, bevor der Grund steht.
    {
      const raum = [alice.id, bob.id].sort().join(':');
      const joined = new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('Aufbau: keine Quittung für den Paar-Raum')), 3000);
        bobWs.on('message', (m) => {
          try {
            const msg = JSON.parse(m.toString());
            if (msg.room === raum && (msg.type === 'joined' || msg.type === 'join_rejected')) {
              clearTimeout(t);
              msg.type === 'joined' ? res() : rej(new Error(`Aufbau: Paar-Raum abgewiesen (${msg.reason})`));
            }
          } catch {}
        });
      });
      bobWs.send(JSON.stringify({ type: 'join', roomId: raum, mux: true }));
      await joined;
    }

    await check('auth_ok: A beobachtet versteckten online B → Schlüssel kommt, Status null', async () => {
      const aliceWs = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
      sockets.push(aliceWs);
      await new Promise((res, rej) => { aliceWs.once('open', res); aliceWs.once('error', rej); });
      const authOkP = new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('timeout auth_ok')), 3000);
        aliceWs.on('message', (m) => {
          try { const msg = JSON.parse(m.toString()); if (msg.type === 'auth_ok') { clearTimeout(t); res(msg); } } catch {}
        });
      });
      const ts = Date.now().toString();
      const sig = await globalThis.crypto.subtle.sign(
        { name: 'ECDSA', hash: 'SHA-256' }, alice.priv,
        new TextEncoder().encode(alice.id + 'auth' + ts),
      );
      aliceWs.send(JSON.stringify({
        type: 'auth', deviceId: alice.id, publicKeyJwk: alice.jwk,
        signature: Buffer.from(sig).toString('base64'), timestamp: ts,
        watchIds: [bob.id], hideOnlineStatus: true, fsk_stufe: 18,
      }));
      const authOk = await authOkP;
      assertEq(authOk.statuses?.[bob.id] ?? null, null, 'Status des versteckten Ziels muss null sein');
      assertTrue(authOk.keys && authOk.keys[bob.id], 'Identitäts-Schlüssel von B muss im auth_ok mitkommen');
      assertEq(authOk.keys[bob.id].x, bob.jwk.x, 'gelieferter Schlüssel muss B gehören (x-Koordinate)');
    });

    await check('update_presence(hide)-Snapshot: erneutes Beobachten liefert B-Schlüssel, Status null', async () => {
      // Frische A-Verbindung, ohne watchIds — dann per update_presence nachfragen
      // (genau der Outbox-Weckruf-Pfad: hideOnlineStatus:true + watchIds:[B]).
      const aliceWs = await online(TEST_PORT, alice, { hideOnlineStatus: true });
      sockets.push(aliceWs);
      const updP = nextPresenceFor(aliceWs, bob.id);
      aliceWs.send(JSON.stringify({ type: 'update_presence', hideOnlineStatus: true, watchIds: [bob.id] }));
      const upd = await updP;
      assertEq(upd.statuses?.[bob.id] ?? null, null, 'Status des versteckten Ziels muss null bleiben');
      assertTrue(upd.keys && upd.keys[bob.id], 'Identitäts-Schlüssel von B muss im Snapshot mitkommen');
      assertEq(upd.keys[bob.id].x, bob.jwk.x, 'gelieferter Schlüssel muss B gehören (x-Koordinate)');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    for (const ws of sockets) { try { ws.close(); } catch {} }
    child.kill('SIGTERM');
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => { console.error(err); process.exit(1); });
