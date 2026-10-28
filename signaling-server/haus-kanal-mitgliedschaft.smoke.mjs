// Deckblatt 1670 — die Kanäle eines Hauses (`space-chat:`) hängen an der
// ZUGEHÖRIGKEIT, auch die offenen. Und wer eben aufgenommen wurde, kommt sofort
// hinein, ohne dass das Gründer-Gerät dafür laufen muss.
//
// ── DER BEFUND (gemessen, Tester 1670/1660c) ───────────────────────────────
//
// Ein angemeldeter Fremder trat dem Willkommens-Kanal eines fremden Hauses bei
// (`space-chat:<Haus>:ch-global-<Haus>`, der Name wird aus der Haus-Kennung
// gerechnet) und bekam `joined` mit `peers`, jede Nachricht wörtlich und laufend
// `peer_joined`/`peer_left`. Dasselbe an jedem Kanal, den der Gründer „Auch für
// Gäste sichtbar" stellt: offene Kanäle bekommen nie eine Leser-Liste, und ohne
// Liste war der Kanal für jeden offen. Ein beschränkter Kanal daneben hielt.
//
// ── WAS DIESER LAUF FESTNAGELT ────────────────────────────────────────────
//
//   K1  Beitritt: der Fremde kommt in keinen Kanal — Willkommens-Kanal, offen
//       gestellter, beschränkter —, und ein Haus, das es nicht gibt, sieht
//       genauso aus. Gegenrichtung: Gründer, sein Zweitgerät, das Mitglied.
//   K2  Zustellung: wer nicht (mehr) dazugehört, bekommt auf offener Leitung
//       nichts mehr, und was er sendet, erreicht niemanden.
//   K3  Anwesenheit: der Entzogene sieht keinen Zu- und Abgang mehr.
//   K4  Helfer: ein Fremder, der sich als Helfer eines fremden Hauses meldet,
//       bekommt keine Kopie — weder aus einem offenen Kanal noch aus der Meta-
//       Leitung. Gegenrichtung: der Helfer eines Mitglieds bekommt sie.
//   K5  Die Zusage: der Gründer nimmt auf, kein Gründer-Gerät ist online —
//       der Aufgenommene kommt sofort in den Willkommens-Kanal und bekommt dort
//       Verkehr. 2945: die Zusage eines ADMINS (eines Mitglieds) trägt ihn
//       NICHT ein — sie ist bis zur nächsten Publikation des Gründers nur
//       vorgemerkt (der Server kennt keine Rollen).
//   K6  Die Zusage trägt nur, wenn der Zusagende der Gründer ist, und nicht
//       für einen Gebannten (2945: die Zusage an einen Gebannten wird schon an
//       der Antwort abgewiesen, 403 space_banned).
//   K7  Die nächste Publikation des Gründers ist wieder allein die Wahrheit:
//       wen sie nicht nennt, der ist draußen — auch nach einer Zusage.
//   K8  Ein Haus, dessen Gründer noch nie publiziert hat: die Zusage legt die
//       Zeile an, der Aufgenommene kommt hinein — und der Gründer bleibt im
//       Haus-Anruf, obwohl die Zeile nur den Neuen nennt (3964w).
//   K9  Der Schlüssel-Weg über HTTP (`/space-sender-key-share`) antwortet einem
//       Fremden für echtes Haus, Phantom, Mitglied und Nicht-Mitglied gleich.
//
// Jede Zeile, die eine ABWESENHEIT behauptet, hat einen Anker (derselbe Rahmen
// kommt beim Zugehörigen an) und einen ZAUN statt einer Uhr: auf derselben
// Leitung geht danach ein Beitritt in einen belanglosen Raum raus, und gelesen
// wird erst, wenn dessen `joined` da ist. Was bis dahin nicht kam, kommt nicht.
//
// WO DIESER LAUF LÄUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`.
//
// Lauf:  node signaling-server/haus-kanal-mitgliedschaft.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { banInDb } from './test-space-ban.mjs';
import {
  gebundeneHausKennung, signiere, verankereHaus, publiziereAnwesenheitsListe,
} from './test-space-anchor.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('haus-kanal-mitgliedschaft.db');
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
function aufbau(cond, label) {
  expect(cond, `AUFBAU ${label}`);
  if (!cond) { console.log(`\n${ok} ok, ${fail} fehlgeschlagen (Aufbau gescheitert — Abbruch)`); process.exit(1); }
}

