// Heißt ein Kind auf einmal anders, erfahren es seine Verwalter (Aufgabe 1042f).
//
// Die Regel hängt an der SACHE, nicht am Weg: JEDE ausdrückliche AL-ID-Änderung
// eines verwalteten Kontos meldet. Darum steht der Aufruf an einer einzigen
// Stelle — am Ende von `changeAlIdForAccount`, durch die Wechsel (997a), Wunsch
// (1001b) und Gutschein (1042a) alle hindurchlaufen. Hinge er an den drei
// Endpunkten, fiele ein künftiger vierter Weg still durch.
//
// Warum das nicht theoretisch ist: Der Wunsch-Weg ist an FSK 18 gebunden, und FSK
// ist in der Testphase reine Selbstauskunft — ein Kind-Konto kann sich selbst
// hochsetzen und behält dabei seine Verwalter. Genau dieser Fall wird hier
// durchgespielt (Schritt 3).
//
// Geprüft:
//   1. Wechsel (frische Nummer vom Zähler) → der Verwalter bekommt die Meldung,
//      mit der neuen AL-ID darin.
//   2. Auch vom ZWEITGERÄT des Kindes aus.
//   3. Wunsch → meldet ebenfalls, obwohl das Kind sich die FSK 18 selbst gesetzt
//      hat und dadurch am Alters-Tor vorbeikommt.
//   4. Gutschein → meldet, und zwar GENAU EINMAL (nicht doppelt, seit der Aufruf
//      aus dem Endpunkt in die gemeinsame Funktion gewandert ist).
//   5. Ein Konto OHNE Verwalter meldet an niemanden.
//   6. Technische Heilung meldet NICHT: ein frisch gekoppeltes Gerät erbt die
//      Konto-AL-ID über assignAlIdIfAbsent — da entscheidet niemand etwas.
//   7. Eine ABGELEHNTE Änderung meldet nicht (nur Erfolg meldet).
//   8. Auch das ABSPALTEN eines Geräts meldet: es zieht eine frische AL-ID und ist
//      eine ausdrückliche Entscheidung — der vierte Weg.
//   9. Steht derselbe Verwalter-MENSCH mit zwei seiner Geräte-IDs eingetragen,
//      bekommt er die Meldung trotzdem nur EINMAL je Gerät.
//
// 3023 (Aras 3022 Q27): AB 12 GEHT NICHTS MEHR AN DEN VERWALTER — auch diese
// Meldung nicht. „AL-ID wechseln", Wunsch und Gutschein liegen alle ab 12
// (1057c), die Faelle 1–4 und 9 an einem 12er-Kind pruefen darum jetzt die
// STILLE. Gemeldet wird nur noch unter 12; dort steht das Abspalten (Fall 8)
// als Gegenprobe, dass die Meldung ueberhaupt noch ankommen KANN — und Fall 9
// misst die Zusammenfassung an genau diesem Weg.
//
// Lauf: node signaling-server/al-id-guardian-notice.smoke.mjs

