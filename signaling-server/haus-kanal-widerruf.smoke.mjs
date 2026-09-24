// Deckblatt 1698 — ein Widerruf erreicht den LAUFENDEN Haus-Chat, nicht erst den
// nächsten Beitritt.
//
// ── DER BEFUND (gemessen, Prüfer 1688f) ────────────────────────────────────
//
// An `space-chat:` prüfte die Zustellung an den Empfänger nur Bann und
// Zugehörigkeit (1670). Zwei Achsen fehlten: das Kanal-Leserecht stand nur an der
// Tür — wem es mitten in der Sitzung entzogen wurde, der bekam weiter jeden
// Rahmen —, und die FSK-Stufe wurde auf dieser Leitung gar nicht gefragt, weder
// beim Beitritt noch beim Weiterreichen. Ein Kind in einem Haus über seiner Stufe
// bekam den Chat dauerhaft, auch nach einem Neustart der App.
//
// ── WAS DIESER LAUF FESTNAGELT ────────────────────────────────────────────
//
//   W1  Kanal-Leserecht, offene Leitung: nach der Publikation der Liste ohne ihn
//       bekommt der Entzogene keinen Rahmen mehr, seiner erreicht niemanden, er
//       sieht keinen Zu- und Abgang. Gegenrichtung: der offene Kanal desselben
//       Hauses geht für ihn weiter (er ist ja noch Mitglied), und am Beitritt
//       bekommt er als Mitglied weiter den Grund (`channel_access_denied`).
//   W2  FSK-Untergrenze, offene Leitung: wessen Stufe unter die Untergrenze des
//       Hauses fällt, bekommt keinen Rahmen mehr — und nach dem „Neustart" (neue
//       Leitung) kommt er weder in den Kanal noch in die Meta-Leitung.
//   W3  Die Richtung, die leicht ausfällt: im Kinder-Haus {0,6,12} bekommen der
//       Verwalter mit FSK 18 und der Gründer mit FSK 16 weiter alles — Beitritt,
//       Zustellung, in beide Richtungen. Anker, dass die Menge wirklich gilt:
//       die Tür `'entry'` weist einen Erwachsenen von draußen am selben Haus ab.
//
// Jede Zeile, die eine ABWESENHEIT behauptet, hat einen Anker (derselbe Rahmen
// kommt beim Berechtigten an) und einen ZAUN statt einer Uhr: auf derselben
// Leitung geht danach ein Beitritt in einen belanglosen Raum raus, und gelesen
// wird erst, wenn dessen `joined` da ist. Was bis dahin nicht kam, kommt nicht.
//
// WO DIESER LAUF LÄUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`.
//
// Lauf:  node signaling-server/haus-kanal-widerruf.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import {
  gebundeneHausKennung, signiere, verankereHaus, publiziereAnwesenheitsListe,
} from './test-space-anchor.mjs';

const TEST_DB = smokeDbPath('haus-kanal-widerruf.db');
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
const gruender   = await makeIdentity();   // FSK 18, gründet das Erwachsenen-Haus und das Kanal-Haus
const gruender16 = await makeIdentity();   // FSK 16, gründet das Kinder-Haus
const verwalter  = await makeIdentity();   // FSK 18, Mitglied im Kinder-Haus
const leser      = await makeIdentity();   // FSK 18, bleibt überall berechtigt
const entzogen   = await makeIdentity();   // FSK 18, verliert in W1 das Kanal-Leserecht
const kind       = await makeIdentity();   // Stufe kommt aus der Zeile, nicht aus der Hand-Liste
const draussen   = await makeIdentity();   // FSK 18, gehört nirgends dazu (W3-Anker)