// Identitäten VOR dem Server-Import — die Hand-Freischaltung der FSK-Stufe wird
// beim Start EINMAL gelesen.
const gruender      = await makeIdentity();
const gruenderZweit = await makeIdentity();   // Zweitgerät, in KEINER Liste
const admin         = await makeIdentity();   // Mitglied, nimmt in K5 auf
const mitglied      = await makeIdentity();
const entzogen      = await makeIdentity();   // Mitglied, wird in K2/K3 entfernt
const fremd         = await makeIdentity();   // angemeldet, gehört nirgends dazu
const frisch        = await makeIdentity();   // wird in K5 aufgenommen
const komplize      = await makeIdentity();   // K6: bittet einen Fremden um Aufnahme
const gebanntNeu    = await makeIdentity();   // K6: aufgenommen, aber gebannt
const neuMitglied   = await makeIdentity();   // K8: Haus ohne Publikation

const alle = [gruender, gruenderZweit, admin, mitglied, entzogen, fremd, frisch, komplize, gebanntNeu, neuMitglied];

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify(Object.fromEntries(alle.map((x) => [x.id, 18])));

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
const HAUS    = gebundeneHausKennung(gruender.id, '1670-haus');
const PHANTOM = gebundeneHausKennung(gruender.id, '1670-phantom');
const NEU     = gebundeneHausKennung(gruender.id, '1670-neu');
// 2113: der Server kürzt keinen Raumnamen mehr — gerechnet wird mit dem vollen
// Namen des Willkommens-Kanals (148 Zeichen), genau wie das Gerät ihn schickt.
const raumName = (r) => r;
const GLOBAL  = raumName(`space-chat:${HAUS}:ch-global-${HAUS}`);
const GAESTE  = `space-chat:${HAUS}:ch-gaeste`;       // vom Gründer offen gestellt
const VORSTAND = `space-chat:${HAUS}:ch-vorstand`;    // beschränkt
const GLOBAL_PHANTOM = raumName(`space-chat:${PHANTOM}:ch-global-${PHANTOM}`);
const META = `space-meta:${HAUS}`;
const schluessel = (wer) => ({ privateKey: wer.priv, publicKeyJwk: wer.jwk });

const liveVerbindung = new Map();   // Identität → offene Login-Leitung (374)
async function bringOnline(wer) {
  if (!liveVerbindung.has(wer.id)) liveVerbindung.set(wer.id, await online(TEST_PORT, wer));
}
async function gehOffline(wer) {
  const ws = liveVerbindung.get(wer.id);
  liveVerbindung.delete(wer.id);
  if (!ws) return;
  await new Promise((r) => { ws.once('close', r); try { ws.close(); } catch { r(); } });
}

const LISTE = () => [admin.id, mitglied.id, entzogen.id];
const liste = (ids, extra = []) => publiziereAnwesenheitsListe(BASE, HAUS, gruender.id, schluessel(gruender), ids, extra);
const VORSTAND_ACL = [{ channel_id: 'ch-vorstand', reader_ids: [gruender.id, admin.id] }];

// ── Leitungen ─────────────────────────────────────────────────────────────
let zaunNr = 0;

/**
 * Eine angemeldete Leitung, die beliebig vielen Räumen beitreten kann. Alles,
 * was ankommt, landet in `eingang`.
 */
async function leitung(wer) {
  const ws = new WebSocket(WS_URL);
  const l = { ws, eingang: [], closeCode: null };
  ws.on('message', (roh) => { try { l.eingang.push(JSON.parse(roh.toString())); } catch {} });
  ws.on('close', (code) => { l.closeCode = code; });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  if (wer) {
    // 2955bs: Nachweis an diese Leitung gebunden (lineProof, auth_v 3).
    ws.send(JSON.stringify({ type: 'auth', ...(await lineProof(ws, wer, 'auth')) }));
    await bis(() => l.eingang.some((m) => m.type === 'auth_ok'), `auth_ok für ${wer.id.slice(0, 12)}`);
  }
  return l;
}

