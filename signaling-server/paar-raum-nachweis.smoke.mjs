// Deckblatt 1378 — in den Signaling-Raum zweier Menschen kommt kein Dritter mehr.
//
// DER BEFUND (Tester, live auf dev gemessen): Ein Paar-Raum heisst `<idA>:<idB>`
// — beide Aregoland-Kennungen, sortiert, mit `:` verbunden (`deriveRoomId`). Er
// traegt keinen Sonder-Praefix und lief darum durch den allgemeinen `join`-Zweig,
// der GAR NICHTS verlangte. Drei anonyme Verbindungen auf denselben Raum:
//
//   X (fremd)  -> joined, peers: 1        der Fremde sitzt drin
//   A (echt)   -> joined, peers: 2        der Raum ist jetzt voll
//   B (echt)   -> CLOSED 1008 "Room full" die echte Gegenseite kommt nicht rein
//   X empfaengt danach den Signaling-Rahmen von A, woertlich.
//
// Drei Sachen auf einmal: ein Fremder sperrt zwei Menschen aus (das Raum-Limit
// ist 2, und die Zombie-Verdraengung wirft nur Sockets DERSELBEN `selfId`), er
// liest das Signaling mit (SDP/ICE, darin die IP-Adressen — der Inhalt bleibt
// E2E verschluesselt, S1 haelt), und `joined.peers` sagt ihm, ob dieses Paar
// gerade eine offene Leitung hat. Der Raumname IST die Beziehung.
//
// Grundsaetze: **S17** (was ein Aufrufer ueber sich behauptet, gilt nicht — hier
// behauptete er nicht einmal etwas), **R11/S2** (die Beziehung steht im Klartext
// auf der Leitung), **P14** (die ausgesperrte Seite sah nur „voll").
//
// DIE ZWEITE FAMILIE (CEO 1378c, aus der Messung 1531x): `dsrtc:`/`nbrtc:` —
// Geraete-Abgleich und Nest-Byte-Transport. Dieselbe Tuer, derselbe Befund („er
// ist ohne jeden Ausweis hineingekommen"), aber der Name ist ein Hash: der
// Server kann ihn nicht auflesen. Dort gilt die Regel darum eine Ebene hoeher —
// in einem solchen Raum duerfen nur Geraete DESSELBEN Kontos sitzen. Ein blosser
// Eigentums-Nachweis traegt da nicht: ein aus dem Konto entferntes Geraet weist
// seine eigene Kennung tadellos nach und behaelt den `eudi_hash`, mit dem der
// Raumname gerechnet wird (1531b).
//
// WO DIESER LAUF LAEUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`. In die
// kuratierte Liste von Phase 1 gehoert er NICHT: er laedt keinen App-Code und
// braucht kein `tsx`.
//
// VERLAESSLICHKEIT — gemessen, nicht geschaetzt (gegen `3a031315`, 05.09.2026).
// Der Stand steht dabei, weil eine Zahl fuer den Baum gilt, in dem sie gemessen
// wurde: landet spaeter ein fremder Commit auf `server.js`, beschreibt sie einen
// Baum, den niemand mehr hat.
//
//   * Gegen den HEILEN Stand: 10 von 10 Laeufen gruen, kein falsches Rot.
//   * Gegen den KAPUTTEN Stand: 15 Mutanten, jeder VOR dem Lauf im Baum
//     nachgewiesen (ein Mutant, der gar nicht greift, meldet sonst „alles
//     gruen"), je 3 Laeufe, jedes Mal dieselben Faelle:
//
//       Tor ganz aus                                  -> 14 von 18 rot
//       Mitgliedschaft im Namen nicht geprueft        -> 2, 4, 5, 6, 9
//       fremder Schluessel darf die Kennung nehmen    -> 8
//       Replay-Fenster weg                            -> 7
//       opaker Raum: nur Nachweis, keine Zugehoerigkeit -> 13, 15, 16, 17, 18
//       Anwesende nicht verglichen                    -> 15, 16
//       eigenes Konto nicht verlangt                  -> 13, 17, 18
//       Paar-Raum-Erkennung ohne ID-Form              -> 3, 4, 5, 9, 10, 14-18
//       Merker als Freibrief auf jede Kennung         -> 9
//       Abweisung ohne Grund                          -> 9 von 18
//       Abweisung stumm                               -> 13 von 18
//       `nbrtc:` faellt aus der Regel                 -> 16
//       Abweisung kappt die Leitung                   -> 1, 9
//       abgewiesener Beitritt darf trotzdem senden    -> 5
//
//   * Und EIN Mutant, der GRUEN bleiben musste und blieb (3/3): alle drei neuen
//     Bezeichner durchgaengig umbenannt. Dieser Lauf haengt an der Antwort auf
//     der Leitung, nicht an Namen im Quelltext — sonst hielte er beim naechsten
//     Umbau den Deploy fuer alle auf, ohne dass etwas kaputt waere.
//
// JEDER FALL AUSSER 11 IST DAMIT VON MINDESTENS EINEM MUTANTEN ROT GEMACHT
// WORDEN. Fall 11 ist die Vorbedingung (Konten anlegen) und hat keinen eigenen
// Mutanten: er ist der Anker, an dem die dsrtc-Faelle darunter haengen — bricht
// er, brechen sie mit.
//
// Lauf:  node signaling-server/paar-raum-nachweis.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { makeIdentity, signIdentityLink, signIdentityUnlink, lineProof } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('paar-raum-nachweis-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
/** Alle offenen Leitungen — jeder Fall raeumt am Ende SEINE wieder ab. */
const offeneLeitungen = [];

