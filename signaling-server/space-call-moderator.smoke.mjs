// Smoke-Test für Aufgabe 202k — rollengebundene Raum-Call-Moderation.
//
// Aras-Entscheid (202k): „für jede Rolle soll seine Rechte bekommen, was er tut
// und was nicht — wie die es einstellen, ist uns egal." Wer im Call moderieren
// darf (mute/kick), entscheidet jetzt die Rolle (Recht `moderateCalls`), nicht
// mehr „erster Joiner gewinnt". Der Gründer publiziert die Moderatoren-Allowlist
// unter dem Sentinel-channel_id `__call_mod__` an `/space-channel-acl`; der Server
// gated `space_call_mute_remote`/`space_call_kick` dagegen und broadcastet die
// Moderatoren-Menge als `moderatorIds`. Fail-open auf „erster Joiner = Moderator",
// solange keine Mod-Allowlist publiziert ist.
//
// Bringt den Signaling-Server in einem Sub-Prozess hoch und prüft:
//  A. Fail-open: erster Joiner ist Moderator, kann muten; zweiter (kein Mod) nicht.
//  B. Rollengebunden: nur die ID in __call_mod__ ist Moderator — unabhängig von
//     der Join-Reihenfolge. Der erste Joiner OHNE Recht kann NICHT muten/kicken.
//
// Lauf: `node signaling-server/space-call-moderator.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { online, lineProof } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-call-moderator-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`); }
  catch (err) { failures++; console.log(`  ✗ ${name}\n      ${err.message}`); }
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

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
  // 374: Voll-Breite 96-Bit-ID (12 Bytes, 2-Byte-Gruppen) — Spiegel von
  // deriveDeviceIdFromJwk im Server; nur diese zertifiziert sich selbst.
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
async function canonicalAclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const bytes = new TextEncoder().encode(JSON.stringify(norm));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function publishAcl(spaceId, founder, acls, version) {
  const ts = Date.now();
  const aclsHash = await canonicalAclsHashHex(acls);
  const canonical = `space-channel-acl|${spaceId}|${founder.deviceId}|${version}|${aclsHash}|${ts}`;
  const signature = await signCanonical(founder.privateKey, canonical);
  return fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: founder.deviceId, version, timestamp: ts,
      acls, signature, gruender_public_key_jwk: founder.publicKeyJwk,
    }),
  });
}

// Öffnet eine WS, meldet sich signiert an und joint space-call:<spaceId>. Bleibt
// offen (für mute/kick-Befehle); löst nach space_call_joined/space_call_error auf.
function openMember(spaceId, identity) {
  const ws = new WebSocket(WS_URL);
  const log = [];
  let resolveJoin;
  const handle = {
    ws, log,
    send: (obj) => ws.send(JSON.stringify(obj)),
    received: (type) => log.some(m => m.type === type),
    joinedMsg: () => log.find(m => m.type === 'space_call_joined'),
    waitJoined: new Promise(r => { resolveJoin = r; }),
    close: () => { try { ws.close(); } catch {} },
  };
  let joined = false;
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    log.push(m);
    if (m.type === 'auth_ok' && !joined) {
      joined = true;
      ws.send(JSON.stringify({ type: 'join', room: `space-call:${spaceId}` }));
    }
    if (m.type === 'space_call_joined' || m.type === 'space_call_error') resolveJoin(m);
  });
  ws.on('error', () => {});
  ws.on('open', async () => {
    // 2955bs: Nachweis an genau diese Leitung gebunden (auth_v 3).
    const proof = await lineProof(ws, { id: identity.deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }, 'auth');
    ws.send(JSON.stringify({ type: 'auth', ...proof }));
  });
  return handle;
}

