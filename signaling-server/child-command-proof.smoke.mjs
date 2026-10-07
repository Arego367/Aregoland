// Smoke-Test Deckblatt 1314 Schritt H — im Namen eines Menschen handelt nur, wer
// dessen Kennung nachgewiesen hat.
//
// BEFUND (Tester, 1314e, an einem laufenden Server nachgestellt). 1247 hat die
// ZUSTELLUNG an den Nachweis gebunden; die Gegenrichtung blieb davon unberührt,
// und sie ist die schärfere: mitlesen ist schlimm, im Namen eines Kindes handeln
// ist schlimmer.
//
// Der Handshake setzte `session.is_child` und `session.guardians` aus der
// Datenbank — ausdrücklich unabhängig vom Nachweis, mit der Begründung, das sei
// server-interner Routing-State und nicht das, was zum Client geht. Das stimmt
// für das, was die Felder SIND, und es war der falsche Schluss: die drei
// Kind-Befehle fragen nichts als diese beiden Felder. Wer eine Kind-Kennung
// behauptete, bekam also eine Sitzung, die als dieses Kind galt und dessen echte
// Verwalter kannte — und schickte ihnen eine erfundene Meldung in seinem Namen.
//
// Der schärfste Einzelfall stand daneben: `child_action_response` fragte GAR
// NICHT, ob der Absender Verwalter dieses Kindes ist. Wer eine Kind-Kennung
// kannte, schickte ihm eine erfundene Zustimmung seines Verwalters — damit wird
// die Kinderschutz-Mechanik selbst zum Werkzeug gegen das Kind (**R1**, **R2**).
// Das ist keine Preisgabe mehr, sondern eine Fernsteuerung.
//
// WAS HIER FESTGENAGELT WIRD. Jeder Halt trägt seine Gegenprobe im selben Lauf:
// neben der Abwesenheit steht immer, dass derselbe Rahmen vom echten Absender
// ankommt. Und die Empfänger sind durchweg NACHGEWIESEN — was hier nicht ankommt,
// hält also dieser Riegel auf und nicht der aus 1247.
//   H1 `child_action_request` von einer behaupteten Kind-Sitzung
//   H2 `guardian_relay` von einer behaupteten Kind-Sitzung
//   H3 `child_profile_self_edit` von einer behaupteten Kind-Sitzung (1859)
//   H4 `child_action_response` von einer behaupteten Verwalter-Sitzung
//   H5 `child_action_response` von einem NACHGEWIESENEN Fremden — der Nachweis
//      allein genügt nicht, die Verwalterschaft wird eigens gefragt
//   H6 2943: der Zweig ist ausgebaut — auch der echte Verwalter erreicht damit
//      niemanden, und der Inbox-Relay weist den Typ ab (mit Anker-Rahmen)
//
// Lauf: node signaling-server/child-command-proof.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, makeChildIdentity, signChildLink, signWsAuth, signChildSettings } from './test-child-identity.mjs';
import Database from 'better-sqlite3';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-command-proof-smoke.db');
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

/** `identity = null` = der Angreifer: er BEHAUPTET die Kennung nur. */
class Leitung {
  constructor(id, identity = null) { this.id = id; this.identity = identity; this.events = []; this.ws = null; }
  async connect() {
    this.ws = new WebSocket(WS_URL);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    const proof = this.identity ? { publicKeyJwk: this.identity.jwk, ...(await signWsAuth(this.identity, this.ws)) } : {};
    this.ws.send(JSON.stringify({ type: 'auth', deviceId: this.id, hideOnlineStatus: true, ...proof }));
    await new Promise((r) => setTimeout(r, 250));
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  zahl(type) { return this.events.filter((e) => e.type === type).length; }
  close() { try { this.ws?.close(); } catch {} }
}
const settle = () => new Promise((r) => setTimeout(r, 400));

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const verwalter = await makeIdentity();
  const kind = await makeChildIdentity();
  const fremder = await makeIdentity();
  assertEq((await post('/child-link', await signChildLink(kind, verwalter))).status, 200,
    'Aufbau: Kind ist verknüpft');