/**
 * Ein Fall. Die Leitungen, die er geoeffnet hat, werden danach IMMER geschlossen
 * — auch wenn er auf halbem Weg abbricht.
 *
 * Ohne dieses `finally` erbte der naechste Fall die Leitungen eines
 * gescheiterten: seine Raeume waren noch besetzt, und er wurde aus einem Grund
 * rot, der mit ihm nichts zu tun hat. An Mutant M15 gemessen — dort riss ein
 * roter Fall 5 den Fall 9 mit, und die zweite rote Zeile sah aus wie ein zweiter
 * Befund. Ein Lauf soll sagen, was kaputt ist, nicht was daneben stand.
 */
async function check(name, fn) {
  const vorher = offeneLeitungen.length;
  try { await fn(); checksOk++; console.log(`✓ ${name}`); }
  catch (err) { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); }
  finally {
    for (const l of offeneLeitungen.splice(vorher)) l.schliessen();
    // Dem Server einen Moment lassen, die Raeume wirklich zu leeren.
    await new Promise((r) => setTimeout(r, 150));
  }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: erwartet ${JSON.stringify(expected)}, bekommen ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }

// ── Werkzeug ─────────────────────────────────────────────────────────────────

/**
 * Der Eigentums-Nachweis, wie ihn der Client an jeden `join` haengt. 2955bs:
 * an die Leitung `l` gebunden (auth_v 3, Zweck `join`) — er wird auf DER
 * Leitung gebaut, ueber die der `join` geht. `signer` unterschreibt fuer die
 * Kennung von `ident` (Fall 8: fremder Schluessel, behauptete Kennung).
 */
async function joinProof(l, ident, { timestamp = Date.now().toString(), signer = ident } = {}) {
  return lineProof(l.ws, { id: ident.id, jwk: signer.jwk, priv: signer.priv }, 'join', { timestamp });
}

/** Spiegelbild von `deriveRoomId` (src/app/auth/share.ts). */
function paarRaum(idA, idB) { return [idA, idB].sort().join(':'); }

/**
 * Eine Leitung, die alles mitschreibt, was hereinkommt. Bewusst OHNE Auto-Join:
 * jeder Fall schickt seinen `join` selbst, damit der Rahmen im Fall sichtbar ist.
 */
async function leitung() {
  const ws = new WebSocket(WS_URL);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const rahmen = [];
  ws.on('message', (m) => { try { rahmen.push(JSON.parse(m.toString())); } catch {} });
  let zu = null;
  ws.on('close', (code, grund) => { zu = { code, grund: String(grund || '') }; });
  return {
    ws,
    rahmen,
    get zu() { return zu; },
    send(obj) { try { ws.send(JSON.stringify(obj)); } catch {} },
    /**
     * Wartet, bis ein passender Rahmen da ist — oder gibt nach `ms` auf.
     *
     * `ab` ist der Punkt, ab dem gesucht wird. Ohne ihn fand die Suche den
     * ERSTEN je empfangenen Treffer, und zwei Anlaeufe auf denselben Raum
     * lieferten beide die Antwort des ersten — der zweite Fall haette dann eine
     * Aussage ueber den ersten gemacht und sie fuer seine eigene gehalten.
     */
    async warte(pruef, ms = 1500, ab = 0) {
      const ende = Date.now() + ms;
      while (Date.now() < ende) {
        const t = rahmen.slice(ab).find(pruef);
        if (t) return t;
        await new Promise((r) => setTimeout(r, 25));
      }
      return null;
    },
    schliessen() { try { ws.close(); } catch {} },
  };
}