// 1130a: Identitäten VOR dem Server-Start — ein Haus gründet nur, wer FSK 18
// hat, und die Hand-Freischalt-Liste liest der Server beim Hochfahren ein.
const founder = await generateIdentity(); // Gründer (publiziert die ACLs)
const m1 = await generateIdentity();        // joint zuerst
const m2 = await generateIdentity();        // joint danach

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      // 2945o: every anchored house is gated by its level ({18}) — the call
      // members need a level, or the call door cuts them for their age.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [founder.deviceId]: 18, [m1.deviceId]: 18, [m2.deviceId]: 18 }),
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

    const openSpaceId = gebundeneHausKennung(founder.deviceId, 'smoke-202k-open'); // ohne MOD-Allowlist (fail-open); Beitritts-Liste hat es seit 1660
    const roleSpaceId = gebundeneHausKennung(founder.deviceId, 'smoke-202k-role'); // mit Mod-Allowlist = [m2]

    // 374: Der Gründer signiert HTTP-Anfragen (subscription + ACL-Publish). Der
    // Server prüft sie gegen den live im WS-Login bewiesenen Schlüssel — Gründer
    // online bringen und Socket bis Test-Ende offen halten.
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }, { fsk: 18 }));

    // 1660: Der BEITRITT haengt seit diesem Deckblatt an der Zugehoerigkeit und
    // ist fail-CLOSED — ein Haus ohne Anker und ohne `__call__`-Liste ist fuer
    // den Server nicht von einem erfundenen zu unterscheiden, und niemand kommt
    // mehr hinein. Der Gegenstand DIESES Laufs ist aber die MODERATIONS-Liste
    // (`__call_mod__`) und deren fail-open, nicht die Beitritts-Liste. Also
    // bekommt `openSpaceId` beides, was ein normales Haus hat — Anker und
    // `__call__` —, und laesst `__call_mod__` weg. Ohne diese Vorbereitung
    // wartete `waitJoined` unten unbegrenzt: die Abweisung ist STILL, es kommt
    // weder `space_call_joined` noch `space_call_error`.
    await check('setup 1660: openSpaceId verankern + __call__=[m1,m2], KEIN __call_mod__ → 200', async () => {
      const ts = Date.now();
      const signature = await signCanonical(founder.privateKey, `space-sub-init|${openSpaceId}|${founder.deviceId}|${ts}`);
      const anchor = await fetch(`${BASE}/spaces/${encodeURIComponent(openSpaceId)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertTrue(anchor.status === 200, `Anker-Status ${anchor.status}`);
      const res = await publishAcl(openSpaceId, founder, [{ channel_id: '__call__', reader_ids: [m1.deviceId, m2.deviceId] }], 1);
      assertTrue(res.status === 200, `ACL-Status ${res.status}`);
    });

    // ── A. Fail-open: erster Joiner = Moderator ──────────────────────────────
    await check('fail-open: erster Joiner (m1) ist Moderator (moderatorIds=[m1])', async () => {
      const a = openMember(openSpaceId, m1);
      await a.waitJoined;
      const jm = a.joinedMsg();
      assertTrue(!!jm, 'space_call_joined erwartet');
      assertTrue(Array.isArray(jm.moderatorIds) && jm.moderatorIds.length === 1 && jm.moderatorIds[0] === m1.deviceId,
        `moderatorIds=[m1] erwartet, war ${JSON.stringify(jm.moderatorIds)}`);
      a.close();
    });

    await check('fail-open: m1 (Moderator) mutet m2 → m2 erhält muted; m2 (kein Mod) mutet m1 → KEINE Wirkung', async () => {
      const a = openMember(openSpaceId, m1); await a.waitJoined;
      const b = openMember(openSpaceId, m2); await b.waitJoined;
      await sleep(200);
      // m1 ist Moderator (erster Joiner) → mute auf m2 kommt an.
      a.send({ type: 'space_call_mute_remote', spaceId: openSpaceId, targetId: m2.deviceId, track: 'audio' });
      await sleep(250);
      assertTrue(b.received('space_call_muted_by_moderator'), 'm2 sollte muted erhalten (m1 ist Moderator)');
      // m2 ist NICHT Moderator → mute auf m1 wird verworfen.
      b.send({ type: 'space_call_mute_remote', spaceId: openSpaceId, targetId: m1.deviceId, track: 'audio' });
      await sleep(250);
      assertTrue(!a.received('space_call_muted_by_moderator'), 'm1 darf NICHT muted werden (m2 ist kein Moderator)');
      a.close(); b.close();
      await sleep(150);
    });

    // ── Mod-Allowlist publizieren: Beitritt offen für m1+m2, Moderation nur m2 ─
    await check('setup: subscription init (Founder-Anker) → 200', async () => {
      const ts = Date.now();
      const signature = await signCanonical(founder.privateKey, `space-sub-init|${roleSpaceId}|${founder.deviceId}|${ts}`);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(roleSpaceId)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertTrue(res.status === 200, `status ${res.status}`);
    });

    await check('publish: __call__=[m1,m2] (Beitritt) + __call_mod__=[m2] (Moderation) → 200', async () => {
      const acls = [
        { channel_id: '__call__', reader_ids: [m1.deviceId, m2.deviceId] },
        { channel_id: '__call_mod__', reader_ids: [m2.deviceId] },
      ];
      const res = await publishAcl(roleSpaceId, founder, acls, 1);
      assertTrue(res.status === 200, `status ${res.status}`);
    });

    // ── B. Rollengebunden: nur m2 (in __call_mod__) ist Moderator ────────────
    await check('role: m1 (erster Joiner, kein moderateCalls) ist NICHT Moderator (moderatorIds leer)', async () => {
      const a = openMember(roleSpaceId, m1);
      await a.waitJoined;
      const jm = a.joinedMsg();
      assertTrue(!!jm, 'space_call_joined erwartet');
      assertTrue(Array.isArray(jm.moderatorIds) && !jm.moderatorIds.includes(m1.deviceId),
        `moderatorIds ohne m1 erwartet, war ${JSON.stringify(jm.moderatorIds)}`);
      a.close();
      await sleep(150);
    });

    await check('role: m2 (in __call_mod__) ist Moderator (moderatorIds enthält m2, nicht m1)', async () => {
      const a = openMember(roleSpaceId, m1); await a.waitJoined;
      const b = openMember(roleSpaceId, m2); await b.waitJoined;
      await sleep(200);
      const jm = b.joinedMsg();
      assertTrue(jm.moderatorIds.includes(m2.deviceId), `m2 sollte Moderator sein: ${JSON.stringify(jm.moderatorIds)}`);
      assertTrue(!jm.moderatorIds.includes(m1.deviceId), `m1 sollte KEIN Moderator sein: ${JSON.stringify(jm.moderatorIds)}`);
      a.close(); b.close();
      await sleep(150);
    });

    await check('role: m2 (Moderator per Rolle) mutet m1 → m1 erhält muted', async () => {
      const a = openMember(roleSpaceId, m1); await a.waitJoined;
      const b = openMember(roleSpaceId, m2); await b.waitJoined;
      await sleep(200);
      b.send({ type: 'space_call_mute_remote', spaceId: roleSpaceId, targetId: m1.deviceId, track: 'audio' });
      await sleep(250);
      assertTrue(a.received('space_call_muted_by_moderator'), 'm1 sollte muted erhalten (m2 ist Moderator per Rolle)');
      a.close(); b.close();
      await sleep(150);
    });

    await check('role: m1 (erster Joiner, kein Recht) mutet/kickt m2 → KEINE Wirkung (entkoppelt von Join-Reihenfolge)', async () => {
      const a = openMember(roleSpaceId, m1); await a.waitJoined;
      const b = openMember(roleSpaceId, m2); await b.waitJoined;
      await sleep(200);
      a.send({ type: 'space_call_mute_remote', spaceId: roleSpaceId, targetId: m2.deviceId, track: 'audio' });
      a.send({ type: 'space_call_kick', spaceId: roleSpaceId, targetId: m2.deviceId });
      await sleep(250);
      assertTrue(!b.received('space_call_muted_by_moderator'), 'm2 darf NICHT muted werden (m1 hat kein Recht)');
      assertTrue(!b.received('space_call_kicked'), 'm2 darf NICHT gekickt werden (m1 hat kein Recht)');
      a.close(); b.close();
      await sleep(150);
    });

    // 2912v: the post-join call handlers trusted the CLAIMED id of a line. An
    // unsigned `auth` naming the moderator m2 could kick m1, and naming m2 it
    // could take m2 out of the call (`space_call_leave`). Now only the proven
    // line that holds the seat acts.
    await check('2912v: unproven line with m2\'s claimed id kicks m1 / leaves for m2 → NO effect', async () => {
      const a = openMember(roleSpaceId, m1); await a.waitJoined;
      const b = openMember(roleSpaceId, m2); await b.waitJoined;
      await sleep(200);
      const fake = new WebSocket(WS_URL);
      await new Promise((r) => fake.on('open', r));
      fake.send(JSON.stringify({ type: 'auth', deviceId: m2.deviceId }));
      await sleep(250);
      fake.send(JSON.stringify({ type: 'space_call_kick', spaceId: roleSpaceId, targetId: m1.deviceId }));
      fake.send(JSON.stringify({ type: 'space_call_leave', spaceId: roleSpaceId }));
      fake.send(JSON.stringify({ type: 'space_call_mute_remote', spaceId: roleSpaceId, targetId: m1.deviceId, track: 'audio' }));
      await sleep(300);
      assertTrue(!a.received('space_call_kicked'), 'm1 darf NICHT gekickt werden (unbewiesene Leitung)');
      assertTrue(!a.received('space_call_muted_by_moderator'), 'm1 darf NICHT gemutet werden (unbewiesene Leitung)');
      assertTrue(!a.log.some(m => m.type === 'space_call_participant_left' && m.deviceId === m2.deviceId),
        'm2 darf NICHT als gegangen gemeldet werden (Leave einer fremden Leitung)');
      // Gegenprobe: der echte Moderator auf seiner Leitung wirkt weiter.
      b.send({ type: 'space_call_kick', spaceId: roleSpaceId, targetId: m1.deviceId });
      await sleep(250);
      assertTrue(a.received('space_call_kicked'), 'm1 sollte vom echten Moderator gekickt werden');
      try { fake.close(); } catch {}
      a.close(); b.close();
      await sleep(150);
    });

  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    for (const s of sockets) { try { s.close(); } catch {} }
    child.kill('SIGKILL');
  }

  if (failures > 0) { console.log(`\n${failures} Check(s) fehlgeschlagen.`); process.exit(1); }
  console.log('\nAlle Checks bestanden.');
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