  // BEIDE Empfänger sind nachgewiesen — was hier nicht ankommt, hält der
  // Sende-Riegel auf und nicht der Zustell-Riegel aus 1247.
  const empfVerwalter = new Leitung(verwalter.id, verwalter); await empfVerwalter.connect();
  const empfKind = new Leitung(kind.id, kind); await empfKind.connect();

  const falschesKind = new Leitung(kind.id); await falschesKind.connect();
  const falscherVerwalter = new Leitung(verwalter.id); await falscherVerwalter.connect();
  const echterFremder = new Leitung(fremder.id, fremder); await echterFremder.connect();

  // Vorprobe: die behauptete Anmeldung wird bestätigt — sie wird nicht abgewiesen,
  // sie darf nur nichts. Sonst maße dieser Lauf eine zugefallene Leitung.
  assertEq(falschesKind.events.find((e) => e.type === 'auth_ok')?.proven, false,
    'Vorprobe: die behauptete Sitzung steht, und sie weiß, dass sie unbewiesen ist (P14)');
  assertEq(echterFremder.events.find((e) => e.type === 'auth_ok')?.proven, true,
    'Vorprobe: der Fremde ist wirklich nachgewiesen (sein Halt unten misst die Verwalterschaft)');

  // ── H1 `child_action_request` ──────────────────────────────────────────────
  falschesKind.send({ type: 'child_action_request', action: 'kontakt', details: 'erfunden' });
  await settle();
  assertEq(empfVerwalter.zahl('child_action_request'), 0,
    'H1 die behauptete Kind-Sitzung erreicht die echten Verwalter NICHT');
  assertEq(falschesKind.zahl('child_action_pending'), 0,
    'H1 und sie bekommt auch keine Quittung (S10: still abgewiesen)');
  // 2943: the server branch is gone (no app sends the frame) — the real child
  // reaches nobody with it either, and gets no receipt.
  empfKind.send({ type: 'child_action_request', action: 'kontakt', details: 'echt' });
  await settle();
  assertEq(empfVerwalter.zahl('child_action_request'), 0,
    'H1 auch das echte Kind nicht: der Zweig ist ausgebaut (2943)');
  assertEq(empfKind.zahl('child_action_pending'), 0, 'H1 keine Quittung mehr');

  // ── H2 `guardian_relay` ────────────────────────────────────────────────────
  falschesKind.send({ type: 'guardian_relay', sealed: ['umschlag-erfunden'] });
  await settle();
  assertEq(empfVerwalter.zahl('child_guardian_relay'), 0,
    'H2 die behauptete Kind-Sitzung bekommt keine Brücke zu den Verwaltern');
  empfKind.send({ type: 'guardian_relay', sealed: ['umschlag-echt'] });
  await settle();
  assertEq(empfVerwalter.zahl('child_guardian_relay'), 1,
    'H2 Gegenprobe: das echte Kind bekommt sie');

  // ── H3 `child_profile_self_edit` ───────────────────────────────────────────
  falschesKind.send({ type: 'child_profile_self_edit', profile: { nickname: 'Erfunden' } });
  await settle();
  assertEq(empfVerwalter.zahl('child_profile_self_edit'), 0,
    'H3 die behauptete Kind-Sitzung ändert nichts im Namen des Kindes');
  // 2912v: the server also honours the guardian's switch now — with
  // `nickname_self_edit` off (the default) even the real child's nickname stops.
  empfKind.send({ type: 'child_profile_self_edit', profile: { nickname: 'Echt' } });
  await settle();
  assertEq(empfVerwalter.zahl('child_profile_self_edit'), 0,
    'H3 Spitzname aus: auch das echte Kind ändert ihn nicht (2912v)');
  assertEq((await post('/child-settings', await signChildSettings(verwalter, kind.id, { nickname_self_edit: true }))).status, 200,
    'H3 Aufbau: Verwalter gibt den Spitznamen frei');
  empfKind.send({ type: 'child_profile_self_edit', profile: { nickname: 'Echt' } });
  await settle();
  assertEq(empfVerwalter.zahl('child_profile_self_edit'), 1,
    'H3 Gegenprobe: das echte Kind kommt durch');

