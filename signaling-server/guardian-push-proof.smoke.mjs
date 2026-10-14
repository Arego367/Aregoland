// Smoke-Test Deckblatt 1314 Schritt F — was etwas über ein KIND trägt, erreicht
// nur eine Sitzung, die genau diese Kennung nachgewiesen hat.
//
// BEFUND (Tester, 1314d, an einem laufenden Server nachgestellt): `onlineUsers`
// war nach der BEHAUPTETEN Geräte-Kennung geschlüsselt. Der WS-Handshake trug
// jede Verbindung unter der Kennung ein, die sie nannte — `authOwner` steuerte
// den INHALT von `auth_ok`, nicht die ZUSTELLUNG. Wer eine fremde Kennung
// kannte, meldete sich unsigniert unter ihr an und bekam, was für sie bestimmt
// war; der echte Inhaber merkte nichts (die Sockets sind ein Set, seine
// Verbindung blieb unberührt). Darüber liefen unter anderem:
//   * `child_settings_update` — Verwalter-Kennung, Kind-Kennung, Kategorie
//   * `child_contact_approved` — Verwalter-, Kind- und Kontakt-Kennung
//   * `child_linked` — dass dieser Mensch ein Kind verwaltet, samt Kennung
//   * `child_profile_self_edit` — Kind-Kennung, Profil UND FSK-Stufe des Kindes
// Ein Kind steht nie im Verzeichnis (**R4**), und genau seine Stufe lag damit
// hinter der bloßen Kenntnis einer Kennung.
//
// DIE BAUFORM (1247, hier festgenagelt): Der Riegel sitzt am EINTRAG, nicht an
// den einzelnen Zustell-Stellen — `onlineUsers` enthält seither nur noch
// nachgewiesene Sitzungen, und damit ist jede der 40 Stellen mit zu, auch die
// nächste neue. Dieser Lauf misst das an den Kinder-Meldungen, weil sie die
// schärfsten sind: ein Einzel-Riegel je Nachricht ist dadurch entbehrlich.
//
// WAS HIER FESTGENAGELT WIRD. Jeder Halt trägt seine Gegenprobe im selben Lauf:
// neben der Abwesenheit beim Behaupter steht immer, dass dieselbe Meldung beim
// echten Inhaber ankommt — sonst hätte auch ein kaputter Prüfstand „nichts
// angekommen" gemeldet.
//   H1 `child_settings_update` (POST /child-settings/update) — seit 2955ez
//      schickt der Server hier GAR NICHTS mehr (der Push trug keine
//      Verwalter-Unterschrift, jedes Kind wies ihn ab; die Einstellung reist als
//      signiertes Paket vom Verwalter-Gerät). H1 misst darum, dass er weg
//      bleibt — bei beiden Leitungen (3023d; bis dahin stand hier die Gegenprobe
//      „das echte Kind bekommt es", die seit 2955ez rot war).
//   H2 `child_contact_approved` (POST /child-settings/approve-contact)
//   H3 `child_linked` (POST /child-link) — Richtung Verwalter
//   H4 `child_profile_self_edit` (WS, vom Kind) — Richtung Verwalter
//
// Lauf: node signaling-server/guardian-push-proof.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import {
  makeIdentity, makeChildIdentity, signChildLink, signWsAuth, signEudiRegister,
  signGuardianSettingUpdate, signApproveContact, signChildSettings,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('guardian-push-proof-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const server = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const serverOutput = [];
server.stdout.on('data', (b) => serverOutput.push(b.toString()));
server.stderr.on('data', (b) => serverOutput.push(b.toString()));
let serverExit = null;
server.on('exit', (code, signal) => { serverExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverExit) throw new Error(`Server beim Start beendet (code=${serverExit.code}, signal=${serverExit.signal})`);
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
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
/** Stufe direkt in der Server-Wahrheit setzen (der Login liest sie nur, 1056b). */
function setFsk(deviceId, stufe) {
  withDb((s) => s.prepare(`UPDATE user_auth SET fsk_stufe = ? WHERE device_id = ?`).run(stufe, deviceId));
}

/**
 * Eine offene Leitung, die alles sammelt. `identity = null` ist der Angreifer:
 * er BEHAUPTET die Kennung nur, ohne Schlüssel und ohne Unterschrift — genau die
 * Anmeldung, die vor 1247 in die Zustell-Tabelle kam.
 */
class Leitung {
  constructor(id, identity = null) { this.id = id; this.identity = identity; this.events = []; this.ws = null; }
  async connect() {
    this.ws = new WebSocket(WS_URL);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    // 2955bs: Nachweis an DIESE Leitung gebunden (signWsAuth braucht die ws).
    const proof = this.identity ? await signWsAuth(this.identity, this.ws) : {};
    this.ws.send(JSON.stringify({ type: 'auth', deviceId: this.id, hideOnlineStatus: true, ...proof }));
    await new Promise((r) => setTimeout(r, 250));
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  zahl(type) { return this.events.filter((e) => e.type === type).length; }
  close() { try { this.ws?.close(); } catch {} }
}
/** Kurz Luft lassen, damit ein ausgelöster Push wirklich ankäme, wenn es ihn gäbe. */
const settle = () => new Promise((r) => setTimeout(r, 400));

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  // ── Aufbau: ein Verwalter, sein Kind, ein Kontakt ──────────────────────────
  const verwalter = await makeIdentity();
  const kind = await makeChildIdentity();
  const kontakt = await makeIdentity();
  assertEq((await post('/eudi/register', await signEudiRegister(verwalter, 'eudi-1314f-verwalter'))).status, 200,
    'Aufbau: Verwalter-Konto ist EUDI-bestätigt');
  assertEq((await post('/child-link', await signChildLink(kind, verwalter))).status, 200,
    'Aufbau: Kind ist verknüpft');
  // Nur ein bestätigtes Konto (Stufe 18) darf für ein Kind entscheiden (1346).
  setFsk(verwalter.id, 18);

  // Je Kennung zwei Leitungen: die echte (nachgewiesen) und der Behaupter.
  const echtesKind = new Leitung(kind.id, kind); await echtesKind.connect();
  const falschesKind = new Leitung(kind.id); await falschesKind.connect();
  const echterVerwalter = new Leitung(verwalter.id, verwalter); await echterVerwalter.connect();
  const falscherVerwalter = new Leitung(verwalter.id); await falscherVerwalter.connect();

  // Vorprobe: der Behaupter kommt durch den Handshake — er wird nicht abgewiesen,
  // er bekommt nur nichts. Sonst maße dieser Lauf eine zugefallene Leitung.
  assertEq(falschesKind.zahl('auth_ok'), 1, 'Vorprobe: die behauptete Anmeldung wird bestätigt (auth_ok)');
  assertEq(falschesKind.events.find((e) => e.type === 'auth_ok').proven, false,
    'Vorprobe: und sie sagt dem Menschen, dass sie unbewiesen ist (P14)');

  // ── H1 `child_settings_update` ─────────────────────────────────────────────
  const einstellung = await post('/child-settings/update',
    // 2941g: only a category the child knows passes the server (unknown → 400).
    await signGuardianSettingUpdate(verwalter, kind.id, 'notifications'));
  assertEq(einstellung.status, 200, 'H1 /child-settings/update → 200');
  await settle();
  assertEq(falschesKind.zahl('child_settings_update'), 0,
    'H1 die behauptete Kind-Kennung bekommt KEIN child_settings_update');
  assertEq(echtesKind.zahl('child_settings_update'), 0,
    'H1 auch das echte Kind bekommt keinen Server-Push (2955ez: die Einstellung reist als signiertes Paket vom Verwalter-Gerät)');

  // ── H2 `child_contact_approved` ────────────────────────────────────────────
  const freigabe = await post('/child-settings/approve-contact',
    await signApproveContact(verwalter, kind.id, kontakt.id));
  assertEq(freigabe.status, 200, 'H2 /child-settings/approve-contact → 200');
  await settle();
  assertEq(falschesKind.zahl('child_contact_approved'), 0,
    'H2 die behauptete Kind-Kennung bekommt KEINE Kontakt-Freigabe');
  assertEq(echtesKind.zahl('child_contact_approved'), 1,
    'H2 Gegenprobe: das echte Kind bekommt sie');

  // ── H3 `child_linked` — Richtung Verwalter ─────────────────────────────────
  const zweitesKind = await makeChildIdentity();
  assertEq((await post('/child-link', await signChildLink(zweitesKind, verwalter))).status, 200,
    'H3 zweites Kind verknüpft');
  await settle();
  assertEq(falscherVerwalter.zahl('child_linked'), 0,
    'H3 die behauptete Verwalter-Kennung erfährt NICHT, dass dieser Mensch ein Kind verwaltet');
  assertEq(echterVerwalter.zahl('child_linked'), 1,
    'H3 Gegenprobe: der echte Verwalter erfährt es');

  // ── H4 `child_profile_self_edit` — 2941cl: kein Klartext-Weg mehr ─────────
  // Das Kind schickt seine Änderung seit 2941t versiegelt (`guardian_relay`);
  // der Klartext-Rahmen hat keinen Empfänger mehr — weder der behauptete noch
  // der echte Verwalter bekommt Kind-Kennung oder Stufe. Dass beide Leitungen
  // leben, zeigt H3 eben (Gegenprobe dort).
  assertEq((await post('/child-settings', await signChildSettings(verwalter, kind.id, { nickname_self_edit: true }))).status, 200,
    'H4 Aufbau: Verwalter gibt den Spitznamen frei');
  echtesKind.send({ type: 'child_profile_self_edit', profile: { nickname: 'Fuchs' } });
  await settle();
  assertEq(falscherVerwalter.zahl('child_profile_self_edit'), 0,
    'H4 die behauptete Verwalter-Kennung bekommt weder Kind-Kennung noch Stufe');
  assertEq(echterVerwalter.zahl('child_profile_self_edit'), 0,
    'H4 auch der echte Verwalter nicht: der Klartext-Weg ist ausgebaut (2941cl)');

  for (const l of [echtesKind, falschesKind, echterVerwalter, falscherVerwalter]) l.close();
  console.log('\nOK — was über ein Kind spricht, geht nur an eine nachgewiesene Sitzung.');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e));
  if (serverOutput.length) console.error('--- Server-Ausgabe ---\n' + serverOutput.join(''));
} finally {
  server.kill();
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
