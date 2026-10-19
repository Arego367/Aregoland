// Sicherheits-Regression 1406 — ein gelöschtes Konto kommt über `/child-link`
// nicht als Kind-Konto zurück.
//
// Der Riss (gemessen in 1406, Schritt A): Kind mit Verwalter, der Verwalter hat
// noch eine gültige Bitte (24 h) liegen. Das Kind löscht sein ganzes Konto
// (`POST /account/delete`), der Grabstein steht. Danach bestätigt der Verwalter
// dieselbe Bitte noch einmal — 200, eine NEUE user_auth-Zeile, guardian_1 wieder
// gesetzt, und beim Ex-Verwalter stand das gelöschte Kind wieder in der Liste
// (**R6**). `/child-link` war die einzige Tür, die den Grabstein nicht fragte.
//
// Der ehrliche Weg zurück (1406, Schritt B): Eine Kennung mit Grabstein kommt nie
// wieder — Anmeldung und /whoami weisen sie ab, das Gerät setzt sich zurück, und
// eine neue Kennung entsteht an `/identity/id-taken` vorbei, das den Grabstein als
// vergeben zählt. Wer nach der Löschung neu verknüpft wird, hat also eine NEUE
// Kennung und eine NEUE Bitte. Der Riegel darf genau diesen Weg nicht treffen.
//
// Geprüft wird:
//   1. Die alte Bitte nach der Löschung → 410 account_deleted, und es entsteht
//      KEINE user_auth-Zeile.
//   2. Der Grabstein-Weg ist wirklich der einzige: die alte Kennung meldet sich
//      nicht mehr an und gilt bei `/identity/id-taken` als vergeben.
//   3. Der ehrliche Weg bleibt heil: dasselbe Kind mit neuer Kennung und neuer
//      Bitte wird ganz normal verknüpft.
//
// Gegenprobe (dass der Test nicht bloß mitläuft): den Riegel in `/child-link`
// (`isDeviceIdTombstoned(child_id)`) entfernen → 1 wird rot (200 statt 410, die
// Zeile ist wieder da). Die Mutante liegt unter
// `tests/mutants/signaling-server/child-link-tombstone.smoke.mjs.patch`.
//
// Lauf: node signaling-server/child-link-tombstone.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import {
  makeIdentity, signChildLink, whoamiOwnerRequest, signEudiRegister, signIdentityLink,
  signAccountDelete, signWsAuth, online,
} from './test-child-identity.mjs';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-link-tombstone-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Wie im gemessenen Fall: Kind auf 12, Verwalter auf 18 (1346).
const kind = await makeIdentity();
const kindNeu = await makeIdentity();
const verwalter = await makeIdentity();