  // 2941bz: lists from 16 on (the ACCOUNT's level), and at most 32 entries each.
  // The level straight in the server's truth (the login only reads it, 1056b).
  {
    const sdb = new Database(TEST_DB);
    sdb.pragma('journal_mode = WAL');
    try { sdb.prepare(`UPDATE user_auth SET fsk_stufe = 16 WHERE device_id = ?`).run(kind.id); } finally { sdb.close(); }
  }
  const link = (i) => ({ platform: 'web', url: `https://example.org/${i}` });
  empfKind.send({ type: 'child_profile_self_edit', profile: { nickname: 'Echt', socialLinks: [link(1), link(2), link(3)] } });
  await settle();
  const kurz = empfVerwalter.events.filter((e) => e.type === 'child_profile_self_edit').at(-1);
  assertEq(kurz?.profile?.socialLinks?.length ?? 0, 3, 'H3b drei Links ab 16 kommen durch');
  empfKind.send({ type: 'child_profile_self_edit', profile: { nickname: 'Echt', socialLinks: Array.from({ length: 33 }, (_, i) => link(i)) } });
  await settle();
  const lang = empfVerwalter.events.filter((e) => e.type === 'child_profile_self_edit').at(-1);
  assertEq(lang?.profile?.nickname ?? null, 'Echt', 'H3b der Spitzname kommt trotzdem');
  assertEq(lang?.profile?.socialLinks ?? null, null, 'H3b 33 Links: die Liste wird nicht weitergegeben');

  // ── H4/H5 `child_action_response` ──────────────────────────────────────────
  falscherVerwalter.send({ type: 'child_action_response', child_id: kind.id, approved: true, action: 'kontakt' });
  await settle();
  assertEq(empfKind.zahl('child_action_response'), 0,
    'H4 die behauptete Verwalter-Sitzung schickt dem Kind KEINE erfundene Zustimmung');

  echterFremder.send({ type: 'child_action_response', child_id: kind.id, approved: true, action: 'kontakt' });
  await settle();
  assertEq(empfKind.zahl('child_action_response'), 0,
    'H5 auch ein NACHGEWIESENER Fremder nicht — der Nachweis allein ist nicht die Verwalterschaft');

  // ── H6 ────────────────────────────────────────────────────────────────────
  // 2943 (D): the branch is gone (no app sends or listens) — the real, proven
  // guardian reaches nobody with it either …
  empfVerwalter.send({ type: 'child_action_response', child_id: kind.id, approved: true, action: 'kontakt' });
  await settle();
  assertEq(empfKind.zahl('child_action_response'), 0,
    'H6 auch der echte Verwalter nicht: der Zweig ist ausgebaut (2943)');
  // … and the open inbox relay refuses the type (`RELAY_SERVER_ONLY_TYPES`);
  // an ordinary relay frame right after it arrives, so the absence is measured.
  const relayLeitung = new Leitung(fremder.id); await relayLeitung.connect();
  relayLeitung.send({ type: 'join', roomId: `inbox:${kind.id}` });
  await settle();
  const empfKindInbox = new Leitung(kind.id, kind); await empfKindInbox.connect();
  empfKindInbox.send({ type: 'join', roomId: `inbox:${kind.id}` });
  await settle();
  relayLeitung.send({ type: 'child_action_response', room: `inbox:${kind.id}`, approved: true, action: 'kontakt' });
  relayLeitung.send({ type: 'child_pull_contact_revokes', room: `inbox:${kind.id}`, child_id: kind.id, probe: 'h6' });
  await settle();
  assertEq(empfKindInbox.events.filter((e) => e.type === 'child_pull_contact_revokes' && e.probe === 'h6').length, 1,
    'H6 Anker: ein gewöhnlicher Relay-Rahmen kommt im Kind-Postfach an');
  assertEq(empfKindInbox.zahl('child_action_response'), 0,
    'H6 der Relay weist child_action_response ab');
  relayLeitung.close(); empfKindInbox.close();

  for (const l of [empfVerwalter, empfKind, falschesKind, falscherVerwalter, echterFremder]) l.close();
  console.log('\nOK — im Namen eines Menschen handelt nur, wer dessen Kennung nachgewiesen hat.');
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
