// EIN Gerät des Kindes entfernen — und wirklich nur dieses (Deckblatt 1347, K).
//
// Bis dahin bot die Oberfläche je Gerät ein „Löschen", das in Wahrheit
// `/child-unlink` rief. Das schreibt seit 1046 über `setAccountGuardians` auf
// JEDE Geräte-Zeile des Kindes — ein einzelnes Gerät zu entfernen löste damit
// das ganze Kind vom Verwalter, während der Dialog das Gegenteil versprach
// (Aras 1336c: „Eigentlich das ganze Konto ist dann weg"). Der Server war nicht
// falsch, es fehlte der Endpunkt. `/child-remove-device` ist er.
//
// Geprüft:
//   1. Entfernen trifft NUR das Ziel: seine Zeile ist weg, die Geschwister-Zeile
//      trägt den Verwalter unverändert, und das Kind steht weiter in der
//      Familien-Liste — mit einem Gerät weniger.
//   2. Das LETZTE Gerät ist kein Entfernen → 409 `last_device`, nichts geändert.
//      Der Weg dorthin bleibt `/child-unlink`.
//   3. Die Riegel: fremder Aufrufer (kein Verwalter) → 403; kaputte Signatur →
//      403; nicht EUDI-bestätigtes Verwalter-Gerät → 403; unbekanntes Ziel → 404.
//   4. Ab FSK 12 entscheidet das Kind über seine Geräte → 403.
//   6. Ein Entfernen laesst das KIND nie aus der Familien-Liste fallen — weder
//      das erfolgreiche noch das abgeprallte. Seit 1375ao haelt genau diese
//      Zusage Daten fest (siehe unten).
//   7. 3402: Das entfernte Gerät bekommt seinen Entfernt-Zeitpunkt an die
//      AL-ID-Zeile (`left_account_at`) — der Beginn seiner 180 Tage. Ohne ihn
//      blieben AL-ID-Zeile und Bann-Mitnahme für immer stehen (das Aufräumen
//      selbst misst `deletion-gaps.smoke.mjs`).
//   5. Die 1046-Regel bleibt unangetastet: nach einem Server-NEUSTART (dort
//      läuft die Bestands-Heilung `healAccountGuardians`) trägt die verbliebene
//      Zeile den Verwalter immer noch. Genau das war die Sorge — eine Zeile ohne
//      Verwalter hätte beim Start ALLE Verwalter des Kontos fallen lassen.
//
// Lauf: node signaling-server/child-remove-device.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import Database from 'better-sqlite3';
import {
  makeIdentity, signIdentityLink, signChildLink, whoamiOwnerRequest, signWsAuth, signDeviceConfirm,
} from './test-child-identity.mjs';
import { smokeDbPath } from './test-db.mjs';

const subtle = webcrypto.subtle;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('child-remove-device-smoke.db');
// Der Horch-Port wird VERGEBEN, nicht ausgedacht (1254) — bei über 110 festen
// Ports im Baum trifft man einen freien nicht durch Nachdenken, und die
// Port-Wache in Phase 1b hält sonst jeden Deploy auf, nicht nur den eigenen.
const TEST_PORT = String(await smokePort());
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const childOutput = [];
let child = null;
let childExit = null;

function startServer(grants = null) {
  childExit = null;
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      ...(grants ? { AREGOLAND_ACCOUNT_FSK: JSON.stringify(grants) } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { childExit = { code, signal }; });
}
startServer();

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
function assertTrue(c, label) { if (!c) throw new Error(`FAIL ${label}`); console.log(`  ok: ${label}`); }

