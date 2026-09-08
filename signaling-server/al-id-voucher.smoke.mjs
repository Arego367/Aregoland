// Korrektheits-Regression Aufgabe 1042a — AL-ID-Gutschein einlösen.
//
// Wir geben jemandem einen Gutschein, er löst ihn in der App ein, und seine AL-ID
// ist danach genau die, die auf dem Gutschein steht. Das ist der EINZIGE Weg, auf
// dem eine ID aus dem Vorrat unter fünf Zeichen (1000) oder aus der reservierten
// Liste (1001a) zu einem Menschen kommt.
//
// Der Gutschein läuft durch dieselbe Funktion wie Wechsel und Wunsch
// (changeAlIdForAccount): Sperrfrist, Anker-Schwenk und das Nachziehen aller
// Konto-Geräte sind dasselbe, nur die Herkunft der Nummer ist verschieden.
//
// Geprüft:
//   1. Ohne/mit fremder Signatur, mit umgebogenem Zeitstempel und mit umgebogenem
//      Code abgelehnt — der Code ist mitsigniert.
//   2. Das Anlege-Skript (al-id-voucher.mjs): legt an, lehnt ein Schimpfwort ab,
//      lehnt eine schon vergebene AL-ID ab, lehnt einen zweiten offenen Gutschein
//      auf dieselbe ID ab; `list` und `remove` tun, was sie sagen.
//  2b. Der Bindestrich IM Kern (1342dx): `AL-ST26-7` lässt sich anlegen und
//      einlösen, `AL-H-…` nie (das wäre ein Haus), am Rand und doppelt nie, als
//      WUNSCH weiterhin nie — und die Schimpfwort-Liste greift über die Naht
//      hinweg (`AL-FU-CK`), sonst wäre der Bindestrich der Weg an ihr vorbei.
//  2c. Die europäischen Zeichen (1342em): `AL-ST26-München` lässt sich anlegen
//      und einlösen — und ist DANACH auch als `AL-ST26-MUNCHEN` vergeben. Das
//      ist der einzige Ort, an dem JS-Faltung gegen SQL-Faltung über eine echte
//      Datenbank läuft; weichen sie ab, wird dieselbe AL-ID zweimal vergeben.
//      Kyrillisch nie, ein getarntes `AL-Ħ-…` nie, `AL-SCHEIß` nie.
//  2d. Der OFFENE Gutschein (1342es): einer, der statt einer ID nur ein MUSTER
//      trägt (Präfix + Kern-Länge) — der Einlösende wählt beim Einlösen. Der
//      Server fragt zuerst nach der Wahl (`wish_required` samt Muster), misst
//      die Länge gegen die verkaufte Stufe, lässt beide Sperrlisten UNGEBROCHEN
//      darüber laufen und prüft, ob die ID frei ist. Die Wahl ist MITSIGNIERT:
//      wer sie unterwegs austauscht, bekommt 403. Und das Massen-Anlegen
//      (`create-offen`) gibt eine Zeile je Code auf die Ausgabe, alles andere
//      daneben — sonst wäre die Liste nicht hochladbar.
//   3. Unbekannter Code → 404, und Unfug-Eingaben sehen genauso aus (wer rät,
//      erfährt nicht, ob er wenigstens die Form getroffen hat).
//   4. Erfolg: die Anzeige-Schreibweise bleibt (`AL-Arego`, nicht `AL-AREGO`),
//      alle Geräte des Kontos tragen die neue ID, der Anker ist geschwenkt, die
//      alte ID hängt nirgends mehr. Der Code darf beliebig getippt werden.
//   5. Der Gutschein sticht die reservierte Liste (`AREGO`) und die
//      Fünf-Zeichen-Grenze (Vorrat) — sonst käme beides nie zu jemandem.
//   6. Einmalig: derselbe Code ein zweites Mal → 409 voucher_used.
//   7. Der Gutschein sticht die 24-h-Sperrfrist; nach ihm läuft sie wieder an.
//   8. Der Gutschein sticht die FSK-18-Grenze: ein Kind darf einlösen — und sein
//      Verwalter erfährt davon (child_profile_self_edit mit der neuen AL-ID).
//   9. Die Schimpfwort-Liste sticht er NIE, auch nicht bei einem Gutschein, der
//      vor dem Wachsen der Liste angelegt wurde. Der bleibt dabei unverbraucht.
//  9b. Die eine Ausnahme davon ist ein FREIBRIEF (1099c) an genau dieser Nummer:
//      ein offiziell eingetragener Name lässt sich anlegen und einlösen. Nur die
//      eine Nummer, nicht das Muster — und als Wunsch bleibt sie gesperrt.
//  10. Inzwischen vergeben → 409 taken.
//  11. Speicher-Gerät (Nest) und Gerät ohne AL-ID können nichts einlösen — der
//      Gutschein ist kein zweiter Vergabe-Weg.
//  12. Fehlversuche sind gedeckelt (Bremse gegen Durchprobieren).
//  13. Eine versprochene AL-ID gilt als belegt: kein Wunsch kommt an sie heran und
//      der Zähler geht um sie herum — der eigene Gutschein steht dem Beschenkten
//      dabei aber nicht im Weg.
//
// Lauf: node signaling-server/al-id-voucher.smoke.mjs
//
// WO ER LÄUFT: im Deploy-Gate. Phase 1b sammelt `signaling-server/*.smoke.mjs`
// per GLOB ein — dieser Smoke steht dort seit 1042a, die Abschnitte 2b bis 2d
// laufen also ohne einen eigenen Eintrag in `tests/core-flows-gate.sh` mit.
//
// WARUM DIE ANFRAGEN KEINE VERBINDUNG WIEDERVERWENDEN (1566): Dieser Smoke ruft
// das Anlege-Skript per `spawnSync` auf — mehrfach am Stück zwischen zwei
// Anfragen, und `spawnSync` hält den Event-Loop an. Der Server ist ein eigener
// Prozess, seine Uhr läuft weiter, und er kappt eine liegende Verbindung nach
// 5000 ms; der Test bekommt davon nichts mit und schickt seine nächste Anfrage
// über eine Leitung, die es nicht mehr gibt — `TypeError: fetch failed`. Genau
// so riss er das Gate in Phase 1b und hielt damit den Deploy für alle auf.
// Darum kommt `fetch` hier aus `test-fetch.mjs`: jede Anfrage auf einer frischen
// Verbindung, es liegt also nie eine herum, die veralten könnte. Mechanik,
// Kante und Gegenproben stehen im Kopf jener Datei und in Card 0.53.
//
// ES IST GENAU EINE ANFRAGE, die dabei im Feuer steht. Gemessen wurde je Anfrage
// die Pause unmittelbar davor: von 92 Anfragen liegt GENAU EINE über der Kante
// (7821 ms) — die aus Zeile 311, also genau die, die im Gate umfiel. Die
// nächstgrößte Pause ist 4803 ms und damit unter der 5000-ms-Frist des Servers.
//
// GEMESSEN (1566), heiler Stand mit test-fetch.mjs:
//   * allein (load 2,9)          → 0 von 40 rot
//   * unter Last (load 19 bis 33) → 0 von 40 rot
// Und am kaputten Stand ohne test-fetch.mjs: 0 von 15 rot (allein) — im
// Deckblatt waren es 2 von 24, einer davon der Gate-Lauf. Der Fehler ist also
// SELTEN, grob jeder zwanzigste Lauf: über der Kante zu liegen macht ihn möglich,
// nicht sicher (warum, steht im Kopf von `test-fetch.mjs`). Ein grüner Lauf
// belegt hier darum nichts — und ein „geht doch" nach drei Läufen erst recht
// nicht.
//
// GEMESSEN (1342dx, Abschnitt 2b), je gegen den kaputten und den heilen Stand:
//   * Bindestrich im Kern wieder verboten  → 1 von 1 rot (erste Zusicherung 2b).
//   * `H-`-Wache raus                      → 1 von 1 rot („AL-H-… abgelehnt").
//   * Naht-Prüfung raus (`alIdCoreForms`)  → 1 von 1 rot („AL-FU-CK abgelehnt").
//   * Heiler Stand                         → 8 von 8 grün, kein Flackern.
//
// GEMESSEN (1342em, Abschnitt 2c), je 8 Läufe gegen den kaputten und den
// heilen Stand:
//   * Zeichen im Kern wieder verboten      → 8 von 8 rot.
//   * `H-`-Wache auf der geschriebenen
//     statt der gefalteten Form            → 8 von 8 rot.
//   * Ausgeschriebene Form weggelassen     → 8 von 8 rot.
//   * `alIdCanonSql` ohne die Zeichen      → 8 von 8 rot.
//   * Heiler Stand                         → 8 von 8 grün, kein Flackern.
// NICHT gefangen wird hier die Faltung nach statt vor `toUpperCase` (`ß`→`SS`):
// 0 von 8 rot, weil dieser Smoke keine Länge misst. Den nagelt Abschnitt 19 in
// `al-id-policy.smoke.mjs` fest (12 von 12 rot).
//
// GEMESSEN (1342es, Abschnitt 2d), je 6 Läufe gegen den kaputten und den
// heilen Stand:
//   * Wahl nicht mitsigniert                 → 6 von 6 rot.
//   * Versprochene ID zählt nicht mehr
//     (`ignoreVouchers` immer an)            → 6 von 6 rot.
//   * Liste 2 beim offenen Gutschein
//     übersprungen                           → 6 von 6 rot.
//   * Die Kern-Länge nicht mehr geprüft      → 6 von 6 rot.
//   * Heiler Stand                           → 6 von 6 grün, kein Flackern.
// Die ersten beiden fallen NUR hier auf: die Form-Prüfung kennt weder
// Unterschrift noch Datenbank, `al-id-policy.smoke.mjs` bleibt bei beiden grün
// (0 von 12 rot). Umgekehrt fängt dieser Smoke den Freibrief-vor-R3-Rückfall
// nicht (0 von 6 rot) — er hat keinen Freibrief; das steht in Abschnitt 20
// drüben (12 von 12 rot).