const volljaehrig = [gruender, verwalter, leser, entzogen, draussen];
process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify({
  ...Object.fromEntries(volljaehrig.map((x) => [x.id, 18])),
  [gruender16.id]: 16,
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
// 2113: der Server kürzt keinen Raumnamen mehr — der volle Name gilt.
const raumName = (r) => r;
const schluessel = (wer) => ({ privateKey: wer.priv, publicKeyJwk: wer.jwk });

const KANAL_HAUS = gebundeneHausKennung(gruender.id, '1698-kanal');     // privat
const TEEN_HAUS  = gebundeneHausKennung(gruender.id, '1698-teen');      // öffentlich, {12,16,18}
const KIDS_HAUS  = gebundeneHausKennung(gruender16.id, '1698-kids');    // öffentlich, {0,6,12}

const GEHEIM   = `space-chat:${KANAL_HAUS}:ch-geheim`;
const OFFEN    = raumName(`space-chat:${KANAL_HAUS}:ch-global-${KANAL_HAUS}`);
const TEEN     = raumName(`space-chat:${TEEN_HAUS}:ch-global-${TEEN_HAUS}`);
const TEEN_META = `space-meta:${TEEN_HAUS}`;
const KIDS     = raumName(`space-chat:${KIDS_HAUS}:ch-global-${KIDS_HAUS}`);

const liveVerbindung = [];
async function bringOnline(wer) { liveVerbindung.push(await online(TEST_PORT, wer)); }

// ── Leitungen ─────────────────────────────────────────────────────────────
let zaunNr = 0;

async function leitung(wer) {
  const ws = new WebSocket(WS_URL);
  const l = { ws, eingang: [], closeCode: null };
  ws.on('message', (roh) => { try { l.eingang.push(JSON.parse(roh.toString())); } catch {} });
  ws.on('close', (code) => { l.closeCode = code; });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const ts = Date.now().toString();
  ws.send(JSON.stringify({
    type: 'auth', deviceId: wer.id, publicKeyJwk: wer.jwk, timestamp: ts,
    signature: await signiere(wer.priv, wer.id + 'auth' + ts),
  }));
  await bis(() => l.eingang.some((m) => m.type === 'auth_ok'), `auth_ok für ${wer.id.slice(0, 12)}`);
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

async function tritt(l, roomId) {
  const vorher = l.eingang.length;
  l.ws.send(JSON.stringify({ type: 'join', roomId, mux: true }));
  const zaun = `zaun-1698-${++zaunNr}`;
  l.ws.send(JSON.stringify({ type: 'join', roomId: zaun, mux: true }));
  await bis(() => l.closeCode !== null || l.eingang.slice(vorher).some((m) => m.room === zaun && m.type === 'joined'),
    `Zaun ${zaun}`);
  const neu = l.eingang.slice(vorher).filter((m) => m.room !== zaun);
  return {
    joined: neu.some((m) => m.type === 'joined' && m.room === roomId),
    denied: neu.some((m) => m.type === 'channel_access_denied'),
    bild: `${neu.map((m) => m.type).join(',')}|close=${l.closeCode}`,
  };
}

async function versuch(wer, roomId) {
  const l = await leitung(wer);
  const erg = await tritt(l, roomId);
  try { l.ws.close(); } catch {}
  return erg;
}

async function zaun(l, seit) {
  const z = `zaun-1698-${++zaunNr}`;
  l.ws.send(JSON.stringify({ type: 'join', roomId: z, mux: true }));
  const kam = await bis(() => l.eingang.slice(seit).some((m) => m.room === z && m.type === 'joined'), `Zaun ${z}`);
  aufbau(kam, `Zaun ${z} ist eingelaufen`);
  return l.eingang.slice(seit);
}

const nachricht = (room, id) => JSON.stringify({ _t: 'msg', room, id, text: 'hallo' });
const kam = (l, seit, id) => bis(() => l.eingang.slice(seit).some((m) => m.id === id));

/** Macht ein Haus öffentlich und stellt seine eigene Stufen-Menge ein (1714). */
function oeffentlichMitStufen(spaceId, gruenderId, stufen) {
  const jetzt = new Date().toISOString();
  db.run(`INSERT OR REPLACE INTO public_spaces (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet, fsk)
          VALUES (?, ?, ?, ?, ?, ?)`, [spaceId, `Haus ${spaceId.slice(6, 14)}`, gruenderId, jetzt, jetzt, stufen[0]]);
  db.run(`INSERT OR REPLACE INTO space_own_fsk (space_id, fsk_stufen, gesetzt_am, fsk_floor) VALUES (?, ?, ?, ?)`,
    [spaceId, JSON.stringify(stufen), jetzt, stufen[0]]);
}
function setzeStufe(wer, stufe) {
  db.run(`UPDATE user_auth SET fsk_stufe = ? WHERE device_id = ?`, [stufe, wer.id]);
}

// ── Aufbau ────────────────────────────────────────────────────────────────
for (const wer of [gruender, gruender16, verwalter, leser, entzogen, kind, draussen]) await bringOnline(wer);
await verankereHaus(BASE, KANAL_HAUS, gruender.id, schluessel(gruender));
await verankereHaus(BASE, TEEN_HAUS, gruender.id, schluessel(gruender));
await verankereHaus(BASE, KIDS_HAUS, gruender16.id, schluessel(gruender16));

const GEHEIM_ALLE = [{ channel_id: 'ch-geheim', reader_ids: [gruender.id, leser.id, entzogen.id] }];
const GEHEIM_OHNE = [{ channel_id: 'ch-geheim', reader_ids: [gruender.id, leser.id] }];
await publiziereAnwesenheitsListe(BASE, KANAL_HAUS, gruender.id, schluessel(gruender), [leser.id, entzogen.id], GEHEIM_ALLE);
await publiziereAnwesenheitsListe(BASE, TEEN_HAUS, gruender.id, schluessel(gruender), [leser.id, kind.id]);
await publiziereAnwesenheitsListe(BASE, KIDS_HAUS, gruender16.id, schluessel(gruender16), [verwalter.id, kind.id]);

oeffentlichMitStufen(TEEN_HAUS, gruender.id, [12, 16, 18]);
oeffentlichMitStufen(KIDS_HAUS, gruender16.id, [0, 6, 12]);
setzeStufe(kind, 12);

// ══ W1 — Kanal-Leserecht auf offener Leitung ═════════════════════════════
{
  const g = await leitung(gruender);
  const l = await leitung(leser);
  const e = await leitung(entzogen);
  for (const x of [g, l, e]) aufbau((await tritt(x, GEHEIM)).joined && (await tritt(x, OFFEN)).joined,
    'W1: Gründer, Leser und später Entzogener sitzen im beschränkten und im offenen Kanal');

  let seitE = e.eingang.length;
  g.ws.send(nachricht(GEHEIM, 'w1-vorher'));
  aufbau(await kam(e, seitE, 'w1-vorher'), 'W1: vor dem Entzug kommt der Rahmen beim späteren Entzogenen an');

  await publiziereAnwesenheitsListe(BASE, KANAL_HAUS, gruender.id, schluessel(gruender), [leser.id, entzogen.id], GEHEIM_OHNE);

  seitE = e.eingang.length;
  let seitL = l.eingang.length;
  g.ws.send(nachricht(GEHEIM, 'w1-nachher'));
  expect(await kam(l, seitL, 'w1-nachher'), 'W1 ANKER: der Leser bekommt den Rahmen nach der Publikation');
  const beiE = await zaun(e, seitE);
  expect(!beiE.some((m) => m.id === 'w1-nachher'),
    'W1 WIDERRUF: der Entzogene bekommt ihn auf seiner offenen Leitung NICHT mehr');

  // Senden: sein Zug erreicht niemanden. Anker vorweg auf demselben Weg.
  seitL = l.eingang.length;
  g.ws.send(nachricht(GEHEIM, 'w1-anker-senden'));
  aufbau(await kam(l, seitL, 'w1-anker-senden'), 'W1: ein Berechtigter erreicht den Leser');
  e.ws.send(nachricht(GEHEIM, 'w1-vom-entzogenen'));
  g.ws.send(nachricht(GEHEIM, 'w1-zaun-senden'));
  await kam(l, seitL, 'w1-zaun-senden');
  expect(!l.eingang.slice(seitL).some((m) => m.id === 'w1-vom-entzogenen'),
    'W1 der Entzogene kann in den beschränkten Kanal nicht mehr SENDEN');

  // Anwesenheit im beschränkten Kanal.
  const seitL3 = l.eingang.length;
  const seitE3 = e.eingang.length;
  const neu = await leitung(gruender);
  aufbau((await tritt(neu, GEHEIM)).joined, 'W1: ein zweites Gründer-Gerät tritt bei');
  expect(await bis(() => l.eingang.slice(seitL3).some((m) => m.type === 'peer_joined' && m.room === GEHEIM)),
    'W1 ANKER: der Leser sieht den Zugang');
  const beiE3 = await zaun(e, seitE3);
  expect(!beiE3.some((m) => m.type === 'peer_joined' && m.room === GEHEIM), 'W1 der Entzogene sieht den Zugang NICHT');
  try { neu.ws.close(); } catch {}

  // Gegenrichtung: im offenen Kanal desselben Hauses ist er weiter Mitglied.
  const seitE4 = e.eingang.length;
  g.ws.send(nachricht(OFFEN, 'w1-offen'));
  expect(await kam(e, seitE4, 'w1-offen'),
    'W1 GEGENRICHTUNG: im offenen Kanal bekommt er weiter alles (kein Eintrag → offen, wie an der Tür)');

  // Und an der Tür bekommt das Mitglied weiter den Grund — nicht den `4001` eines Fremden.
  const tuer = await versuch(entzogen, GEHEIM);
  expect(!tuer.joined && tuer.denied && !tuer.bild.includes('close=4001'),
    `W1 am Beitritt: \`channel_access_denied\`, dieselbe Regel wie beim Zustellen (${tuer.bild})`);

  for (const x of [g, l, e]) { try { x.ws.close(); } catch {} }
}

// ══ W2 — FSK-Untergrenze auf offener Leitung ═════════════════════════════
{
  const g = await leitung(gruender);
  const l = await leitung(leser);
  const k = await leitung(kind);
  for (const x of [g, l, k]) aufbau((await tritt(x, TEEN)).joined, 'W2: Gründer, Leser und Kind (12) sitzen im Haus {12,16,18}');

  let seitK = k.eingang.length;
  g.ws.send(nachricht(TEEN, 'w2-vorher'));
  aufbau(await kam(k, seitK, 'w2-vorher'), 'W2: mit Stufe 12 kommt der Rahmen beim Kind an');

  setzeStufe(kind, 6);

  seitK = k.eingang.length;
  const seitL = l.eingang.length;
  g.ws.send(nachricht(TEEN, 'w2-nachher'));
  expect(await kam(l, seitL, 'w2-nachher'), 'W2 ANKER: der Leser bekommt den Rahmen');
  const beiK = await zaun(k, seitK);
  expect(!beiK.some((m) => m.id === 'w2-nachher'),
    'W2 UNTERGRENZE: mit Stufe 6 bekommt das Kind auf offener Leitung nichts mehr');
  for (const x of [g, l, k]) { try { x.ws.close(); } catch {} }

  // „Neustart der App": neue Leitung, neuer Beitritt.
  const chat = await versuch(kind, TEEN);
  const meta = await versuch(kind, TEEN_META);
  expect(!chat.joined, `W2 nach dem Neustart kommt das Kind nicht wieder in den Chat (${chat.bild})`);
  expect(!meta.joined, `W2 … und nicht in die Meta-Leitung (${meta.bild})`);
  const leserWieder = await versuch(leser, TEEN);
  expect(leserWieder.joined, 'W2 ANKER: der Leser kommt über denselben Weg hinein');
}

// ══ W3 — Nach oben sperrt das Drinbleiben NICHT ══════════════════════════
{
  // Anker: die Menge {0,6,12} gilt wirklich — an der Tür `'entry'` kommt ein
  // Erwachsener von draußen nicht einmal zur Anfrage.
  const ts = Date.now();
  const r = await fetch(`${BASE}/join-request`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      user_id: draussen.id, space_id: KIDS_HAUS, gruender_id: gruender16.id, timestamp: ts,
      signature: await signiere(draussen.priv, `join-request|${draussen.id}|${KIDS_HAUS}|${gruender16.id}|${ts}`),
      user_public_key_jwk: draussen.jwk,
    }),
  });
  const antwort = await r.text();
  aufbau(r.status === 403 && antwort.includes('fsk_zu_niedrig'),
    `W3: das Kinder-Haus weist einen Erwachsenen an der Tür 'entry' ab (${r.status} ${antwort})`);

  // Und die beiden stehen wirklich über dem Fenster — sonst prüfte W3 nichts.
  const stufeVon = (wer) => db.exec(`SELECT fsk_stufe FROM user_auth WHERE device_id = ?`, [wer.id])[0]?.values[0][0];
  aufbau(stufeVon(verwalter) === 18 && stufeVon(gruender16) === 16,
    `W3: Verwalter steht auf 18, Gründer auf 16 (gemessen ${stufeVon(verwalter)} / ${stufeVon(gruender16)})`);

  const v = await leitung(verwalter);
  const g16 = await leitung(gruender16);
  const k = await leitung(kind);   // Stufe 6 aus W2 — liegt in {0,6,12}
  expect((await tritt(v, KIDS)).joined, 'W3 der Verwalter mit FSK 18 tritt dem Kinder-Haus-Chat bei');
  expect((await tritt(g16, KIDS)).joined, 'W3 der Gründer mit FSK 16 tritt dem Kinder-Haus-Chat bei');
  aufbau((await tritt(k, KIDS)).joined, 'W3: das Kind (6) sitzt im Kinder-Haus-Chat');

  const seitV = v.eingang.length;
  const seitG = g16.eingang.length;
  k.ws.send(nachricht(KIDS, 'w3-vom-kind'));
  expect(await kam(v, seitV, 'w3-vom-kind'), 'W3 der Verwalter (18) bekommt den Rahmen des Kindes');
  expect(await kam(g16, seitG, 'w3-vom-kind'), 'W3 der Gründer (16) bekommt den Rahmen des Kindes');

  const seitK = k.eingang.length;
  v.ws.send(nachricht(KIDS, 'w3-vom-verwalter'));
  g16.ws.send(nachricht(KIDS, 'w3-vom-gruender'));
  expect(await kam(k, seitK, 'w3-vom-verwalter') && await kam(k, seitK, 'w3-vom-gruender'),
    'W3 … und was die beiden senden, kommt beim Kind an');
  for (const x of [v, g16, k]) { try { x.ws.close(); } catch {} }
}

// ── Schluss ──────────────────────────────────────────────────────────────
for (const ws of liveVerbindung) { try { ws.close(); } catch {} }

console.log(`\n${ok} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