import { spawn, spawnSync } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import {
  makeIdentity, signIdentityLink, signChildLink, signAlIdChange, signAlIdWish,
  signAlIdVoucher, signIdentitySeparate, signWsAuth,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
// Jede Anfrage auf einer frischen Verbindung (1566). Dieser Smoke ruft ein
// Kommandozeilen-Werkzeug per `spawnSync` auf und haelt damit den Event-Loop an;
// eine liegende keep-alive-Verbindung kappt der Server derweil nach 5000 ms und
// die naechste Anfrage laeuft ins Leere (`TypeError: fetch failed`).
// Hier gemessen: groesste gemessene Luecke 508 ms — heute weit weg von der Kante.
// Der Import verdeckt das globale `fetch` fuer die ganze Datei — Mechanik,
// Messungen und Gegenproben stehen im Kopf von `test-fetch.mjs` und in Card 0.53.
import { fetch } from './test-fetch.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('al-id-guardian-notice-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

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
async function post(path, body, headers = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
// Setzt die FSK-Stufe so, wie der Server sie kennt — direkt in user_auth. Das ist
// zugleich die Selbstauskunft-Lage der Testphase: die Verwalter bleiben dran,
// anders als beim ordentlichen Weg über /fsk/eudi-upgrade (der löst ab 18).
function setFsk(deviceId, stufe) {
  withDb((s) => s.prepare(
    `INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat) VALUES (?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET fsk_stufe = excluded.fsk_stufe`
  ).run(deviceId, stufe, new Date().toISOString()));
}
function sperrfristAufheben(eudiHash) {
  const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  withDb((s) => {
    s.prepare(`UPDATE al_id_account_anchor SET changed_at = ? WHERE eudi_hash = ?`).run(longAgo, eudiHash);
    s.prepare(`UPDATE al_id_registry SET changed_at = ?`).run(longAgo);
  });
}
// Legt einen Gutschein an — auf demselben Weg wie Aras auf dem Server.
function gutschein(alId) {
  return spawnSync(process.execPath, [resolve(__dirname, 'al-id-voucher.mjs'), 'create', alId], {
    env: { ...process.env, DB_PATH: TEST_DB }, encoding: 'utf8',
  });
}

// Ein per WS angemeldetes Gerät, das alle Nachrichten mitschreibt.
class Device {
  constructor(ident) { this.ident = ident; this.id = ident.id; this.events = []; this.ws = null; }
  async connect(fsk) {
    this.ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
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
  /** Alle bisher empfangenen AL-ID-Meldungen über ein Kind. */
  meldungen(childId) {
    return this.events.filter((e) =>
      e.type === 'child_profile_self_edit' && e.child_id === childId && e.profile?.alId);
  }
  /** Wartet, bis mindestens `mindestens` Meldungen da sind (oder die Zeit um ist). */
  async warteAufMeldungen(childId, mindestens, ms = 1500) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      if (this.meldungen(childId).length >= mindestens) break;
      await new Promise((r) => setTimeout(r, 30));
    }
    return this.meldungen(childId);
  }
}

let failed = false;
let devV = null, devK1 = null, devK2 = null, devE = null;
try {
  await waitForReady();
  console.log('server ready');

  const EUDI_KIND = 'eudi-hash-1042f-kind';
  const EUDI_ERW = 'eudi-hash-1042f-erwachsen';

  // Verwalter (ein Gerät, online) und ein Kind mit ZWEI Geräten an einem Konto.
  const verwalter = await makeIdentity();
  const kind1 = await makeIdentity();
  const kind2 = await makeIdentity();
  devV = await new Device(verwalter).connect(18);
  await post('/identity/link', await signIdentityLink(kind1, EUDI_KIND, { device_name: 'Kind-Handy' }));
  await post('/identity/link', await signIdentityLink(kind2, EUDI_KIND, { device_name: 'Kind-Tablet' }));
  devK1 = await new Device(kind1).connect(6);
  devK2 = await new Device(kind2).connect(6);
  assertEq((await post('/child-link', await signChildLink(kind1, verwalter))).status, 200,
    '0 Kind-Konto mit Verwalter verknüpft');
  // 1057c: „AL-ID wechseln" liegt bei FSK 12. Das Kind steht darum auf 12 statt
  // auf 6 — die geprüfte Sache bleibt dieselbe (das Kind wechselt selbst, der
  // Verwalter erfährt es), denn die Verwalter-Verknüpfung besteht bis 18 weiter.
  // Ein FSK-6-Kind kann seine AL-ID nach dem Katalog gar nicht mehr wechseln.
  setFsk(kind1.id, 12);
  setFsk(kind2.id, 12);
  // Seit 1046 trägt jede Geräte-Zeile des Kind-Kontos denselben Verwalter —
  // `/child-link` schreibt kontoweit. Vorher stand er nur an der Zeile von kind1,
  // und die Meldung aus Schritt 2 (Wechsel vom Zweitgerät) fand ihn allein deshalb,
  // weil sie schon damals kontoweit suchte. Sie tut es weiterhin: die Vereinigung
  // ist die sichere Richtung, auch wenn sie jetzt keine schiefe Zeile mehr braucht.

  // ── 1) Wechsel — der stille Weg von früher. ──────────────────────────────
  sperrfristAufheben(EUDI_KIND);
  const gewechselt = await post('/identity/change-al-id', await signAlIdChange(kind1));
  assertEq(gewechselt.status, 200, '1 Kind wechselt seine AL-ID');
  await new Promise((r) => setTimeout(r, 600));
  assertEq(devV.meldungen(kind1.id).length, 0, '1 ab 12 erfaehrt der Verwalter nichts (3023)');

  // ── 2) Auch vom Zweitgerät aus. ──────────────────────────────────────────
  sperrfristAufheben(EUDI_KIND);
  const vomTablet = await post('/identity/change-al-id', await signAlIdChange(kind2));
  assertEq(vomTablet.status, 200, '2 Wechsel vom Zweitgerät des Kindes');
  await new Promise((r) => setTimeout(r, 600));
  assertEq(devV.meldungen(kind2.id).length, 0, '2 auch vom Zweitgeraet nichts');

  // ── 3) Wunsch — vorbei am Alters-Tor, trotzdem gemeldet. ─────────────────
  // Das Kind setzt sich selbst auf FSK 18 (Testphase: Selbstauskunft) und behält
  // dabei seine Verwalter. Genau die Lücke, wegen der die Meldung nicht an den
  // einzelnen Wegen hängen darf.
  setFsk(kind1.id, 18);
  setFsk(kind2.id, 18);
  sperrfristAufheben(EUDI_KIND);
  const gewuenscht = await post('/identity/wish-al-id', await signAlIdWish(kind1, 'SONNENKIND'));
  assertEq(gewuenscht.status, 200, '3 Kind-Konto kommt über die Selbstauskunft an eine Wunsch-ID');
  await new Promise((r) => setTimeout(r, 600));
  assertEq(devV.meldungen(kind1.id).length, 0, '3 auch der Wunsch meldet nichts');
  // 1057c: „AL-ID wechseln" liegt bei FSK 12. Das Kind steht darum auf 12 statt
  // auf 6 — die geprüfte Sache bleibt dieselbe (das Kind wechselt selbst, der
  // Verwalter erfährt es), denn die Verwalter-Verknüpfung besteht bis 18 weiter.
  // Ein FSK-6-Kind kann seine AL-ID nach dem Katalog gar nicht mehr wechseln.
  setFsk(kind1.id, 12);
  setFsk(kind2.id, 12);

  // ── 4) Gutschein — genau EINE Meldung, nicht zwei. ───────────────────────
  const erstellt = gutschein('AL-Mond');
  const code = (erstellt.stdout || '').match(/Code:\s+([0-9A-Z-]+)/)?.[1] ?? '';
  assertEq(code.length > 0, true, '4 Gutschein für AL-Mond angelegt');
  assertEq((await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(kind1, code))).json?.al_id,
    'AL-Mond', '4 Kind löst ihn ein');
  await new Promise((r) => setTimeout(r, 600));
  assertEq(devV.meldungen(kind1.id).length, 0, '4 auch der Gutschein meldet nichts');

  // ── 5) Kein Verwalter, keine Meldung. ────────────────────────────────────
  const erwachsen = await makeIdentity();
  await post('/identity/link', await signIdentityLink(erwachsen, EUDI_ERW, { device_name: 'Erwachsen' }));
  devE = await new Device(erwachsen).connect(18);
  // 1057c: Die im Login behauptete Stufe zählt seit 1056b nicht — der Server
  // liest sie am Anker. „AL-ID wechseln" braucht 12, also hier echt eintragen.
  setFsk(erwachsen.id, 18);
  const vorher = devV.events.length;
  assertEq((await post('/identity/change-al-id', await signAlIdChange(erwachsen))).status, 200,
    '5 ein Konto ohne Verwalter wechselt');
  await new Promise((r) => setTimeout(r, 400));
  assertEq(devV.events.length, vorher, '5 und niemand bekommt deswegen eine Meldung');

  // ── 6) Technische Heilung meldet nicht. ──────────────────────────────────
  // Ein frisch gekoppeltes Kind-Gerät erbt die Konto-AL-ID über
  // assignAlIdIfAbsent — das läuft nicht durch changeAlIdForAccount, und der
  // Verwalter kennt die ID längst.
  const vorKopplung = devV.meldungen(kind1.id).length + devV.meldungen(kind2.id).length;
  const kind3 = await makeIdentity();
  const geerbt = await post('/identity/link', await signIdentityLink(kind3, EUDI_KIND, { device_name: 'Kind-Uhr' }));
  assertEq(geerbt.json?.al_id, 'AL-Mond', '6 das neue Gerät erbt die Konto-AL-ID');
  await new Promise((r) => setTimeout(r, 400));
  assertEq(devV.meldungen(kind1.id).length + devV.meldungen(kind2.id).length, vorKopplung,
    '6 die Kopplung meldet nichts — da entscheidet niemand etwas');

  // ── 7) Abgelehnt meldet nicht. ───────────────────────────────────────────
  // Die Sperrfrist läuft gerade (der Gutschein hat sie gesetzt) → 429.
  const vorAblehnung = devV.meldungen(kind1.id).length;
  assertEq((await post('/identity/change-al-id', await signAlIdChange(kind1))).status, 429,
    '7 ein zweiter Wechsel innerhalb 24 h wird abgelehnt');
  await new Promise((r) => setTimeout(r, 400));
  assertEq(devV.meldungen(kind1.id).length, vorAblehnung,
    '7 und meldet nichts — nur eine echte Änderung meldet');

  // ── 8) Abspalten meldet ebenfalls. ──────────────────────────────────────
  // Ein abgespaltenes Gerät fällt aus dem Konto-Verbund und zieht eine FRISCHE
  // AL-ID aus dem Zähler — nicht über changeAlIdForAccount, aber sehr wohl auf
  // Entscheidung des Menschen. Die Verwalter-Einträge bleiben dabei stehen, der
  // Verwalter sieht das Gerät also weiter, ab sofort mit anderer AL-ID.
  //
  // Geprüft wird an einem Gerät, das der Verwalter auch WIRKLICH sieht: `/identity/link`
  // propagiert die Verwalter auf ein neu gekoppeltes Gerät (propagateGuardianToNewDevice),
  // und `linked_children` zeigt genau die Geräte mit gesetztem Verwalter. Ein Gerät ohne
  // Verwalter-Eintrag kennt der Verwalter gar nicht — dort ändert sich für ihn auch
  // nichts, und dann meldet das Abspalten zu Recht nichts.
  const kind4 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(kind4, EUDI_KIND, { device_name: 'Kind-Laptop' }));
  const geerbterVerwalter = withDb((s) => s.prepare(
    `SELECT guardian_1 FROM user_auth WHERE device_id = ?`).get(kind4.id)?.guardian_1);
  assertEq(geerbterVerwalter, verwalter.id, '8 das neue Kind-Gerät erbt den Verwalter');
  // 3023: Gemeldet wird nur unter 12 — das Konto steht fuer diese Gegenprobe
  // darum auf 6 (die Stufe gilt dem Konto, also auf jeder Zeile).
  for (const k of [kind1, kind2, kind3, kind4]) setFsk(k.id, 6);
  // Abgespalten wird vom bestätigten Konto-Gerät aus (das neue ist noch nicht
  // eudi_verified und darf den Verbund nicht steuern).
  const abgespalten = await post('/identity/separate',
    await signIdentitySeparate(kind1, EUDI_KIND, 'mark', kind4.id));
  assertEq(abgespalten.status, 200, '8 Gerät wird abgespalten');
  const nachAbspalten = await devV.warteAufMeldungen(kind4.id, 1);
  assertEq(nachAbspalten.length, 1, '8 auch das meldet — der vierte Weg ist zu');
  const neueId = withDb((s) => s.prepare(
    `SELECT al_id FROM al_id_registry WHERE device_id = ? AND kind = 'person'`).get(kind4.id)?.al_id);
  assertEq(nachAbspalten[0].profile.alId, neueId,
    '8 mit der frisch gezogenen AL-ID des abgespaltenen Geräts');
  assertEq(neueId === 'AL-Mond', false, '8 und die ist NICHT mehr die Konto-AL-ID');

  // ── 9) Ein Verwalter-Mensch, zwei eingetragene Geräte-IDs → EINE Meldung. ─
  // `/child-link` prüft nur, ob die ID schon steht — nicht, ob sie demselben
  // Menschen gehört. Zusammengefasst wird darum auf Ziel-GERÄTEN, nicht auf
  // Verwalter-IDs; sonst bekäme derselbe Mensch alles doppelt.
  const EUDI_V = 'eudi-hash-1042f-verwalter';
  const verwalter2 = await makeIdentity();
  // BEIDE Verwalter-Geräte gehören DEMSELBEN Menschen — echt verknüpft, nicht per
  // Hand gesetzt: nur dann liefert getLinkedDeviceIds für beide IDs denselben
  // Geräte-Verbund, und genau daraus entstünde ohne Zusammenfassen die Dopplung.
  await post('/identity/link', await signIdentityLink(verwalter, EUDI_V, { device_name: 'Eltern-Handy' }));
  await post('/identity/link', await signIdentityLink(verwalter2, EUDI_V, { device_name: 'Eltern-Tablet' }));
  withDb((s) => s.prepare(`UPDATE user_auth SET guardian_2 = ? WHERE device_id = ?`)
    .run(verwalter2.id, kind1.id));
  const devV2 = await new Device(verwalter2).connect(18);
  // 3023: gemeldet wird nur unter 12, und dort nur beim Abspalten — darum misst
  // die Zusammenfassung an einem frisch gekoppelten Geraet, das beide
  // Verwalter-Eintraege erbt und dann abgespalten wird.
  const kind5 = await makeIdentity();
  await post('/identity/link', await signIdentityLink(kind5, EUDI_KIND, { device_name: 'Kind-Konsole' }));
  setFsk(kind5.id, 6);
  assertEq(withDb((s) => s.prepare(`SELECT guardian_2 FROM user_auth WHERE device_id = ?`).get(kind5.id)?.guardian_2),
    verwalter2.id, '9 das neue Geraet erbt beide eingetragenen Verwalter-Geraete');
  assertEq((await post('/identity/separate', await signIdentitySeparate(kind1, EUDI_KIND, 'mark', kind5.id))).status, 200,
    '9 Kind spaltet bei zwei eingetragenen Verwalter-Geräten ab');
  await new Promise((r) => setTimeout(r, 600));
  assertEq(devV.meldungen(kind5.id).length, 1, '9 Erstgerät bekommt sie genau einmal');
  assertEq(devV2.meldungen(kind5.id).length, 1, '9 Zweitgerät ebenfalls genau einmal');
  devV2.disconnect();

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  for (const d of [devV, devK1, devK2, devE]) d?.disconnect();
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
