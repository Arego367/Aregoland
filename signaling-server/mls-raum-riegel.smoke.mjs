// Deckblatt 1521 Schritt D — der dritte Haus-Raum steht jetzt unter demselben
// Riegel wie die beiden anderen.
//
// DER BEFUND. 1273 hat `space-chat:` und `space-meta:` auf eine NACHGEWIESENE
// Sitzung gestellt. Es gibt einen dritten Haus-Raum: `space-mls:<Haus>`, über
// den die MLS-Gruppen-Commits laufen. Den kannte der Server überhaupt nicht
// (`grep -c "space-mls" server.js` → 0) — er entsteht allein im Client und lief
// als beliebiger Raum durch. Gemessen (Tester, 1521b): dort kam JEDER hinein,
// alle acht geprüften Akteure. Eine nie angemeldete Leitung, ein dauerhaft
// Gebannter, ein Knoten eines fremden Hauses.
//
// Und es fiel mehr ab als Zeitpunkt und Anwesenheit: die Nutzlast ist
// verschlüsselt, aber `senderDeviceId` steht im Klartext im Rahmen. Ein Fremder
// erfuhr nicht „jemand hat die Gruppe geändert", sondern WER.
//
// ── WIE DIESER LAUF MISST: gegen `space-meta:`, nicht gegen eine Wunschliste ─
//
// Die Zusicherung lautet „derselbe Riegel wie an den beiden anderen
// Haus-Räumen". Eine Liste erwarteter Ergebnisse würde das NICHT messen — sie
// würde messen, was der Schreiber dieses Laufs für richtig hielt, und beim
// nächsten Umbau an `space-meta:` still auseinanderlaufen. Gemessen wird darum
// der VERGLEICH: jeder Akteur versucht beide Räume, und für jeden muss dasselbe
// herauskommen. Ändert jemand den Riegel an `space-meta:`, wandert `space-mls:`
// mit oder dieser Lauf wird rot.
//
// Die Liste steht trotzdem daneben (Fall „die Tabelle selbst"), denn ein reiner
// Vergleich wäre auch dann grün, wenn BEIDE Räume offen stehen — das war ja der
// Zustand vor 1273.
//
// ── DIE GEGENRICHTUNG, die hier wichtiger ist als der Befund ────────────────
//
// An diesem Raum hängt die Schlüssel-Verteilung eines MLS-Hauses. Bricht der
// Beitritt, bricht sie. Gemessen wird sie darum als eigener Fall: ein MITGLIED
// muss hineinkommen, an beiden Räumen. Ohne ihn wäre der Lauf auch dann grün,
// wenn der Riegel zu eng gebaut wäre und die Gruppe stillgelegt hätte.
//
// ── WAS HIER BIS 1535 STAND, UND WARUM ES NICHT MEHR STIMMT ────────────────
//
// Diese Stelle sicherte zu, der FRISCH AUFGENOMMENE — ein Mitglied, das in
// keiner publizierten Liste steht — komme hinein, „die Schlüssel-Verteilung
// bricht NICHT". Das war richtig, solange der Riegel nach einer nachgewiesenen
// SITZUNG fragte. Seit 1535 fragt er nach der ZUGEHÖRIGKEIT, und dann kommt er
// eben nicht hinein; die Zusicherung ist damit nicht verletzt, sondern
// gegenstandslos. Der Absatz darunter sagte selbst schon, dass die zweite Frage
// auf 1535 steht — sie ist jetzt beantwortet.
//
// Der Preis dieser Antwort ist echt und wird dort GEMESSEN, nicht hier
// behauptet: `haus-leitung-mitgliedschaft.smoke.mjs` misst das Fenster zwischen
// dem Aufnehmen eines Mitglieds und dem Publizieren der neuen Liste — dass es
// besteht, und dass es sich schließt.
//
// NICHT GEPRÜFT WIRD HIER weiterhin, dass ein angemeldeter Fremder draußen
// bleibt. Nicht weil er hereinkäme (er tut es seit 1535 nicht mehr), sondern
// weil das der Gegenstand von 1535 ist und dort mit eigenen Mutanten festgenagelt
// steht. Zwei Läufe, die dieselbe Frage getrennt beantworten, geben zwei
// verschiedene Antworten, sobald sich einer von beiden ändert.
//
// ── DIE STELLE, DIE MAN BEIM BAUEN ÜBERSIEHT ───────────────────────────────
//
// Es reicht NICHT, `space-mls:` ins Beitritts-Gate aufzunehmen. Der Knoten-Zweig
// dort ruft `nodeSocketMayReceiveWsRoom`, und die Funktion liefert für einen
// Raum, den `parseNodeWsRoom` nicht kennt, `true` („kein Haus-Raum — diese Regel
// gilt hier nicht"). Wer nur das Gate erweitert, baut einen Riegel, der für
// Menschen steht und für Knoten nicht. Der Fall „Knoten eines fremden Hauses"
// unten fängt genau das.
//
// WO DIESER LAUF LÄUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`.
//
// Lauf:  node signaling-server/mls-raum-riegel.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { banInDb } from './test-space-ban.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';
import { confirmNodeClaim } from './test-node-confirm.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('mls-raum-riegel.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const JSON_H = { 'Content-Type': 'application/json' };

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