async function bis(bedingung, was, frist = 6000) {
  const ende = Date.now() + frist;
  while (Date.now() < ende) {
    if (bedingung()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return bedingung();
}

/**
 * Beitritt auf der Leitung. Entschieden ist er, wenn `joined` für den Raum kam,
 * `channel_access_denied` kam oder die Leitung zu ist — ODER wenn der Zaun
 * dahinter steht (dann hat der Server den Beitritt still verworfen).
 */
async function tritt(l, roomId) {
  const vorher = l.eingang.length;
  l.ws.send(JSON.stringify({ type: 'join', roomId, mux: true }));
  const zaun = `zaun-1670-${++zaunNr}`;
  l.ws.send(JSON.stringify({ type: 'join', roomId: zaun, mux: true }));
  await bis(() => l.closeCode !== null || l.eingang.slice(vorher).some((m) => m.room === zaun && m.type === 'joined'),
    `Zaun ${zaun}`);
  const neu = l.eingang.slice(vorher).filter((m) => m.room !== zaun);
  const joined = neu.find((m) => m.type === 'joined' && m.room === roomId);
  return {
    joined: !!joined, peers: joined ? joined.peers : null,
    denied: neu.some((m) => m.type === 'channel_access_denied'),
    closeCode: l.closeCode,
    bild: `${neu.map((m) => m.type).join(',')}|close=${l.closeCode}`,
  };
}

/** 3964w: dem Haus-Anruf beitreten, wie die App es tut — `space_call_joined`, ein Fehler oder Schweigen. */
async function anruf(wer, spaceId) {
  const l = await leitung(wer);
  const vorher = l.eingang.length;
  l.ws.send(JSON.stringify({ type: 'join', room: `space-call:${spaceId}` }));
  await bis(() => l.closeCode !== null || l.eingang.slice(vorher).some((m) => m.type === 'space_call_joined' || m.type === 'space_call_error'), 'Anruf-Antwort', 3000);
  const neu = l.eingang.slice(vorher);
  try { l.ws.close(); } catch {}
  return { joined: neu.some((m) => m.type === 'space_call_joined'), bild: `${neu.map((m) => m.type).join(',')}|close=${l.closeCode}` };
}

/** Ein Beitritt auf frischer Leitung — für die Abweisungen, die die Leitung schließen. */
async function versuch(wer, roomId) {
  const l = await leitung(wer);
  const erg = await tritt(l, roomId);
  try { l.ws.close(); } catch {}
  return erg;
}

/** Wartet, bis auf der Leitung ein Zaun steht; liefert, was bis dahin neu kam. */
async function zaun(l, seit) {
  const z = `zaun-1670-${++zaunNr}`;
  l.ws.send(JSON.stringify({ type: 'join', roomId: z, mux: true }));
  const kam = await bis(() => l.eingang.slice(seit).some((m) => m.room === z && m.type === 'joined'), `Zaun ${z}`);
  aufbau(kam, `Zaun ${z} ist eingelaufen`);
  return l.eingang.slice(seit);
}

const nachricht = (room, id) => JSON.stringify({ _t: 'msg', room, id, text: 'hallo' });

// ── Zusage über die echten, signierten Wege ───────────────────────────────
async function anfrage(antragsteller, spaceId, adressat) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/join-request`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      user_id: antragsteller.id, space_id: spaceId, gruender_id: adressat.id, timestamp: ts,
      signature: await signiere(antragsteller.priv, `join-request|${antragsteller.id}|${spaceId}|${adressat.id}|${ts}`),
      user_public_key_jwk: antragsteller.jwk,
    }),
  });
  return r.status;
}
async function zusage(zusager, antragsteller, spaceId) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/join-request/respond`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      user_id: antragsteller.id, space_id: spaceId, gruender_id: zusager.id, action: 'approve', timestamp: ts,
      signature: await signiere(zusager.priv, `join-respond|${zusager.id}|${antragsteller.id}|${spaceId}|approve|${ts}`),
      gruender_public_key_jwk: zusager.jwk,
    }),
  });
  return r.status;
}

// ── Aufbau ────────────────────────────────────────────────────────────────
for (const wer of alle) await bringOnline(wer);
await verankereHaus(BASE, HAUS, gruender.id, schluessel(gruender));
await verankereHaus(BASE, NEU, gruender.id, schluessel(gruender));
await liste(LISTE(), VORSTAND_ACL);

const jetzt = new Date().toISOString();
db.run(`INSERT OR REPLACE INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at)
        VALUES (?, ?, 0, ?, ?)`, ['hash-gruender-1670', gruender.id, jetzt, jetzt]);
db.run(`INSERT OR REPLACE INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at)
        VALUES (?, ?, 0, ?, ?)`, ['hash-gruender-1670', gruenderZweit.id, jetzt, jetzt]);

