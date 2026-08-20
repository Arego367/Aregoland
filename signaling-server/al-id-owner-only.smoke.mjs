// Smoke-Test Aufgabe 1245 — die Verknüpfung „Geräte-ID → AL-ID" ist eine
// Eigentümer-Auskunft, keine offene.
//
// Hintergrund: Aufgabe 280 legte die sensiblen /whoami-Felder (guardian_1/2,
// is_child, linked_children) hinter einen Eigentümer-Nachweis. Die AL-ID kam
// erst mit 359 dazu und lief bei der Einordnung mit — sie stand in der
// unsensiblen Basis-Antwort. Wer eine Geräte-ID kannte, bekam die AL-ID dazu,
// auch die eines Kindes, das nie im Verzeichnis steht (R4). Genau diese Auskunft
// verbietet Card 1101a dem Server (S2): sie verriete, wer sich für wen
// interessiert. Dieselbe Tür stand im WS-`auth_ok` offen — ein `auth` ohne
// Nachweis ist ein alltäglicher Vorgang (space-helper.ts meldet sich absichtlich
// unsigniert an), und der bekam die AL-ID genauso.
//
// Erwartung nach Fix:
//   1. Signiertes /whoami (Eigentümer) → `al_id` kommt.
//   2. Unsigniertes /whoami → KEINE `al_id`, aber weiterhin alles Unsensible
//      (fsk_stufe, calls_enabled, eudi_verified) — der Riegel darf die
//      FSK-/Anruf-Wege nicht mitreißen.
//   3. /whoami mit der Signatur eines FREMDEN Schlüssels → keine `al_id`.
//   4. WS-auth OHNE Nachweis → `auth_ok` ohne `al_id`.
//   5. WS-auth MIT Nachweis → `auth_ok` mit derselben `al_id`.
//   6. Die Lazy-Vergabe schreibt nur noch für den Eigentümer: ein unsigniertes
//      /whoami auf ein Konto ohne AL-ID legt KEINE Zeile an; der signierte
//      Abruf desselben Kontos legt sie an.
//   7. Ein Kind (steht nie im Verzeichnis, weist sich über seinen selbst-
//      zertifizierenden Schlüssel aus, 1186d) bekommt seine EIGENE AL-ID
//      weiterhin — Fremde bekommen sie nicht.
//   8. /eudi/recover nennt die AL-ID des Recovery-Ziels (Nachweis dort ist der
//      Konto-Anker, nicht die Geräte-ID) — das ist der Ersatzweg für die
//      Geräte-Übernahme, die für ein fremdes Zielgerät nie signieren kann.
//
// Lauf: node signaling-server/al-id-owner-only.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import {
  makeIdentity, makeChildIdentity, signEudiRegister, signChildLink,
  signWhoamiQuery, signWsAuth,
} from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = '/tmp/aregoland-al-id-owner-only-smoke.db';
const TEST_PORT = '31245';
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
let childExit = null;
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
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
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
function assertTrue(c, label) { if (!c) throw new Error(`FAIL ${label}`); console.log(`  ok: ${label}`); }

async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
/** /whoami — `signer` fehlt = unsignierter (fremder) Abruf. */
async function whoami(deviceId, signer) {
  const q = signer ? await signWhoamiQuery(signer) : '';
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(deviceId)}${q}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}
/**
 * `/whoami` mit einer Signatur, die zu einer ANDEREN Identität gehört: Query von
 * `signer`, Pfad auf `deviceId`. Der Server muss das genauso behandeln wie gar
 * keinen Nachweis — sonst zählte irgendeine gültige Signatur, statt der richtigen.
 */
