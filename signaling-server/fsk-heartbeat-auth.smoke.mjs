// Smoke-Test für die FSK-Freigabe eines Hauses (366ad + Gründer-Nachweis 199d).
//
// 366ad (Aras): Eine FSK-Senkung ist NICHT mehr selbst-freischaltbar.
//   - /fsk/generate und /fsk/redeem sind ENTFERNT (→ 404).
//   - Freigaben setzt allein die Hand-Liste MANUAL_FSK_APPROVALS (hier per
//     ENV AREGOLAND_FSK_APPROVALS injiziert) — reconcileFskApprovals legt beim
//     Start die Lebenszeichen-Zeile an.
//   - GET /fsk/status liefert die freigegebene Stufe nur, solange das Haus ein
//     Lebenszeichen sendet; sonst FSK 18.
//
// 1266: `GET /fsk/status/:id` ist gründer-signiert — er antwortete bis dahin
//   jedem, und was er herausgab, war eine Alters-Auskunft über einen Dritten
//   (eine Gründungs-Stufe entsteht nur für Minderjährige, **R4**). Für diesen
//   Lauf heißt das zweierlei: die beiden Status-Prüfungen unten unterschreiben
//   jetzt, und die beiden Häuser brauchen einen Gründer, den der Server kennt —
//   den legt der Anker (`POST /spaces/:id/subscription`) an. Gemessen wird
//   dadurch unverändert dasselbe: die Freigabe-Rechnung hinter dem Endpunkt.
//
// 199d (Audit 6.22): Das Lebenszeichen (POST /fsk/heartbeat) ist gründer-
//   pflichtig — wer nur die space_id kennt, darf eine fremde Freigabe NICHT am
//   Leben halten. Die seedete Zeile hat gruender_id NULL → der erste gültig
//   signierte Heartbeat bindet den Gründer — seit 2912v nur, wenn er der
//   Gründer ist, den der Server über das Haus kennt (kein Trust-on-first-use
//   mehr: sonst band sich ein Fremder, der die space_id kannte).
//
// Lauf: `node signaling-server/fsk-heartbeat-auth.smoke.mjs`.

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { online } from './test-child-identity.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('fsk-heartbeat-smoke.db');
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

// 1266: Die Identitäten entstehen VOR dem Server-Start — ihre IDs sind
// Schlüssel-Fingerabdrücke und müssen in die Hand-Freischalt-Liste, die der
// Server beim Hochfahren einliest (gleiches Muster wie fsk-space-floor).
const founder = await generateIdentity();
const mallory = await generateIdentity();
const FOUNDER_FSK_KEY = founder.deviceId;
// 1525 Schritt C: gebundene Kennung — EINE Konstante, weil sie an 3 Stellen
// gebraucht wird und ein zweiter Aufruf eine andere Zufalls-Kennung ergaebe.
const NOT_APPROVED_ID = gebundeneHausKennung(founder.deviceId, 'not-approved');

// 1525 Schritt C: Die Kennung eines dem Server noch UNBEKANNTEN Hauses muss an
// seinen Gruender gebunden sein. Sie steht darum hier, NACH den Identitaeten —
// vorher gab es den Gruender noch nicht, aus dem sie sich rechnet.
const SPACE_ID = gebundeneHausKennung(founder.deviceId, 'smoke-366ad');

