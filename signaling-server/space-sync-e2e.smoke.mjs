// Smoke-Test für Aufgabe 366c (Server-vs-P2P-Audit 366) — E2E-Verschlüsselung
// des Haus-Voll-Syncs (`/space-sync`) — plus die Body-Größengrenze der Leitung.
//
// Bringt den Signaling-Server in einem Sub-Prozess hoch und prüft:
//
//  1. Verschlüsselter Pfad: POST /space-sync mit `enc`-Envelope + Klartext-
//     `space_id` wird als `type:'space_sync_enc'` an den Ziel-User relayt — der
//     `enc`-Blob kommt UNVERÄNDERT an, und es leckt KEIN Klartext (kein
//     `members`, kein `payload`, kein `is_child`).
//  2. Fail-closed: POST /space-sync ohne Session-Token → 401 (240e bleibt).
//  3. 3409: der Klartext-Pfad (Alt-Clients vor 366c) ist zu — `payload` ohne
//     `enc` → 400, beim Ziel kommt nichts an; `space_id` Pflicht (1294).
//  4. Bad request: kein `enc` → 400.
//  8. 1294: ein gebanntes Ziel bekommt nichts —
//     außer einem kleinen verschlüsselten Hinweis mit `notice: true` (2961an).
//  9. 2961ax: a soft-blocked SENDER gets only a small encrypted report through,
//     marked `report: true`; its full sync stays refused.
//  5. GRÖSSE (Befund 814, Fix 815): Bodies in Alltagsgröße gehen DURCH —
//     ~200 KB (echter Haus-Voll-Sync mit Icon nach E2E-Envelope) und ~470 KB
//     (ein 256-KiB-Chunk des Haus-Wolke-Relays) werden zugestellt. Vorher warf
//     die pauschale 8-KiB-Grenze von readBody jeden echten Hausstand stumm weg,
//     sechs Wochen lang.
//  6. Über dem Limit (1 MiB) → 413 mit `error:'body_too_large'` + Server-Log.
//     BEWUSST 413 und nicht 400: Test 4 sichert 400 bereits für „kein
//     payload/enc" — eine 400-Prüfung hier könnte nicht unterscheiden, ob die
//     Größengrenze griff oder bloß der Feld-Check (genau die Falle, mit der
//     der alte stumme 400 unsichtbar blieb).
//  7. Abbruch statt Puffern: ein 48-MB-Strom wird abgebrochen, sobald die
//     Grenze reißt — der Server liest NICHT zu Ende (vorher puffert readBody
//     beliebig große Bodies komplett in den Speicher, trotz Ablehnung bei 8 KiB).
//
// Lauf: `node signaling-server/space-sync-e2e.smoke.mjs`.

