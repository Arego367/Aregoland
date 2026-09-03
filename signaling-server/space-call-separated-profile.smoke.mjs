// Netz für den Befund aus 1221a — das Anruf-Tor und abgespaltene Profile.
//
// BEFUND: Das Mitglieds-Gate beim Haus-Anruf (`callJoinerIsMember`, 202g) löste
// eine unbekannte Geräte-ID über `collectDeviceIdsForDeletion` auf Konto-
// Geschwister auf und ließ durch, sobald IRGENDEIN Geschwister in der
// Erlaubnisliste stand. Dieser Helfer filtert `is_separated` bewusst NICHT — er
// ist für den Haus-BANN gebaut (1208), der Zweit-Profile mitfangen soll. Für
// eine ERLAUBNIS dreht sich das Vorzeichen um: ein abgespaltenes Profil kam so
// in den Anruf eines Hauses, in dem nur sein nicht-abgespaltenes Geschwister
// Mitglied ist — und über `isCallModerator` dort sogar stummschalten/rauswerfen.
//
// Die Abspaltung ist ein Identitäts-Schnitt (`/identity/separate` zieht sogar
// eine frische AL-ID, „sonst wäre die Abspaltung nach außen nicht anonym",
// 376a). Der Anruf darf sie nicht wieder zusammenführen.
//
// Geprüft wird:
//   1. Mitglied selbst (in der Liste) kommt rein — das Tor ist nicht zugemauert.
//   2. Nicht-abgespaltenes GESCHWISTER (nicht in der Liste) kommt rein — die
//      enge Konto-Auflösung bleibt erhalten (Rückfall für Alt-Listen).
//   3. ABGESPALTENES Profil desselben Ankers kommt NICHT rein.
//   4. …und moderiert dort auch nicht (Moderatoren-Liste, 202k).
//   5. Seit 1221 stehen die Geräte ohnehin AUSDRÜCKLICH in der Liste — auch
//      dieser direkte Weg lässt das abgespaltene Profil nicht durch, solange es
//      selbst nicht drinsteht.
//
// Gegenprobe vor dem Eintragen (jedes Mal rot, danach zurückgedreht): in
// `callJoinerIsMember` wieder `collectDeviceIdsForDeletion` statt
// `collectPermittedAccountDeviceIds` → 3, 4 und 5 rot; die Geschwister-Auflösung
// aus `collectPermittedAccountDeviceIds` herausnehmen → 2 rot.
//
// Lauf: `node signaling-server/space-call-separated-profile.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import {
  makeIdentity,
  online,
  signDeviceConfirm,
  signEudiRegister,
  signIdentityLink,
  signIdentitySeparate,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-call-separated-smoke.db');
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
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: erwartet ${JSON.stringify(expected)}, war ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }

async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}

async function signCanonical(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(data),
  );
  return Buffer.from(sig).toString('base64');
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
  const canonical = `space-channel-acl|${spaceId}|${founder.id}|${version}|${aclsHash}|${ts}`;
  const signature = await signCanonical(founder.priv, canonical);
  return fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: founder.id, version, timestamp: ts,
      acls, signature, gruender_public_key_jwk: founder.jwk,
    }),
  });
}

/** Meldet sich signiert an und tritt dem Haus-Anruf bei; sammelt die Antworten. */
async function joinCall(spaceId, identity) {
  return new Promise((resolveP) => {
    const ws = new WebSocket(WS_URL);
    const log = [];
    const done = () => { try { ws.close(); } catch {} resolveP(log); };
    let joined = false;
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      log.push(m);
      if (m.type === 'auth_ok' && !joined) {
        joined = true;
        ws.send(JSON.stringify({ type: 'join', room: `space-call:${spaceId}` }));
      }
    });
    ws.on('error', () => {});
    ws.on('open', async () => {
      const ts = Date.now();
      ws.send(JSON.stringify({
        type: 'auth', deviceId: identity.id,
        signature: await signCanonical(identity.priv, `${identity.id}auth${ts}`),
        timestamp: ts, publicKeyJwk: identity.jwk,
      }));
      setTimeout(done, 800);
    });
  });
}