// Vor dem Server-Import: die Hand-Freischaltung der FSK-Stufe wird beim Start
// EINMAL gelesen, und ohne Stufe weist der Anker-Weg das Haus-Anlegen ab.
const gruenderA = await makeIdentity();
const gruenderB = await makeIdentity();
const mitglied  = await makeIdentity();   // steht in der Anwesenheits-Liste von HAUS_A
const fremd     = await makeIdentity();   // angemeldet, gehört zu HAUS_A nicht dazu
const gebannt   = await makeIdentity();   // dauerhaft aus HAUS_A ausgesperrt

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify({
  [gruenderA.id]: 18, [gruenderB.id]: 18,
  [mitglied.id]: 18, [fremd.id]: 18, [gebannt.id]: 18,
});

await import('./server.js');
const { openDb } = await import('./db.js');

{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) { console.error('Server horcht nicht — Smoke abgebrochen.'); process.exit(1); }
}

const db = openDb(TEST_DB);
const HAUS_A = gebundeneHausKennung(gruenderA.id, '1521d-haus-a');
const HAUS_B = gebundeneHausKennung(gruenderB.id, '1521d-haus-b');
const KANAL  = 'ch-1521d';
const CALL_ACL_CHANNEL = '__call__';
const offen = [];

const sign = async (priv, text) => Buffer.from(await subtle.sign(
  { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text),
)).toString('base64');

async function aclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Anker + Anwesenheits-Liste über ihre echten, signierten Endpunkte.
async function hausAnlegen(spaceId, gruender, leser) {
  const ts = Date.now();
  const r1 = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      gruender_id: gruender.id, timestamp: ts,
      signature: await sign(gruender.priv, `space-sub-init|${spaceId}|${gruender.id}|${ts}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (r1.status !== 200) { console.error(`Anker (${spaceId}): ${r1.status}`); process.exit(1); }
  const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: leser.map(x => x.id) }];
  const version = Date.now();
  const ts2 = Date.now();
  const r2 = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: gruender.id, version, timestamp: ts2, acls,
      signature: await sign(gruender.priv,
        `space-channel-acl|${spaceId}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts2}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (r2.status !== 200) { console.error(`Anwesenheits-Liste (${spaceId}): ${r2.status}`); process.exit(1); }
}

// ── Knoten koppeln (echte, signierte Wege) ─────────────────────────────────
async function daemonIdentity() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await subtle.exportKey('jwk', kp.publicKey);
  return { priv: kp.privateKey, jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } };
}