async function run() {
  // 366ad: Die Freigabe wird über die Hand-Liste gesetzt — im Test per ENV.
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env,
      DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_FSK_APPROVALS: JSON.stringify({ [SPACE_ID]: 12 }),
      // 1266: Der Anker unten verlangt `space:create`, und die Stufe kommt
      // seit 1056b aus der Datenbank statt aus der WS-Anmeldung. Ohne diesen
      // Eintrag stünde der Gründer auf 0 und bekäme nicht einmal seinen Anker.
      //
      // 1714gx: Die ZAHL steht hier bewusst nicht mehr. Sie stand als 12 da und
      // war seit 1714et 16 (Befund des Prüfers) — seit 1133 ist sie zweimal
      // gewandert, und jede Wiederholung ist eine Stelle, die beim nächsten Mal
      // still veraltet. Nachzuschlagen ist sie in `FSK_REQUIRED` (`server.js`).
      // Die 18 unten ist mit Absicht höher als jede denkbare Schwelle: dieser
      // Lauf misst den Heartbeat, nicht den Alters-Riegel.
      AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [FOUNDER_FSK_KEY]: 18 }),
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

    const JSON_H = { 'Content-Type': 'application/json' };

    /** Gründer-Anker: der eine Aufruf, den jedes eigene Haus geht (1266). */
    const anchor = async (spaceId) => {
      const ts = Date.now();
      const signature = await signCanonical(
        founder.privateKey, `space-sub-init|${spaceId}|${founder.deviceId}|${ts}`,
      );
      const res = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({
          gruender_id: founder.deviceId, signature, timestamp: ts,
          gruender_public_key_jwk: founder.publicKeyJwk,
        }),
      });
      return res.status;
    };

    /**
     * 1266: `GET /fsk/status/:id` gründer-signiert. Ein GET trägt keinen Body —
     * die vier Teile reisen als Query-Parameter, unterschrieben wird
     * `fsk-status|<space_id>|<gruender_id>|<ts>`.
     */
    const fskStatus = async (spaceId) => {
      const ts = Date.now();
      const sig = await signCanonical(
        founder.privateKey, `fsk-status|${spaceId}|${founder.deviceId}|${ts}`,
      );
      const params = new URLSearchParams({
        gruender_id: founder.deviceId, sig, ts: String(ts),
        pubkey: JSON.stringify(founder.publicKeyJwk),
      });
      const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(spaceId)}?${params}`);
      return { status: res.status, json: await res.json().catch(() => ({})) };
    };

    /** 3642at: the proof in headers (the app's form since 3642at), only the id in the query. */
    const fskStatusHeaders = async (spaceId, { sigFor = founder.privateKey } = {}) => {
      const ts = Date.now();
      const sig = await signCanonical(sigFor, `fsk-status|${spaceId}|${founder.deviceId}|${ts}`);
      const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(spaceId)}?gruender_id=${founder.deviceId}`, {
        headers: {
          'x-aregoland-signature': sig,
          'x-aregoland-timestamp': String(ts),
          'x-aregoland-pubkey': JSON.stringify(founder.publicKeyJwk),
        },
      });
      return { status: res.status, json: await res.json().catch(() => ({})) };
    };

    // 374: signierte HTTP-Anfragen werden gegen den live im WS-Login bewiesenen
    // Schlüssel geprüft. Der Gründer hält die Freigabe per Lebenszeichen am Leben
    // → er muss online sein (Erwachsener, fsk 18). Mallory liefert in seinem Fall
    // den eigenen, selbst-zertifizierenden Schlüssel mit und wird erst NACH der
    // gültigen Signaturprüfung als „nicht der gebundene Gründer" (403) abgewiesen.
    sockets.push(await online(TEST_PORT, { id: founder.deviceId, jwk: founder.publicKeyJwk, priv: founder.privateKey }, { fsk: 18 }));

    // ── 366ad: Selbst-Freischalten ist weg ────────────────────────────────────

    await check('generate: Endpoint entfernt → 404', async () => {
      const res = await fetch(`${BASE}/fsk/generate`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, fsk_stufe: 12 }),
      });
      assertEq(res.status, 404, 'status');
    });

    await check('redeem: Endpoint entfernt → 404', async () => {
      const res = await fetch(`${BASE}/fsk/redeem`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, code: 'X', gruender_id: founder.deviceId }),
      });
      assertEq(res.status, 404, 'status');
    });

    // ── POST /fsk/heartbeat — Lebenszeichen, gründer-pflichtig ─────────────────

    await check('heartbeat: unsigniert → 401 signature_required', async () => {
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, gruender_id: founder.deviceId }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('heartbeat: veralteter Zeitstempel → 401 timestamp_skew', async () => {
      const ts = Date.now() - 6 * 60 * 1000;
      const canonical = `fsk-heartbeat|${SPACE_ID}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'timestamp_skew', 'error');
    });

    // 2912v: kein Trust-on-first-use mehr. Ein Fremder, der die space_id kennt
    // und als ERSTER ein gültig signiertes Lebenszeichen schickt, bindet die
    // ungebundene Zeile nicht — der Server kennt den Gründer des Hauses (Anker).
    await check('heartbeat: Fremder zuerst auf ungebundener Zeile → 403, nichts gebunden (2912v)', async () => {
      assertEq(await anchor(SPACE_ID), 200, 'Anker des echten Gründers');
      const ts = Date.now();
      const canonical = `fsk-heartbeat|${SPACE_ID}|${mallory.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, gruender_id: mallory.deviceId, signature, timestamp: ts, gruender_public_key_jwk: mallory.publicKeyJwk }),
      });
      assertEq(res.status, 403, 'status');
    });

    await check('heartbeat: gültiger Gründer-Nachweis → 200 (bindet Gründer)', async () => {
      const ts = Date.now();
      const canonical = `fsk-heartbeat|${SPACE_ID}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 200, 'status');
      assertEq((await res.json()).ok, true, 'ok');
    });

    await check('heartbeat: Fremder mit eigener gültiger Signatur → 403 (nicht der Gründer)', async () => {
      // Mallory kennt die space_id, signiert korrekt für SEINE ID — der Server
      // lehnt ab, weil der Gründer bereits gebunden ist.
      const ts = Date.now();
      const canonical = `fsk-heartbeat|${SPACE_ID}|${mallory.deviceId}|${ts}`;
      const signature = await signCanonical(mallory.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: SPACE_ID, gruender_id: mallory.deviceId, signature, timestamp: ts, gruender_public_key_jwk: mallory.publicKeyJwk }),
      });
      assertEq(res.status, 403, 'status');
    });

    await check('heartbeat: nicht freigegebene space_id → 404 not_approved', async () => {
      const ts = Date.now();
      const unknownId = NOT_APPROVED_ID;
      const canonical = `fsk-heartbeat|${unknownId}|${founder.deviceId}|${ts}`;
      const signature = await signCanonical(founder.privateKey, canonical);
      const res = await fetch(`${BASE}/fsk/heartbeat`, {
        method: 'POST', headers: JSON_H,
        body: JSON.stringify({ space_id: unknownId, gruender_id: founder.deviceId, signature, timestamp: ts, gruender_public_key_jwk: founder.publicKeyJwk }),
      });
      assertEq(res.status, 404, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'not_approved', 'error');
    });

    // ── GET /fsk/status ───────────────────────────────────────────────────────
    //
    // 1266: Der Endpunkt antwortet nur dem Gründer — also brauchen beide Häuser
    // einen, den der SERVER kennt. Der gebundene Lebenszeichen-Gründer zählt
    // dafür ausdrücklich nicht: `isSpaceFounderActor` liest `public_spaces` und
    // den Anker, nicht `fsk_approved_spaces`. Das steht hier bewusst als eigene
    // Prüfung — sonst fiele der ganze Abschnitt still auf 403 zurück.
    await check('1266: der Anker macht den Gründer server-bekannt', async () => {
      assertEq(await anchor(SPACE_ID), 200, 'freigegebenes Haus');
      assertEq(await anchor(NOT_APPROVED_ID), 200, 'nicht freigegebenes Haus');
    });

    await check('1266: ohne Nachweis → 401, auch am eigenen Haus', async () => {
      const res = await fetch(`${BASE}/fsk/status/${encodeURIComponent(SPACE_ID)}`);
      assertEq(res.status, 401, 'status');
      assertEq((await res.json().catch(() => ({}))).error, 'signature_required', 'error');
    });

    await check('status: freigegebenes Haus mit Lebenszeichen → approved, FSK 12', async () => {
      const { status, json } = await fskStatus(SPACE_ID);
      assertEq(status, 200, 'status');
      assertEq(json.approved, true, 'approved');
      assertEq(json.fsk_stufe, 12, 'fsk_stufe');
    });

    await check('3642at: der Nachweis in Headern gilt (die App sendet ihn so)', async () => {
      const { status, json } = await fskStatusHeaders(SPACE_ID);
      assertEq(status, 200, 'status');
      assertEq(json.approved, true, 'approved');
    });

    await check('3642at: eine falsche Unterschrift im Header → 401', async () => {
      const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const { status, json } = await fskStatusHeaders(SPACE_ID, { sigFor: other.privateKey });
      assertEq(status, 401, 'status');
      assertEq(json.error, 'invalid_signature', 'error');
    });

    await check('status: nicht freigegebenes Haus → not approved, FSK 18', async () => {
      const { status, json } = await fskStatus(NOT_APPROVED_ID);
      assertEq(status, 200, 'status');
      assertEq(json.approved, false, 'approved');
      assertEq(json.fsk_stufe, 18, 'fsk_stufe');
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