async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function whoami(identity) {
  const init = await whoamiOwnerRequest(identity);
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}`, init);
  return r.json();
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
/** Die ECHTE Zeile dieses Geräts — `/whoami` liefert seit 1046 die Konto-Sicht. */
function zeile(deviceId) {
  return withDb((s) => s.prepare(
    `SELECT guardian_1 AS g1, guardian_2 AS g2, fsk_stufe AS fsk FROM user_auth WHERE device_id = ?`
  ).get(deviceId)) ?? null;
}
function ankerZeile(deviceId) {
  return withDb((s) => s.prepare(
    `SELECT eudi_hash AS h FROM eudi_identity_link WHERE device_id = ?`
  ).get(deviceId)) ?? null;
}

/** Signiert den Auftrag „nimm dieses eine Gerät aus dem Kind-Konto". */
async function signRemoveDevice(guardian, targetDeviceId, { withKey = true, kaputt = false } = {}) {
  const timestamp = new Date().toISOString();
  const data = targetDeviceId + 'child_remove_device' + timestamp;
  const sig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, guardian.priv,
    new TextEncoder().encode(kaputt ? data + 'x' : data),
  );
  const body = {
    child_id: targetDeviceId,
    guardian_id: guardian.id,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
  if (withKey) body.guardian_public_key_jwk = guardian.jwk;
  return body;
}

class Device {
  constructor(ident) { this.ident = ident; this.id = ident.id; this.events = []; this.ws = null; }
  async connect(fsk) {
    this.ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    const auth = await signWsAuth(this.ident, this.ws);
    this.ws.send(JSON.stringify({
      type: 'auth', deviceId: this.id, publicKeyJwk: this.ident.jwk, fsk_stufe: fsk, ...auth,
    }));
    await new Promise((r) => setTimeout(r, 250));
    return this;
  }
  disconnect() { try { this.ws?.close(); } catch {} this.ws = null; }
  async reconnect() { this.disconnect(); return this.connect(0); }
}

const EUDI_V = 'eudi-1347k-verwalter';
const EUDI_F = 'eudi-1347k-fremder';
const EUDI_K = 'eudi-1347k-kind';
const EUDI_Z = 'eudi-1347k-kind-zwoelf';
const EUDI_M = 'eudi-1375ba-kind-merker';

let failed = false;
const offen = [];

async function neustart(grants = null) {
  for (const d of offen) d.disconnect();
  try { child.kill('SIGKILL'); } catch {}
  await new Promise((r) => setTimeout(r, 300));
  startServer(grants);
  await waitForReady();
  for (const d of offen) await d.reconnect();
  await new Promise((r) => setTimeout(r, 200));
}

try {
  await waitForReady();
  console.log('server ready');

  // ── Aufbau: ein Verwalter, ein Kind mit DREI Geräten ────────────────────
  console.log('--- Aufbau ---');
  const verwalter = await makeIdentity();
  const fremder = await makeIdentity();
  const k1 = await makeIdentity();   // ältestes = Vertreter der Gruppe
  const k2 = await makeIdentity();
  const k3 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(verwalter, EUDI_V, { device_name: 'Eltern-Handy' }));
  await post('/identity/link', await signIdentityLink(fremder, EUDI_F, { device_name: 'Fremd-Handy' }));
  await post('/identity/link', await signIdentityLink(k1, EUDI_K, { device_name: 'Kind-Handy' }));
  await post('/identity/link', await signIdentityLink(k2, EUDI_K, { device_name: 'Kind-Tablet' }));
  await post('/identity/link', await signIdentityLink(k3, EUDI_K, { device_name: 'Kind-PC' }));
  const devV = await new Device(verwalter).connect(18); offen.push(devV);
  const devK1 = await new Device(k1).connect(6); offen.push(devK1);
  const devK2 = await new Device(k2).connect(6); offen.push(devK2);
  const devK3 = await new Device(k3).connect(6); offen.push(devK3);
  assertEq((await post('/child-link', await signChildLink(k1, verwalter))).status, 200, 'Kind verknüpft');
  assertEq(zeile(k2.id).g1, verwalter.id, 'alle drei Zeilen tragen den Verwalter');
  assertEq((await whoami(verwalter)).linked_children.length, 3, 'Verwalter sieht drei Geräte');

  // ── 3) Riegel — VOR dem Erfolgsfall, damit nichts schon weg ist ─────────
  console.log('--- 3) Riegel ---');
  // Das Verwalter-Gerät ist Gründungsgerät seines Ankers und damit bestätigt;
  // ein zweites, unbestätigtes Verwalter-Gerät darf NICHT.
  const verwalter2 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(verwalter2, EUDI_V, { device_name: 'Eltern-Tablet' }));
  const r403verify = await post('/child-remove-device', await signRemoveDevice(verwalter2, k3.id));
  assertEq(r403verify.status, 403, 'unbestätigtes Verwalter-Gerät prallt ab');
  assertEq(r403verify.json?.error, 'device_not_verified', 'und sagt warum');

  assertEq((await post('/child-remove-device', await signRemoveDevice(fremder, k3.id))).status, 403,
    'fremdes Konto ist kein Verwalter');
  assertEq((await post('/child-remove-device', await signRemoveDevice(verwalter, k3.id, { kaputt: true }))).status, 403,
    'kaputte Signatur prallt ab');
  const unbekannt = await makeIdentity();
  assertEq((await post('/child-remove-device', await signRemoveDevice(verwalter, unbekannt.id))).status, 404,
    'unbekanntes Ziel → 404');
  assertTrue(zeile(k3.id) !== null, 'nach allen Riegeln steht das Ziel unverändert da');
  assertEq(zeile(k3.id).g1, verwalter.id, 'und trägt seinen Verwalter');

  // ── 1) Entfernen trifft NUR das Ziel ────────────────────────────────────
  console.log('--- 1) nur das eine Gerät ---');
  const weg = await post('/child-remove-device', await signRemoveDevice(verwalter, k3.id));
  assertEq(weg.status, 200, 'Kind-PC entfernt');
  assertEq(weg.json?.remaining, 2, 'zwei Geräte bleiben');
  assertEq(zeile(k3.id), null, 'die Geräte-Zeile selbst ist weg (nicht nur ihr Verwalter)');
  assertEq(ankerZeile(k3.id), null, 'und es hängt an keinem Konto-Anker mehr');
  assertEq(zeile(k1.id).g1, verwalter.id, 'Erstgerät trägt den Verwalter unverändert');
  assertEq(zeile(k2.id).g1, verwalter.id, 'Zweitgerät auch — das Kind ist NICHT gelöst');
  const nachher = await whoami(verwalter);
  assertEq(nachher.linked_children.length, 2, 'Verwalter sieht zwei Geräte');
  assertTrue(!nachher.linked_children.some((c) => c.child_id === k3.id), 'das entfernte ist raus');
  // 7) 3402: der Beginn seiner 180 Tage steht an der AL-ID-Zeile.
  const k3Al = withDb((s) => s.prepare(
    `SELECT left_account_at AS left FROM al_id_registry WHERE device_id = ?`
  ).get(k3.id));
  assertTrue(k3Al != null, 'L0 das entfernte Gerät hat eine AL-ID-Zeile (sonst misst L1 nichts)');
  assertTrue(typeof k3Al.left === 'string' && Math.abs(Date.parse(k3Al.left) - Date.now()) < 60_000,
    'L1 und an ihr steht, wann es entfernt wurde');
  assertTrue(withDb((s) => s.prepare(
    `SELECT left_account_at AS left FROM al_id_registry WHERE device_id = ?`
  ).get(k1.id))?.left == null, 'L2 die verbliebenen Geräte tragen keinen Zeitpunkt');

  // ── 5) Die 1046-Regel hält den Neustart aus ─────────────────────────────
  // Das ist der Kern der Sorge: `healAccountGuardians` lässt beim Start ALLE
  // Verwalter eines Kontos fallen, sobald eine Zeile sie nicht trägt. Eine Zeile,
  // die es gar nicht mehr gibt, zählt dabei nicht — genau darauf beruht dieser
  // Weg. Ohne den Neustart wäre der Test blind dafür.
  console.log('--- 5) nach Server-Neustart (Bestands-Heilung) ---');
  await neustart();
  assertEq(zeile(k1.id).g1, verwalter.id, 'Erstgerät trägt den Verwalter noch');
  assertEq(zeile(k2.id).g1, verwalter.id, 'Zweitgerät auch');
  assertEq((await whoami(verwalter)).linked_children.length, 2, 'und die Familien-Liste steht');

  // ── 2) Das letzte Gerät ist kein Entfernen ──────────────────────────────
  console.log('--- 2) letztes Gerät ---');
  assertEq((await post('/child-remove-device', await signRemoveDevice(verwalter, k2.id))).status, 200,
    'vorletztes Gerät geht noch');
  const letztes = await post('/child-remove-device', await signRemoveDevice(verwalter, k1.id));
  assertEq(letztes.status, 409, 'das letzte prallt ab');
  assertEq(letztes.json?.error, 'last_device', 'mit dem Grund, an dem die App ihren Satz aufhängt');
  assertEq(zeile(k1.id).g1, verwalter.id, 'und es ist nichts geändert');
  assertEq((await whoami(verwalter)).linked_children.length, 1, 'das Kind steht weiter da');

  // ── 6) Das KIND faellt nie aus der Familien-Liste ───────────────────────
  //
  // Warum das hier steht und nicht nur im Client: Seit 1375ao wirft das
  // Verwalter-Geraet beim `auth_ok` die Waisen weg, zu denen kein verknuepftes
  // Kind mehr in `linked_children` steht. Das ist richtig, solange ein Kind aus
  // dieser Liste NUR verschwindet, wenn die Verknuepfung wirklich endet — nie
  // als Zwischenzustand. Verschwaende es und kaeme wieder, waere der Eintrag
  // weg, und zwar endgueltig: Nicht-Zustellen ist umkehrbar, Verwerfen nicht.
  //
  // Getragen wird die Zusage hier, im Server: das letzte Geraet prallt mit 409
  // `last_device` ab, gezaehlt wird konto-weit. Nach jedem erfolgreichen
  // Entfernen steht also noch mindestens eine Zeile dieses Kindes in der Liste.
  // Wer die Liste spaeter enger fasst — ein Filter, ein Zwischenzustand, der
  // Verbund auf ein Geraet verkleinert —, macht aus dem Aufraeumen still einen
  // Verlust. Die 37 Client-Faelle messen alle bei GEGEBENER Liste; keiner
  // fasst die Liste selbst an.
  //
  // EHRLICH ZUM WERT DIESES FALLES, gemessen statt behauptet (1375bc): Er ist
  // KEIN eigenstaendiger Melder. Ich habe versucht, einen Mutanten zu bauen,
  // der GENAU ihn rot faerbt, und es ist nicht gelungen:
  //     die Liste eingeengt (Verbund auf ein Geraet verkleinert)
  //         -> rot schon bei Fall 1, erster Zusicherung
  //     den `last_device`-Riegel aufgemacht
  //         -> rot schon bei Fall 2
  // Beide Male bricht der Lauf ab, bevor Fall 6 ueberhaupt drankommt. Die
  // Zusage war hier also schon bewacht — sie war nur nicht als TRAGEND benannt.
  //
  // Zwei Folgerungen fuer den, der ihn spaeter rot sieht oder umbaut:
  //   * Wird er rot, ist es fast nie er selbst. Zuerst Fall 1 und Fall 2 lesen —
  //     dort steht, was wirklich gebrochen ist.
  //   * Er ist NICHT der Waechter der Liste; wer ihn fuer den Waechter haelt und
  //     beim naechsten Umbau ersetzt, ersetzt das Falsche.
  //
  // Was er dafuer wirklich leistet, und nur deshalb steht er hier:
  //   * Er sagt die Zusage als Aussage ueber das KIND (nicht ueber eine
  //     Geraete-Zahl) und verknuepft sie mit 1375ao — damit ein spaeterer Umbau
  //     liest, WARUM die Liste tragend ist, statt es herausfinden zu muessen.
  //   * Er prueft, dass die Gruppen-Kennung nach dem Entfernen auf ein Geraet
  //     zeigt, das es noch gibt. Das prueft sonst NIEMAND, und es ist die Lehre
  //     aus 1375ad: dort starb der Waisen-Schluessel mit dem entfernten Geraet,
  //     weil `repByHash` den Repraesentanten bei jedem `auth_ok` neu waehlt.
  console.log('--- 6) das Kind faellt nie aus der Liste ---');
  const m1 = await makeIdentity();
  const m2 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(m1, EUDI_M, { device_name: 'Merk-Handy' }));
  await post('/identity/link', await signIdentityLink(m2, EUDI_M, { device_name: 'Merk-Tablet' }));
  const devM1 = await new Device(m1).connect(6); offen.push(devM1);
  const devM2 = await new Device(m2).connect(6); offen.push(devM2);
  assertEq((await post('/child-link', await signChildLink(m1, verwalter))).status, 200,
    'Kind M ist verknuepft');

  /** Die Zeilen dieses EINEN Kindes — der Verwalter hat daneben noch andere. */
  const reihenM = async () => (await whoami(verwalter)).linked_children
    .filter((c) => c.child_id === m1.id || c.child_id === m2.id);

  assertEq((await reihenM()).length, 2, 'beide Geraete des Kindes stehen in der Liste');

  const rausM = await post('/child-remove-device', await signRemoveDevice(verwalter, m2.id));
  assertEq(rausM.status, 200, 'ein Geraet entfernt');
  const nachM = await reihenM();
  assertTrue(nachM.length >= 1, 'das KIND steht danach weiter in der Liste');
  assertTrue(!nachM.some((c) => c.child_id === m2.id), 'nur das entfernte Geraet ist raus');
  // Die Gruppen-Kennung wandert dabei auf das verbliebene Geraet (1375ad) — der
  // Client darf sich also nicht auf sie als festen Schluessel verlassen, aber
  // sie muss auf ein Geraet zeigen, das es noch gibt.
  assertEq(nachM[0].group_id, m1.id, 'die Gruppen-Kennung zeigt aufs verbliebene Geraet');

  const letztesM = await post('/child-remove-device', await signRemoveDevice(verwalter, m1.id));
  assertEq(letztesM.status, 409, 'das letzte Geraet prallt ab');
  assertTrue((await reihenM()).length >= 1, 'und das Kind steht IMMER NOCH in der Liste');

  // ── 4) Ab FSK 12 entscheidet das Kind ───────────────────────────────────
  console.log('--- 4) ab 12 entscheidet das Kind ---');
  const z1 = await makeIdentity();
  const z2 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(z1, EUDI_Z, { device_name: 'Zwoelf-Handy' }));
  await post('/identity/link', await signIdentityLink(z2, EUDI_Z, { device_name: 'Zwoelf-Tablet' }));
  const devZ1 = await new Device(z1).connect(6); offen.push(devZ1);
  const devZ2 = await new Device(z2).connect(6); offen.push(devZ2);
  assertEq((await post('/child-link', await signChildLink(z1, verwalter))).status, 200, '12er-Kind verknüpft');
  // Die Stufe kommt aus der hand-geprüften Freischalt-Liste (1056b) und greift
  // beim Login — also Neustart mit Eintrag, wie in Produktion.
  await neustart({ [z1.id]: 12 });
  assertEq(zeile(z1.id).fsk, 12, 'Konto steht auf 12');
  const zwoelf = await post('/child-remove-device', await signRemoveDevice(verwalter, z2.id));
  assertEq(zwoelf.status, 403, 'Verwalter kommt an die Geräte nicht mehr heran');
  assertEq(zwoelf.json?.error, 'child_self_verified', 'und erfährt warum');
  assertTrue(zeile(z2.id) !== null, 'das Gerät steht unverändert da');

  console.log('\nALL PASS');
} catch (err) {
  failed = true;
  console.error('\n' + (err?.stack || err));
  console.error('--- server output ---');
  for (const [k, v] of childOutput) process.stderr.write(`[${k}] ${v}`);
} finally {
  for (const d of offen) d.disconnect();
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