async function whoamiWithForeignProof(deviceId, signer) {
  const q = await signWhoamiQuery(signer);
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(deviceId)}${q}`);
  return { status: r.status, json: await r.json().catch(() => null) };
}
/** Einmal per WS anmelden und das `auth_ok` zurückgeben. `proof=false` = ohne Nachweis. */
async function authOnce(identity, { proof = true } = {}) {
  const ws = new WebSocket(WS_URL);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const extra = proof ? await signWsAuth(identity) : {};
  ws.send(JSON.stringify({
    type: 'auth', deviceId: identity.id, publicKeyJwk: identity.jwk,
    hideOnlineStatus: true, ...extra,
  }));
  // Grosszuegige Frist: im Sammellauf des Deploy-Gates laufen mehrere Smokes
  // parallel, und ein knapper Timeout waere ein Flaky, das jeden Deploy anhaelt.
  const msg = await new Promise((res) => {
    const t = setTimeout(() => res(null), 10_000);
    ws.on('message', (m) => {
      try {
        const parsed = JSON.parse(m.toString());
        if (parsed.type === 'auth_ok') { clearTimeout(t); res(parsed); }
      } catch {}
    });
  });
  ws.close();
  return msg;
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
/** Liest die AL-ID-Zeile direkt aus der DB — beweist, ob VERGEBEN wurde. */
function alIdRow(deviceId) {
  return withDb((s) => s.prepare(
    `SELECT al_id FROM al_id_registry WHERE device_id = ? AND kind = 'person'`
  ).get(deviceId)?.al_id ?? null);
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // ── Erwachsenen-Konto A einrichten ────────────────────────────────────────
  const a = await makeIdentity();
  const fremd = await makeIdentity();
  const regA = await post('/eudi/register', await signEudiRegister(a, 'eudi-hash-1245-a'));
  assertEq(regA.status, 200, '0 /eudi/register für A');

  // ── 1) Eigentümer sieht seine AL-ID ───────────────────────────────────────
  const eigen = await whoami(a.id, a);
  assertEq(eigen.status, 200, '1 signiertes /whoami → 200');
  const alIdA = eigen.json?.al_id;
  assertTrue(typeof alIdA === 'string' && alIdA.startsWith('AL-'),
    `1 Eigentümer bekommt seine AL-ID (${alIdA})`);

  // ── 2) Fremder bekommt sie nicht — Unsensibles bleibt ─────────────────────
  const fremdSicht = await whoami(a.id);
  assertEq(fremdSicht.status, 200, '2 unsigniertes /whoami → 200 (kein Fehler, nur weniger)');
  assertEq(fremdSicht.json?.al_id, undefined, '2 KEINE al_id ohne Eigentümer-Nachweis');
  assertEq(typeof fremdSicht.json?.fsk_stufe, 'number', '2 fsk_stufe kommt weiterhin');
  assertEq(typeof fremdSicht.json?.calls_enabled, 'boolean', '2 calls_enabled kommt weiterhin');
  assertEq(typeof fremdSicht.json?.eudi_verified, 'boolean', '2 eudi_verified kommt weiterhin');

  // ── 3) Fremde Signatur zählt nicht ────────────────────────────────────────
  const mitFremdemNachweis = await whoamiWithForeignProof(a.id, fremd);
  assertEq(mitFremdemNachweis.json?.al_id, undefined,
    '3 Signatur eines fremden Schlüssels öffnet die Auskunft nicht');

  // ── 4/5) Dieselbe Grenze im WS-`auth_ok` ──────────────────────────────────
  const ohneNachweis = await authOnce(a, { proof: false });
  assertTrue(ohneNachweis !== null, '4 unsigniertes WS-auth wird trotzdem bestätigt (auth_ok kommt)');
  assertTrue(!ohneNachweis.al_id, '4 auth_ok ohne Nachweis trägt KEINE al_id');
  assertEq(typeof ohneNachweis.fsk_stufe, 'number', '4 auth_ok liefert weiterhin die Stufe');

  const mitNachweis = await authOnce(a);
  assertEq(mitNachweis?.al_id, alIdA, '5 auth_ok mit Nachweis trägt dieselbe al_id');

  // ── 6) Die Lazy-Vergabe schreibt nur für den Eigentümer ───────────────────
  // Konto B existiert (unsigniertes WS-auth legt die user_auth-Zeile an), hat
  // aber noch keine AL-ID: die Vergabe hängt seit 1245 am Nachweis.
  const b = await makeIdentity();
  await authOnce(b, { proof: false });
  assertEq(alIdRow(b.id), null, '6 unsigniertes WS-auth vergibt keine AL-ID');
  const bFremd = await whoami(b.id);
  assertEq(bFremd.status, 200, '6 /whoami auf B existiert (Konto ist angelegt)');
  assertEq(alIdRow(b.id), null, '6 unsigniertes /whoami vergibt auch keine — kein Fremd-Schreiben');
  const bEigen = await whoami(b.id, b);
  assertTrue(typeof bEigen.json?.al_id === 'string' && bEigen.json.al_id.startsWith('AL-'),
    `6 der signierte Abruf vergibt sie (${bEigen.json?.al_id})`);
  assertEq(alIdRow(b.id), bEigen.json.al_id, '6 und schreibt genau diese Zeile');

  // ── 7) Kind: eigener Weg bleibt offen, fremder bleibt zu ──────────────────
  // Ein Kind steht NIE im Verzeichnis (R4/1186d) und weist sich über seinen
  // selbst-zertifizierenden Schlüssel aus — genau der Fall, der vorher offenlag.
  const kind = await makeChildIdentity();
  const link = await post('/child-link', await signChildLink(kind, a.id));
  assertEq(link.status, 200, '7 /child-link für das Kind');
  const kindEigen = await whoami(kind.id, kind);
  const alIdKind = kindEigen.json?.al_id;
  assertTrue(typeof alIdKind === 'string' && alIdKind.startsWith('AL-'),
    `7 das Kind bekommt seine eigene AL-ID (${alIdKind})`);
  const kindFremd = await whoami(kind.id);
  assertEq(kindFremd.json?.al_id, undefined,
    '7 wer nur die Geräte-ID des Kindes kennt, bekommt seine AL-ID NICHT');

  // ── 8) Ersatzweg für die Geräte-Übernahme ─────────────────────────────────
  // Sie zeigt die AL-ID des Ziel-Kontos in der Bestätigung, kann für das FREMDE
  // Zielgerät aber nie signieren. Nachweis dort ist der Konto-Anker.
  const recover = await post('/eudi/recover', { eudi_hash: 'eudi-hash-1245-a' });
  assertEq(recover.status, 200, '8 /eudi/recover → 200');
  assertEq(recover.json?.device_id, a.id, '8 findet das Recovery-Ziel');
  assertEq(recover.json?.al_id, alIdA, '8 und nennt dessen AL-ID');

  console.log('\nALLE CHECKS BESTANDEN ✓');
} catch (err) {
  failed = true;
  console.error('\n✗ ' + (err?.message || err));
  console.error('--- Server-Ausgabe ---');
  for (const [, line] of childOutput) process.stderr.write(line);
} finally {
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  process.exit(failed ? 1 : 0);
}