// ══ K1 — Beitritt ════════════════════════════════════════════════════════
{
  // Gegenrichtung zuerst: ein Aufbau, in dem niemand hineinkommt, wäre in allen
  // Abweisungs-Zeilen grün.
  for (const [name, wer] of [['Gründer', gruender], ['Gründer-Zweitgerät (keine Liste)', gruenderZweit], ['Mitglied', mitglied]]) {
    const g = await versuch(wer, GLOBAL);
    const o = await versuch(wer, GAESTE);
    expect(g.joined, `K1 ${name}: kommt in den Willkommens-Kanal`);
    expect(o.joined, `K1 ${name}: kommt in den offen gestellten Kanal`);
  }
  const vorstand = await versuch(admin, VORSTAND);
  expect(vorstand.joined, 'K1 Admin: kommt in den beschränkten Kanal, für den er Leser ist');
  const ohneRolle = await versuch(mitglied, VORSTAND);
  expect(!ohneRolle.joined && ohneRolle.denied,
    'K1 Mitglied ohne Rolle: am beschränkten Kanal `channel_access_denied` — es kennt das Haus, der Grund bleibt (P14)');

  const g = await versuch(fremd, GLOBAL);
  const o = await versuch(fremd, GAESTE);
  const b = await versuch(fremd, VORSTAND);
  const p = await versuch(fremd, GLOBAL_PHANTOM);
  expect(!g.joined, `K1 Fremder: kommt NICHT in den Willkommens-Kanal (${g.bild})`);
  expect(!o.joined, `K1 Fremder: kommt NICHT in den offen gestellten Kanal (${o.bild})`);
  expect(!b.joined, `K1 Fremder: kommt NICHT in den beschränkten Kanal (${b.bild})`);
  expect(g.peers === null && o.peers === null, 'K1 keine Anwesenheitszahl an den Fremden');
  expect(!b.denied, 'K1 Fremder bekommt am beschränkten Kanal KEIN `channel_access_denied` mehr — das nannte die Haus-Kennung');
  expect(!p.joined, 'K1 Phantom-Haus: kein Beitritt');
  expect(g.bild === p.bild && b.bild === p.bild,
    `K1 ununterscheidbar: echtes Haus ≡ Phantom ("${g.bild}" / "${b.bild}" / "${p.bild}")`);
}

// ══ K2 — Zustellung und Widerruf auf offener Leitung ═════════════════════
{
  const a = await leitung(mitglied);
  const e = await leitung(entzogen);
  const g = await leitung(gruender);
  aufbau((await tritt(a, GLOBAL)).joined && (await tritt(e, GLOBAL)).joined && (await tritt(g, GLOBAL)).joined,
    'K2: Mitglied, Entzogener und Gründer sitzen im Willkommens-Kanal');

  // Anker: es fließt überhaupt etwas, in beide Richtungen.
  let seitE = e.eingang.length;
  a.ws.send(nachricht(GLOBAL, 'k2-vorher'));
  aufbau(await bis(() => e.eingang.slice(seitE).some((m) => m.id === 'k2-vorher')), 'K2: vor dem Entfernen kommt die Nachricht beim Entzogenen an');

  await liste([admin.id, mitglied.id], VORSTAND_ACL);   // entfernt — Leitung bleibt offen

  seitE = e.eingang.length;
  const seitG = g.eingang.length;
  a.ws.send(nachricht(GLOBAL, 'k2-nachher'));
  expect(await bis(() => g.eingang.slice(seitG).some((m) => m.id === 'k2-nachher')),
    'K2 ANKER: der Gründer bekommt die Nachricht nach dem Entfernen');
  const beiE = await zaun(e, seitE);
  expect(!beiE.some((m) => m.id === 'k2-nachher'),
    'K2 WIDERRUF: der Entzogene bekommt sie auf seiner offenen Leitung NICHT mehr');

  // Senden: sein Zug erreicht niemanden. Anker vorweg — ein Zugehöriger schickt
  // auf demselben Weg, und es kommt an.
  const seitA = a.eingang.length;
  g.ws.send(nachricht(GLOBAL, 'k2-anker-senden'));
  aufbau(await bis(() => a.eingang.slice(seitA).some((m) => m.id === 'k2-anker-senden')), 'K2: ein Zugehöriger erreicht das Mitglied');
  e.ws.send(nachricht(GLOBAL, 'k2-vom-entzogenen'));
  g.ws.send(nachricht(GLOBAL, 'k2-zaun-senden'));
  await bis(() => a.eingang.slice(seitA).some((m) => m.id === 'k2-zaun-senden'), 'Sende-Zaun');
  expect(!a.eingang.slice(seitA).some((m) => m.id === 'k2-vom-entzogenen'),
    'K2 der Entzogene kann nicht mehr SENDEN — sein Rahmen erreicht niemanden');

  // ══ K3 — Anwesenheit ══════════════════════════════════════════════════
  const seitA3 = a.eingang.length;
  const seitE3 = e.eingang.length;
  const neu = await leitung(admin);
  aufbau((await tritt(neu, GLOBAL)).joined, 'K3: der Admin tritt bei');
  expect(await bis(() => a.eingang.slice(seitA3).some((m) => m.type === 'peer_joined' && m.room === GLOBAL)),
    'K3 ANKER: das Mitglied sieht den Zugang');
  const beiE3 = await zaun(e, seitE3);
  expect(!beiE3.some((m) => m.type === 'peer_joined'), 'K3 der Entzogene sieht den Zugang NICHT');
  const zugang = a.eingang.slice(seitA3).find((m) => m.type === 'peer_joined' && m.room === GLOBAL);
  expect(zugang?.peers === 3, `K3 gezählt werden nur Zugehörige: peers=3 statt 4 (gemessen ${zugang?.peers})`);

  const seitA4 = a.eingang.length;
  const seitE4 = e.eingang.length;
  try { neu.ws.close(); } catch {}
  expect(await bis(() => a.eingang.slice(seitA4).some((m) => m.type === 'peer_left' && m.room === GLOBAL)),
    'K3 ANKER: das Mitglied sieht den Abgang');
  const beiE4 = await zaun(e, seitE4);
  expect(!beiE4.some((m) => m.type === 'peer_left'), 'K3 der Entzogene sieht den Abgang NICHT');

  for (const x of [a, e, g]) { try { x.ws.close(); } catch {} }
  await liste(LISTE(), VORSTAND_ACL);
}