import { spawn } from 'child_process';
import { request as httpRequest } from 'http';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import Database from 'better-sqlite3';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('space-sync-e2e-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
let childExit = null;
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt — dann
    // wird weder die Gesamtfrist noch childExit je wieder geprueft.
    try { const res = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (res.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not become ready in time');
}

function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`assertion failed: ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function assertTrue(cond, label) { if (!cond) throw new Error(`assertion failed: ${label}`); }

async function generateDaemonIdentity() {
  const keyPair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', keyPair.publicKey);
  return {
    privateKey: keyPair.privateKey,
    publicKeyJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y },
  };
}
async function signWithDaemonKey(privateKey, data) {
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
function openWs() {
  return new Promise((r, j) => {
    const ws = new WebSocket(WS_URL);
    ws.once('open', () => r(ws));
    ws.once('error', j);
  });
}
function collectMessages(ws, durationMs = 400) {
  return new Promise((resolve) => {
    const arr = [];
    const on = (raw) => { try { arr.push(JSON.parse(raw.toString())); } catch {} };
    ws.on('message', on);
    setTimeout(() => { ws.off('message', on); resolve(arr); }, durationMs);
  });
}
// Signierter User-Auth-Handshake (authOwner) — ws offen halten + Session-Token.
async function signedUserAuthCapture(deviceId, identity) {
  const ws = await openWs();
  // 2955bs: the proof is bound to THIS line (auth_v 3, nonce from the server)
  // instead of the refused `<id>auth<ts>` signature.
  const proof = await lineProof(ws, { id: deviceId, jwk: identity.publicKeyJwk, priv: identity.privateKey }, 'auth');
  ws.send(JSON.stringify({ type: 'auth', ...proof }));
  const initial = await collectMessages(ws, 300);
  const authOk = initial.find((m) => m.type === 'auth_ok');
  return { ws, sessionToken: authOk?.session_token ?? null };
}

async function run() {
  await waitForReady();

  const SPACE_ID = 'sp-sync-e2e-366c';

  const senderIdentity = await generateDaemonIdentity();
  const SENDER = await deriveDeviceId(senderIdentity.publicKeyJwk);
  const targetIdentity = await generateDaemonIdentity();
  const TARGET = await deriveDeviceId(targetIdentity.publicKeyJwk);

  // Sender authentifizieren → Session-Token; Ziel authentifizieren → online + lauschen.
  const { ws: senderWs, sessionToken } = await signedUserAuthCapture(SENDER, senderIdentity);
  assertTrue(!!sessionToken, 'sender got session_token');
  const { ws: targetWs } = await signedUserAuthCapture(TARGET, targetIdentity);

  // — 1. Verschlüsselter Pfad: enc-Envelope wird opak relayt —
  const enc = {
    v: 1,
    sender_device_id: SENDER,
    signal_message: { type: 3, body: 'QkFTRTY0LUNJUEhFUlRFWFQtT1BBUVVF' },
  };
  let received = collectMessages(targetWs, 600);
  let res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID, enc }),
  });
  assertEq(res.status, 200, 'enc space-sync status');
  let msgs = await received;
  const encMsg = msgs.find((m) => m.type === 'space_sync_enc');
  assertTrue(!!encMsg, 'target received space_sync_enc');
  assertEq(encMsg.space_id, SPACE_ID, 'enc msg carries clear space_id');
  assertEq(JSON.stringify(encMsg.enc), JSON.stringify(enc), 'enc blob relayed unchanged');
  // Kein Klartext-Leck:
  assertTrue(encMsg.members === undefined, 'no cleartext members in enc relay');
  assertTrue(encMsg.payload === undefined, 'no cleartext payload in enc relay');
  assertTrue(encMsg.is_child === undefined, 'no is_child injected on enc relay');
  // Auch keine space_sync-Klartext-Nachricht parallel:
  assertTrue(!msgs.find((m) => m.type === 'space_sync'), 'enc path emits no cleartext space_sync');

  // — 2. Fail-closed ohne Token —
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID, enc }),
  });
  assertEq(res.status, 401, 'space-sync without token → 401 (fail-closed)');

  // — 3. 3409: der alte Klartext-Pfad (Alt-Clients vor 366c) ist zu. Ein
  // `payload` ohne `enc` → 400, und beim Ziel kommt nichts an — in keiner Form
  // (mit und ohne space_id, mit überschriebenem Typ, als Liste oder Text).
  const legacyPayload = {
    space_id: SPACE_ID,
    name: 'Legacy Haus',
    founderId: SENDER,
    members: [{ deviceId: SENDER, displayName: 'Sender', role: 'founder' }],
    channels: [],
    visibility: 'private',
  };
  received = collectMessages(targetWs, 600);
  for (const [label, body] of [
    ['payload ohne enc', { target_user_id: TARGET, payload: legacyPayload }],
    ['payload mit space_id', { target_user_id: TARGET, space_id: SPACE_ID, payload: legacyPayload }],
    ['payload mit Typ', { target_user_id: TARGET, space_id: SPACE_ID, payload: { ...legacyPayload, type: 'join_response' } }],
    ['payload als Liste', { target_user_id: TARGET, space_id: SPACE_ID, payload: ['a'] }],
    ['payload als Text', { target_user_id: TARGET, space_id: SPACE_ID, payload: 'join_response' }],
    // 1294: ohne Haus-Kennung kein Haus-Sync (die Riegel hängen an ihr).
    ['enc ohne space_id', { target_user_id: TARGET, enc }],
  ]) {
    res = await fetch(`${BASE}/space-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
      body: JSON.stringify(body),
    });
    assertEq(res.status, 400, `3409: ${label} → 400`);
  }
  msgs = await received;
  assertTrue(!msgs.find((m) => m.type === 'space_sync' || m.type === 'join_response'), '3409: kein Klartext-Sync beim Ziel');

  // — 4. Bad request: weder payload noch enc —
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID }),
  });
  assertEq(res.status, 400, 'space-sync without payload/enc → 400');

  // — 5. Alltagsgroße Bodies gehen DURCH und werden zugestellt (Befund 814) —
  // Größen aus der 814-Messung: ~200 KB = echter Voll-Sync mit Haus-Icon nach
  // E2E-Envelope; ~470 KB = ein 256-KiB-Chunk des Haus-Wolke-Relays
  // (space-cloud-relay.ts CHUNK_SIZE, base64 + Envelope). Beide Klassen müssen
  // durch die Leitung — Zustellung wird MIT geprüft (der Blob kommt vollständig
  // und unverändert an), nicht nur der Statuscode.
  for (const [label, bodyChars] of [['voll-sync ~200 KB', 200_000], ['wolke-relay-chunk ~470 KB', 470_000]]) {
    const bigEnc = {
      v: 1,
      sender_device_id: SENDER,
      signal_message: { type: 1, body: 'A'.repeat(bodyChars) },
    };
    received = collectMessages(targetWs, 1200);
    res = await fetch(`${BASE}/space-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
      body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID, enc: bigEnc }),
    });
    assertEq(res.status, 200, `${label}: status 200 (kam durch die Größengrenze)`);
    msgs = await received;
    const bigMsg = msgs.find((m) => m.type === 'space_sync_enc' && m.enc?.signal_message?.body?.length === bodyChars);
    assertTrue(!!bigMsg, `${label}: vollständig ans Ziel zugestellt`);
  }

  // — 6. Über dem Limit → 413 body_too_large + Server-Log —
  // BEWUSST 413 statt 400 prüfen: 400 sichert Test 4 schon für „kein
  // payload/enc" — mit 400 wäre nicht unterscheidbar, ob die Größengrenze
  // griff oder der Feld-Check. 1,2 MiB liegt über dem 1-MiB-Limit
  // (SPACE_SYNC_MAX_BODY_BYTES, server.js).
  const overEnc = {
    v: 1,
    sender_device_id: SENDER,
    signal_message: { type: 1, body: 'A'.repeat(1_300_000) },
  };
  received = collectMessages(targetWs, 800);
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID, enc: overEnc }),
  });
  assertEq(res.status, 413, 'body über 1 MiB → 413 (nicht der mehrdeutige 400)');
  const overBody = await res.json();
  assertEq(overBody.error, 'body_too_large', '413 trägt error=body_too_large');
  assertTrue(overBody.max_bytes > 0, '413 nennt das Limit (max_bytes)');
  msgs = await received;
  assertTrue(!msgs.find((m) => m.type === 'space_sync_enc' && m.enc?.signal_message?.body?.length === 1_300_000), 'abgewiesener Body wird NICHT zugestellt');
  // Schritt-B-Kern: die Ablehnung ist im Server-Log sichtbar (vorher: nichts).
  assertTrue(
    childOutput.some(([, text]) => text.includes('[space-sync] Sync abgewiesen')),
    'Server loggt die Ablehnung mit Grund und Größe',
  );

  // — 7. Abbruch statt Puffern: 48-MB-Strom wird abgebrochen, nicht gelesen —
  // Vorher las readBody einen beliebig großen Body komplett zu Ende in den
  // Speicher, obwohl er bei 8 KiB längst abgelehnt war (kein req.destroy()).
  // Jetzt: Verbindung fällt, sobald die Grenze reißt. Gemessen wird, wie viel
  // der Client absetzen konnte, bevor der Server dichtmacht — deutlich unter
  // den 48 MB (Toleranz 16 MB für Kernel-/Node-Puffer auf localhost).
  const TOTAL = 48 * 1024 * 1024;
  const CHUNK = Buffer.alloc(256 * 1024, 0x41);
  const written = await new Promise((resolveWritten) => {
    let sent = 0;
    let settled = false;
    const done = () => { if (!settled) { settled = true; resolveWritten(sent); } };
    const creq = httpRequest({
      host: '127.0.0.1',
      port: Number(TEST_PORT),
      path: '/space-sync',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken, 'Content-Length': TOTAL },
    });
    creq.on('error', done);           // EPIPE/ECONNRESET = Server hat gekappt
    creq.on('response', (r) => { r.resume(); r.on('end', done); r.on('error', done); });
    const pump = () => {
      while (sent < TOTAL) {
        if (settled) return;
        sent += CHUNK.length;
        if (!creq.write(CHUNK)) { creq.once('drain', pump); return; }
      }
      creq.end();
    };
    pump();
    setTimeout(done, 8000); // Netz-Sicherheitsanker — Assertion unten urteilt
  });
  assertTrue(written < 16 * 1024 * 1024, `48-MB-Strom früh abgebrochen (nur ${Math.round(written / 1024 / 1024)} MB abgesetzt, nicht zu Ende gelesen)`);

  // — 8. 1294: Ein gebanntes ZIEL bekommt keinen Haus-Sync mehr — der Bann
  // wirkt auf den laufenden Strom, nicht nur an der Tür. Die Antwort an den
  // Sender ist dieselbe wie bei einer Zustellung (keine Auskunft über Dritte).
  {
    // Bannen darf nur der Gründer, wie der Server ihn festhält (1286) — die
    // Anker-Zeile, die die App bei der Gründung anlegt.
    const raw = new Database(TEST_DB);
    try {
      raw.pragma('busy_timeout = 5000');
      const now = new Date().toISOString();
      raw.prepare(
        `INSERT INTO space_subscriptions (space_id, gruender_id, created_at, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(space_id) DO UPDATE SET gruender_id = excluded.gruender_id, updated_at = excluded.updated_at`,
      ).run(SPACE_ID, SENDER, now, now);
      // 3299: a ban is set on the person's anchor — the target gets the one
      // every app device registers at start.
      raw.prepare(
        `INSERT OR IGNORE INTO eudi_identity_link (eudi_hash, device_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)`,
      ).run('a'.repeat(64), TARGET, now, now);
    } finally { raw.close(); }
    const ts = Date.now();
    const signature = await signWithDaemonKey(senderIdentity.privateKey, `space-ban-set:v2|${SENDER}|${SPACE_ID}|${TARGET}|${encodeURIComponent('Smoke 1294')}|${ts}` /* 2957g: v2 only */);
    res = await fetch(`${BASE}/space-ban`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-aregoland-id': SENDER },
      body: JSON.stringify({
        space_id: SPACE_ID, device_id: TARGET, set_by: SENDER, reason: 'Smoke 1294',
        timestamp: ts, signature, set_by_public_key_jwk: senderIdentity.publicKeyJwk,
      }),
    });
    assertEq(res.status, 200, '1294: Bann gesetzt');
  }
  received = collectMessages(targetWs, 600);
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID, enc }),
  });
  assertEq(res.status, 200, '1294: gebanntes Ziel — Antwort wie Zustellung');
  assertEq(JSON.stringify(await res.json()), JSON.stringify({ ok: true }), '1294: gebanntes Ziel — kein anderer Rumpf');
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID, payload: legacyPayload }),
  });
  assertEq(res.status, 400, '1294/3409: gebanntes Ziel, Klartext — abgewiesen');
  msgs = await received;
  assertTrue(!msgs.find((m) => m.space_id === SPACE_ID), '1294: gebanntes Ziel bekommt nichts aus diesem Haus');
  // 2961an: Eins geht am Bann vorbei — der HINWEIS (Rauswurf 6.98, Tod 6.87),
  // als `notice: true`, verschlüsselt und klein. Er kommt beim Ziel mit der
  // Marke an (die App nimmt aus so einem Paket nur diese zwei Mitteilungen).
  // Gegenproben: ohne `enc` (Klartext) und über der Grenze kommt nichts.
  received = collectMessages(targetWs, 600);
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID, enc, notice: true }),
  });
  assertEq(res.status, 200, '2961an: Hinweis an gebanntes Ziel — status');
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID, payload: legacyPayload, notice: true }),
  });
  assertEq(res.status, 400, '2961an/3409: Klartext-„Hinweis" — abgewiesen');
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, space_id: SPACE_ID, enc: { ...enc, pad: 'x'.repeat(70 * 1024) }, notice: true }),
  });
  assertEq(res.status, 200, '2961an: zu großer „Hinweis" — status');
  msgs = await received;
  const hinweise = msgs.filter((m) => m.space_id === SPACE_ID);
  assertEq(hinweise.length, 1, '2961an: genau der eine kleine verschlüsselte Hinweis kommt an');
  assertTrue(hinweise[0].type === 'space_sync_enc' && hinweise[0].notice === true && !hinweise[0].enc?.pad,
    '2961an: er trägt die Marke `notice` und ist der kleine');
  // Gegenprobe: der Bann gilt dem einen Haus, nicht dem Ziel überhaupt.
  received = collectMessages(targetWs, 600);
  res = await fetch(`${BASE}/space-sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
    body: JSON.stringify({ target_user_id: TARGET, space_id: 'sp-sync-e2e-anderes-haus', enc }),
  });
  assertEq(res.status, 200, '1294: anderes Haus — status');
  msgs = await received;
  assertTrue(!!msgs.find((m) => m.type === 'space_sync_enc' && m.space_id === 'sp-sync-e2e-anderes-haus'), '1294: anderes Haus kommt an');

  // — 9. 2961ax: a soft block „Posten in diesem Haus" on the SENDER refuses
  // its house sync (1176) — except a REPORT, marked `report: true`, encrypted
  // and small. It arrives with the mark (the app takes only a report message
  // out of it). Counter-checks: the unmarked sync is refused with
  // `soft_blocked`, an oversized „report" too, and nothing else arrives.
  {
    const BLOCK_HOUSE = 'sp-sync-e2e-block-haus';
    const raw = new Database(TEST_DB);
    try {
      raw.pragma('busy_timeout = 5000');
      const now = new Date();
      raw.prepare(
        `INSERT INTO aregoland_soft_blocks (id, device_id, scope, scope_target, reason, set_by, set_at, expires_at, status)
         VALUES (?, ?, 'space-post', ?, '', ?, ?, ?, 'active')`,
      ).run('sb-smoke-2961ax', SENDER, BLOCK_HOUSE, TARGET, now.toISOString(), new Date(now.getTime() + 86_400_000).toISOString());
    } finally { raw.close(); }
    received = collectMessages(targetWs, 600);
    res = await fetch(`${BASE}/space-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
      body: JSON.stringify({ target_user_id: TARGET, space_id: BLOCK_HOUSE, enc }),
    });
    assertEq(res.status, 403, '2961ax: blocked sender, full sync — refused');
    assertEq((await res.json()).error, 'soft_blocked', '2961ax: … as soft_blocked');
    res = await fetch(`${BASE}/space-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
      body: JSON.stringify({ target_user_id: TARGET, space_id: BLOCK_HOUSE, enc, report: true }),
    });
    assertEq(res.status, 200, '2961ax: blocked sender, report — taken');
    res = await fetch(`${BASE}/space-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
      body: JSON.stringify({ target_user_id: TARGET, space_id: BLOCK_HOUSE, enc: { ...enc, pad: 'x'.repeat(20 * 1024) }, report: true }),
    });
    assertEq(res.status, 403, '2961ax: oversized „report" — refused like a sync');
    msgs = await received;
    const meldungen = msgs.filter((m) => m.space_id === BLOCK_HOUSE);
    assertEq(meldungen.length, 1, '2961ax: exactly the one small report arrives');
    assertTrue(meldungen[0].type === 'space_sync_enc' && meldungen[0].report === true && !meldungen[0].enc?.pad && meldungen[0].notice === undefined,
      '2961ax: it carries the mark `report` and is the small one');
  }

  senderWs.close();
  targetWs.close();
  console.log('space-sync-e2e smoke: all assertions passed ✓');
}

run()
  .then(() => { child.kill('SIGTERM'); setTimeout(() => process.exit(0), 200); })
  .catch((err) => {
    process.stderr.write(`\nspace-sync-e2e smoke FAILED: ${err.stack || err}\n`);
    for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
    child.kill('SIGTERM');
    setTimeout(() => process.exit(1), 200);
  });
