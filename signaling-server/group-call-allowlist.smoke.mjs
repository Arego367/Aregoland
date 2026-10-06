// Smoke-Test für 11.12 — Gruppen-Anruf-Gate am Signaling-Server.
//
// Ein Gruppen-Call nutzt den space-call-Pfad mit virtueller Space-Id
// `group:<callId>` (Raum `space-call:group:<callId>`) OHNE Haus-Bindung.
// Statt der Gründer-publizierten Haus-Allowlist gilt eine vom ERSTEN Joiner
// (Ersteller) mitgeschickte Geräte-Id-Allowlist, die nur im RAM am Call-Objekt
// lebt und mit dem Call stirbt (eiserne Regel: keine Persistenz, keine Logs).
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch
// und prüft:
//  1. Ersteller (signiert) + Allowlist → space_call_joined.
//  2. Gelistetes Mitglied (signiert, ohne eigene Liste) → joint.
//  3. Nicht-Gelisteter (signiert) → space_call_error: not_invited.
//  4. Anti-Hijack: Nicht-Gelisteter schickt am LAUFENDEN Call eine eigene
//     Allowlist mit sich selbst → wird ignoriert → not_invited.
//  5. Frischer group-Raum OHNE Allowlist → space_call_error: allowlist_required.
//  6. Ersteller OHNE Signatur → space_call_error: ownership_required.
//  4b. Kick (2950g): der Moderator wirft das Mitglied hinaus → es bekommt
//     space_call_kicked und darf demselben Call NICHT wieder beitreten
//     (not_invited) — der Kick nimmt es auch aus der Allowlist.
//  7. Call-Ende (alle Sockets zu) → Raum-Objekt weg; ein neuer Erst-Joiner
//     erstellt mit frischer Liste einen NEUEN Call (alte Raum-Id ist wertlos).
//
// Lauf: `node signaling-server/group-call-allowlist.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('group-call-allowlist-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (err) { failures++; console.log(`  ✗ ${name}\n      ${err.message}`); }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: erwartet ${JSON.stringify(expected)}, war ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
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