// ══ K4 — Helfer ══════════════════════════════════════════════════════════
{
  async function alsHelfer(wer) {
    const l = await leitung(wer);
    const ts = Date.now();
    l.ws.send(JSON.stringify({
      type: 'helper_sub', space_id: HAUS, timestamp: ts,
      signature: await signiere(wer.priv, `helper-sub|${HAUS}|${wer.id}|${ts}`),
    }));
    aufbau(await bis(() => l.eingang.some((m) => m.type === 'helper_sub_ok')), `K4: helper_sub_ok für ${wer === fremd ? 'den Fremden' : 'das Mitglied'}`);
    return l;
  }
  // 2957 B2: `helper_sub` admits only founder devices and the founder-published
  // helper list. To keep measuring the delivery filter of 1670, the stranger
  // stands on the helper list but NOT on the member list — the list lets them
  // register, membership still keeps every copy from them.
  await liste(LISTE(), [...VORSTAND_ACL, { channel_id: '__helper__', reader_ids: [fremd.id, mitglied.id] }]);
  {
    const l = await leitung(entzogen);
    const ts = Date.now();
    l.ws.send(JSON.stringify({
      type: 'helper_sub', space_id: HAUS, timestamp: ts,
      signature: await signiere(entzogen.priv, `helper-sub|${HAUS}|${entzogen.id}|${ts}`),
    }));
    const antwort = await bis(() => l.eingang.some((m) => m.type?.startsWith('helper_sub')));
    expect(antwort && l.eingang.find((m) => m.type?.startsWith('helper_sub'))?.error === 'not_space_helper',
      'K4 ein Mitglied, das nicht auf der Helfer-Liste steht, wird abgewiesen (not_space_helper)');
    try { l.ws.close(); } catch {}
  }
  const hFremd = await alsHelfer(fremd);
  const hMitglied = await alsHelfer(mitglied);
  const sender = await leitung(admin);
  aufbau((await tritt(sender, GAESTE)).joined && (await tritt(sender, META)).joined, 'K4: der Sender sitzt im offenen Kanal und in der Meta-Leitung');

  const seitF = hFremd.eingang.length;
  const seitM = hMitglied.eingang.length;
  sender.ws.send(nachricht(GAESTE, 'k4-kanal'));
  sender.ws.send(JSON.stringify({ type: 'space-version-probe', room: META, spaceId: HAUS, version: 3, responderId: admin.id }));
  expect(await bis(() => hMitglied.eingang.slice(seitM).some((m) => m.id === 'k4-kanal')),
    'K4 ANKER: der Helfer des Mitglieds bekommt die Kanal-Kopie');
  expect(await bis(() => hMitglied.eingang.slice(seitM).some((m) => m.type === 'space-version-probe')),
    'K4 ANKER: der Helfer des Mitglieds bekommt die Meta-Kopie');
  const beiF = await zaun(hFremd, seitF);
  expect(!beiF.some((m) => m.id === 'k4-kanal'), 'K4 der fremde Helfer bekommt KEINE Kopie aus dem offenen Kanal');
  expect(!beiF.some((m) => m.type === 'space-version-probe'), 'K4 der fremde Helfer bekommt KEINE Kopie der Meta-Leitung');
  for (const x of [hFremd, hMitglied, sender]) { try { x.ws.close(); } catch {} }
}