async function knotenKoppeln({ spaceId, gruender, scoped_rooms = [], label }) {
  const ident = await daemonIdentity();
  // Der Server verlangt 32–64 Zeichen aus [A-Za-z0-9_-] (`token_format`).
  const token = ('tok' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, 'x').slice(0, 40);
  const aTs = Date.now();
  let r = await fetch(`${BASE}/space-node/announce`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      token, public_key: ident.jwk, label,
      signature: await sign(ident.priv, `announce|${token}|${aTs}`), timestamp: aTs,
    }),
  });
  if (r.status !== 200) { console.error(`announce ${label}: ${r.status}`); process.exit(1); }
  const cTs = Date.now();
  r = await fetch(`${BASE}/space-node/claim`, {
    method: 'POST', headers: { ...JSON_H, 'x-aregoland-id': gruender.id },
    body: JSON.stringify({
      token, space_id: spaceId, scoped_rooms, label, claimed_by: gruender.id,
      signature: await sign(gruender.priv, `claim|${token}|${spaceId}|${gruender.id}|${cTs}`),
      timestamp: cTs,
    }),
  });
  if (r.status !== 200) { console.error(`claim ${label}: ${r.status}`); process.exit(1); }
  const { node } = await (await confirmNodeClaim(BASE, { token, spaceId, nodePrivateKey: ident.priv })).json();
  return { ident, node };
}

// ── Ein Beitritts-Versuch, immer auf frischer Leitung ──────────────────────
//
// Der `auth`-Rahmen geht VOR dem `join` raus, und `join` erst nach der Antwort:
// der Server prüft den Nachweis asynchron, ein sofort hinterhergeschicktes
// `join` könnte die Sitzung überholen. Eine feste Wartezeit wäre genau die Sorte
// Annahme, die unter Last umfällt und dann wie ein kaputter Riegel aussieht.
function versuch(roomId, authFrame, { nodeAuth = null } = {}) {
  return new Promise((fertig) => {
    const ws = new WebSocket(WS_URL);
    const erg = { joined: false, closeCode: null, denied: false };
    const schluss = () => { try { ws.close(); } catch {} fertig(erg); };
    const frist = setTimeout(schluss, 1500);
    const beitreten = () => { try { ws.send(JSON.stringify({ type: 'join', roomId })); } catch {} };
    ws.on('open', () => {
      if (nodeAuth) ws.send(JSON.stringify(nodeAuth));
      // 2955bs: ein Benutzer-Nachweis ist an DIESE Leitung gebunden — er kommt
      // als Bau-Funktion und wird erst hier, auf `ws`, gebaut.
      else if (typeof authFrame === 'function') {
        Promise.resolve(authFrame(ws)).then((f) => ws.send(JSON.stringify(f))).catch(() => {});
      } else if (authFrame) ws.send(JSON.stringify(authFrame));
      else beitreten();
    });
    ws.on('message', (roh) => {
      let m; try { m = JSON.parse(roh.toString()); } catch { return; }
      if (m.type === 'auth_ok' || m.type === 'node_auth_ok') { beitreten(); return; }
      if (m.type === 'joined') { erg.joined = true; clearTimeout(frist); schluss(); return; }
      if (m.type === 'channel_access_denied') { erg.denied = true; clearTimeout(frist); schluss(); return; }
    });
    ws.on('close', (code) => { erg.closeCode = code; clearTimeout(frist); fertig(erg); });
    ws.on('error', () => { clearTimeout(frist); fertig(erg); });
  });
}

// 2955bs: liefert die Bau-Funktion des leitungsgebundenen Nachweises (auth_v 3);
// `versuch` baut ihn nach `open` auf der eigenen Leitung.
async function userAuthFrame(who) {
  return async (ws) => ({ type: 'auth', ...(await lineProof(ws, who, 'auth')) });
}
async function nodeAuthFrame(k) {
  const ts = Date.now();
  return { type: 'node_auth', node_id: k.node.id, timestamp: ts, signature: await sign(k.ident.priv, `node-auth|${k.node.id}|${ts}`) };
}

