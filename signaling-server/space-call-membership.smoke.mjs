// Smoke-Test für Aufgabe 202g — Mitgliedschafts-Gate beim Raum-Call-Beitritt.
//
// Aras-Entscheid (202g): „natürlich muss geprüft werden, ob der Beitretende eine
// Rolle dafür hat — wenn nicht, sollte er es nicht mal sehen können." Der Gründer
// publiziert die Call-Beitritts-Allowlist (alle Mitglieder) unter dem Sentinel-
// channel_id `__call__` an `/space-channel-acl`; der Server gated den WS-Join
// `space-call:<spaceId>` dagegen. Zwei Riegel: Eigentums-Nachweis (signierter
// auth) UND Allowlist-Mitgliedschaft. Seit 1660 fail-CLOSED, solange keine
// Allowlist da ist — der Gründer kommt über den Anker durch, sonst niemand.
//
// Bringt den Signaling-Server in einem Sub-Prozess auf einem freien Port hoch
// und prüft:
//  1. Ohne publizierte Allowlist → fremde ID bleibt STILL draußen (1660: bis
//     dahin kam sie durch, und genau das trennte „gibt es nicht" von „darfst
//     du nicht" — der Beitritt hängt jetzt an `idIsSpaceInsider`, fail-closed).
//  2. Mit Allowlist → Mitglied (signiert) joint → space_call_joined.
//  3. Mit Allowlist → Nicht-Mitglied (signiert) → still abgewiesen, ohne jede
//     Auskunft (1197: der Grund verriet einem still Rausgeworfenen seinen Zustand).
//  4. Mit Allowlist → Mitglied OHNE Signatur → space_call_error: ownership_required.
//
// Lauf: `node signaling-server/space-call-membership.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-call-membership-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };
// 1133n: Das Kinder-Haus steht hier oben, weil die Hand-Freigabe als ENV an den
// Server-Start geht — der Server liest sie beim Hochfahren ein.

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