const founder = await makeIdentity();     // Gründer des Hauses
const mainDev = await makeIdentity();     // Mitglied, steht in der Erlaubnisliste
const sibling = await makeIdentity();     // sein Zweitgerät (nicht abgespalten)
const splitOff = await makeIdentity();    // sein abgespaltenes Profil
const ANKER = 'c1d2' + '1221abcd'.repeat(7) + 'f00d';

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      // Ein Haus gründet nur, wer FSK 18 hat; die Beitretenden brauchen sie fürs
      // Anruf-Tor ebenfalls (sonst greift das Stufen-Gate vor dem Mitglieds-Gate).
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [founder.id]: 18, [mainDev.id]: 18, [sibling.id]: 18, [splitOff.id]: 18,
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
      try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!ready) throw new Error('server not ready');

    const spaceId = gebundeneHausKennung(founder.id, 'smoke-1221f');

    // ── Konto aufbauen: ein Anker, drei Geräte, eines davon abgespalten ──────
    await check('setup: Konto anlegen + zwei Geräte anhängen', async () => {
      assertEq((await post('/eudi/register', await signEudiRegister(mainDev, ANKER))).status, 200, 'register');
      assertEq((await post('/identity/link', await signIdentityLink(sibling, ANKER))).status, 200, 'link Zweitgerät');
      assertEq((await post('/identity/link', await signIdentityLink(splitOff, ANKER))).status, 200, 'link drittes Gerät');
      // Neu angehängte Geräte starten unbestätigt — für die Abspaltung braucht
      // der Aufrufer die Bestätigung.
      await post('/identity/confirm-device', await signDeviceConfirm(mainDev, ANKER));
      await post('/identity/confirm-device', await signDeviceConfirm(sibling, ANKER));
      await post('/identity/confirm-device', await signDeviceConfirm(splitOff, ANKER));
    });

    await check('setup: drittes Gerät abspalten (eigene Identität)', async () => {
      const r = await post('/identity/separate', await signIdentitySeparate(mainDev, ANKER, 'mark', splitOff.id, {
        target_device_id: splitOff.id,
      }));
      assertEq(r.status, 200, 'separate');
    });

    // ── Haus + Erlaubnisliste ────────────────────────────────────────────────
    sockets.push(await online(TEST_PORT, founder, { fsk: 18 }));
    await check('setup: Founder-Anker (Abo) → 200', async () => {
      const ts = Date.now();
      const signature = await signCanonical(founder.priv, `space-sub-init|${spaceId}|${founder.id}|${ts}`);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.id, signature, timestamp: ts, gruender_public_key_jwk: founder.jwk }),
      });
      assertEq(res.status, 200, 'status');
    });

    await check('setup: Anruf-Erlaubnisliste (Gründer + Mitglied) → 200', async () => {
      const acls = [
        { channel_id: '__call__', reader_ids: [founder.id, mainDev.id] },
        { channel_id: '__call_mod__', reader_ids: [founder.id, mainDev.id] },
      ];
      assertEq((await publishAcl(spaceId, founder, acls, 1)).status, 200, 'status');
    });

    // ── 1) Das Mitglied selbst kommt rein ────────────────────────────────────
    await check('1: das gelistete Mitglied kommt in den Anruf', async () => {
      const log = await joinCall(spaceId, mainDev);
      assertTrue(log.some(m => m.type === 'space_call_joined'), 'space_call_joined erwartet');
    });

    // ── 2) Nicht-abgespaltenes Geschwister ebenfalls (enge Auflösung) ────────
    await check('2: sein nicht-abgespaltenes Zweitgerät kommt rein (Konto-Auflösung)', async () => {
      const log = await joinCall(spaceId, sibling);
      assertTrue(log.some(m => m.type === 'space_call_joined'), 'space_call_joined erwartet');
    });

    // ── 3) Das abgespaltene Profil NICHT ─────────────────────────────────────
    await check('3: das ABGESPALTENE Profil bleibt draußen', async () => {
      const log = await joinCall(spaceId, splitOff);
      assertTrue(!log.some(m => m.type === 'space_call_joined'), 'KEIN Join erwartet');
      // Still, ohne Auskunft — wie jeder Nicht-Berechtigte (1197).
      assertTrue(!log.some(m => m.type === 'space_call_error'), 'KEINE Auskunft erwartet');
    });

    // ── 4) …und ist dort auch kein Moderator ────────────────────────────────
    await check('4: das abgespaltene Profil taucht in keiner Moderatoren-Liste auf', async () => {
      const log = await joinCall(spaceId, splitOff);
      const mods = log.flatMap(m => Array.isArray(m.moderatorIds) ? m.moderatorIds : []);
      assertTrue(!mods.includes(splitOff.id), 'darf nicht als Moderator geführt werden');
    });

    // ── 5) Steht ein Gerät ausdrücklich drin (1221), kommt genau DAS rein ────
    await check('5: ausdrücklich gelistetes Zweitgerät kommt rein, das abgespaltene weiterhin nicht', async () => {
      const acls = [
        { channel_id: '__call__', reader_ids: [founder.id, mainDev.id, sibling.id] },
        { channel_id: '__call_mod__', reader_ids: [founder.id, mainDev.id, sibling.id] },
      ];
      assertEq((await publishAcl(spaceId, founder, acls, 2)).status, 200, 'publish');
      const okLog = await joinCall(spaceId, sibling);
      assertTrue(okLog.some(m => m.type === 'space_call_joined'), 'Zweitgerät erwartet');
      const denyLog = await joinCall(spaceId, splitOff);
      assertTrue(!denyLog.some(m => m.type === 'space_call_joined'), 'abgespaltenes Profil KEIN Join');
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