// Öffnet eine WS, meldet sich an (signiert oder nicht) + joint den group-call-
// Raum, sammelt die Server-Antworten. keepOpen hält den Socket offen (Ersteller
// muss im Call bleiben, sonst stirbt das Call-Objekt vor den Folge-Checks).
async function joinGroupCall(callSpaceId, identity, { signed = true, allowedDeviceIds = null, keepOpen = false } = {}) {
  return new Promise((resolveP) => {
    const ws = new WebSocket(WS_URL);
    const log = [];
    const done = () => { if (!keepOpen) { try { ws.close(); } catch {} } resolveP({ log, ws }); };
    let joined = false;
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      log.push(m);
      if (m.type === 'auth_ok' && !joined) {
        joined = true;
        const msg = { type: 'join', room: `space-call:${callSpaceId}` };
        if (allowedDeviceIds) msg.allowedDeviceIds = allowedDeviceIds;
        ws.send(JSON.stringify(msg));
      }
    });
    ws.on('error', () => {});
    ws.on('open', async () => {
      const authMsg = { type: 'auth', deviceId: identity.deviceId };
      if (signed) {
        const ts = Date.now();
        authMsg.signature = await signCanonical(identity.privateKey, `${identity.deviceId}auth${ts}`);
        authMsg.timestamp = ts;
        authMsg.publicKeyJwk = identity.publicKeyJwk;
      }
      ws.send(JSON.stringify(authMsg));
      setTimeout(done, 800);
    });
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

  const openSockets = [];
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

    const creator = await generateIdentity();
    const member = await generateIdentity();
    const outsider = await generateIdentity();
    const callSpaceId = 'group:0123456789abcdef01234567';

    // ── 1. Ersteller mit Allowlist → joint ───────────────────────────────────
    await check('Ersteller (signiert) + Allowlist → space_call_joined', async () => {
      const { log, ws } = await joinGroupCall(callSpaceId, creator, {
        signed: true,
        allowedDeviceIds: [creator.deviceId, member.deviceId],
        keepOpen: true,
      });
      openSockets.push(ws);
      assertTrue(log.some(m => m.type === 'space_call_joined'), 'space_call_joined erwartet');
      assertTrue(!log.some(m => m.type === 'space_call_error'), 'kein space_call_error erwartet');
    });

    // ── 2. Gelistetes Mitglied → joint ───────────────────────────────────────
    await check('Gelistetes Mitglied (signiert) → space_call_joined', async () => {
      const { log, ws } = await joinGroupCall(callSpaceId, member, { signed: true, keepOpen: true });
      openSockets.push(ws);
      const joinedMsg = log.find(m => m.type === 'space_call_joined');
      assertTrue(!!joinedMsg, 'space_call_joined erwartet');
      assertTrue(joinedMsg.participants.includes(creator.deviceId), 'Ersteller im Roster erwartet');
      assertEq(joinedMsg.sfuAvailable, false, 'kein SFU bei Gruppen-Calls');
    });

    // ── 3. Nicht-Gelisteter → not_invited ────────────────────────────────────
    // 1197: eigene Kennung statt `not_a_member`. Der HAUS-Fall heißt weiter so
    // und schweigt seither (er verriete einen stillen Rauswurf); der
    // Gruppen-Anruf hat kein Haus, verrät darum nichts und darf seinen Grund
    // behalten (P14: ein „geht nicht" ohne Grund ist keine Antwort).
    await check('Nicht-Gelisteter (signiert) → not_invited', async () => {
      const { log } = await joinGroupCall(callSpaceId, outsider, { signed: true });
      const err = log.find(m => m.type === 'space_call_error');
      assertTrue(!!err, 'space_call_error erwartet');
      assertEq(err.error, 'not_invited', 'error');
      assertTrue(!log.some(m => m.type === 'space_call_joined'), 'kein Join erwartet');
    });

    // ── 4. Anti-Hijack: eigene Liste am laufenden Call wird ignoriert ────────
    await check('Anti-Hijack: eigene Allowlist späterer Joiner wird ignoriert', async () => {
      const { log } = await joinGroupCall(callSpaceId, outsider, {
        signed: true,
        allowedDeviceIds: [outsider.deviceId],
      });
      const err = log.find(m => m.type === 'space_call_error');
      assertTrue(!!err, 'space_call_error erwartet');
      assertEq(err.error, 'not_invited', 'error');
    });

    // ── 4b. Kick nimmt das Gerät aus der Allowlist (2950g) ───────────────────
    await check('Kick → space_call_kicked; Wieder-Beitritt → not_invited', async () => {
      const [creatorWs, memberWs] = openSockets;
      const memberLog = [];
      memberWs.on('message', (raw) => { try { memberLog.push(JSON.parse(raw.toString())); } catch {} });
      creatorWs.send(JSON.stringify({ type: 'space_call_kick', spaceId: callSpaceId, targetId: member.deviceId }));
      await new Promise((r) => setTimeout(r, 400));
      assertTrue(memberLog.some(m => m.type === 'space_call_kicked' && m.targetId === member.deviceId), 'space_call_kicked erwartet');
      const { log } = await joinGroupCall(callSpaceId, member, { signed: true });
      const err = log.find(m => m.type === 'space_call_error');
      assertTrue(!!err, 'space_call_error erwartet');
      assertEq(err.error, 'not_invited', 'error');
      assertTrue(!log.some(m => m.type === 'space_call_joined'), 'kein Wieder-Beitritt erwartet');
    });

    // ── 5. Frischer Raum ohne Allowlist → allowlist_required ─────────────────
    await check('Frischer group-Raum ohne Allowlist → allowlist_required', async () => {
      const { log } = await joinGroupCall('group:ffffffffffffffffffffffff', outsider, { signed: true });
      const err = log.find(m => m.type === 'space_call_error');
      assertTrue(!!err, 'space_call_error erwartet');
      assertEq(err.error, 'allowlist_required', 'error');
    });

    // ── 6. Ohne Signatur → ownership_required ────────────────────────────────
    await check('Ohne Eigentums-Nachweis → ownership_required', async () => {
      const { log } = await joinGroupCall('group:eeeeeeeeeeeeeeeeeeeeeeee', creator, {
        signed: false,
        allowedDeviceIds: [creator.deviceId],
      });
      const err = log.find(m => m.type === 'space_call_error');
      assertTrue(!!err, 'space_call_error erwartet');
      assertEq(err.error, 'ownership_required', 'error');
    });

    // ── 7. Call stirbt mit dem letzten Socket; Raum-Id danach neu belegbar ───
    await check('Call-Ende → Allowlist weg; neuer Erst-Joiner erstellt frisch', async () => {
      for (const ws of openSockets.splice(0)) { try { ws.close(); } catch {} }
      await new Promise((r) => setTimeout(r, 500));
      const { log, ws } = await joinGroupCall(callSpaceId, outsider, {
        signed: true,
        allowedDeviceIds: [outsider.deviceId],
      });
      try { ws.close(); } catch {}
      assertTrue(log.some(m => m.type === 'space_call_joined'), 'frische Erstellung erwartet (alter Call ist tot)');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    for (const ws of openSockets) { try { ws.close(); } catch {} }
    child.kill('SIGTERM');
  }

  console.log(failures === 0 ? '\nALLE CHECKS BESTANDEN' : `\n${failures} CHECKS FEHLGESCHLAGEN`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => { console.error(err); process.exit(1); });