/** Beitreten und die Antwort abwarten: `joined`, `join_rejected` oder nichts. */
async function beitreten(l, roomId, zusatz = {}) {
  const ab = l.rahmen.length;
  l.send({ type: 'join', roomId, mux: true, ...zusatz });
  return l.warte((m) => (m.type === 'joined' || m.type === 'join_rejected') && m.room === roomId, 1500, ab);
}

async function post(pfad, body) {
  const r = await fetch(BASE + pfad, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let json = null;
  try { json = await r.json(); } catch {}
  return { status: r.status, json };
}

// ── Identitaeten ─────────────────────────────────────────────────────────────

const a = await makeIdentity();      // echte Seite A
const b = await makeIdentity();      // echte Seite B
const c = await makeIdentity();      // zweiter Kontakt von A (fuer „eine Unterschrift, viele Raeume")
const x = await makeIdentity();      // Fremder MIT gueltigem eigenem Nachweis
const RAUM_AB = paarRaum(a.id, b.id);
const RAUM_AC = paarRaum(a.id, c.id);

// Geraete-Abgleich: zwei Geraete EINES Kontos, ein Geraet eines FREMDEN Kontos,
// und eines, das aus dem Konto ENTFERNT wird.
const EUDI = 'eudi-hash-1378-konto-eins';
const EUDI_FREMD = 'eudi-hash-1378-konto-zwei';
const g1 = await makeIdentity();
const g2 = await makeIdentity();
const gFremd = await makeIdentity();
const gRaus = await makeIdentity();
const ohneKonto = await makeIdentity();
const DSRTC = 'dsrtc:1378paarhashplatzhalterAAAA';
const NBRTC = 'nbrtc:1378paarhashplatzhalterBBBB';

// ── Server starten ───────────────────────────────────────────────────────────

const server = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: String(TEST_PORT), NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const serverFehler = [];
server.stderr?.on('data', (d) => serverFehler.push(String(d)));

async function waitForReady() {
  const ende = Date.now() + 15_000;
  while (Date.now() < ende) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Server nicht bereit auf ${TEST_PORT}\n${serverFehler.join('')}`);
}

let failed = false;
try {
  await waitForReady();

  // ══ Menschen-Paar-Raum ═════════════════════════════════════════════════════

  await check('1 anonym kommt in einen Paar-Raum NICHT hinein', async () => {
    const anon = await leitung(); offeneLeitungen.push(anon);
    const antwort = await beitreten(anon, RAUM_AB);
    assertEq(antwort?.type, 'join_rejected', '1 anonymer Beitritt abgewiesen');
    assertEq(antwort?.reason, 'proof_required', '1 mit Grund, nicht stumm');
    // P14: die Leitung bleibt stehen. Ein gekapptes Kabel waere bei einer
    // Mux-Leitung der Abriss ALLER uebrigen Raeume — und die Ablehnung soll
    // ankommen, nicht mit dem Socket sterben.
    //
    // Gemessen wird das an einer ANTWORT, nicht am Fehlen eines `close`. Ein
    // `close` kommt asynchron: „noch kein close gesehen" war in einem von drei
    // Laeufen auch dann wahr, wenn der Server die Leitung sehr wohl kappte (an
    // Mutant M14 nachgemessen). Ein Pong dagegen kann nur eine lebende Leitung
    // schicken.
    const ab = anon.rahmen.length;
    anon.send({ type: 'ping' });
    const pong = await anon.warte((m) => m.type === 'pong', 1500, ab);
    assertTrue(!!pong, '1 die Leitung bleibt offen (antwortet noch)');
  });

  await check('2 ein Fremder MIT eigenem Nachweis kommt nicht hinein', async () => {
    const l = await leitung(); offeneLeitungen.push(l);
    const antwort = await beitreten(l, RAUM_AB, await joinProof(l, x));
    assertEq(antwort?.type, 'join_rejected', '2 abgewiesen');
    assertEq(antwort?.reason, 'not_a_member', '2 Grund: steht nicht im Namen');
  });

  await check('3 die zwei echten Seiten finden sich', async () => {
    const lA = await leitung(); offeneLeitungen.push(lA);
    const lB = await leitung(); offeneLeitungen.push(lB);
    const jA = await beitreten(lA, RAUM_AB, await joinProof(lA, a));
    assertEq(jA?.type, 'joined', '3 A ist drin');
    const jB = await beitreten(lB, RAUM_AB, await joinProof(lB, b));
    assertEq(jB?.type, 'joined', '3 B ist drin');
    assertEq(jB?.peers, 2, '3 der Raum hat genau die zwei');
    lA.schliessen(); lB.schliessen();
  });

  await check('4 ein Fremder kann die zwei nicht aussperren', async () => {
    // Der Angriff in seiner gemessenen Reihenfolge: der Fremde ZUERST, dann die
    // zwei echten. Vorher besetzte er den zweiten Platz und B bekam „Room full".
    const RAUM4 = paarRaum(a.id, b.id);
    const lX = await leitung(); offeneLeitungen.push(lX);
    const abgewiesen = await beitreten(lX, RAUM4, await joinProof(lX, x));
    assertEq(abgewiesen?.type, 'join_rejected', '4 der Fremde kommt nicht hinein');
    const lA = await leitung(); offeneLeitungen.push(lA);
    const lB = await leitung(); offeneLeitungen.push(lB);
    assertEq((await beitreten(lA, RAUM4, await joinProof(lA, a)))?.type, 'joined', '4 A trotzdem drin');
    const jB = await beitreten(lB, RAUM4, await joinProof(lB, b));
    assertEq(jB?.type, 'joined', '4 B trotzdem drin — der Platz war nie besetzt');
    assertEq(jB?.peers, 2, '4 und der Raum hat genau die zwei');
    lA.schliessen(); lB.schliessen();
  });

  await check('5 der Abgewiesene sieht das Signaling nicht', async () => {
    const RAUM5 = paarRaum(a.id, b.id);
    const lX = await leitung(); offeneLeitungen.push(lX);
    await beitreten(lX, RAUM5, await joinProof(lX, x));
    const lA = await leitung(); offeneLeitungen.push(lA);
    const lB = await leitung(); offeneLeitungen.push(lB);
    await beitreten(lA, RAUM5, await joinProof(lA, a));
    await beitreten(lB, RAUM5, await joinProof(lB, b));
    lA.send({ type: 'signal', room: RAUM5, data: { sdp: 'TEST-OFFER-PROBE' } });
    // ANKER ZUERST: dass B den Rahmen bekommt. Ohne ihn waere „X sieht nichts"
    // auch dann wahr, wenn ueberhaupt nichts geflossen ist — ein Nichts, das wie
    // ein Riegel aussieht.
    const beiB = await lB.warte((m) => JSON.stringify(m).includes('TEST-OFFER-PROBE'), 2000);
    assertTrue(!!beiB, '5 ANKER: die echte Gegenseite bekommt den Rahmen');
    const beiX = await lX.warte((m) => JSON.stringify(m).includes('TEST-OFFER-PROBE'), 800);
    assertEq(beiX, null, '5 der Abgewiesene bekommt ihn nicht');

    // Und die andere Haelfte, die 1273 an den Haus-Raeumen schon gekostet hat:
    // Lesen und Senden sind zwei Sachen. Ein abgewiesener Beitritt landet nie in
    // `ws._rooms`, und daran haengt der Relay — wer nicht drin ist, spricht auch
    // nicht hinein.
    //
    // OHNE `room`-Feld, und das ist der Punkt. Ein Absender, der das Feld
    // weglaesst (der Alt-Weg: eine Leitung, ein Raum), faellt auf die
    // Skalar-`roomId` der Leitung zurueck. Die trug bis 1821 den Raum des
    // zuletzt VERSUCHTEN Beitritts — auch eines abgewiesenen, und schon bevor
    // irgendein Riegel gelaufen war. Seit 1821 wird sie erst im selben Griff
    // wie `room.add(ws)` gesetzt, also nur bei einem wirklich vollzogenen
    // Beitritt; dieser Fall haelt trotzdem, denn der Riegel, an dem er haengt,
    // ist `ws._rooms` — und der galt vorher wie nachher. Ein Rahmen MIT `room`
    // misst hier nichts: den haelt schon die Mux-Adressierungs-Regel auf, auch
    // ohne `ws._rooms`.
    lX.send({ type: 'signal', data: { sdp: 'FREMD-OFFER-ALT' } });
    lX.send({ type: 'signal', room: RAUM5, data: { sdp: 'FREMD-OFFER-MUX' } });
    const eingeschmuggelt = await lB.warte((m) => JSON.stringify(m).includes('FREMD-OFFER-'), 800);
    assertEq(eingeschmuggelt, null, '5 und er kann auch nicht hineinsprechen');
    lA.schliessen(); lB.schliessen();
  });

  await check('6 der Abgewiesene erfaehrt nicht, ob das Paar verbunden ist', async () => {
    // Der dritte Befund: `joined.peers` war eine Beziehungs-Auskunft. Wer
    // abgewiesen wird, bekommt gar kein `joined` — und die Ablehnung traegt
    // keine Zahl.
    const lX = await leitung(); offeneLeitungen.push(lX);
    const antwort = await beitreten(lX, RAUM_AB, await joinProof(lX, x));
    assertEq(antwort?.type, 'join_rejected', '6 abgewiesen');
    assertEq(antwort?.peers, undefined, '6 die Absage nennt keine Anwesenden');
    assertEq(lX.rahmen.some((m) => m.type === 'joined'), false, '6 gar kein joined');
  });

  await check('7 ein abgelaufener Nachweis traegt nicht', async () => {
    const l = await leitung(); offeneLeitungen.push(l);
    const alt = await joinProof(l, a, { timestamp: String(Date.now() - 6 * 60 * 1000) });
    const antwort = await beitreten(l, RAUM_AB, alt);
    assertEq(antwort?.type, 'join_rejected', '7 abgewiesen');
    assertEq(antwort?.reason, 'proof_required', '7 als fehlender Nachweis, nicht als Fremder');
  });

  await check('8 ein fremder Schluessel kann die Kennung nicht beanspruchen', async () => {
    // S17 in seiner schaerfsten Form: X unterschreibt sauber, nennt sich aber A.
    // Die Kennung IST der Fingerabdruck des Schluessels — das faellt auf.
    const l = await leitung(); offeneLeitungen.push(l);
    const gefaelscht = await joinProof(l, a, { signer: x });
    const antwort = await beitreten(l, RAUM_AB, gefaelscht);
    assertEq(antwort?.type, 'join_rejected', '8 abgewiesen');
    assertEq(antwort?.reason, 'proof_required', '8 der Nachweis zaehlt nicht');
  });

  await check('9 eine Unterschrift, viele Raeume — aber nur die eigene Kennung', async () => {
    // Der Mux traegt viele Raeume auf EINER Leitung. Nach einem geprueften Join
    // darf derselbe Nachweis die uebrigen tragen; sonst kostete jeder Raum bei
    // einem Schluessel mit Antippen ein eigenes Antippen.
    const l = await leitung(); offeneLeitungen.push(l);
    assertEq((await beitreten(l, RAUM_AB, await joinProof(l, a)))?.type, 'joined', '9 erster Raum mit Nachweis');
    assertEq((await beitreten(l, RAUM_AC))?.type, 'joined', '9 zweiter Raum ohne — dieselbe Leitung');
    // Und die Gegenprobe, ohne die der Merker ein Schluepfloch waere: dieselbe
    // Leitung kommt damit NICHT in einen Raum, in dem A nicht vorkommt.
    const fremderRaum = paarRaum(b.id, x.id);
    const fremd = await beitreten(l, fremderRaum);
    assertEq(fremd?.type, 'join_rejected', '9 aber nicht in einen fremden Raum');
    assertEq(fremd?.reason, 'not_a_member', '9 dort gilt weiter die nachgewiesene Kennung');
    // Und der Merker darf kein Schluepfloch sein: dieselbe Leitung behauptet
    // jetzt, B zu sein — in einem Raum, in dem B wirklich vorkommt. Ohne frische
    // Unterschrift traegt das nicht, sonst waere „einmal nachgewiesen" ein
    // Freibrief auf jede andere Kennung (**S17**).
    const gelogen = await beitreten(l, fremderRaum, { deviceId: b.id });
    assertEq(gelogen?.type, 'join_rejected', '9 und keine fremde Kennung auf Zuruf');
    assertEq(gelogen?.reason, 'proof_required', '9 sie wird frisch geprueft, nicht geglaubt');
    l.schliessen();
  });

  await check('10 die Regel ist nicht zu breit — anonyme Raeume bleiben anonym', async () => {
    // Die Lehre aus 1273 (R5b): ein neuer Riegel, der zu weit greift, wirft die
    // eigenen Leute raus. `cal-sub:<token>` ist absichtlich nie angemeldet
    // (Kalender-Abo), und `inbox:<fremde Id>` ist der Zustellweg JEDES Absenders.
    const l = await leitung(); offeneLeitungen.push(l);
    assertEq((await beitreten(l, 'cal-sub:1378-token-abc'))?.type, 'joined', '10 cal-sub bleibt offen');
    assertEq((await beitreten(l, `inbox:${b.id}`))?.type, 'joined', '10 inbox eines Fremden bleibt offen');
    assertEq((await beitreten(l, 'muxspec-a:ra'))?.type, 'joined', '10 ein Nicht-Kennungs-Paar bleibt offen');
    l.schliessen();
  });

  // ══ Geraete-Abgleich (`dsrtc:` / `nbrtc:`) ═════════════════════════════════

  await check('11 Konten anlegen (Vorbedingung fuer alles Weitere)', async () => {
    assertEq((await post('/identity/link', await signIdentityLink(g1, EUDI, { device_name: 'Handy' }))).status, 200, '11 g1 verknuepft');
    assertEq((await post('/identity/link', await signIdentityLink(g2, EUDI, { device_name: 'Tablet' }))).status, 200, '11 g2 verknuepft');
    assertEq((await post('/identity/link', await signIdentityLink(gRaus, EUDI, { device_name: 'Alt-PC' }))).status, 200, '11 gRaus verknuepft');
    assertEq((await post('/identity/link', await signIdentityLink(gFremd, EUDI_FREMD, { device_name: 'Fremd' }))).status, 200, '11 gFremd im anderen Konto');
  });

  await check('12 anonym kommt in einen dsrtc-Raum nicht hinein', async () => {
    const l = await leitung(); offeneLeitungen.push(l);
    const antwort = await beitreten(l, DSRTC);
    assertEq(antwort?.type, 'join_rejected', '12 abgewiesen');
    assertEq(antwort?.reason, 'proof_required', '12 mit Grund');
  });

  await check('13 ein nachgewiesenes Geraet OHNE Konto kommt nicht hinein', async () => {
    // Ein blosser Eigentums-Nachweis traegt hier nicht — der Raumname sagt dem
    // Server nichts, also fragt er nach der Zugehoerigkeit.
    const l = await leitung(); offeneLeitungen.push(l);
    const antwort = await beitreten(l, DSRTC, await joinProof(l, ohneKonto));
    assertEq(antwort?.type, 'join_rejected', '13 abgewiesen');
    assertEq(antwort?.reason, 'not_a_member', '13 Grund: kein Konto, keine Geschwister');
  });

  await check('14 zwei Geraete DESSELBEN Kontos treffen sich', async () => {
    const l1 = await leitung(); offeneLeitungen.push(l1);
    const l2 = await leitung(); offeneLeitungen.push(l2);
    assertEq((await beitreten(l1, DSRTC, await joinProof(l1, g1)))?.type, 'joined', '14 g1 drin');
    const j2 = await beitreten(l2, DSRTC, await joinProof(l2, g2));
    assertEq(j2?.type, 'joined', '14 g2 drin');
    assertEq(j2?.peers, 2, '14 beide im Raum');
    l1.schliessen(); l2.schliessen();
  });

  await check('15 ein Geraet eines FREMDEN Kontos kommt nicht dazu', async () => {
    const l1 = await leitung(); offeneLeitungen.push(l1);
    assertEq((await beitreten(l1, DSRTC, await joinProof(l1, g1)))?.type, 'joined', '15 ANKER: g1 sitzt drin');
    const lf = await leitung(); offeneLeitungen.push(lf);
    const antwort = await beitreten(lf, DSRTC, await joinProof(lf, gFremd));
    assertEq(antwort?.type, 'join_rejected', '15 abgewiesen');
    assertEq(antwort?.reason, 'not_a_member', '15 Grund: anderes Konto');
    l1.schliessen();
  });

  await check('16 dasselbe fuer nbrtc (Nest-Byte-Transport)', async () => {
    const l1 = await leitung(); offeneLeitungen.push(l1);
    assertEq((await beitreten(l1, NBRTC, await joinProof(l1, g1)))?.type, 'joined', '16 ANKER: g1 sitzt drin');
    const lf = await leitung(); offeneLeitungen.push(lf);
    assertEq((await beitreten(lf, NBRTC, await joinProof(lf, gFremd)))?.type, 'join_rejected', '16 Fremder abgewiesen');
    const l2 = await leitung(); offeneLeitungen.push(l2);
    assertEq((await beitreten(l2, NBRTC, await joinProof(l2, g2)))?.type, 'joined', '16 Geschwister kommt durch');
    l1.schliessen(); l2.schliessen();
  });

  await check('17 das ENTFERNTE Geschwister kommt nicht mehr hinein', async () => {
    // Der Fall aus 1531x/1378c und der eigentliche Grund, warum ein blosser
    // Eigentums-Nachweis hier nicht genuegt: der Nachweis dieses Geraets bleibt
    // gueltig, und den `eudi_hash`, aus dem der Raumname gerechnet wird, behaelt
    // es auch. Nur seine Zugehoerigkeit ist weg.
    //
    // ANKER ZUERST: solange es dazugehoert, kommt es hinein. Ohne diese Zeile
    // waere „es kommt nicht hinein" auch dann wahr, wenn der Nachweis aus einem
    // ganz anderen Grund nicht traegt.
    const vorher = await leitung(); offeneLeitungen.push(vorher);
    assertEq((await beitreten(vorher, DSRTC, await joinProof(vorher, gRaus)))?.type, 'joined', '17 ANKER: als Mitglied kommt es hinein');
    vorher.schliessen();

    const weg = await post('/identity/unlink', await signIdentityUnlink(g1, EUDI, gRaus.id));
    assertEq(weg.status, 200, '17 aus dem Konto entfernt');

    const nachher = await leitung(); offeneLeitungen.push(nachher);
    const antwort = await beitreten(nachher, DSRTC, await joinProof(nachher, gRaus));
    assertEq(antwort?.type, 'join_rejected', '17 danach abgewiesen');
    assertEq(antwort?.reason, 'not_a_member', '17 Grund: gehoert nicht mehr dazu');
  });

  await check('18 und es kann den Platz seiner Geschwister nicht besetzen', async () => {
    // Die andere Haelfte desselben Befundes: nicht nur mitlesen, auch aussperren.
    // Der Entfernte zuerst, dann die zwei echten Geraete.
    const RAUM18 = 'dsrtc:1378paarhashplatzhalterCCCC';
    const lRaus = await leitung(); offeneLeitungen.push(lRaus);
    assertEq((await beitreten(lRaus, RAUM18, await joinProof(lRaus, gRaus)))?.type, 'join_rejected', '18 der Entfernte kommt nicht hinein');
    const l1 = await leitung(); offeneLeitungen.push(l1);
    const l2 = await leitung(); offeneLeitungen.push(l2);
    assertEq((await beitreten(l1, RAUM18, await joinProof(l1, g1)))?.type, 'joined', '18 g1 trotzdem drin');
    const j2 = await beitreten(l2, RAUM18, await joinProof(l2, g2));
    assertEq(j2?.type, 'joined', '18 g2 trotzdem drin — der Platz war nie besetzt');
    assertEq(j2?.peers, 2, '18 und der Raum hat genau die zwei');
    l1.schliessen(); l2.schliessen();
  });
} catch (err) {
  failed = true;
  console.error('✗ Lauf abgebrochen —', err?.stack || err);
} finally {
  for (const l of offeneLeitungen) l.schliessen();
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 250));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(`\n${checksOk} ok, ${checksFail} fehlgeschlagen`);
process.exit(failed || checksFail > 0 ? 1 : 0);