// ── Aufbau ────────────────────────────────────────────────────────────────
for (const who of [gruenderA, gruenderB, mitglied, fremd, gebannt]) {
  offen.push(await online(TEST_PORT, who));   // Schlüssel live beweisen (374)
}
await hausAnlegen(HAUS_A, gruenderA, [gruenderA, mitglied]);
await hausAnlegen(HAUS_B, gruenderB, [gruenderB]);

// Dauerhafter Haus-Bann gegen HAUS_A.
banInDb(db, { id: 'ban-1521d', spaceId: HAUS_A, deviceId: gebannt.id });

const knotenA      = await knotenKoppeln({ spaceId: HAUS_A, gruender: gruenderA, label: 'a-haus-weit' });
const knotenAScope = await knotenKoppeln({ spaceId: HAUS_A, gruender: gruenderA, scoped_rooms: [KANAL], label: 'a-zuschnitt' });
const knotenB      = await knotenKoppeln({ spaceId: HAUS_B, gruender: gruenderB, label: 'b-haus-weit' });

// ── Die Matrix: jeder Akteur gegen BEIDE Haus-Räume ───────────────────────
const MLS  = `space-mls:${HAUS_A}`;
const META = `space-meta:${HAUS_A}`;

const akteure = [
  { name: 'nie angemeldete Leitung', frame: null,                                  node: null },
  { name: 'Mitglied (in der Liste)', frame: await userAuthFrame(mitglied),         node: null },
  { name: 'angemeldeter Fremder (gehört nicht dazu)', frame: await userAuthFrame(fremd), node: null },
  { name: 'dauerhaft Gebannter',     frame: await userAuthFrame(gebannt),          node: null },
  { name: 'Knoten des eigenen Hauses', frame: null,                                node: await nodeAuthFrame(knotenA) },
  { name: 'Knoten mit Zuschnitt',      frame: null,                                node: await nodeAuthFrame(knotenAScope) },
  { name: 'Knoten eines FREMDEN Hauses', frame: null,                              node: await nodeAuthFrame(knotenB) },
];

const tabelle = [];
for (const a of akteure) {
  const mls  = await versuch(MLS,  a.frame, { nodeAuth: a.node });
  // Frischer Nachweis für den zweiten Versuch — ein Zeitstempel darf nicht
  // zweimal dieselbe Leitung tragen.
  const frame2 = a.node ? null : (a.frame ? await userAuthFrame(
    a.name.startsWith('Mitglied') ? mitglied : a.name.startsWith('angemeldeter') ? fremd : gebannt) : null);
  const node2  = a.node ? await nodeAuthFrame(
    a.name.includes('eigenen') ? knotenA : a.name.includes('Zuschnitt') ? knotenAScope : knotenB) : null;
  const meta = await versuch(META, frame2, { nodeAuth: node2 });
  tabelle.push({ name: a.name, mls, meta });
}

// ── Hälfte 1: `space-mls:` verhält sich wie `space-meta:` ─────────────────
for (const z of tabelle) {
  expect(z.mls.joined === z.meta.joined,
    `${z.name}: gleicher Ausgang an beiden Haus-Räumen (mls=${z.mls.joined ? 'drin' : 'draußen'}, meta=${z.meta.joined ? 'drin' : 'draußen'})`);
}

// ── Hälfte 2: und der Ausgang ist der richtige ───────────────────────────
//
// Ein reiner Vergleich wäre auch grün, wenn BEIDE Räume offen stünden — genau
// der Zustand vor 1273. Darum steht die Tabelle hier ausdrücklich da.
const zeile = (n) => tabelle.find((z) => z.name === n);

expect(zeile('nie angemeldete Leitung').mls.joined === false
    && zeile('nie angemeldete Leitung').mls.closeCode === 4001,
  'nie angemeldete Leitung: kommt NICHT in den MLS-Raum (4001)');
expect(zeile('dauerhaft Gebannter').mls.joined === false,
  'dauerhaft Gebannter: kommt NICHT hinein — nachgewiesen ist nicht erlaubt');
expect(zeile('Knoten eines FREMDEN Hauses').mls.joined === false,
  'Knoten eines FREMDEN Hauses: kommt NICHT hinein (die Stelle, die man beim Bauen übersieht)');