// ══ K5 — Die Zusage, ohne Gründer-Gerät ═══════════════════════════════════
{
  const vorher = await versuch(frisch, GLOBAL);
  aufbau(!vorher.joined, 'K5: vor der Zusage kommt der Antragsteller nicht hinein');

  // Das Gründer-Gerät geht vom Netz — und sein Zweitgerät auch. Ab hier läuft
  // kein Gerät, das publizieren könnte.
  await gehOffline(gruender);
  await gehOffline(gruenderZweit);

  aufbau(await anfrage(frisch, HAUS, admin) === 200, 'K5: die Beitrittsanfrage an den Admin steht');
  const antwortAdmin = await zusage(admin, frisch, HAUS);
  aufbau(antwortAdmin === 200, `K5: der Admin sagt zu (HTTP ${antwortAdmin})`);
  // 2945: Ein Mitglied (Admin oder nicht — der Server kennt keine Rollen)
  // schreibt niemanden in die Server-Liste. Die Zusage ist zugestellt, die
  // Liste wartet auf die Publikation des Gründers.
  const nachAdmin = await versuch(frisch, GLOBAL);
  expect(!nachAdmin.joined, 'K5 die Zusage eines Mitglieds (Admin) trägt NICHT in die Server-Liste ein');

  // Der Antragsteller fragt erneut, diesmal beim Gründer — die beantwortete
  // Zeile weicht der neuen Anfrage.
  aufbau(await anfrage(frisch, HAUS, gruender) === 200, 'K5: die Beitrittsanfrage an den Gründer steht');
  const antwort = await zusage(gruender, frisch, HAUS);
  aufbau(antwort === 200, `K5: der Gründer sagt zu, ohne angemeldetes Gerät (HTTP ${antwort})`);

  const m = await leitung(mitglied);
  aufbau((await tritt(m, GLOBAL)).joined, 'K5: ein Mitglied sitzt im Willkommens-Kanal');
  const f = await leitung(frisch);
  const erg = await tritt(f, GLOBAL);
  expect(erg.joined, `K5 der frisch Aufgenommene kommt SOFORT in den Willkommens-Kanal — Gründer offline (${erg.bild})`);
  const seitF = f.eingang.length;
  m.ws.send(nachricht(GLOBAL, 'k5-willkommen'));
  expect(await bis(() => f.eingang.slice(seitF).some((m2) => m2.id === 'k5-willkommen')),
    'K5 … und bekommt dort Verkehr');
  expect(!liveVerbindung.has(gruender.id) && !liveVerbindung.has(gruenderZweit.id),
    'K5 Gegenprobe: während des ganzen Ablaufs war kein Gründer-Gerät angemeldet');
  for (const x of [m, f]) { try { x.ws.close(); } catch {} }
}

// ══ K6 — Wer zusagen kann ════════════════════════════════════════════════
{
  // Ein Fremder lässt sich eine Anfrage an SICH adressieren und sagt zu.
  aufbau(await anfrage(komplize, HAUS, fremd) === 200, 'K6: die Anfrage des Komplizen an den Fremden steht');
  aufbau(await zusage(fremd, komplize, HAUS) === 200, 'K6: der Fremde „sagt zu" (die Antwort sagt nichts über das Haus)');
  const k = await versuch(komplize, GLOBAL);
  expect(!k.joined, 'K6 die Zusage eines Fremden bringt niemanden hinein');

  // Ein Mitglied sagt einem zu, der zwischen Anfrage und Zusage gebannt wurde.
  aufbau(await anfrage(gebanntNeu, HAUS, gruender) === 200, 'K6: die Anfrage des später Gebannten steht');
  banInDb(db, { id: 'ban-1670', spaceId: HAUS, deviceId: gebanntNeu.id });
  const zuGebannt = await zusage(gruender, gebanntNeu, HAUS);
  expect(zuGebannt === 403, `K6 die Zusage an einen inzwischen Gebannten wird abgewiesen (HTTP ${zuGebannt})`);
  const zeile = db.exec(`SELECT reader_ids FROM space_channel_acl WHERE space_id = ? AND channel_id = '__call__'`, [HAUS]);
  const leser = JSON.parse(zeile[0].values[0][0]);
  expect(leser.includes(frisch.id), 'K6 ANKER: der in K5 Aufgenommene steht in der Liste');
  expect(!leser.includes(gebanntNeu.id) && !leser.includes(komplize.id),
    'K6 weder der Gebannte noch der Komplize stehen in der Liste');
  const gb = await versuch(gebanntNeu, GLOBAL);
  expect(!gb.joined, 'K6 der Gebannte kommt nicht hinein');
}