// Öffnet eine WS, meldet sich an (signiert oder nicht) + joint space-call:<spaceId>,
// sammelt die Server-Antworten für ~700 ms und schließt wieder.
async function joinCall(spaceId, identity, { signed = true } = {}) {
  return new Promise((resolveP) => {
    const ws = new WebSocket(WS_URL);
    const log = [];
    const done = () => { try { ws.close(); } catch {} resolveP(log); };
    let joined = false;
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return; }
      log.push(m);
      // Wie der echte Client (space-call-manager): erst nach auth_ok beitreten,
      // damit das `join` die async Eigentums-Prüfung nicht überholt.
      if (m.type === 'auth_ok' && !joined) {
        joined = true;
        ws.send(JSON.stringify({ type: 'join', room: `space-call:${spaceId}` }));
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

// 1130a: Identitäten VOR dem Server-Start — ein Haus gründet nur, wer FSK 18
// hat, und die Hand-Freischalt-Liste liest der Server beim Hochfahren ein.
const founder = await generateIdentity();   // = Gründer + Mitglied
const member = await generateIdentity();     // Mitglied (in Allowlist), FSK 18
const outsider = await generateIdentity();   // Nicht-Mitglied

// 1525 Schritt C: Die Kennung eines dem Server noch UNBEKANNTEN Hauses muss an
// seinen Gruender gebunden sein. Sie steht darum hier, NACH den Identitaeten —
// vorher gab es den Gruender noch nicht, aus dem sie sich rechnet.
const KID_SPACE = gebundeneHausKennung(founder.deviceId, 'smoke-1133n-kind');
// 1133n: ein ERWACHSENER Nicht-Mitglied (FSK 18) fürs Kinder-Haus. `outsider`
// oben taugt dafür nicht: ohne Eintrag zählt er als FSK 0, und 0 steht in der
// Menge {0,6,12} — er käme also selbst durch die strenge Tür.
const adultOutsider = await generateIdentity();

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({
        [founder.deviceId]: 18,
        // 1133n: beide erwachsen — der eine Mitglied im Kinder-Haus, der andere nicht.
        [member.deviceId]: 18,
        [adultOutsider.deviceId]: 18,
      }),
      // 1133n: Das Kinder-Haus als Menge MIT LÜCKE — nur an so einer trennen sich
      // „Fenster" und „Untergrenze". Untergrenze wäre 0, ließe also jeden durch.
      AREGOLAND_FSK_APPROVALS: JSON.stringify({ [KID_SPACE]: [0, 6, 12] }),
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

    const spaceId = gebundeneHausKennung(founder.deviceId, 'smoke-202g');
    const openSpaceId = gebundeneHausKennung(founder.deviceId, 'smoke-202g-open'); // ohne publizierte Allowlist

    // 374: Der Gründer signiert HTTP-Anfragen (subscription + ACL-Publish). Der
    // Server prüft sie gegen den live im WS-Login bewiesenen Schlüssel — Gründer
    // online bringen und Socket bis Test-Ende offen halten.
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }, { fsk: 18 }));

    // Founder-Anker (Trial-Abo) anlegen.
    await check('setup: subscription init (Founder-Anker) → 200', async () => {
      const ts = Date.now();
      const signature = await signCanonical(founder.privateKey, `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`);
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
    });

    // ── 1. 1660: das Fail-open-Fenster ist KEINE offene Tür mehr ─────────────
    //
    // Bis 1660 stand hier das Gegenteil: „kein `__call__`-ACL → Außenstehender
    // joint". Genau das war der Existenz-Melder — an einem eingerichteten Haus
    // wurde der Fremde still abgewiesen (1197), an einem Haus ohne publizierte
    // Liste kam er durch. Und ein Haus, das es GAR NICHT GIBT, hat nie eine
    // Liste; die Antwort trennte also „gibt es nicht" von „darfst du nicht"
    // (gemessen, Tester 1660c: 5000 geratene Kennungen, 1 Treffer, 0 Fehltreffer).
    //
    // Der Beitritt hängt jetzt an `idIsSpaceInsider` und ist fail-CLOSED —
    // dieselbe eine Frage wie an der Meta-Leitung (1535) und an den HTTP-Wegen
    // (1273 Schritt D). `openSpaceId` ist nicht verankert und hat keine Liste,
    // für den Server also ununterscheidbar von einem erfundenen Haus.
    //
    // Die Ununterscheidbarkeit selbst misst `haus-tuer-existenz.smoke.mjs`.
    await check('1660: kein __call__-ACL → Außenstehender bleibt draußen, still', async () => {
      const log = await joinCall(openSpaceId, outsider, { signed: true });
      assertTrue(!log.some(m => m.type === 'space_call_joined'), 'KEIN Join erwartet');
      assertTrue(!log.some(m => m.type === 'space_call_error'), 'KEINE Auskunft erwartet');
    });

    // ── Allowlist publizieren: nur founder + member dürfen in den Call ───────
    await check('publish: Call-Allowlist (__call__) mit founder+member → 200', async () => {
      const acls = [{ channel_id: '__call__', reader_ids: [founder.deviceId, member.deviceId] }];
      const res = await publishAcl(spaceId, founder, acls, 1);
      assertEq(res.status, 200, 'status');
    });

    // ── 2. Mitglied (signiert) → joint ───────────────────────────────────────
    await check('gate: Mitglied (signiert) → space_call_joined', async () => {
      const log = await joinCall(spaceId, member, { signed: true });
      assertTrue(log.some(m => m.type === 'space_call_joined'), 'space_call_joined erwartet');
      assertTrue(!log.some(m => m.type === 'space_call_error'), 'kein Fehler erwartet');
    });

    // ── 3. Nicht-Mitglied (signiert) → STILL abgewiesen (1197) ───────────────
    // Bis 1197 kam hier `space_call_error: not_a_member` mit dem Satz „Nur
    // Mitglieder dieses Hauses können dem Anruf beitreten." Der verriet einem
    // still Rausgeworfenen genau seinen Zustand (Aras 1142m: „Er sieht den haus
    // nicht mehr"). Jetzt schweigt der Server — das Gate wirkt unverändert, es
    // sagt nur nichts mehr. Geprüft wird darum beides: kein Join UND keine
    // Auskunft.
    await check('gate: Nicht-Mitglied (signiert) → still abgewiesen, kein Grund (1197)', async () => {
      const log = await joinCall(spaceId, outsider, { signed: true });
      assertTrue(!log.some(m => m.type === 'space_call_joined'), 'KEIN Join erwartet');
      assertTrue(!log.some(m => m.type === 'space_call_error'), 'KEINE Auskunft erwartet');
    });

    // ── 4. Mitglied OHNE Signatur → ownership_required (Gate nicht umgehbar) ──
    await check('gate: Mitglied OHNE Signatur → space_call_error ownership_required', async () => {
      const log = await joinCall(spaceId, member, { signed: false });
      const err = log.find(m => m.type === 'space_call_error');
      assertTrue(!!err, 'space_call_error erwartet');
      assertEq(err.error, 'ownership_required', 'error');
      assertTrue(!log.some(m => m.type === 'space_call_joined'), 'KEIN Join erwartet');
    });

    // ── 5. 1133n: Kinder-Haus — die Anruf-Tür im Fail-open-Fenster ───────────
    // Seit 1133h prüft der Anruf nur noch die Untergrenze, damit die Sperre nach
    // oben kein erwachsenes Mitglied aus dem Anruf seines eigenen Kinder-Hauses
    // wirft. Die Untergrenze von {0,6,12} ist aber 0 — ohne publizierte Allowlist
    // stünde am Anruf eines Kinder-Hauses also gar keine Tür mehr. Genau dafür
    // fällt die Tür ohne Allowlist auf die ganze Menge zurück.
    await check('setup: Kinder-Haus (Anker + Verzeichnis, Menge {0,6,12})', async () => {
      const ts = Date.now();
      const anchorSig = await signCanonical(founder.privateKey, `space-sub-init|${KID_SPACE}|${founder.deviceId}|${ts}`);
      const anchor = await fetch(`${BASE}/spaces/${encodeURIComponent(KID_SPACE)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ gruender_id: founder.deviceId, signature: anchorSig, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(anchor.status, 200, 'Anker-Status');
      // Nur ein Haus IM VERZEICHNIS hat für den Server überhaupt eine Stufe (S2).
      const ts2 = Date.now();
      const regSig = await signCanonical(founder.privateKey, `register-space|${KID_SPACE}|${founder.deviceId}|${ts2}`);
      const reg = await fetch(`${BASE}/spaces`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          space_id: KID_SPACE, name: 'Kinder-Haus', beschreibung: 'Test', sprache: 'de',
          tags: ['test'], mitgliederzahl: 2, gruender_id: founder.deviceId,
          fsk: 6, timestamp: ts2, signature: regSig, gruender_public_key_jwk: founder.publicKeyJwk,
        }),
      });
      assertEq(reg.status, 200, 'Verzeichnis-Status');
      const json = await reg.json().catch(() => ({}));
      assertEq(JSON.stringify(json.fsk_levels), JSON.stringify([0, 6, 12]), 'fsk_levels');
    });

    // 1660: Der FREMDE erreicht diese Tür nicht mehr — er scheitert eine Stufe
    // früher am Zugehörigkeits-Riegel und bekommt darum gar keine Auskunft. Die
    // Zusicherung von 1133n („im Fail-open-Fenster steht am Anruf eines
    // Kinder-Hauses eine Tür") ist damit nicht weg, sondern schärfer geworden.
    await check('1133n/1660: Kinder-Haus OHNE Allowlist → Erwachsener kommt NICHT in den Anruf, still', async () => {
      const log = await joinCall(KID_SPACE, adultOutsider, { signed: true });
      assertTrue(!log.some(m => m.type === 'space_call_joined'), 'KEIN Join erwartet');
      assertTrue(!log.some(m => m.type === 'space_call_error'), 'KEINE Auskunft erwartet');
    });

    // …und die Tür von 1133n steht weiter. Sie wird jetzt nur noch von einem
    // ZUGEHÖRIGEN erreicht, und im Fail-open-Fenster ist das genau einer: der
    // Gründer (über den Anker aufgelöst). Ohne diese Zeile wäre der Rückfall auf
    // die ganze Menge nach 1660 unbelegt — der Lauf misst dann nur noch den
    // neuen Riegel und der alte könnte still ausgebaut werden.
    await check('1133n: die Tür steht weiter — Zugehöriger trifft im Fenster auf die ganze Menge', async () => {
      const log = await joinCall(KID_SPACE, founder, { signed: true });
      const err = log.find(m => m.type === 'space_call_error');
      assertTrue(!!err, 'space_call_error erwartet');
      assertEq(err.error, 'fsk_zu_niedrig', 'error');
      assertTrue(!log.some(m => m.type === 'space_call_joined'), 'KEIN Join erwartet');
    });

    // Gegenprobe, dass 1133h dabei NICHT zurückgedreht ist: sobald die Allowlist
    // steht, prüft das Mitglieds-Gate wirklich — dann darf das erwachsene
    // Mitglied wieder in den Anruf seines Kinder-Hauses.
    await check('publish: Call-Allowlist fürs Kinder-Haus (founder+member) → 200', async () => {
      const acls = [{ channel_id: '__call__', reader_ids: [founder.deviceId, member.deviceId] }];
      const res = await publishAcl(KID_SPACE, founder, acls, 1);
      assertEq(res.status, 200, 'status');
    });

    await check('1133n: mit Allowlist → erwachsenes MITGLIED kommt in den Anruf', async () => {
      const log = await joinCall(KID_SPACE, member, { signed: true });
      assertTrue(log.some(m => m.type === 'space_call_joined'), 'space_call_joined erwartet');
      assertTrue(!log.some(m => m.type === 'space_call_error'), 'kein Fehler erwartet');
    });

    await check('1133n: mit Allowlist → erwachsener FREMDER bleibt draußen (still, 1197)', async () => {
      const log = await joinCall(KID_SPACE, adultOutsider, { signed: true });
      assertTrue(!log.some(m => m.type === 'space_call_joined'), 'KEIN Join erwartet');
      assertTrue(!log.some(m => m.type === 'space_call_error'), 'KEINE Auskunft erwartet');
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