import { spawn, spawnSync } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import Database from 'better-sqlite3';
import {
  makeIdentity, signIdentityLink, signAlIdVoucher, signAlIdChange, signAlIdWish,
  signChildLink, signWsAuth, signWhoamiQuery,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
// Verdeckt das globale `fetch` fuer die ganze Datei — jede Anfrage laeuft auf
// einer frischen Verbindung. Warum das hier noetig ist, steht oben unter
// „WARUM DIE ANFRAGEN KEINE VERBINDUNG WIEDERVERWENDEN"; die Mechanik samt
// Messungen im Kopf von test-fetch.mjs.
import { fetch } from './test-fetch.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('al-id-voucher-smoke.db');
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
async function whoamiAlId(identity) {
  const q = await signWhoamiQuery(identity);
  const r = await fetch(`${BASE}/whoami/${encodeURIComponent(identity.id)}${q}`);
  return (await r.json().catch(() => null))?.al_id ?? null;
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
function setFsk(deviceId, stufe) {
  withDb((s) => s.prepare(
    `INSERT INTO user_auth (device_id, fsk_stufe, letzter_heartbeat) VALUES (?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET fsk_stufe = excluded.fsk_stufe`
  ).run(deviceId, stufe, new Date().toISOString()));
}
// Sperrfrist zurückdrehen, damit der nächste Wechsel wieder darf.
function sperrfristAufheben(eudiHash, deviceId) {
  const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  withDb((s) => {
    s.prepare(`UPDATE al_id_account_anchor SET changed_at = ? WHERE eudi_hash = ?`).run(longAgo, eudiHash);
    s.prepare(`UPDATE al_id_registry SET changed_at = ? WHERE device_id = ?`).run(longAgo, deviceId);
  });
}
// Ruft das Anlege-Skript genauso auf, wie Aras es auf dem Server aufruft. Damit
// prüft der Smoke den echten Weg zum Gutschein mit, nicht nur ein INSERT von Hand.
function voucherTool(...args) {
  const r = spawnSync(process.execPath, [resolve(__dirname, 'al-id-voucher.mjs'), ...args], {
    env: { ...process.env, DB_PATH: TEST_DB }, encoding: 'utf8',
  });
  // `out` ist beides zusammen — für „steht das im Satz?" ist das das Bequemere.
  // 1342es: `nurAusgabe` ist die NORMALE Ausgabe allein. Beim Massen-Anlegen ist
  // sie die Datei zum Hochladen (nur Codes, einer je Zeile), und genau das muss
  // sich messen lassen: mit der Zusammenfassung dazwischen wäre sie es nicht.
  return { code: r.status, out: (r.stdout || '') + (r.stderr || ''), nurAusgabe: r.stdout || '' };
}
// 1099c: dasselbe für das Freibrief-Werkzeug — der Weg, auf dem ein offiziell
// eingetragener Name überhaupt einen Gutschein bekommen kann.
function freibriefTool(...args) {
  const r = spawnSync(process.execPath, [resolve(__dirname, 'al-id-exemption.mjs'), ...args], {
    env: { ...process.env, DB_PATH: TEST_DB }, encoding: 'utf8',
  });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
// Zieht den gedruckten Code aus der Ausgabe von `create`.
function codeAus(ausgabe) {
  return ausgabe.match(/Code:\s+([0-9A-Z-]+)/)?.[1] ?? '';
}
// Ein per WS angemeldetes Gerät, das alle Nachrichten mitschreibt (Muster aus
// guardian-multidevice.smoke.mjs). Nötig, um zu belegen, dass der Verwalter die
// Nachricht wirklich bekommt.
class Device {
  constructor(ident) { this.ident = ident; this.id = ident.id; this.events = []; this.ws = null; }
  async connect(fsk) {
    this.ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}`);
    await new Promise((r, j) => { this.ws.once('open', r); this.ws.once('error', j); });
    this.ws.on('message', (raw) => { try { this.events.push(JSON.parse(raw.toString())); } catch {} });
    const auth = await signWsAuth(this.ident);
    this.ws.send(JSON.stringify({
      type: 'auth', deviceId: this.id, publicKeyJwk: this.ident.jwk, fsk_stufe: fsk, ...auth,
    }));
    await new Promise((r) => setTimeout(r, 250));
    return this;
  }
  disconnect() { try { this.ws?.close(); } catch {} this.ws = null; }
  async waitFor(pred, ms = 1500) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const hit = this.events.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 30));
    }
    return null;
  }
}

let failed = false;
try {
  await waitForReady();
  console.log('server ready');

  const EUDI = 'eudi-hash-1042a-gutschein';

  // Zwei Geräte an EINEM Konto — damit prüfbar ist, dass die eingelöste AL-ID auf
  // ALLEN Geräten des Menschen landet.
  const a = await makeIdentity();
  const b = await makeIdentity();
  const startAlId = (await post('/identity/link', await signIdentityLink(a, EUDI, { device_name: 'Handy A' }))).json?.al_id;
  assertEq(typeof startAlId === 'string' && startAlId.startsWith('AL-'), true, `0 Konto hat eine AL-ID (${startAlId})`);
  assertEq((await post('/identity/link', await signIdentityLink(b, EUDI, { device_name: 'Tablet B' }))).json?.al_id,
    startAlId, '0 zweites Gerät trägt dieselbe');
  setFsk(a.id, 18);
  setFsk(b.id, 18);

  // ── 1) Ohne Nachweis geht nichts, und der Code ist mitsigniert. ───────────
  assertEq((await post('/identity/redeem-al-id-voucher', { device_id: a.id, code: 'ABCD-EFGH-JKMN' })).status, 400,
    '1 Einlösen ohne Signatur abgelehnt');
  const fremd = await makeIdentity();
  const gefaelscht = await signAlIdVoucher(fremd, 'ABCD-EFGH-JKMN');
  gefaelscht.device_id = a.id; // fremd signiert, auf A umgebogen
  assertEq((await post('/identity/redeem-al-id-voucher', gefaelscht)).status, 403, '1 fremde Signatur abgelehnt');
  assertEq((await post('/identity/redeem-al-id-voucher',
    await signAlIdVoucher(a, 'ABCD-EFGH-JKMN', { signedTimestamp: new Date(Date.now() - 1000).toISOString() }))).status, 403,
    '1 umgebogener Zeitstempel abgelehnt');
  // Der entscheidende Fall: signiert wurde Code A, gesendet Code B. Ohne
  // mitsignierten Code ließe sich ein abgefangener Aufruf auf einen fremden
  // Gutschein umbiegen.
  assertEq((await post('/identity/redeem-al-id-voucher',
    await signAlIdVoucher(a, 'PQRS-TVWX-YZ01', { signedCode: 'ABCD-EFGH-JKMN' }))).status, 403,
    '1 umgebogener Code abgelehnt (der Code ist mitsigniert)');
  assertEq(await whoamiAlId(a), startAlId, '1 AL-ID nach den abgelehnten Versuchen unverändert');

  // ── 2) Das Anlege-Skript. ────────────────────────────────────────────────
  const angelegt = voucherTool('create', 'AL-Arego');
  assertEq(angelegt.code, 0, '2 Gutschein für AL-Arego angelegt');
  const CODE_AREGO = codeAus(angelegt.out);
  assertEq(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(CODE_AREGO), true, `2 Code in Druckform (${CODE_AREGO})`);
  assertEq(angelegt.out.includes('AL-Arego'), true, '2 Ausgabe nennt die Anzeige-Schreibweise');
  // Kein Wort über Geld — weder Preis noch „geschenkt" noch „kostenlos".
  // Der Preis fehlt, weil über AL-ID-Preise nichts entschieden ist; die
  // Gratis-Wörter, weil P15 eine Gratis-Behauptung verbietet.
  assertEq(/preis|kostet|euro|€|geschenkt|kostenlos|gratis/i.test(angelegt.out), false,
    '2 kein Wort über Geld in der Ausgabe');
  // Liste 1 gilt auch für uns.
  assertEq(voucherTool('create', 'ARSCHLOCH').code, 1, '2 Schimpfwort-AL-ID abgelehnt');
  assertEq(voucherTool('create', 'AL-Arego').code, 1, '2 zweiter offener Gutschein auf dieselbe ID abgelehnt');
  assertEq(voucherTool('create', startAlId).code, 1, '2 schon vergebene AL-ID abgelehnt');
  assertEq(voucherTool('create', 'MEIN ID').code, 1, '2 unmögliche AL-ID abgelehnt');

  // ── 2b) Der Bindestrich IM Kern (1342dx). ────────────────────────────────
  // `AL-ST26-7` ist die Kampagnen-Nummer: an ihr sieht man für immer, woher sie
  // kommt. Bis 1342dx wies `normalizeVoucherAlId` jeden Bindestrich ab.
  const mitStrich = voucherTool('create', 'AL-ST26-7');
  assertEq(mitStrich.code, 0, '2b Bindestrich im Kern geht (AL-ST26-7)');
  const CODE_ST26 = codeAus(mitStrich.out);
  assertEq(mitStrich.out.includes('AL-ST26-7'), true, '2b und die Schreibweise steht so in der Ausgabe');
  // Die EINE harte Grenze: kein zweiter Haus-Raum. Personen und Häuser trennt
  // allein das `H-`, und `alIdCore` schneidet genau danach — käme eine Person an
  // `AL-H-…`, wäre sie von einem Haus nicht mehr zu unterscheiden. Klein
  // geschrieben genauso, denn `alIdCore` schaut ohnehin in Großbuchstaben.
  assertEq(voucherTool('create', 'AL-H-ST26').code, 1, '2b AL-H-… abgelehnt (das wäre ein Haus)');
  assertEq(voucherTool('create', 'al-h-st26').code, 1, '2b auch klein geschrieben');
  assertEq(voucherTool('create', 'H-ST26').code, 1, '2b und auch ohne das AL- davor');
  assertEq(voucherTool('create', 'AL-H-ST26').out.includes('AL-H-'), true,
    '2b mit eigenem Satz statt „keine mögliche AL-ID"');
  // Form: nie am Rand, nie zwei hintereinander — sonst gäbe es Schreibweisen,
  // die am Telefon niemand auseinanderhält.
  for (const [eingabe, was] of [
    ['AL--7', 'zwei hintereinander'],
    ['AL-7-', 'am Ende'],
    ['AL-ST26--7', 'zwei mittendrin'],
  ]) {
    assertEq(voucherTool('create', eingabe).code, 1, `2b Bindestrich ${was} abgelehnt`);
  }
  // Und der Bindestrich ist KEIN Schlupfloch für Liste 1: gefragt wird gegen die
  // geschriebene Form UND gegen dieselbe ohne Bindestriche (alIdCoreForms).
  // Ohne das wäre `AL-FU-CK` der Weg an der einen Liste vorbei, die nie
  // umgangen werden darf — an beiden Toren, denn beide fragen dieselbe Funktion.
  for (const eingabe of ['AL-FU-CK', 'AL-F-U-C-K', 'AL-ST26-FUCK']) {
    assertEq(voucherTool('create', eingabe).code, 1, `2b ${eingabe} abgelehnt (Naht zählt mit)`);
  }
  // Ein Wunsch bleibt beim Bindestrich außen vor: die Nummer soll von UNS kommen.
  // Sonst gäbe sich jeder selbst eine, die nach Kampagne aussieht — dieselbe
  // Trennlinie wie bei der Fünf-Zeichen-Grenze und der reservierten Liste.
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, 'ST26-9'))).json?.error, 'invalid',
    '2b als Wunsch geht der Bindestrich weiterhin nicht');

  // Und der ganze Weg: ein eigenes Konto löst AL-ST26-7 wirklich ein. Ohne das
  // wäre nur belegt, dass sich der Zettel ANLEGEN lässt — angekommen ist die
  // Nummer damit bei niemandem.
  const EUDI_ST26 = 'eudi-hash-1342dx-kampagne';
  const c = await makeIdentity();
  await post('/identity/link', await signIdentityLink(c, EUDI_ST26, { device_name: 'Handy C' }));
  setFsk(c.id, 18);
  const st26Eingeloest = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(c, CODE_ST26));
  assertEq(st26Eingeloest.status, 200, '2b AL-ST26-7 eingelöst');
  assertEq(st26Eingeloest.json?.al_id, 'AL-ST26-7', '2b und der Bindestrich steht in der vergebenen AL-ID');
  assertEq(await whoamiAlId(c), 'AL-ST26-7', '2b /whoami liefert sie zurück');
  // Sie ist danach belegt wie jede andere — auch in der anderen Schreibweise
  // (0 wie O, 1 wie I/L), denn gefaltet wird über den Bindestrich hinweg.
  assertEq(voucherTool('create', 'AL-ST26-7').code, 1, '2b danach ist sie vergeben');
  assertEq(voucherTool('create', 'AL-5T26-7').code, 0,
    '2b eine andere Nummer bleibt frei (die Faltung verschmilzt nicht alles)');

  // ── 2c) Die europäischen Zeichen (1342em). ───────────────────────────────
  // `AL-ST26-München` — dieselbe Sache wie der Bindestrich, nur mit Zeichen: nur
  // per Gutschein, weil er von uns kommt. Bis 1342em wies `normalizeVoucherAlId`
  // jedes Zeichen als `invalid` ab.
  const mitZeichen = voucherTool('create', 'AL-ST26-München');
  assertEq(mitZeichen.code, 0, '2c Zeichen im Kern gehen (AL-ST26-München)');
  const CODE_MUC = codeAus(mitZeichen.out);
  assertEq(mitZeichen.out.includes('AL-ST26-München'), true, '2c und die Schreibweise steht so in der Ausgabe');
  // Nicht-lateinische Schriften bleiben draußen — das kyrillische `А` ist vom
  // lateinischen nicht zu unterscheiden, `AL-АREGO` sähe aus wie wir.
  assertEq(voucherTool('create', 'AL-\u0410REGO').code, 1, '2c kyrillisches А abgelehnt');
  assertEq(voucherTool('create', 'AL-\u0391REGO').code, 1, '2c griechisches Α abgelehnt');
  // Kein getarntes Haus: `Ħ` faltet zu `H`, also fragt die Wache auf der
  // gefalteten Form. Sonst wäre `AL-Ħ-PULA` nach der Faltung dieselbe Nummer wie
  // das Haus `AL-H-PULA` — und geschrieben sähe sie harmlos aus.
  assertEq(voucherTool('create', 'AL-Ħ-PULA').code, 1, '2c AL-Ħ-… abgelehnt (das wäre ein Haus)');
  assertEq(voucherTool('create', 'AL-Ħ-PULA').out.includes('AL-H-'), true, '2c mit dem Haus-Satz');
  // Und die Zeichen sind kein Schlupfloch für Liste 1. Zwei Wege hinein, beide
  // müssen zu: gefaltet (`Ú` ist `U`) und ausgeschrieben (`ß` ist `SS` — gefaltet
  // wäre es nur EIN `S` und liefe an `*SCHEISS*` vorbei).
  for (const eingabe of ['AL-FÚCK', 'AL-SCHEIß', 'AL-FÆN']) {
    assertEq(voucherTool('create', eingabe).code, 1, `2c ${eingabe} abgelehnt (Zeichen zählt mit)`);
  }
  // Ein Wunsch bleibt außen vor — eine selbst gewählte Nummer muss jeder tippen
  // können, auf jeder Tastatur.
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, 'MÜNCHEN'))).json?.error, 'invalid',
    '2c als Wunsch geht das Zeichen weiterhin nicht');

  // Der ganze Weg, und hier hängt das Wichtigste dran: ein Konto löst
  // `AL-ST26-München` wirklich ein, und danach ist `AL-ST26-MUNCHEN` VERGEBEN.
  // Die Frage „schon vergeben?" läuft in SQL gegen die gespeicherte Zeile mit dem
  // `ü` darin; die Sperr-Prüfung läuft in JS. Faltet SQL das `ü` anders als JS,
  // geht dieses Anlegen durch — und dieselbe AL-ID wäre zweimal vergeben. Das ist
  // der Fall, gegen den die ganze Doppel-Tabelle in `al-id-policy.js` steht, und
  // nur hier läuft er über eine echte Datenbank.
  const EUDI_MUC = 'eudi-hash-1342em-zeichen';
  const d = await makeIdentity();
  await post('/identity/link', await signIdentityLink(d, EUDI_MUC, { device_name: 'Handy D' }));
  setFsk(d.id, 18);
  const mucEingeloest = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(d, CODE_MUC));
  assertEq(mucEingeloest.status, 200, '2c AL-ST26-München eingelöst');
  assertEq(mucEingeloest.json?.al_id, 'AL-ST26-München', '2c und das Zeichen steht in der vergebenen AL-ID');
  assertEq(await whoamiAlId(d), 'AL-ST26-München', '2c /whoami liefert sie zurück');
  assertEq(voucherTool('create', 'AL-ST26-MUNCHEN').code, 1,
    '2c danach ist auch AL-ST26-MUNCHEN vergeben (SQL faltet wie JS)');
  // Gegenprobe, damit das nicht heißt „alles ist vergeben": die AUSGESCHRIEBENE
  // Schreibweise ist eine eigene Nummer. Sie trifft in den Listen dasselbe Wort,
  // aber sie ist nicht dieselbe ID — sonst nähme jede Kampagnen-Nummer einer
  // gewöhnlichen ihren Platz weg.
  assertEq(voucherTool('create', 'AL-ST26-MUENCHEN').code, 0,
    '2c AL-ST26-MUENCHEN bleibt eine eigene, freie Nummer');

  // ── 2d) Der OFFENE Gutschein (1342es). ───────────────────────────────────
  //
  // Ein Zettel OHNE Nummer: er trägt ein Muster (Präfix + Länge), und der
  // Einlösende sucht sich seine Nummer selbst aus. Nur so lassen sich die Codes
  // anlegen, BEVOR jemand seinen Wunsch genannt hat — genau das braucht
  // Startnext, wenn die Codes zum Herunterladen bereitstehen.
  //
  // Der gefährliche Teil ist nicht das Anlegen, sondern das Einlösen: hier wählt
  // zum ersten Mal ein FREMDER die Nummer, und alles, was ein Gutschein sonst
  // sticht, muss dabei stehen bleiben.
  const offen4 = voucherTool('create-offen', '3', 'ST26', '4');
  assertEq(offen4.code, 0, '2d drei offene Gutscheine angelegt');
  // Die normale Ausgabe ist die Datei zum Hochladen: NUR Codes, einer je Zeile.
  // Stünde eine Kopfzeile dazwischen, müsste jemand sie von Hand herausnehmen.
  const offenCodes = offen4.nurAusgabe.split('\n').filter((z) => z.trim() !== '');
  assertEq(offenCodes.length, 3, '2d und die Ausgabe trägt genau drei Zeilen');
  assertEq(offenCodes.every((z) => /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(z.trim())), true,
    '2d jede Zeile ist nichts als ein Code');
  assertEq(voucherTool('list').out.includes('AL-ST26-????'), true, '2d list zeigt das Muster');

  // Ein Präfix, mit dem sich kein Wunsch einlösen ließe, wäre nur ein Stapel
  // wertloser Zettel — darum wird es beim Anlegen an dem gemessen, was am Ende
  // dabei herauskommt.
  assertEq(voucherTool('create-offen', '3', 'H', '4').code, 1, '2d Präfix H abgelehnt (wäre ein Haus)');
  assertEq(voucherTool('create-offen', '3', 'ST 26', '4').code, 1, '2d Präfix mit Leerzeichen abgelehnt');
  assertEq(voucherTool('create-offen', '3', 'ST26', '9').code, 1, '2d Stufe 9 gibt es nicht');
  assertEq(voucherTool('create-offen', '0', 'ST26', '4').code, 1, '2d null Stück gibt es nicht');

  // ── Einlösen: erst fragt der Server nach der Wahl ────────────────────────
  const EUDI_OFFEN = 'eudi-hash-1342es-offen';
  const e = await makeIdentity();
  await post('/identity/link', await signIdentityLink(e, EUDI_OFFEN, { device_name: 'Handy E' }));
  setFsk(e.id, 18);
  const CODE_2D = offenCodes[0].trim();

  // Ohne Wahl kann der Server nichts vergeben — und die App weiß noch gar nicht,
  // dass dieser Zettel einer ohne Nummer ist. Also kommt das Muster zurück:
  // ohne es könnte sie nicht zeigen, was einzutippen ist.
  const ohneWahl = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(e, CODE_2D));
  assertEq(ohneWahl.status, 400, '2d ohne Wahl → 400');
  assertEq(ohneWahl.json?.error, 'wish_required', '2d und der eigene Grund „wish_required"');
  assertEq(ohneWahl.json?.praefix, 'ST26', '2d das Präfix kommt mit zurück');
  assertEq(ohneWahl.json?.kern_min, 4, '2d und die Länge');
  assertEq(ohneWahl.json?.kern_max, 4, '2d nach oben wie nach unten');

  // Die Länge IST die verkaufte Stufe. Wer vier Zeichen gekauft hat, darf sich
  // kein einzelnes nehmen — sonst wäre die ganze Staffel hinfällig.
  const zuKurz = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(e, CODE_2D, { wish: '7' }));
  assertEq(zuKurz.json?.error, 'wrong_length', '2d ein Zeichen bei Stufe 4 → wrong_length');
  const zuLang = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(e, CODE_2D, { wish: 'Nordwind' }));
  assertEq(zuLang.json?.error, 'wrong_length', '2d acht Zeichen genauso');

  // Beide Sperrlisten gelten hier ungebrochen — anders als beim festen
  // Gutschein, denn dort wählen WIR, hier ein Fremder.
  for (const [wahl, was] of [['FUCK', 'Schimpfwort'], ['TEAM', 'wir selbst'], ['HELP', 'Notfall-Hilfe']]) {
    const r = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(e, CODE_2D, { wish: wahl }));
    assertEq(r.json?.error, 'blocked', `2d ${wahl} abgelehnt (${was})`);
  }
  // Unmögliche Form: der Bindestrich am Rand, das kyrillische A.
  assertEq((await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(e, CODE_2D, { wish: '-abc' }))).json?.error,
    'invalid', '2d Bindestrich am Anfang → invalid');
  assertEq((await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(e, CODE_2D, { wish: '\u0410BCD' }))).json?.error,
    'invalid', '2d kyrillisches А → invalid');

  // Die Wahl ist MITSIGNIERT. Ohne das ließe sich ein abgefangener Aufruf auf
  // eine andere Nummer umbiegen, und der Käufer bekäme etwas, das er nie
  // eingetippt hat — derselbe Grund, aus dem schon der Code mitsigniert ist.
  const umgebogen = await post('/identity/redeem-al-id-voucher',
    await signAlIdVoucher(e, CODE_2D, { wish: 'Lisa', signedWish: 'Bass' }));
  assertEq(umgebogen.status, 403, '2d umgebogene Wahl → 403');
  assertEq(umgebogen.json?.error, 'invalid_signature', '2d und zwar an der Unterschrift');

  // Und der ganze Weg.
  const gewaehlt = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(e, CODE_2D, { wish: 'Lisa' }));
  assertEq(gewaehlt.status, 200, '2d AL-ST26-Lisa eingelöst');
  assertEq(gewaehlt.json?.al_id, 'AL-ST26-Lisa', '2d und die Schreibweise ist die getippte');
  assertEq(await whoamiAlId(e), 'AL-ST26-Lisa', '2d /whoami liefert sie zurück');
  // Einmalig wie jeder andere Zettel.
  assertEq((await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(e, CODE_2D, { wish: 'Bass' }))).json?.error,
    'voucher_used', '2d derselbe Code ein zweites Mal → voucher_used');

  // ── Der Vorrat bleibt erreichbar, die Schutz-Muster nicht ────────────────
  //
  // Das ist der Kern der Sache und KEIN Sonderfall im Code: Ein Vorrat-Wort
  // steht exakt da und trifft nur eine AL-ID, die genau dieses Wort IST — mit
  // Präfix davor ist sie das nicht mehr. Ein Schutz-Muster steht breit und
  // trifft überall, auch hinter einem Präfix.
  const offen5 = voucherTool('create-offen', '4', 'ST26', '5+');
  assertEq(offen5.code, 0, '2d vier offene Gutscheine „ab fünf Zeichen"');
  const codes5 = offen5.nurAusgabe.split('\n').filter((z) => z.trim() !== '').map((z) => z.trim());
  const einloesen = async (identity, code, wish) =>
    post('/identity/redeem-al-id-voucher', await signAlIdVoucher(identity, code, { wish }));

  const EUDI_MUC2 = 'eudi-hash-1342es-vorrat';
  const f = await makeIdentity();
  await post('/identity/link', await signIdentityLink(f, EUDI_MUC2, { device_name: 'Handy F' }));
  setFsk(f.id, 18);
  // `ZUERICH` steht im Vorrat und ist als blanke AL-ID reserviert — mit Präfix
  // davor ist sie nicht mehr die Stadt, und genau darum geht sie hier durch.
  // (Nicht `MUENCHEN`: auf die hat Abschnitt 2c schon einen festen Zettel
  //  ausgestellt, und ein Versprechen zählt hier mit.)
  const vorrat = await einloesen(f, codes5[0], 'ZUERICH');
  assertEq(vorrat.json?.al_id, 'AL-ST26-ZUERICH', '2d AL-ST26-ZUERICH geht — der Vorrat steht exakt da');
  // Die Gegenprobe dazu: blank ist dieselbe Stadt weiterhin nicht zu wünschen.
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, 'ZUERICH'))).json?.error, 'blocked',
    '2d dieselbe Stadt blank bleibt reserviert');

  const EUDI_R3 = 'eudi-hash-1342es-notruf';
  const g = await makeIdentity();
  await post('/identity/link', await signIdentityLink(g, EUDI_R3, { device_name: 'Handy G' }));
  setFsk(g.id, 18);
  // R3 ist von außen bindend und für uns nicht abwägbar (G1) — ein Käufer darf
  // sich nie hinter einen Notfall-Namen stellen, auch nicht hinter einem Präfix.
  assertEq((await einloesen(g, codes5[1], 'NOTRUF')).json?.error, 'blocked', '2d NOTRUF abgelehnt (R3)');
  assertEq((await einloesen(g, codes5[1], 'POLIZEI')).json?.error, 'blocked', '2d POLIZEI genauso');
  assertEq((await einloesen(g, codes5[1], 'AREGOLAND')).json?.error, 'blocked', '2d und wir selbst auch');

  // ── Ein Versprechen ist hier sehr wohl Besitz ────────────────────────────
  //
  // Beim FESTEN Gutschein zählen offene Versprechen nicht mit: der Einlöser ist
  // ja der, dem versprochen wurde. Bei der freien Wahl ist er das gerade nicht —
  // ohne diese Unterscheidung könnte er sich genau die Nummer nehmen, die auf
  // einem festen Zettel längst jemand anderem versprochen ist, und der zweite
  // stünde mit Papier da.
  assertEq(voucherTool('create', 'AL-ST26-Reserviert').code, 0, '2d (Testdaten: eine Nummer ist versprochen)');
  assertEq((await einloesen(g, codes5[1], 'Reserviert')).json?.error, 'taken',
    '2d eine versprochene Nummer lässt sich nicht wegwählen');
  // Gegenprobe: eine nicht versprochene geht.
  assertEq((await einloesen(g, codes5[1], 'Nordwind')).json?.al_id, 'AL-ST26-Nordwind',
    '2d eine freie Nummer geht');
  // Und was gerade vergeben wurde, ist danach weg.
  const EUDI_ZWEIT = 'eudi-hash-1342es-zweiter';
  const h = await makeIdentity();
  await post('/identity/link', await signIdentityLink(h, EUDI_ZWEIT, { device_name: 'Handy H' }));
  setFsk(h.id, 18);
  assertEq((await einloesen(h, codes5[2], 'Nordwind')).json?.error, 'taken',
    '2d dieselbe Nummer ein zweites Mal → taken');
  // Auch in der anderen Schreibweise — gefaltet wird hier wie überall.
  assertEq((await einloesen(h, codes5[2], 'N0rdwind')).json?.error, 'taken',
    '2d und in der gefalteten Schreibweise auch (0 wie O)');

  assertEq(voucherTool('list').out.includes(CODE_AREGO), true, '2 list zeigt den offenen Gutschein');
  // Und die Datenbank hält es auch dann, wenn jemand am Skript vorbei schreibt:
  // zwei offene Gutscheine auf dieselbe AL-ID wären beide wertlos, weil einlösbar
  // nur einer ist. Auch die andere Schreibweise fällt darunter (0 wie O).
  let doppeltGing = true;
  try {
    withDb((s) => s.prepare(
      `INSERT INTO al_id_vouchers (code, al_id, created_at, redeemed_at) VALUES (?, ?, ?, NULL)`
    ).run('DUPPELTDUPPEL', 'AL-AREG0', new Date().toISOString()));
  } catch { doppeltGing = false; }
  assertEq(doppeltGing, false, '2 ein zweiter offener Gutschein auf dieselbe ID prallt an der Datenbank ab');
  // remove: anlegen, wieder löschen, danach ist der Code nichts mehr wert.
  const wegwerf = voucherTool('create', 'AL-Wegwerf');
  const CODE_WEGWERF = codeAus(wegwerf.out);
  assertEq(voucherTool('remove', CODE_WEGWERF).code, 0, '2 remove löscht einen offenen Gutschein');
  assertEq(voucherTool('remove', CODE_WEGWERF).code, 1, '2 und danach gibt es ihn nicht mehr');

  // ── 3) Unbekannter Code — Unfug sieht genauso aus. ───────────────────────
  for (const [eingabe, was] of [
    ['ABCD-EFGH-JKMN', 'nicht vergebener Code'],
    ['x', 'ein Zeichen'],
    ['!!!', 'nur Zeichensalat'],
    ['A'.repeat(200), 'absurd lang'],
  ]) {
    const r = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(a, eingabe));
    assertEq(r.status, 404, `3 „${was}" abgelehnt`);
    assertEq(r.json?.error, 'unknown_voucher', `3 „${was}" mit demselben Grund`);
  }

  // ── 4/5) Erfolg — reservierte Liste und Vorrat gestochen. ────────────────
  // `AREGO` steht auf der reservierten Liste (1001a): frei aussuchen kann es
  // niemand. Genau dafür ist die Liste da — nicht wählbar, aber von uns vergebbar.
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, 'Arego'))).json?.error, 'blocked',
    '5 aussuchen lässt sich AREGO nicht (reservierte Liste)');
  // Getippt wird, wie es dem Menschen einfällt: klein, ohne Striche, mit Leerzeichen.
  const wieGetippt = CODE_AREGO.toLowerCase().replace(/-/g, ' ');
  const eingeloest = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(a, wieGetippt));
  assertEq(eingeloest.status, 200, '4 Gutschein eingelöst (Code klein und ohne Striche getippt)');
  assertEq(eingeloest.json?.al_id, 'AL-Arego', '4 die Anzeige-Schreibweise bleibt stehen');
  assertEq(await whoamiAlId(a), 'AL-Arego', '4 /whoami des einlösenden Geräts liefert sie');
  assertEq(await whoamiAlId(b), 'AL-Arego', '4 Geschwister-Gerät B trägt dieselbe');
  withDb((s) => {
    assertEq(s.prepare(`SELECT al_id FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI)?.al_id, 'AL-Arego',
      '4 Anker auf die Gutschein-AL-ID geschwenkt');
    assertEq(s.prepare(`SELECT COUNT(*) AS n FROM al_id_account_anchor WHERE eudi_hash = ?`).get(EUDI)?.n, 1,
      '4 weiterhin genau EINE Anker-Zeile (keine Historie)');
    assertEq(s.prepare(
      `SELECT COUNT(*) AS n FROM al_id_registry reg
         JOIN eudi_identity_link eil ON eil.device_id = reg.device_id
        WHERE eil.eudi_hash = ? AND reg.al_id = ?`).get(EUDI, startAlId)?.n, 0,
      '4 die alte AL-ID hängt an keinem Konto-Gerät mehr');
    assertEq(s.prepare(`SELECT redeemed_at IS NOT NULL AS weg FROM al_id_vouchers WHERE al_id = 'AL-Arego'`).get()?.weg, 1,
      '4 der Gutschein ist verbraucht');
  });

  // ── 6) Einmalig. ─────────────────────────────────────────────────────────
  const zweitesMal = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(b, CODE_AREGO));
  assertEq(zweitesMal.status, 409, '6 derselbe Code ein zweites Mal abgelehnt');
  assertEq(zweitesMal.json?.error, 'voucher_used', '6 mit klarem Grund');
  assertEq(await whoamiAlId(b), 'AL-Arego', '6 und ändert nichts');

  // ── 7) Die 24-h-Sperrfrist ist gestochen. ────────────────────────────────
  // Die Frist läuft gerade (der Einlöse-Vorgang eben hat sie gesetzt) — ein
  // Wechsel wäre jetzt gesperrt, ein Gutschein nicht.
  assertEq((await post('/identity/change-al-id', await signAlIdChange(a))).status, 429,
    '7 ein Wechsel wäre jetzt gesperrt');
  const CODE_KURZ = codeAus(voucherTool('create', 'AL-X7').out);
  const trotzFrist = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(a, CODE_KURZ));
  assertEq(trotzFrist.status, 200, '7 der Gutschein geht trotzdem — er sticht die Sperrfrist');
  assertEq(trotzFrist.json?.al_id, 'AL-X7', '5 und bringt eine AL-ID aus dem Vorrat unter fünf Zeichen');
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(a, 'ZWEITER'))).status, 429,
    '7 danach läuft die Frist wieder — eingelöst IST gewechselt');

  // ── 8) FSK gestochen, und der Verwalter erfährt davon. ───────────────────
  const verwalter = await makeIdentity();
  const kind = await makeIdentity();
  const devV = await new Device(verwalter).connect(18);
  const devK = await new Device(kind).connect(6);
  assertEq((await post('/child-link', await signChildLink(kind, verwalter))).status, 200,
    '8 Kind-Konto mit Verwalter verknüpft');
  setFsk(kind.id, 6);
  const CODE_KIND = codeAus(voucherTool('create', 'AL-Sonne').out);
  // Gegenprobe: aussuchen darf ein Kind sich nichts.
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(kind, 'SONNENSCHEIN'))).json?.error, 'not_adult',
    '8 aussuchen darf sich ein Kind nichts');
  const kindLoest = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(kind, CODE_KIND));
  assertEq(kindLoest.status, 200, '8 einlösen darf es — der Gutschein sticht die FSK-18-Grenze');
  assertEq(kindLoest.json?.al_id, 'AL-Sonne', '8 mit der ID vom Gutschein');
  const meldung = await devV.waitFor((e) => e.type === 'child_profile_self_edit' && e.child_id === kind.id);
  assertEq(meldung !== null, true, '8 der Verwalter bekommt die Meldung');
  assertEq(meldung?.profile?.alId, 'AL-Sonne', '8 und darin die neue AL-ID des Kindes');
  devV.disconnect();
  devK.disconnect();

  // ── 9) Die Schimpfwort-Liste sticht der Gutschein NIE. ───────────────────
  // Ein Gutschein, der vor dem Wachsen der Wortliste angelegt wurde — deshalb hier
  // direkt in die Tabelle geschrieben, am Skript vorbei. Er darf nicht durch.
  withDb((s) => s.prepare(
    `INSERT INTO al_id_vouchers (code, al_id, created_at, redeemed_at) VALUES (?, ?, ?, NULL)`
  ).run('ZZZZYYYYXXXX', 'AL-Arschloch', new Date().toISOString()));
  const boese = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(b, 'ZZZZYYYYXXXX'));
  assertEq(boese.status, 400, '9 Gutschein auf ein Schimpfwort abgelehnt');
  assertEq(boese.json?.error, 'blocked', '9 mit klarem Grund');
  withDb((s) => assertEq(s.prepare(`SELECT redeemed_at FROM al_id_vouchers WHERE code = 'ZZZZYYYYXXXX'`).get()?.redeemed_at, null,
    '9 und bleibt dabei unverbraucht (kein stiller Verlust)'));

  // ── 9b) Die eine Ausnahme: ein FREIBRIEF an genau dieser Nummer (1099c). ──
  // Aras' Auflage (1099b): einen offiziell eingetragenen Namen dürfen wir nicht
  // rausnehmen, nur weil er in einem anderen Land ein Schimpfwort bedeutet. Der
  // Gutschein ist der Weg „von Hand", auf dem so ein Name zu seinem Träger kommt.
  const FREIBRIEF_ID = 'AL-Pissarro';
  assertEq(voucherTool('create', FREIBRIEF_ID).code, 1, '9b ohne Freibrief lehnt das Skript ab');
  assertEq(freibriefTool('create', FREIBRIEF_ID, 'eingetragene Firma, Registerauszug lag vor').code, 0,
    '9b Freibrief eingetragen');
  // Er gilt genau DIESER Nummer, nicht dem Muster — sonst wäre er eine Lücke in
  // Liste 1 statt einer Ausnahme für einen Träger.
  assertEq(voucherTool('create', 'AL-Pissarro2').code, 1, '9b der Freibrief gilt nur der einen Nummer');
  // Und frei aussuchen kann sie trotzdem niemand: sonst schnappte sich den Namen,
  // wer zuerst tippt, statt dem, der ihn nachgewiesen hat.
  assertEq((await post('/identity/wish-al-id', await signAlIdWish(b, 'Pissarro'))).json?.error, 'blocked',
    '9b als Wunsch bleibt sie gesperrt');
  const CODE_FREIBRIEF = codeAus(voucherTool('create', FREIBRIEF_ID).out);
  assertEq(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(CODE_FREIBRIEF), true, '9b mit Freibrief legt das Skript den Gutschein an');
  const p = await makeIdentity();
  await post('/identity/link', await signIdentityLink(p, 'eudi-hash-1099c-freibrief', { device_name: 'Handy P' }));
  setFsk(p.id, 18);
  const freibriefEingeloest = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(p, CODE_FREIBRIEF));
  assertEq(freibriefEingeloest.status, 200, '9b der Gutschein lässt sich auch einlösen');
  assertEq(await whoamiAlId(p), FREIBRIEF_ID, '9b und die AL-ID ist genau die eingetragene');

  // ── 10) Inzwischen vergeben. ─────────────────────────────────────────────
  const CODE_BESETZT = codeAus(voucherTool('create', 'AL-Zuspaet').out);
  withDb((s) => s.prepare(
    `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES (?, ?, 'person', 0, ?)`
  ).run('fremder-besitzer', 'AL-ZUSPAET', new Date().toISOString()));
  const zuSpaet = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(b, CODE_BESETZT));
  assertEq(zuSpaet.status, 409, '10 AL-ID inzwischen vergeben → abgelehnt');
  assertEq(zuSpaet.json?.error, 'taken', '10 mit klarem Grund');

  // ── 11) Kein zweiter Vergabe-Weg. ────────────────────────────────────────
  const CODE_OFFEN = codeAus(voucherTool('create', 'AL-Frei').out);
  const fremdling = await makeIdentity();
  setFsk(fremdling.id, 18);
  const ohneAlId = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(fremdling, CODE_OFFEN));
  assertEq(ohneAlId.status, 404, '11 Gerät ohne AL-ID kann nichts einlösen');
  assertEq(ohneAlId.json?.error, 'no_al_id', '11 mit klarem Grund');
  withDb((s) => assertEq(s.prepare(`SELECT al_id FROM al_id_registry WHERE device_id = ?`).get(fremdling.id), undefined,
    '11 und bekommt dabei auch keine angelegt'));
  const nest = await makeIdentity();
  await post('/identity/link', await signIdentityLink(nest, EUDI, { role: 'storage', device_name: 'Nest' }));
  const nestRes = await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(nest, CODE_OFFEN));
  assertEq(nestRes.status, 403, '11 Speicher-Gerät kann nichts einlösen');
  assertEq(nestRes.json?.error, 'storage_device', '11 mit klarem Grund');
  withDb((s) => assertEq(s.prepare(`SELECT redeemed_at FROM al_id_vouchers WHERE al_id = 'AL-Frei'`).get()?.redeemed_at, null,
    '11 der Gutschein bleibt bei alldem unverbraucht'));

  // ── 12) Fehlversuche sind gedeckelt. ─────────────────────────────────────
  // Der eigentliche Schutz gegen Durchprobieren ist die Code-Länge (60 Bit); die
  // Bremse deckelt nur die Rate. Ein frisches Konto darf zehn Mal danebengreifen.
  const rater = await makeIdentity();
  await post('/identity/link', await signIdentityLink(rater, 'eudi-hash-1042a-rater', { device_name: 'Rater' }));
  let letzterStatus = 0;
  for (let i = 0; i < 11; i++) {
    letzterStatus = (await post('/identity/redeem-al-id-voucher',
      await signAlIdVoucher(rater, `RATE${String(i).padStart(2, '0')}VERSUCH`))).status;
  }
  assertEq(letzterStatus, 429, '12 nach zehn Fehlversuchen gebremst');
  // Ein geglücktes Einlösen belastet das Kontingent nicht — sonst zählte ein
  // Mensch, der seinen Gutschein im ersten Anlauf einlöst, dagegen an.
  const brav = await makeIdentity();
  await post('/identity/link', await signIdentityLink(brav, 'eudi-hash-1042a-brav', { device_name: 'Brav' }));
  assertEq((await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(brav, CODE_OFFEN))).status, 200,
    '12 wer gleich richtig liegt, wird nicht gebremst');
  sperrfristAufheben('eudi-hash-1042a-brav', brav.id);
  const CODE_NOCHMAL = codeAus(voucherTool('create', 'AL-Nochmal').out);
  assertEq((await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(brav, CODE_NOCHMAL))).status, 200,
    '12 und darf direkt danach den nächsten einlösen');

  // ── 13) Eine versprochene AL-ID ist belegt. ─────────────────────────────
  // Solange ein Gutschein offen ist, gehört seine AL-ID schon jemandem — dem, der
  // den Zettel in der Hand hält. Käme jemand anderes ihr zuvor, wäre der Gutschein
  // nur noch Papier, und das erführe der Beschenkte erst beim Einlösen.
  const CODE_VERSPROCHEN = codeAus(voucherTool('create', 'AL-Versprochen').out);
  const dazwischen = await makeIdentity();
  await post('/identity/link', await signIdentityLink(dazwischen, 'eudi-hash-1042a-dazwischen', { device_name: 'Dazwischen' }));
  setFsk(dazwischen.id, 18);
  const geklaut = await post('/identity/wish-al-id', await signAlIdWish(dazwischen, 'Versprochen'));
  assertEq(geklaut.status, 409, '13 versprochene AL-ID lässt sich nicht wegwünschen');
  assertEq(geklaut.json?.error, 'taken', '13 mit klarem Grund');
  // Der eigene Gutschein steht dem Beschenkten dabei NICHT im Weg.
  const spaeter = await makeIdentity();
  await post('/identity/link', await signIdentityLink(spaeter, 'eudi-hash-1042a-spaeter', { device_name: 'Spaeter' }));
  assertEq((await post('/identity/redeem-al-id-voucher', await signAlIdVoucher(spaeter, CODE_VERSPROCHEN))).json?.al_id,
    'AL-Versprochen', '13 der Beschenkte bekommt sie trotzdem');
  // Und der Zähler geht um eine versprochene Nummer herum — sonst gäbe er sie an
  // den Nächstbesten aus, während der Zettel schon unterwegs ist.
  const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const crockfordSeq = (s) => [...s].reduce((n, c) => n * 32 + CROCKFORD.indexOf(c), 0);
  const crockford = (n) => { let out = ''; while (n > 0) { out = CROCKFORD[n % 32] + out; n = Math.floor(n / 32); } return out || '0'; };
  voucherTool('create', 'AL-HKPQR');
  withDb((s) => s.prepare(
    `INSERT INTO al_id_counters (kind, next_seq) VALUES ('person', ?)
       ON CONFLICT(kind) DO UPDATE SET next_seq = excluded.next_seq`).run(crockfordSeq('HKPQR')));
  const naechster = await makeIdentity();
  const gezogen = (await post('/identity/link',
    await signIdentityLink(naechster, 'eudi-hash-1042a-zaehler', { device_name: 'Handy Z' }))).json?.al_id;
  assertEq(gezogen, 'AL-' + crockford(crockfordSeq('HKPQR') + 1), '13 der Zähler überspringt die versprochene AL-ID');

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e?.message || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  child.kill('SIGKILL');
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