// ══ K7 — Die nächste Publikation ist wieder die Wahrheit ═════════════════
{
  await bringOnline(gruender);
  const vorher = await versuch(frisch, GLOBAL);
  aufbau(vorher.joined, 'K7: vor der Publikation sitzt der Aufgenommene noch drin');
  await liste(LISTE(), VORSTAND_ACL);   // nennt `frisch` nicht
  const nachher = await versuch(frisch, GLOBAL);
  expect(!nachher.joined, 'K7 die Publikation ohne ihn nimmt ihn heraus — ein Entfernen wirkt auch nach der Zusage');
  await liste([...LISTE(), frisch.id], VORSTAND_ACL);
  const wieder = await versuch(frisch, GLOBAL);
  expect(wieder.joined, 'K7 Gegenprobe: nennt die Publikation ihn, ist er wieder drin');
}

// ══ K8 — Ein Haus ohne jede Publikation ═════════════════════════════════
{
  const NEU_GLOBAL = raumName(`space-chat:${NEU}:ch-global-${NEU}`);
  aufbau(!db.exec(`SELECT 1 FROM space_channel_acl WHERE space_id = ?`, [NEU]).length, 'K8: für das neue Haus liegt keine Zeile');
  const vorher = await versuch(neuMitglied, NEU_GLOBAL);
  expect(!vorher.joined, 'K8 ohne Liste kein Beitritt (fail-closed, derselbe Preis wie an der Meta-Leitung)');
  const gr = await versuch(gruender, NEU_GLOBAL);
  expect(gr.joined, 'K8 der Gründer selbst kommt ohne Liste hinein (Anker)');
  aufbau(await anfrage(neuMitglied, NEU, gruender) === 200, 'K8: die Anfrage an den Gründer steht');
  aufbau(await zusage(gruender, neuMitglied, NEU) === 200, 'K8: der Gründer sagt zu');
  const nachher = await versuch(neuMitglied, NEU_GLOBAL);
  expect(nachher.joined, 'K8 mit der Zusage kommt er hinein — die Zeile ist angelegt');
  // 3964w: die angelegte Zeile nennt nur den Neuen — der Gründer bleibt trotzdem
  // im Anruf seines Hauses (vorher still abgewiesen: kein `space_call_joined`).
  const grAnruf = await anruf(gruender, NEU);
  expect(grAnruf.joined, `K8 der Gründer tritt dem Anruf seines Hauses bei, auch wenn nur die Zusage die Liste anlegte (${grAnruf.bild})`);
  const frAnruf = await anruf(fremd, NEU);
  expect(!frAnruf.joined, `K8 der Fremde bleibt aus dem Anruf draußen (${frAnruf.bild})`);
  const fr = await versuch(fremd, NEU_GLOBAL);
  expect(!fr.joined, 'K8 der Fremde bleibt draußen');
  // Die nächste echte Publikation wird angenommen — die angelegte Zeile trägt
  // keine Fassung, die ihr im Weg stünde.
  await publiziereAnwesenheitsListe(BASE, NEU, gruender.id, schluessel(gruender), [neuMitglied.id]);
  expect((await versuch(neuMitglied, NEU_GLOBAL)).joined, 'K8 die nächste Publikation des Gründers geht durch und nennt ihn');
}

