// Anker-Wechsel unter laufendem Bann (Aufgabe 1162c).
//
// DAS LOCH: 1162a hat die direkte Tür zugemacht — ein verankertes Gerät bekommt
// keinen zweiten Anker (409 `device_id_already_linked_to_other_eudi`). Es blieb
// der Umweg über einen Aufruf mehr: `/identity/unlink` nimmt das EIGENE Gerät als
// Ziel an, und war es die letzte Verknüpfung, fällt auch der Legacy-Spiegel auf
// NULL. Danach ist das Gerät ankerlos — und die Sperre aus 1162a schaut auf den
// JETZIGEN Anker, den es in dem Moment nicht mehr gibt. Frischer Anker, frisches
// Gerät darunter, und Haus-Bann wie Kontakt-Block waren abgestreift; die alten
// Daten kamen über den Geräte-Abgleich mit.
//
// Selbst-Entlinken ist gewollt (der Konto-Wechsel aus Support #88 läuft genau
// so), also wird es nicht verboten. Stattdessen zwei Regeln an den Anker-Türen:
//   1. Ein aktiver Bann ohne Anker bekommt den jetzt gesetzten nachgetragen.
//      Das schließt denselben Weg OHNE jedes Entlinken: wer gebannt wird, bevor
//      er einen Anker hat, bekam nie einen Spiegel.
//   2. Ein aktiver Bann mit einem ANDEREN Anker nagelt die Bindung fest — 409
//      `anchor_binding_locked`, ohne Grund im Body (der Kontakt-Block ist
//      absichtlich still, 418b).
//
// Geprüft:
//   1. Kontakt-Block, Ablauf des Testers: Block greift, zweites Profil auch,
//      direkter Zweit-Anker 409 (1162a), Selbst-Entlinken 200 …
//   2. … und der Anker danach → 409 `anchor_binding_locked`.            [Kern]
//   3. Der EIGENE Anker bleibt erlaubt (200) — kein Aussperren aus dem Konto.
//   4. Der Spiegel wurde dabei nicht überschrieben: zweites Profil weiter 403.
//   5. Umweg über /identity/link (fremder Anker, von einem zweiten Gerät
//      angelegt) → ebenfalls 409.                                       [Kern]
//   6. Haus-Bann, gleicher Ablauf → Anker nach dem Entlinken 409, Bann bleibt.
//   7. Regel 1 ohne Entlinken: gegen ein Gerät OHNE Anker blocken, danach
//      verankert es sich → der Spiegel wird nachgetragen, ein frisches Gerät
//      unter diesem Anker ist geblockt.                                 [Kern]
//   8. Gegenprobe: ein NICHT gebanntes Gerät darf entlinken und einen neuen
//      Anker holen.
//   9. Gegenprobe: nach dem Widerruf ist der Anker wieder frei.
//  10. Gegenprobe Konto-Wechsel (Support #88): nach dem Selbst-Entlinken darf
//      eine NEUE Geräte-ID unter einen fremden Anker koppeln.
//  11. Gegenprobe Bestand: zeigt die Bann-Zeile auf einen Anker, unter dem das
//      Gerät nicht mehr hängt, bleibt der Nachmelde-Weg offen — Regel 2 gilt nur
//      für das ankerlose Gerät.
//  12. Geschwister-Gerät: ein Gerät, das nur über den SPIEGEL gebannt ist (keine
//      eigene Bann-Zeile), kommt nach dem Entlinken ebenfalls nicht an einen
//      neuen Anker.                                                     [Kern]
//  13. Dasselbe beim Haus-Bann, und über die /identity/link-Tür.
//  14. Gegenprobe: ein Geschwister an einem NICHT gebannten Anker darf wechseln,
//      und nach dem Widerruf ist der mitgenommene Anker wirkungslos.
//
// 1162k — DAS EIGENTLICHE LOCH: Die Prüfungen 12/13 nageln das WIEDERVERANKERN
// fest. Der Weg braucht das gar nicht. Der Spiegel fragte an seinen beiden
// Durchsetzungspunkten nur „welchen Anker hat dieses Gerät JETZT" — für ein
// ankerloses Gerät ist die Antwort `null`, und die ganze Spiegel-Prüfung fiel
// durch. Verlassen genügte, wechseln war gar nicht nötig:
//  15. Ankerlos: Kontakt-Block greift weiter (am echten /contact-request). [Kern]
//  16. Ankerlos: Haus-Bann greift weiter (Liste + findActiveSpaceBan).     [Kern]
//  17. /identity/separate hängt kein entlinktes Gerät unter einen fremden Anker.
//  18. Gegenprobe: ein nie gebanntes ankerloses Gerät kommt normal durch.
//  19. Fünfte Tür: die Kind-Anker-Prägung (`/child-settings/account-anchor`) ist
//      für ein ankerloses Gerät eine Anker-QUELLE — sie fragt jetzt mit. [Kern]
//  20. Gegenprobe: ein Kind OHNE Bann bekommt seinen Anker weiter geprägt.
//
// 1249 — DIE ANDERE SEITE DESSELBEN SPIEGELS: Alles oben schützt davor, dass ein
// GEBANNTER seinem Bann entkommt. Wechselt dagegen der BLOCKIERENDE selbst den
// Anker, verlor er Schutz: `blocker_eudi_hash` ist eine Momentaufnahme vom
// Setzen und wird nie umgeschrieben, seine NEUEN Geräte standen also außerhalb
// seines eigenen Blocks. Behoben nicht durch Umschreiben (das hätte die Geräte
// am alten Anker verloren), sondern durch eine zweite, LIVE gestellte Frage —
// „hängt das setzende Gerät gerade im Konto des Empfängers?". Damit gelten alter
// UND neuer Anker, ohne neue Spalte und ohne neue Spur:
//  21. Blocker wechselt den Anker → sein Block greift an BEIDEN Ankern. [Kern]
//  22. Gegenprobe: die geweitete Frage sperrt niemanden zusätzlich — ein
//      Unbeteiligter kommt bei denselben Geräten weiter durch.
//  23. Durchsetzen und Aufheben reichen gleich weit: das Gerät am NEUEN Anker
//      kann den Block, den es durchsetzt, auch wieder lösen.            [Kern]
//
// Lauf: node signaling-server/eudi-anchor-ban-lock.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import {
  makeIdentity as makeIdentityRaw, online, signEudiRegister, signIdentityLink, signIdentityUnlink, signDeviceConfirm,
  signIdentitySeparate, signChildLink, signChildAccountAnchor,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;