const childOutput = [];
let childExit = null;
const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: {
    ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '',
    AREGOLAND_ACCOUNT_FSK: JSON.stringify({ [kind.id]: 12, [kindNeu.id]: 12, [verwalter.id]: 18 }),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertEq(a, e, label) {
  if (a !== e) throw new Error(`FAIL ${label}: expected ${JSON.stringify(e)}, got ${JSON.stringify(a)}`);
  console.log(`  ok: ${label} = ${JSON.stringify(a)}`);
}
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoami(id, signer) {
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(id)}`, await whoamiOwnerRequest(signer));
  return { status: r.status, json: await r.json().catch(() => null) };
}
/** Direkt in die Datenbank sehen: ob eine Zeile über diesen Menschen zurückkam. */
function zeilen(sql, ...args) {
  const d = new Database(TEST_DB, { readonly: true });
  try { return d.prepare(sql).get(...args).n; } finally { d.close(); }
}
const authZeilen = (id) => zeilen(`SELECT COUNT(*) AS n FROM user_auth WHERE device_id = ?`, id);
const grabsteine = (id) => zeilen(`SELECT COUNT(*) AS n FROM deleted_device_ids WHERE device_id = ?`, id);

/**
 * Die Bestätigung des Verwalters für eine liegende Bitte — immer frisch, wie beim
 * echten Tippen (zeichengleich mit `signChildLink` in test-child-identity.mjs).
 */
async function bestaetigt(bitte, guardianIdent) {
  const guardian_timestamp = new Date().toISOString();
  const sig = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, guardianIdent.priv,
    new TextEncoder().encode(guardianIdent.id + 'child_link_confirm' + bitte.child_id + bitte.timestamp + guardian_timestamp),
  );
  return {
    ...bitte,
    guardian_signature: Buffer.from(sig).toString('base64'),
    guardian_timestamp,
    guardian_public_key_jwk: guardianIdent.jwk,
  };
}

/** Die WS-Anmeldung einer Kennung — liefert den ersten Antwort-Rahmen. */
function wsAnmeldung(ident) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
    const t = setTimeout(() => { try { ws.close(); } catch {} rej(new Error('ws timeout')); }, 5000);
    ws.on('open', async () => ws.send(JSON.stringify({
      type: 'auth', deviceId: ident.id, publicKeyJwk: ident.jwk, ...(await signWsAuth(ident, ws)),
    })));
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type !== 'auth_ok' && m.type !== 'auth_error') return;
      clearTimeout(t);
      try { ws.close(); } catch {}
      res(m);
    });
    ws.on('error', (e) => { clearTimeout(t); rej(e); });
  });
}

let failed = false;
const sockets = [];
try {
  await waitForReady();
  console.log('server ready');
  sockets.push(await online(TEST_PORT, verwalter));
  sockets.push(await online(TEST_PORT, kind));
  // Das Kind braucht ein bestätigtes Gerät, sonst darf es sein Konto nicht
  // löschen (593a).
  const HASH = 'eudi-hash-1406-kind';
  assertEq((await post('/eudi/register', await signEudiRegister(kind, HASH))).status, 200, '0a Kind am Anker');
  assertEq((await post('/identity/link', await signIdentityLink(kind, HASH, { device_name: 'Kind' }))).status, 200, '0b Kind-Gerät bestätigt');

  // ── Ausgangslage: verknüpft, und eine zweite gültige Bitte wartet ────────
  assertEq((await post('/child-link', await signChildLink(kind, verwalter))).status, 200, '0c Verknüpfung entsteht');
  assertEq((await whoami(kind.id, kind)).json?.guardian_1, verwalter.id, '0d Verwalter steht');
  // Eine zweite, noch nicht bestätigte Bitte des Kindes — die alte, die der
  // Verwalter nach der Löschung noch in der Hand hat. Bestätigt wird sie erst
  // unten, mit frischer eigener Unterschrift wie im normalen Ablauf.
  const alteBitte = await signChildLink(kind, verwalter.id, { guardian: false });

  // ── Das Kind löscht sein Konto ───────────────────────────────────────────
  assertEq((await post('/account/delete', await signAccountDelete(kind))).status, 200, '0e Kind löscht sein Konto');
  assertEq(authZeilen(kind.id), 0, '0f user_auth-Zeile ist weg');
  assertEq(grabsteine(kind.id), 1, '0g Grabstein steht');

  // ── 1) Die alte Bitte nach der Löschung ─────────────────────────────────
  const nachLoeschungBody = await bestaetigt(alteBitte, verwalter);
  const nachLoeschung = await post('/child-link', nachLoeschungBody);
  assertEq(nachLoeschung.status, 410, '1a die alte Bitte trägt nicht mehr');
  assertEq(nachLoeschung.json?.error, 'account_deleted', '1b Fehlercode account_deleted');
  assertEq(authZeilen(kind.id), 0, '1c und es entsteht KEINE user_auth-Zeile');
  assertEq(zeilen(`SELECT COUNT(*) AS n FROM user_auth WHERE guardian_1 = ? OR guardian_2 = ?`, verwalter.id, verwalter.id), 0,
    '1d beim Verwalter hängt kein Kind');

  // ── 2) Die alte Kennung kommt auf keinem Weg zurück ──────────────────────
  const anmeldung = await wsAnmeldung(kind);
  assertEq(anmeldung.type, 'auth_error', '2a die alte Kennung meldet sich nicht mehr an');
  assertEq(anmeldung.error, 'account_deleted', '2b Grund account_deleted');
  const vergeben = await (await fetch(`${BASE}/identity/id-taken?device_id=${encodeURIComponent(kind.id)}`)).json();
  assertEq(vergeben.taken, true, '2c eine neue Identität kann die alte Kennung nicht wieder bekommen');

  // ── 3) Der ehrliche Weg zurück bleibt heil ──────────────────────────────
  // Dasselbe Kind richtet sein Gerät neu ein: neuer Schlüssel, neue Kennung,
  // neue Bitte.
  const frei = await (await fetch(`${BASE}/identity/id-taken?device_id=${encodeURIComponent(kindNeu.id)}`)).json();
  assertEq(frei.taken, false, '3a die neue Kennung ist frei');
  sockets.push(await online(TEST_PORT, kindNeu));
  assertEq((await post('/child-link', await signChildLink(kindNeu, verwalter))).status, 200,
    '3b neue Kennung, neue Bitte → Verknüpfung entsteht');
  assertEq((await whoami(kindNeu.id, kindNeu)).json?.guardian_1, verwalter.id, '3c Verwalter steht am neuen Konto');
  assertEq(authZeilen(kind.id), 0, '3d die alte Kennung bleibt weg');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const ws of sockets) { try { ws.close(); } catch {} }
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