// ══ K9 — Der Schlüssel-Weg über HTTP sagt nichts über fremde Häuser ════════
//
// `POST /space-sender-key-share` fragte die Kanal-Liste für JEDEN Aufrufer:
// `403 channel_access_denied`, wo eine Liste lag und das Ziel nicht darin
// stand, sonst `200`. Das war der Existenz-Melder auf einem zweiten Weg — und
// mit `__call__` und fremdem Ziel ein Orakel, ob ein Mensch Mitglied ist.
{
  async function teile(absender, spaceId, channelId, ziel, { nachweis = true } = {}) {
    const ts = Date.now();
    const payload = { channel_id: channelId, space_id: spaceId, signal_message: 'AAAA' };
    const body = { target_user_id: ziel.id, payload };
    if (absender) {
      payload.sender_device_id = absender.id;
      if (nachweis) {
        body.timestamp = ts;
        body.signature = await signiere(absender.priv, `space-sender-key-share|${spaceId}|${absender.id}|${ziel.id}|${ts}`);
        body.sender_public_key_jwk = absender.jwk;
      }
    }
    const r = await fetch(`${BASE}/space-sender-key-share`, { method: 'POST', headers: JSON_H, body: JSON.stringify(body) });
    return `${r.status} ${await r.text()}`;
  }

  // Gegenrichtung zuerst: ein Mitglied bekommt die Absage mit Grund, und ein
  // erlaubter Umschlag kommt beim Ziel an.
  const mitgliedAbsage = await teile(admin, HAUS, 'ch-vorstand', mitglied);
  expect(mitgliedAbsage.startsWith('403') && mitgliedAbsage.includes('channel_access_denied'),
    `K9 ANKER: ein Mitglied als Absender bekommt am beschränkten Kanal die Absage mit Grund (${mitgliedAbsage})`);
  const ziel = await leitung(mitglied);
  const seit = ziel.eingang.length;
  const erlaubt = await teile(admin, HAUS, `ch-global-${HAUS}`, mitglied);
  expect(erlaubt.startsWith('200') && await bis(() => ziel.eingang.slice(seit).some((m) => m.type === 'space_sender_key_share')),
    `K9 ANKER: der Umschlag eines Mitglieds kommt beim Mitglied an (${erlaubt})`);

  // Der Fremde — ohne Absender, mit Absender und Nachweis — gegen echtes Haus
  // (Ziel Mitglied / Ziel Nicht-Mitglied) und Phantom: dieselbe Antwort.
  const antworten = {
    'anonym, echtes Haus, Ziel Mitglied':        await teile(null, HAUS, '__call__', mitglied),
    'anonym, echtes Haus, Ziel Fremder':         await teile(null, HAUS, '__call__', komplize),
    'anonym, Phantom':                           await teile(null, PHANTOM, '__call__', mitglied),
    'nachgewiesen, echtes Haus, Ziel Mitglied':  await teile(fremd, HAUS, '__call__', mitglied),
    'nachgewiesen, echtes Haus, Ziel Fremder':   await teile(fremd, HAUS, '__call__', komplize),
    'nachgewiesen, beschränkter Kanal':          await teile(fremd, HAUS, 'ch-vorstand', mitglied),
    'nachgewiesen, Phantom':                     await teile(fremd, PHANTOM, '__call__', mitglied),
  };
  const bilder = new Set(Object.values(antworten));
  expect(bilder.size === 1,
    `K9 ununterscheidbar: jede Lage antwortet dem Fremden gleich (${[...bilder].join(' | ')})`);
  expect(!Object.values(antworten).some((a) => a.includes('channel_access_denied')),
    'K9 kein `channel_access_denied` an einen Fremden — weder Existenz noch Mitgliedschaft');
  // 2912v: the "old envelope" — no sender, no house — was an anonymous relay
  // to any online id. Since 2945 it is refused for the missing house (400) and
  // delivers nothing.
  {
    const r = await fetch(`${BASE}/space-sender-key-share`, {
      method: 'POST', headers: JSON_H,
      body: JSON.stringify({ target_user_id: mitglied.id, payload: { signal_message: 'ANON' } }),
    });
    const bild = `${r.status} ${await r.text()}`;
    expect(r.status === 400, `K9 Alt-Umschlag ohne Absender und Haus wird abgewiesen (${bild})`);
  }
  const beiZiel = await zaun(ziel, seit);
  expect(beiZiel.filter((m) => m.type === 'space_sender_key_share').length === 1,
    'K9 die Umschläge des Fremden kommen beim Mitglied nicht an (nur der eine erlaubte)');
  try { ziel.ws.close(); } catch {}
}

// ── Schluss ──────────────────────────────────────────────────────────────
for (const wer of [...liveVerbindung.keys()]) {
  const ws = liveVerbindung.get(wer);
  try { ws.close(); } catch {}
}

console.log(`\n${ok} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