expect(zeile('angemeldeter Fremder (gehört nicht dazu)').mls.joined === false,
  'angemeldeter Fremder: kommt NICHT hinein — nachgewiesen ist nicht zugehörig (1535)');

// Die Gegenrichtung — ohne sie wäre ein zu enger Riegel unsichtbar.
expect(zeile('Mitglied (in der Liste)').mls.joined === true,
  'Mitglied: kommt hinein — die Schlüssel-Verteilung bricht NICHT');
expect(zeile('Knoten des eigenen Hauses').mls.joined === true,
  'Knoten des eigenen Hauses: kommt hinein');

// ── Schluss ──────────────────────────────────────────────────────────────
for (const ws of offen) { try { ws.close(); } catch {} }
await new Promise((r) => setTimeout(r, 200));

console.log(`\n${ok} ok, ${fail} fehlgeschlagen`);

// ── VERLÄSSLICHKEIT — gemessen, nicht geschätzt ──────────────────────────
//
// Neu erhoben nach 1535 (05.09.2026, gegen 58ca7d42 + dem Riegel dieses
// Deckblatts). Der Aufbau hat sich geändert — der „frisch Aufgenommene" ist
// durch einen angemeldeten FREMDEN ersetzt —, also gelten die alten Zahlen
// nicht mehr; sie standen hier bis dahin und beschrieben einen anderen Lauf.
//
//   * Gegen den HEILEN Stand: 5 von 5 Läufen grün (13 Prüfungen), 0 falsch rot.
//   * Gegen den KAPUTTEN Stand: 4 Mutanten, jeder vor dem Lauf im Baum
//     nachgewiesen, je 3 Läufe, jedes Mal dieselbe Zahl (von 13 Prüfungen):
//       - `space-mls:` ganz raus aus dem Beitritts-Gate           → 7 rot
//       - nur das Gate erweitert, `parseNodeWsRoom` nicht         → 3 rot
//       - `space-mls:` fehlt in der Bann-Prüfung                  → 0 rot  ⚠
//       - Zugehörigkeit nur an `space-meta:`, nicht an `space-mls:` → 2 rot
//     Der zweite ist der wichtigste: er ist der Bau-Fehler, der wie ein
//     fertiger Riegel aussieht — Menschen draußen, Knoten drin. Ohne den Fall
//     „Knoten eines fremden Hauses" bliebe er grün.
//     Der vierte misst die Symmetrie, die dieser Lauf zusichert: fasst jemand
//     `space-meta:` an und lässt `space-mls:` stehen, wird er rot.
//
// ── DER DRITTE MUTANT IST GRÜN, UND DAS GEHÖRT HINGESCHRIEBEN ─────────────
//
// Er war bis 1535 mit „2 rot" gemessen. Heute fällt er nicht mehr auf, weil der
// Bann seit 1535 ein ZWEITES Mal geprüft wird: `socketDarfInHausRaum` fragt ihn
// selbst, bevor sie nach der Zugehörigkeit fragt. Wer die Zeile im alten
// Bann-Block entfernt, ändert am Ergebnis nichts mehr — der Gebannte bleibt
// draußen, nur über den anderen Weg.
//
// Das ist kein Mangel dieses Laufs, sondern die Lage: eine Zusicherung, die
// zwei Wege tragen, kann kein Mutant mehr rot machen, der nur einen von beiden
// wegnimmt. Es steht hier trotzdem, weil die Alternative schlimmer wäre — eine
// stehen gebliebene „2 rot" hätte dem nächsten Leser gesagt, dieser Lauf hüte
// jene Zeile, und das tut er nicht mehr. Wer den Bann-Block dort für überflüssig
// hält: er trägt weiterhin `space-chat:`, und dort gibt es keinen zweiten Weg.
//
//   * Kein Timer nach außen, kein Netz: eigener Server auf freiem Port,
//     Wegwerf-Datenbank, alle Beitritts-Versuche auf frischer Leitung.
process.exit(fail === 0 ? 0 : 1);