// 3404o: every identity of this run by id — the contact-request probe below
// signs in as the TARGET to see whether a request reached it.
const knownIds = new Map();
async function makeIdentity(...args) {
  const id = await makeIdentityRaw(...args);
  knownIds.set(id.id, id);
  return id;
}
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('eudi-anchor-ban-lock-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
async function check(name, fn) {
  try {
    await fn();
    checksOk++;
    console.log(`✓ ${name}`);
  } catch (err) {
    checksFail++;
    console.error(`✗ ${name} — ${err?.message || err}`);
  }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function anchor() {
  return Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString('hex');
}

const childOutput = [];
let childExit = null;
let child = null;

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Schnellabbruch: ist der Server schon tot, ist Weiterpollen sinnlos —
    // der echte Grund (z. B. EADDRINUSE) steht dann in childOutput.
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    // Eigene Frist je Versuch: haelt ein fremder Prozess den Port und nimmt die
    // Verbindung an, ohne je zu antworten, haengt fetch sonst unbegrenzt.
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const registerAnchor = async (id, value) => post('/eudi/register', await signEudiRegister(id, value));
const linkAnchor = async (id, value, name) => post('/identity/link', await signIdentityLink(id, value, { device_name: name }));
const unlinkSelf = async (id, value) => post('/identity/unlink', await signIdentityUnlink(id, value, id.id));
const confirmDevice = async (id, value) => post('/identity/confirm-device', await signDeviceConfirm(id, value));

// ── Signaturen der beiden Bann-Arten ────────────────────────────────────────
async function signCanonical(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
function encodeSharePayload(id) {
  const share = {
    v: 1, deviceId: id.id, displayName: 'Smoke',
    publicKeyJwk: id.jwk, exp: Date.now() + 86_400_000, n: `smoke-${id.id}`,
  };
  return Buffer.from(JSON.stringify(share)).toString('base64');
}
async function setContactBan(blocker, targetId) {
  const ts = Date.now();
  const signature = await signCanonical(blocker.priv, `contact-ban-set|${blocker.id}|${targetId}|${ts}`);
  const r = await fetch(`${BASE}/contact-ban`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': blocker.id },
    body: JSON.stringify({ target_id: targetId, timestamp: ts, signature, blocker_public_key_jwk: blocker.jwk }),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function revokeContactBan(blocker, targetId) {
  const ts = Date.now();
  const signature = await signCanonical(blocker.priv, `contact-ban-revoke|${blocker.id}|${targetId}|${ts}`);
  const r = await fetch(`${BASE}/contact-ban/revoke`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': blocker.id },
    body: JSON.stringify({ target_id: targetId, timestamp: ts, signature, blocker_public_key_jwk: blocker.jwk }),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function postContactRequest(sender, targetId) {
  const ts = Date.now();
  const sig = await signCanonical(sender.priv, `contact-request|${sender.id}|${targetId}|${ts}`);
  const r = await fetch(`${BASE}/contact-request/${encodeURIComponent(targetId)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload: encodeSharePayload(sender), signature: sig, timestamp: ts }),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
/**
 * 3404o: the server answers a blocked request exactly like a delivered one
 * (202), so the block is read where it acts — at the target. The target signs
 * in for the probe with strangers allowed (its own switch on, so only the block
 * can hold the request), and counts the `contact_request` frames it gets.
 * `status` keeps the meaning the checks below were written in: 202 = the
 * request reached the target, 403 = it did not (blocked). A request the server
 * itself refused for another reason (401, 429) passes its own status through.
 */
async function sendContactRequest(sender, targetId) {
  const target = knownIds.get(targetId);
  if (!target) throw new Error(`sendContactRequest: target ${targetId} unknown to the probe`);
  const ws = await online(TEST_PORT, target);
  withDb((raw) => raw.prepare(
    `UPDATE user_auth SET accept_unknown_requests = 1, accept_unknown_chosen = 1 WHERE device_id = ?`,
  ).run(targetId));
  let reached = 0;
  ws.on('message', (m) => { try { if (JSON.parse(m.toString()).type === 'contact_request') reached++; } catch { /* other frame */ } });
  try {
    const r = await postContactRequest(sender, targetId);
    if (r.status !== 202) return r;
    await new Promise((res) => setTimeout(res, 300));
    return { status: reached > 0 ? 202 : 403, data: r.data };
  } finally {
    ws.close();
    await new Promise((res) => setTimeout(res, 100));
  }
}
async function setSpaceBan(founder, spaceId, targetId) {
  // 1286: bannen darf nur der Gründer, den der Server festhält — also erst die
  // Anker-Zeile, wie die App sie bei der Gründung anlegt.
  const now = new Date().toISOString();
  withDb((raw) => raw.prepare(
    `INSERT OR IGNORE INTO space_subscriptions (space_id, gruender_id, created_at, updated_at) VALUES (?, ?, ?, ?)`,
  ).run(spaceId, founder.id, now, now));
  const ts = Date.now();
  const signature = await signCanonical(founder.priv, `space-ban-set:v2|${founder.id}|${spaceId}|${targetId}|Smoke|${ts}` /* 2957g: v2 only */);
  const r = await fetch(`${BASE}/space-ban`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': founder.id },
    body: JSON.stringify({
      space_id: spaceId, device_id: targetId, set_by: founder.id, reason: 'Smoke',
      timestamp: ts, signature, set_by_public_key_jwk: founder.jwk,
    }),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
// Der echte Durchsetzungspunkt des Haus-Banns (`findActiveSpaceBan`). Die
// Bann-Prüfung steht dort HINTER dem FSK- und dem Verwalter-Riegel, darum
// braucht der Absender eine Stufe in der Datenbank (siehe Prüfung 16).
async function joinRequest(id, spaceId, gruenderId) {
  const ts = Date.now();
  const signature = await signCanonical(id.priv, `join-request|${id.id}|${spaceId}|${gruenderId}|${ts}`);
  const r = await fetch(`${BASE}/join-request`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      user_id: id.id, space_id: spaceId, gruender_id: gruenderId,
      timestamp: ts, signature, user_public_key_jwk: id.jwk,
    }),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function spaceBansForSelf(id) {
  const ts = Date.now();
  const sig = await signCanonical(id.priv, `space-bans-for-user|${id.id}|${id.id}|${ts}`);
  // 2955br: the proof travels in headers only (2955cq).
  const q = new URLSearchParams({ device_id: id.id });
  const r = await fetch(`${BASE}/space-bans-for-user?${q}`, { headers: {
    'x-aregoland-id': id.id, 'x-aregoland-signature': sig, 'x-aregoland-timestamp': String(ts), 'x-aregoland-pubkey': JSON.stringify(id.jwk),
  } });
  const data = await r.json().catch(() => ({}));
  return Array.isArray(data.bans) ? data.bans : [];
}

// ── Datenbank-Blick (Server läuft; WAL erlaubt N Reader) ────────────────────
function withDb(fn) {
  const raw = new Database(TEST_DB);
  try {
    raw.pragma('journal_mode = WAL');
    raw.pragma('busy_timeout = 5000');
    return fn(raw);
  } finally {
    raw.close();
  }
}
const carryRows = (deviceId) => withDb((raw) =>
  raw.prepare(`SELECT eudi_hash FROM device_ban_anchor_carry WHERE device_id = ?`).all(deviceId).map((r) => r.eudi_hash));
const contactBanAnchor = (targetId) => withDb((raw) =>
  raw.prepare(`SELECT target_eudi_hash FROM aregoland_contact_bans WHERE target_id = ? AND status = 'active'`)
    .all(targetId).map((r) => r.target_eudi_hash));

const sockets = [];

async function run() {
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
  await waitForReady();
  console.log('server ready\n');

  // ════ Kontakt-Block — der Ablauf aus dem Befund ═══════════════════════════
  const victim = await makeIdentity();   // blockt; bleibt offline (Ziel der Anfrage)
  const alice = await makeIdentity();    // die geblockte Person, Gründungsgerät
  const alice2 = await makeIdentity();   // zweites Profil unter demselben Anker
  const ankerA = anchor();
  const ankerB = anchor();

  await check('1. Block greift, zweites Profil auch, direkter Zweit-Anker 409', async () => {
    assertEq((await registerAnchor(alice, ankerA)).status, 200, 'Anker A');
    assertEq((await linkAnchor(alice2, ankerA, 'Alice 2')).status, 200, 'alice2 unter A');
    sockets.push(await online(TEST_PORT, alice, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, alice2, { fsk: 18 }));
    assertEq((await setContactBan(victim, alice.id)).status, 200, 'Block gesetzt');
    assertEq((await sendContactRequest(alice, victim.id)).status, 403, 'alice → victim');
    assertEq((await sendContactRequest(alice2, victim.id)).status, 403, 'alice2 → victim (Spiegel)');
    // 1162a hält die direkte Tür — hier ist noch nichts entlinkt.
    const direkt = await registerAnchor(alice, ankerB);
    assertEq(direkt.status, 409, 'Zweit-Anker direkt');
    assertEq(direkt.json?.error, 'device_id_already_linked_to_other_eudi', 'Fehlercode');
  });

  await check('2. Selbst-Entlinken 200 → neuer Anker 409 anchor_binding_locked [Kern]', async () => {
    assertEq((await unlinkSelf(alice, ankerA)).status, 200, 'Selbst-Entlinken');
    const neu = await registerAnchor(alice, ankerB);
    assertEq(neu.status, 409, 'neuer Anker nach dem Entlinken');
    assertEq(neu.json?.error, 'anchor_binding_locked', 'Fehlercode');
    // Der Grund darf nicht im Body stehen — der Kontakt-Block ist still (418b).
    const body = JSON.stringify(neu.json ?? {}).toLowerCase();
    for (const wort of ['ban', 'block', 'gebannt', 'geblockt', 'gesperrt']) {
      if (body.includes(wort)) throw new Error(`Fehler-Body verrät den Grund („${wort}"): ${body}`);
    }
  });

  await check('3. Der EIGENE Anker bleibt erlaubt — kein Aussperren aus dem Konto', async () => {
    // Der Rückweg für ein entlinktes Gerät ist /identity/link, nicht
    // /eudi/register: sobald ein Geschwister-Gerät am selben Anker hängt, trägt
    // dessen `user_auth`-Zeile den Hash, und /eudi/register läuft in den ÄLTEREN
    // Riegel `eudi_hash_conflict` (der Hash gehört schon einem anderen Gerät).
    // Beide Codes werden hier festgehalten, damit ein späterer grüner Lauf noch
    // zeigt, WELCHER Riegel greift.
    const viaRegister = await registerAnchor(alice, ankerA);
    assertEq(viaRegister.status, 409, 'via /eudi/register (Geschwister am Anker)');
    assertEq(viaRegister.json?.error, 'eudi_hash_conflict', 'vorbestehender Riegel, nicht der neue');
    assertEq((await linkAnchor(alice, ankerA, 'Alice zurück')).status, 200, 'zurück über /identity/link');
  });

  await check('4. Der Spiegel wurde nicht überschrieben — zweites Profil weiter 403', async () => {
    assertEq(contactBanAnchor(alice.id).join(), ankerA, 'gespiegelter Anker in der Bann-Zeile');
    assertEq((await sendContactRequest(alice2, victim.id)).status, 403, 'alice2 → victim');
  });

  await check('5. Umweg über /identity/link → ebenfalls 409 [Kern]', async () => {
    // Eigenes Konto statt alice: die hängt nach Prüfung 3 als NEU angehängtes
    // Gerät an ihrem Anker und ist damit nicht mehr `eudi_verified` (593a) —
    // /identity/unlink verlangt das aber. Hier zählt der Umweg, nicht der
    // Vertrauensstatus, also ein frischer Gründer.
    const bob = await makeIdentity();
    const opfer2 = await makeIdentity();
    const fremd = await makeIdentity();
    const ankerG = anchor();
    const ankerC = anchor();
    assertEq((await registerAnchor(bob, ankerG)).status, 200, 'bobs Anker G');
    // Ein zweites Konto legt einen frischen Anker an; bob entlinkt sich und
    // versucht, sich dort anzuhängen — das wäre der Sync-Kanal zu den alten Daten.
    assertEq((await registerAnchor(fremd, ankerC)).status, 200, 'fremder Anker C');
    assertEq((await setContactBan(opfer2, bob.id)).status, 200, 'Block gegen bob');
    assertEq((await unlinkSelf(bob, ankerG)).status, 200, 'Selbst-Entlinken');
    const link = await linkAnchor(bob, ankerC, 'Bob woanders');
    assertEq(link.status, 409, 'link unter fremden Anker');
    assertEq(link.json?.error, 'anchor_binding_locked', 'Fehlercode');
    assertEq((await linkAnchor(bob, ankerG, 'Bob zurück')).status, 200, 'eigener Anker bleibt offen');
  });

  // ════ Haus-Bann — gleicher Ablauf ═════════════════════════════════════════
  await check('6. Haus-Bann: Anker nach dem Entlinken 409, Bann bleibt', async () => {
    const founder = await makeIdentity();
    const x1 = await makeIdentity();
    const spaceId = 'smoke-haus-1162c';
    const ankerX = anchor();
    assertEq((await registerAnchor(x1, ankerX)).status, 200, 'Anker X');
    sockets.push(await online(TEST_PORT, founder, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, x1, { fsk: 18 }));
    assertEq((await setSpaceBan(founder, spaceId, x1.id)).status, 200, 'Bann gesetzt');
    assertEq((await spaceBansForSelf(x1)).length, 1, 'X1 sieht den Bann');
    assertEq((await unlinkSelf(x1, ankerX)).status, 200, 'Selbst-Entlinken');
    assertEq(carryRows(x1.id).join(), ankerX, 'mitgenommener Anker festgehalten');
    const neu = await registerAnchor(x1, anchor());
    assertEq(neu.status, 409, 'neuer Anker');
    assertEq(neu.json?.error, 'anchor_binding_locked', 'Fehlercode');
    assertEq((await registerAnchor(x1, ankerX)).status, 200, 'zurück auf Anker X');
    // Zweite Anker-Tür, gleiche Hygiene wie bei /identity/link (R6).
    assertEq(carryRows(x1.id).length, 0, 'Satz beim Wiederverankern geräumt');
    assertEq((await spaceBansForSelf(x1)).length, 1, 'Bann steht weiter');
  });

  // ════ Regel 1 — Nachtragung, ganz ohne Entlinken ══════════════════════════
  await check('7. Block gegen ein Gerät OHNE Anker → Anker wird nachgetragen [Kern]', async () => {
    const opfer = await makeIdentity();      // blockt
    const spaet = await makeIdentity();      // wird geblockt, BEVOR es einen Anker hat
    const spaet2 = await makeIdentity();     // zweites Profil, kommt später dazu
    const ankerD = anchor();
    assertEq((await setContactBan(opfer, spaet.id)).status, 200, 'Block gesetzt');
    assertEq(contactBanAnchor(spaet.id).join(), '', 'Bann-Zeile hat noch keinen Anker');
    // Jetzt verankert sich das geblockte Gerät — der Spiegel muss nachkommen.
    assertEq((await registerAnchor(spaet, ankerD)).status, 200, 'Anker D');
    assertEq(contactBanAnchor(spaet.id).join(), ankerD, 'Anker nachgetragen');
    assertEq((await linkAnchor(spaet2, ankerD, 'Spaet 2')).status, 200, 'spaet2 unter D');
    sockets.push(await online(TEST_PORT, spaet2, { fsk: 18 }));
    assertEq((await sendContactRequest(spaet2, opfer.id)).status, 403, 'spaet2 → opfer');
  });

  // ════ Gegenproben — nichts Legitimes darf brechen ═════════════════════════
  await check('8. Nicht gebanntes Gerät darf entlinken und neu verankern', async () => {
    const frei = await makeIdentity();
    const ankerE = anchor();
    assertEq((await registerAnchor(frei, ankerE)).status, 200, 'Anker E');
    assertEq((await unlinkSelf(frei, ankerE)).status, 200, 'Selbst-Entlinken');
    assertEq((await registerAnchor(frei, anchor())).status, 200, 'frischer Anker');
  });

  await check('9. Nach dem Widerruf ist der Anker wieder frei', async () => {
    const opfer = await makeIdentity();
    const ziel = await makeIdentity();
    const ankerF = anchor();
    assertEq((await registerAnchor(ziel, ankerF)).status, 200, 'Anker F');
    assertEq((await setContactBan(opfer, ziel.id)).status, 200, 'Block gesetzt');
    assertEq((await unlinkSelf(ziel, ankerF)).status, 200, 'Selbst-Entlinken');
    assertEq((await registerAnchor(ziel, anchor())).status, 409, 'gesperrt, solange der Block läuft');
    assertEq((await revokeContactBan(opfer, ziel.id)).status, 200, 'Block aufgehoben');
    assertEq((await registerAnchor(ziel, anchor())).status, 200, 'jetzt frei');
  });

  await check('10. Konto-Wechsel (Support #88) bleibt heil: NEUE Geräte-ID koppelt', async () => {
    // Der gebaute Wechsel entlinkt das alte Gerät und hängt eine FRISCH erzeugte
    // Identität an das Ziel-Konto. Die trägt keinen Bann und muss durchlaufen —
    // sonst säße ein gebannter Mensch für immer an seinem alten Konto fest.
    const wechsler = await makeIdentity();
    const ziel = await makeIdentity();
    const opfer = await makeIdentity();
    const ankerAlt = anchor();
    const ankerZiel = anchor();
    assertEq((await registerAnchor(wechsler, ankerAlt)).status, 200, 'alter Anker');
    assertEq((await registerAnchor(ziel, ankerZiel)).status, 200, 'Ziel-Konto');
    assertEq((await setContactBan(opfer, wechsler.id)).status, 200, 'Block gegen das alte Gerät');
    assertEq((await unlinkSelf(wechsler, ankerAlt)).status, 200, 'Selbst-Entlinken');
    const neueId = await makeIdentity();
    assertEq((await linkAnchor(neueId, ankerZiel, 'Neues Gerät')).status, 200, 'neue Geräte-ID koppelt');
  });

  await check('11. Bann-Zeile zeigt woanders hin → Nachmelde-Weg bleibt offen', async () => {
    // Bestandsfall: war ein Gerät doppelt verankert, spiegelte der Bann
    // womöglich den Anker, den die Heilung aus 1162a später entfernt hat. Die
    // Bann-Zeile zeigt dann auf einen Anker, unter dem das Gerät nicht mehr
    // hängt. Solange es überhaupt einen hat, entscheidet die 1162a-Sperre —
    // sonst säße der Gebannte ohne Grund fest und käme nicht einmal an
    // `ensureEudiHashRegistered` (derselbe Anker noch einmal).
    const rest = await makeIdentity();
    const opfer3 = await makeIdentity();
    const ankerH = anchor();
    const ankerWeg = anchor();
    assertEq((await registerAnchor(rest, ankerH)).status, 200, 'Anker H');
    assertEq((await setContactBan(opfer3, rest.id)).status, 200, 'Block gesetzt');
    withDb((raw) => {
      raw.prepare(`UPDATE aregoland_contact_bans SET target_eudi_hash = ? WHERE target_id = ? AND status = 'active'`)
        .run(ankerWeg, rest.id);
    });
    assertEq((await registerAnchor(rest, ankerH)).status, 200, 'Nachmelde-Weg trotz schiefer Bann-Zeile');
    // Gegenprobe: sobald das Gerät wirklich ankerlos ist, greift Regel 2 wieder.
    assertEq((await unlinkSelf(rest, ankerH)).status, 200, 'Selbst-Entlinken');
    assertEq((await registerAnchor(rest, anchor())).status, 409, 'ankerlos → gesperrt');
  });

  // ════ 1162g — das Geschwister-Gerät ═══════════════════════════════════════
  // Ein Gerät, das nur über den SPIEGEL gebannt ist, hat keine eigene Bann-Zeile.
  // Die Abfrage von Regel 2 (`activeBanAnchorsForTarget`) fand für so ein Gerät
  // nichts, und nach dem Entlinken war die Anker-Zuordnung weg.

  await check('12. Geschwister-Gerät kommt nach dem Entlinken nicht an einen neuen Anker [Kern]', async () => {
    const opfer = await makeIdentity();
    const d = await makeIdentity();   // wird gebannt
    const e = await makeIdentity();   // Geschwister-Gerät, nur über den Spiegel
    const f = await makeIdentity();   // frisches Gerät am Ziel-Anker
    const ankerA = anchor();
    assertEq((await registerAnchor(d, ankerA)).status, 200, 'd holt Anker A');
    assertEq((await linkAnchor(e, ankerA, 'Geschwister')).status, 200, 'e koppelt an A');
    sockets.push(await online(TEST_PORT, d, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, e, { fsk: 18 }));
    assertEq((await setContactBan(opfer, d.id)).status, 200, 'Block gegen d');
    assertEq((await sendContactRequest(d, opfer.id)).status, 403, 'd → opfer');
    // Der Server behandelt e als die gebannte Person — genau dafür ist der
    // Spiegel da. Eine EIGENE Bann-Zeile hat e trotzdem nicht.
    assertEq((await sendContactRequest(e, opfer.id)).status, 403, 'e → opfer (nur über den Spiegel)');
    assertEq(contactBanAnchor(e.id).length, 0, 'e hat keine eigene Bann-Zeile');
    // e bestätigt sich selbst (Testphase: eigener Anker genügt) und löst sich.
    assertEq((await confirmDevice(e, ankerA)).status, 200, 'e bestätigt sich');
    assertEq((await unlinkSelf(e, ankerA)).status, 200, 'e entlinkt sich');
    assertEq(carryRows(e.id).join(), ankerA, 'mitgenommener Anker festgehalten');
    const neu = await registerAnchor(e, anchor());
    assertEq(neu.status, 409, 'e holt frischen Anker');
    assertEq(neu.json?.error, 'anchor_binding_locked', 'Fehlercode');
    // Und der Weg, den f gegangen wäre, existiert damit gar nicht erst.
    assertEq((await linkAnchor(e, ankerA, 'e zurück')).status, 200, 'zurück an A bleibt offen');
    // R6: der Satz hat seinen Zweck verloren, sobald e wieder an einem Anker
    // hängt — er wirkt dann ohnehin nicht mehr (Regel 2 steigt vorher aus), aber
    // eine Zeile über einen Menschen bleibt nicht ohne Grund stehen.
    assertEq(carryRows(e.id).length, 0, 'Satz beim Wiederverankern geräumt');
    assertEq((await sendContactRequest(e, opfer.id)).status, 403, 'e weiter geblockt');
    void f;
  });

  await check('13. Haus-Bann + /identity/link-Tür: Geschwister ebenfalls gebunden', async () => {
    const founder = await makeIdentity();
    const g = await makeIdentity();   // wird gebannt
    const h = await makeIdentity();   // Geschwister
    const fremd = await makeIdentity();
    const spaceId = 'smoke-haus-1162g';
    const ankerG = anchor();
    const ankerFremd = anchor();
    assertEq((await registerAnchor(g, ankerG)).status, 200, 'g holt Anker');
    assertEq((await linkAnchor(h, ankerG, 'Geschwister')).status, 200, 'h koppelt');
    assertEq((await registerAnchor(fremd, ankerFremd)).status, 200, 'fremder Ziel-Anker');
    sockets.push(await online(TEST_PORT, founder, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, h, { fsk: 18 }));
    assertEq((await setSpaceBan(founder, spaceId, g.id)).status, 200, 'Bann gegen g');
    assertEq((await spaceBansForSelf(h)).length, 1, 'h sieht den Bann über den Spiegel');
    assertEq((await confirmDevice(h, ankerG)).status, 200, 'h bestätigt sich');
    assertEq((await unlinkSelf(h, ankerG)).status, 200, 'h entlinkt sich');
    // Beide Türen, nicht nur /eudi/register.
    const viaRegister = await registerAnchor(h, anchor());
    assertEq(viaRegister.status, 409, 'h über /eudi/register');
    assertEq(viaRegister.json?.error, 'anchor_binding_locked', 'Fehlercode register');
    const viaLink = await linkAnchor(h, ankerFremd, 'h woanders');
    assertEq(viaLink.status, 409, 'h über /identity/link');
    assertEq(viaLink.json?.error, 'anchor_binding_locked', 'Fehlercode link');
  });

  await check('14. Gegenproben: kein Bann am Anker → frei; nach dem Widerruf → frei', async () => {
    // (a) Geschwister an einem Anker OHNE Bann darf wechseln — es entsteht gar
    //     kein mitgenommener Anker.
    const p1 = await makeIdentity();
    const p2 = await makeIdentity();
    const ankerFrei = anchor();
    assertEq((await registerAnchor(p1, ankerFrei)).status, 200, 'p1 holt Anker');
    assertEq((await linkAnchor(p2, ankerFrei, 'Geschwister')).status, 200, 'p2 koppelt');
    assertEq((await confirmDevice(p2, ankerFrei)).status, 200, 'p2 bestätigt sich');
    assertEq((await unlinkSelf(p2, ankerFrei)).status, 200, 'p2 entlinkt sich');
    assertEq(carryRows(p2.id).length, 0, 'ohne Bann entsteht gar kein Satz');
    assertEq((await registerAnchor(p2, anchor())).status, 200, 'p2 darf wechseln');

    // (b) Mit Bann gesperrt — nach dem Widerruf sofort frei. Der mitgenommene
    //     Anker wird dabei nicht angefasst; er zeigt nur ins Leere.
    const opfer = await makeIdentity();
    const q1 = await makeIdentity();
    const q2 = await makeIdentity();
    const ankerQ = anchor();
    assertEq((await registerAnchor(q1, ankerQ)).status, 200, 'q1 holt Anker');
    assertEq((await linkAnchor(q2, ankerQ, 'Geschwister')).status, 200, 'q2 koppelt');
    assertEq((await setContactBan(opfer, q1.id)).status, 200, 'Block gegen q1');
    assertEq((await confirmDevice(q2, ankerQ)).status, 200, 'q2 bestätigt sich');
    assertEq((await unlinkSelf(q2, ankerQ)).status, 200, 'q2 entlinkt sich');
    assertEq((await registerAnchor(q2, anchor())).status, 409, 'gesperrt, solange der Block läuft');
    assertEq((await revokeContactBan(opfer, q1.id)).status, 200, 'Block aufgehoben');
    assertEq((await registerAnchor(q2, anchor())).status, 200, 'jetzt frei');
  });

  // ════ 1162k — verlassen genügt ════════════════════════════════════════════

  await check('15. Ankerlos: der Kontakt-Block greift weiter [Kern]', async () => {
    const opfer = await makeIdentity();
    const d = await makeIdentity();   // wird gebannt
    const e = await makeIdentity();   // Geschwister — nur über den Spiegel
    const ankerA = anchor();
    assertEq((await registerAnchor(d, ankerA)).status, 200, 'd holt Anker');
    assertEq((await linkAnchor(e, ankerA, 'Geschwister')).status, 200, 'e koppelt');
    sockets.push(await online(TEST_PORT, d, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, e, { fsk: 18 }));
    assertEq((await setContactBan(opfer, d.id)).status, 200, 'Block gegen d');
    assertEq((await sendContactRequest(e, opfer.id)).status, 403, 'e → opfer (am Anker)');
    // Kein neuer Anker — nur weg vom alten. Das war der ganze Trick.
    assertEq((await confirmDevice(e, ankerA)).status, 200, 'e bestätigt sich');
    assertEq((await unlinkSelf(e, ankerA)).status, 200, 'e entlinkt sich');
    assertEq(carryRows(e.id).join(), ankerA, 'mitgenommener Anker festgehalten');
    assertEq((await sendContactRequest(e, opfer.id)).status, 403, 'e → opfer (ankerlos)');
    // Und das direkt gebannte Gerät bleibt es über seine eigene Zeile.
    assertEq((await confirmDevice(d, ankerA)).status, 200, 'd bestätigt sich');
    assertEq((await unlinkSelf(d, ankerA)).status, 200, 'd entlinkt sich');
    assertEq((await sendContactRequest(d, opfer.id)).status, 403, 'd → opfer (ankerlos)');
  });

  await check('16. Ankerlos: der Haus-Bann greift weiter [Kern]', async () => {
    const founder = await makeIdentity();
    const g = await makeIdentity();
    const h = await makeIdentity();
    const spaceId = 'smoke-haus-1162k';
    const ankerG = anchor();
    assertEq((await registerAnchor(g, ankerG)).status, 200, 'g holt Anker');
    assertEq((await linkAnchor(h, ankerG, 'Geschwister')).status, 200, 'h koppelt');
    sockets.push(await online(TEST_PORT, founder, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, h, { fsk: 18 }));
    assertEq((await setSpaceBan(founder, spaceId, g.id)).status, 200, 'Bann gegen g');
    assertEq((await spaceBansForSelf(h)).length, 1, 'h am Anker: 1 Treffer');
    // Stufe in der Datenbank, damit /join-request nicht vorher am FSK- bzw.
    // Verwalter-Riegel endet — die Bann-Prüfung steht dahinter. Selbst-Setzen
    // über die API gibt es seit 1056 nicht mehr, also hier direkt.
    withDb((raw) => {
      raw.prepare(`UPDATE user_auth SET fsk_stufe = 18 WHERE device_id = ?`).run(h.id);
    });
    assertEq((await joinRequest(h, spaceId, founder.id)).data.error, 'space_banned', 'h am Anker: Beitritt gesperrt');
    assertEq((await confirmDevice(h, ankerG)).status, 200, 'h bestätigt sich');
    assertEq((await unlinkSelf(h, ankerG)).status, 200, 'h entlinkt sich');
    // Zwei getrennte Funktionen mit derselben Frage: die sichtbare Liste
    // (`listSpaceBansForUser`) und der Riegel bei Beitritt, Anruf und Nachricht
    // (`findActiveSpaceBan`). Beide messen.
    assertEq((await spaceBansForSelf(h)).length, 1, 'h ankerlos: weiter 1 Treffer');
    const gesperrt = await joinRequest(h, spaceId, founder.id);
    assertEq(gesperrt.status, 403, 'h ankerlos: Beitritt weiter gesperrt');
    assertEq(gesperrt.data.error, 'space_banned', 'Fehlercode');
    // Gegenprobe: ein unbeteiligtes Gerät kommt in dasselbe Haus durch.
    const frei = await makeIdentity();
    assertEq((await registerAnchor(frei, anchor())).status, 200, 'frei holt Anker');
    withDb((raw) => {
      raw.prepare(`UPDATE user_auth SET fsk_stufe = 18 WHERE device_id = ?`).run(frei.id);
    });
    sockets.push(await online(TEST_PORT, frei, { fsk: 18 }));
    assertEq((await joinRequest(frei, spaceId, founder.id)).status, 200, 'unbeteiligtes Gerät kommt durch');
  });

  await check('17. /identity/separate hängt ein entlinktes Gerät nicht unter einen fremden Anker', async () => {
    const opfer = await makeIdentity();
    const m = await makeIdentity();   // wird gebannt
    const n = await makeIdentity();   // Geschwister, wird entlinkt
    const dritt = await makeIdentity();  // sauberes Konto, ruft /identity/separate
    const ankerM = anchor();
    const ankerSauber = anchor();
    assertEq((await registerAnchor(m, ankerM)).status, 200, 'm holt Anker');
    assertEq((await linkAnchor(n, ankerM, 'Geschwister')).status, 200, 'n koppelt');
    assertEq((await registerAnchor(dritt, ankerSauber)).status, 200, 'sauberer Anker');
    // `action:'create'` verlangt FSK 18 (1057c) — der Riegel steht VOR dem hier
    // geprüften. Die Stufe kommt aus der Datenbank (seit 1056b setzt sie sich
    // kein Konto mehr selbst), also wird sie hier auch dort gesetzt: das stellt
    // ein echtes Erwachsenen-Konto her, statt eine Behauptung zu schicken.
    withDb((raw) => {
      raw.prepare(`UPDATE user_auth SET fsk_stufe = 18 WHERE device_id = ?`).run(dritt.id);
    });
    assertEq((await setContactBan(opfer, m.id)).status, 200, 'Block gegen m');
    assertEq((await confirmDevice(n, ankerM)).status, 200, 'n bestätigt sich');
    assertEq((await unlinkSelf(n, ankerM)).status, 200, 'n entlinkt sich');
    // Der Dritte signiert, nicht n — genau darum ist das eine eigene Tür.
    const sep = await post('/identity/separate', await signIdentitySeparate(
      // 2912v: n's own key proof goes along (the new-id proof stands before
      // the ban lock); what is checked here is the lock, not the proof.
      dritt, ankerSauber, 'create', n, { new_device_id: n.id, device_name: 'untergeschoben' },
    ));
    assertEq(sep.status, 409, 'separate lehnt ab');
    assertEq(sep.json?.error, 'anchor_binding_locked', 'Fehlercode');
  });

  await check('18. Gegenprobe: nie gebanntes ankerloses Gerät kommt normal durch', async () => {
    const opfer = await makeIdentity();
    const frei = await makeIdentity();
    const ankerF = anchor();
    assertEq((await registerAnchor(frei, ankerF)).status, 200, 'holt Anker');
    sockets.push(await online(TEST_PORT, frei, { fsk: 18 }));
    assertEq((await unlinkSelf(frei, ankerF)).status, 200, 'entlinkt sich');
    assertEq(carryRows(frei.id).length, 0, 'kein Satz ohne Bann');
    assertEq((await sendContactRequest(frei, opfer.id)).status, 202, 'ankerlos → durch');
  });

  // ════ 1162s — die fünfte Tür ══════════════════════════════════════════════
  // `/child-settings/account-anchor` prägt einen Anker, wo noch keiner steht.
  // Solange „ankerlos" ein Randfall war, konnte das kein Wechsel sein. Seit 1162k
  // ist es der Zustand, in dem ein Gebannter nach dem Selbst-Entlinken steht —
  // und die Prägung wird für ihn zur Anker-Quelle.
  //
  // Der Endpunkt heißt `/child-settings/account-anchor`. Zwei Code-Kommentare
  // nannten ihn `child-account-anchor`; wer dem folgt, bekommt ein Routing-404,
  // und das sieht beim Prüfen aus wie „hält".
  const anchorTuer = async (guardian, childId, proposed) =>
    post('/child-settings/account-anchor', await signChildAccountAnchor(guardian, childId, { proposedAnchor: proposed }));

  // Ein Konto zum Kind machen: /child-link, dann muss der Verwalter bestätigt sein.
  async function machZuKind(kind, guardian, guardianAnchor) {
    const r = await post('/child-link', await signChildLink(kind, guardian));
    if (r.status !== 200) throw new Error(`child-link: ${r.status} ${JSON.stringify(r.json)}`);
    // Der Verwalter muss EUDI-bestätigt sein, sonst 403 device_not_verified.
    await confirmDevice(guardian, guardianAnchor);
    // 2912v: und ein BESTÄTIGTER Verwalter (Stufe 18), sonst gibt die
    // Anker-Tür nichts heraus (`guardian_not_confirmed`, 1346). Die Stufe kommt
    // aus der Datenbank, wie in Prüfung 17.
    withDb((raw) => {
      raw.prepare(`UPDATE user_auth SET fsk_stufe = 18 WHERE device_id = ?`).run(guardian.id);
    });
  }

  await check('19. Fünfte Tür: die Kind-Anker-Prägung fragt mit [Kern]', async () => {
    const opfer = await makeIdentity();
    const kind = await makeIdentity();
    const verwalter = await makeIdentity();
    const neuesGeraet = await makeIdentity();
    const ankerK = anchor();
    const ankerV = anchor();
    assertEq((await registerAnchor(kind, ankerK)).status, 200, 'Kind holt Anker');
    assertEq((await registerAnchor(verwalter, ankerV)).status, 200, 'Verwalter holt Anker');
    await machZuKind(kind, verwalter, ankerV);
    sockets.push(await online(TEST_PORT, kind, { fsk: 18 }));
    assertEq((await setContactBan(opfer, kind.id)).status, 200, 'Block gegen das Kind');
    assertEq((await sendContactRequest(kind, opfer.id)).status, 403, 'Kind → opfer');
    // Ankerlos machen — der Zustand, in dem die Prägung zur Anker-Quelle wird.
    assertEq((await confirmDevice(kind, ankerK)).status, 200, 'Kind bestätigt sich');
    assertEq((await unlinkSelf(kind, ankerK)).status, 200, 'Kind entlinkt sich');
    assertEq(carryRows(kind.id).join(), ankerK, 'mitgenommener Anker festgehalten');
    // Und jetzt der Weg: der Verwalter prägt einen frischen Anker.
    const gepraegt = await anchorTuer(verwalter, kind.id, anchor());
    assertEq(gepraegt.status, 409, 'Prägung eines FREMDEN Ankers');
    assertEq(gepraegt.json?.error, 'anchor_binding_locked', 'Fehlercode');
    // Gegenprobe, dass der Riegel nicht am Routing scheitert: derselbe Aufruf mit
    // dem EIGENEN Anker des Kindes läuft durch (kein Wechsel).
    const zurueck = await anchorTuer(verwalter, kind.id, ankerK);
    assertEq(zurueck.status, 200, 'eigener Anker bleibt prägbar');
    assertEq(zurueck.json?.minted, true, 'und wird wirklich gesetzt');
    // 2912v: die Stufe 18 des Verwalters war nur für die Anker-Tür nötig. Ein
    // bestätigter Verwalter entscheidet auch über neue Geräte des Kindes (1951b) —
    // das ist hier nicht die Frage, also wieder zurück auf den Stand davor.
    withDb((raw) => {
      raw.prepare(`UPDATE user_auth SET fsk_stufe = 0 WHERE device_id = ?`).run(verwalter.id);
    });
    // Damit hängt das Kind wieder an seinem alten Anker — ein neues Gerät
    // darunter ist über den Spiegel erfasst.
    assertEq((await linkAnchor(neuesGeraet, ankerK, 'neu')).status, 200, 'neues Gerät koppelt');
    sockets.push(await online(TEST_PORT, neuesGeraet, { fsk: 18 }));
    assertEq((await sendContactRequest(neuesGeraet, opfer.id)).status, 403, 'neues Gerät → opfer');
  });

  await check('20. Gegenprobe: Kind OHNE Bann bekommt seinen Anker geprägt', async () => {
    const kind = await makeIdentity();
    const verwalter = await makeIdentity();
    const ankerV = anchor();
    assertEq((await registerAnchor(verwalter, ankerV)).status, 200, 'Verwalter holt Anker');
    // Das Kind hat NIE einen Anker gehabt — der Alt-Bestands-Fall, für den die
    // Prägung gebaut ist.
    await machZuKind(kind, verwalter, ankerV);
    const gepraegt = await anchorTuer(verwalter, kind.id, anchor());
    assertEq(gepraegt.status, 200, 'Prägung läuft');
    assertEq(gepraegt.json?.minted, true, 'Anker wirklich gesetzt');
  });

  // ════ 1249 — der Blockierende wechselt den Anker ═══════════════════════════
  // Spiegelbildlich zu allem oben: nicht der Gebannte entkommt, sondern der
  // GESCHÜTZTE verliert. `blocker_eudi_hash` steht seit dem Setzen fest; nach
  // einem eigenen Anker-Wechsel zeigte er dauerhaft auf den ALTEN Anker, und die
  // Geräte am NEUEN nahmen die Anfrage der gesperrten Person wieder an.
  //
  // Der Test hält beide Seiten gleichzeitig fest — daran hängt der ganze Fix.
  // Nur „neuer Anker 403" ginge auch mit stumpfem Überschreiben durch, und das
  // hätte die Geschwister am alten Anker aus dem Schutz geworfen.
  await check('21. Blocker wechselt den Anker → Block greift an BEIDEN Ankern [Kern]', async () => {
    const opfer = await makeIdentity();       // setzt den Block, wechselt danach
    const opferAlt = await makeIdentity();    // Geschwister-Gerät am ALTEN Anker
    const opferNeu = await makeIdentity();    // Gerät am NEUEN Anker
    const gesperrt = await makeIdentity();    // gegen den der Block läuft
    const ankerV = anchor();
    const ankerW = anchor();
    const ankerG = anchor();
    assertEq((await registerAnchor(opfer, ankerV)).status, 200, 'opfer holt Anker V');
    assertEq((await linkAnchor(opferAlt, ankerV, 'alt')).status, 200, 'Geschwister koppelt an V');
    assertEq((await registerAnchor(gesperrt, ankerG)).status, 200, 'gesperrt holt Anker');
    sockets.push(await online(TEST_PORT, gesperrt, { fsk: 18 }));
    assertEq((await setContactBan(opfer, gesperrt.id)).status, 200, 'Block gesetzt');
    assertEq((await sendContactRequest(gesperrt, opfer.id)).status, 403, 'vorher: → opfer');
    assertEq((await sendContactRequest(gesperrt, opferAlt.id)).status, 403, 'vorher: → Geschwister');

    // Der Anker-Wechsel des Blockierenden: entlinken, neu verankern, neues Gerät.
    assertEq((await unlinkSelf(opfer, ankerV)).status, 200, 'opfer entlinkt sich');
    assertEq((await registerAnchor(opfer, ankerW)).status, 200, 'opfer holt Anker W');
    assertEq((await linkAnchor(opferNeu, ankerW, 'neu')).status, 200, 'neues Gerät koppelt an W');

    assertEq((await sendContactRequest(gesperrt, opfer.id)).status, 403, 'nachher: → opfer selbst');
    // Das ist der eigentliche Befund gewesen: hier stand 202.
    assertEq((await sendContactRequest(gesperrt, opferNeu.id)).status, 403, 'nachher: → NEUER Anker');
    // Und das ist die Hälfte, die ein Überschreiben gekostet hätte.
    assertEq((await sendContactRequest(gesperrt, opferAlt.id)).status, 403, 'nachher: → ALTER Anker');
  });

  await check('22. Gegenprobe: die geweitete Frage sperrt niemanden zusätzlich', async () => {
    const opfer = await makeIdentity();
    const opferNeu = await makeIdentity();
    const gesperrt = await makeIdentity();
    const fremder = await makeIdentity();     // hat nie jemanden geblockt
    const ankerV = anchor();
    const ankerW = anchor();
    assertEq((await registerAnchor(opfer, ankerV)).status, 200, 'opfer holt Anker V');
    assertEq((await registerAnchor(gesperrt, anchor())).status, 200, 'gesperrt holt Anker');
    assertEq((await registerAnchor(fremder, anchor())).status, 200, 'fremder holt Anker');
    sockets.push(await online(TEST_PORT, gesperrt, { fsk: 18 }));
    sockets.push(await online(TEST_PORT, fremder, { fsk: 18 }));
    assertEq((await setContactBan(opfer, gesperrt.id)).status, 200, 'Block gesetzt');
    assertEq((await unlinkSelf(opfer, ankerV)).status, 200, 'opfer entlinkt sich');
    assertEq((await registerAnchor(opfer, ankerW)).status, 200, 'opfer holt Anker W');
    assertEq((await linkAnchor(opferNeu, ankerW, 'neu')).status, 200, 'neues Gerät koppelt an W');
    // Derselbe Empfänger, der den Gesperrten abweist, nimmt den Unbeteiligten an.
    assertEq((await sendContactRequest(gesperrt, opferNeu.id)).status, 403, 'gesperrt → neues Gerät');
    assertEq((await sendContactRequest(fremder, opferNeu.id)).status, 202, 'fremder → neues Gerät');
    assertEq((await sendContactRequest(fremder, opfer.id)).status, 202, 'fremder → opfer selbst');
    // Und nach dem Widerruf ist auch der Gesperrte wieder frei — der Block hängt
    // an `status = 'active'`, die Live-Frage ändert daran nichts.
    assertEq((await revokeContactBan(opfer, gesperrt.id)).status, 200, 'Block widerrufen');
    assertEq((await sendContactRequest(gesperrt, opferNeu.id)).status, 202, 'nach Widerruf → durch');
  });

  // Durchsetzen und Aufheben müssen gleich weit reichen. Sonst entsteht genau
  // die Falle, die der Fix vermeiden soll: das Gerät am neuen Anker setzt den
  // Block durch, kann ihn aber nicht lösen — und merkt es nicht einmal, weil
  // /contact-ban/revoke unabhängig von der Treffer-Zahl mit 200 antwortet.
  // Darum wird hier NICHT die Antwort geprüft, sondern die Wirkung danach.
  await check('23. Das Gerät am NEUEN Anker kann den Block auch lösen [Kern]', async () => {
    const opfer = await makeIdentity();
    const opferAlt = await makeIdentity();
    const opferNeu = await makeIdentity();
    const gesperrt = await makeIdentity();
    const ankerV = anchor();
    const ankerW = anchor();
    assertEq((await registerAnchor(opfer, ankerV)).status, 200, 'opfer holt Anker V');
    assertEq((await linkAnchor(opferAlt, ankerV, 'alt')).status, 200, 'Geschwister koppelt an V');
    assertEq((await registerAnchor(gesperrt, anchor())).status, 200, 'gesperrt holt Anker');
    sockets.push(await online(TEST_PORT, gesperrt, { fsk: 18 }));
    assertEq((await setContactBan(opfer, gesperrt.id)).status, 200, 'Block gesetzt');
    assertEq((await unlinkSelf(opfer, ankerV)).status, 200, 'opfer entlinkt sich');
    assertEq((await registerAnchor(opfer, ankerW)).status, 200, 'opfer holt Anker W');
    assertEq((await linkAnchor(opferNeu, ankerW, 'neu')).status, 200, 'neues Gerät koppelt an W');
    assertEq((await sendContactRequest(gesperrt, opferNeu.id)).status, 403, 'neues Gerät setzt durch');
    // Und jetzt löst genau dieses Gerät den Block — es hat ihn nie gesetzt,
    // aber es gehört derselben Person (Aufheben gilt person-weit, 418b).
    assertEq((await revokeContactBan(opferNeu, gesperrt.id)).status, 200, 'neues Gerät widerruft');
    assertEq((await sendContactRequest(gesperrt, opferNeu.id)).status, 202, 'wirklich weg: → neues Gerät');
    assertEq((await sendContactRequest(gesperrt, opfer.id)).status, 202, 'wirklich weg: → opfer selbst');
    assertEq((await sendContactRequest(gesperrt, opferAlt.id)).status, 202, 'wirklich weg: → ALTER Anker');
  });
}

try {
  await run();
} catch (err) {
  checksFail++;
  console.error('\n' + (err?.message || err));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const s of sockets) { try { s.close(); } catch {} }
  if (child) child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
}

console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
process.exit(checksFail === 0 ? 0 : 1);
