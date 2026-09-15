// Deckblatt 1821 — der Raum eines `join` gehoert dem RAHMEN, nicht der Leitung.
//
// DER BEFUND (gemessen, 1821 Kopf; derselbe Grund im Alltag 1847): Im `join`-
// Zweig war `roomId` eine Variable der LEITUNG (`let roomId = null` vor
// `ws.on('message', async …)`), kein Wert des einzelnen Rahmens. Der Paar-Raum-
// Riegel (1378) wartet vor dem Eintreten auf den Nachweis
// (`await provenJoinDeviceId`). Die Rahmen einer Leitung laufen nebenlaeufig:
// laeuft waehrend des Wartens ein zweiter `join` an, setzt er `roomId` um — und
// der erste Rahmen tritt nach dem Warten dem Raum des ZWEITEN bei, mit dem
// Riegel-Ergebnis des ERSTEN.
//
// Das kostet zweierlei, und dieser Lauf misst beides:
//
//  * DIE LUECKE (S17): Eine Leitung schickt in EINER Welle `join <eigener
//    Paar-Raum>` mit gueltigem eigenem Nachweis und `join <fremder Paar-Raum>`
//    ohne jeden Nachweis. Der fremde wird abgewiesen — und die Leitung sitzt
//    danach trotzdem im fremden Raum und hoert das `offer` der echten Seite mit
//    (SDP, darin die IP-Adressen). Man braucht kein Konto, nur einen frisch
//    erzeugten eigenen Schluessel.
//  * DER ALLTAGS-SCHADEN (1847): Der Mux (`signaling-mux.ts`) joint beim
//    Verbinden ALLE seine Raeume in einer Welle, jeder `join` mit Nachweis. Zwei
//    eigene Paar-Raeume in einer Welle landeten beide im zweiten; der erste wurde
//    nie betreten. Das Gegenueber ist online und bekommt nichts — in keiner
//    Richtung, und geheilt hat sich das ueber keinen alltaeglichen Weg.
//
// GEMESSEN WIRD FUNKTIONAL, nicht am Rahmen allein: ob die Leitung im Raum
// wirklich sitzt, sagt erst der Verkehr. Ein `joined` ist eine Behauptung des
// Servers ueber sich selbst; ein durchgereichtes `offer` ist die Sache selbst.
// Darum steht in jedem Fall ein ANKER (jemand, der den Rahmen bekommen MUSS)
// neben der Erwartung (jemand, der ihn nicht bekommen darf) — sonst waere „X
// sieht nichts" auch dann wahr, wenn ueberhaupt nichts geflossen ist.
//
// DIE GEGENPROBE gehoert dazu: dieselben zwei Faelle mit 300 ms Abstand zwischen
// den `join`. Sie waren auf dem kaputten Stand gruen (0/5) und muessen es
// bleiben — sie trennen „die Welle ist das Problem" von „Paar-Raeume gehen gar
// nicht mehr".
//
// WO DIESER LAUF LAEUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`. In die
// kuratierte Liste von Phase 1 gehoert er NICHT: er laedt keinen App-Code und
// braucht kein `tsx`.
//
// VERLAESSLICHKEIT — gemessen, nicht geschaetzt (gegen `2bd9f8ba`, 15.09.2026).
// Der Stand steht dabei, weil eine Zahl fuer den Baum gilt, in dem sie gemessen
// wurde: landet spaeter ein fremder Commit auf `server.js`, beschreibt sie einen
// Baum, den niemand mehr hat.
//
//   * Gegen den HEILEN Stand: 10 von 10 Laeufen gruen, kein falsches Rot.
//   * Gegen den KAPUTTEN Stand (der Zweig woertlich zurueckgebaut, Gegenprobe
//     per `diff` gegen `2bd9f8ba`: nur Kommentare unterscheiden sich), 3 Laeufe:
//     jedes Mal dieselben vier Faelle rot — 1, 2, 3, 4. Die Gegenproben 5 und 6
//     blieben jedes Mal gruen. Das ist der Punkt des Laufs: nicht „Paar-Raeume
//     gehen nicht", sondern „die Welle geht nicht".
//   * Und je 3 Laeufe gegen vier weitere Mutanten, jeder vorher im Baum
//     nachgewiesen:
//
//       nur die Raum-Suche nach dem `await` faellt
//         auf die Leitungs-Variable zurueck               -> 2
//       Nachweis nicht verlangt                           -> 1
//       Mitgliedschaft im Namen nicht geprueft            -> 5
//       die Anruf-Zeile aus 1821 wieder weg               -> hier gruen,
//         (`roomId = joinRoomId` im `isSpaceCall`-Zweig)      `group-call-allowlist`
//                                                            und `space-call-sfu-token` rot
//
//     Der erste davon ist der wichtigste: er macht NUR Fall 2 rot, den
//     funktionalen. Faende dieser Lauf seine Aussage allein an den `joined`-
//     Rahmen, haette er diesen Mutanten glatt durchgelassen — die Rahmen sahen
//     unter ihm richtig aus, und die Leitung sass trotzdem im fremden Raum.
//
//   * Und EIN Mutant, der GRUEN bleiben musste und blieb (3/3): die Skalar-
//     `roomId` der Leitung wieder frueh gesetzt, waehrend die Lesestellen beim
//     Rahmen bleiben. Dieser Lauf haengt an der Bindung Rahmen↔Raum, nicht
//     daran, in welcher Zeile eine Zuweisung steht — sonst hielte er beim
//     naechsten Umbau den Deploy fuer alle auf, ohne dass etwas kaputt waere.
//
// Lauf:  node signaling-server/paar-raum-welle.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { makeIdentity } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('paar-raum-welle-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
const offeneLeitungen = [];

/** Ein Fall. Seine Leitungen werden danach IMMER geschlossen — auch bei Abbruch
 *  auf halbem Weg. Sonst erbt der naechste Fall besetzte Raeume und wird aus
 *  einem Grund rot, der mit ihm nichts zu tun hat (an 1378 nachgemessen). */
async function check(name, fn) {
  const vorher = offeneLeitungen.length;
  try { await fn(); checksOk++; console.log(`✓ ${name}`); }
  catch (err) { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); }
  finally {
    for (const l of offeneLeitungen.splice(vorher)) l.schliessen();
    await new Promise((r) => setTimeout(r, 150));
  }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`${label}: erwartet ${JSON.stringify(expected)}, bekommen ${JSON.stringify(actual)}`);
}
function assertTrue(cond, label) { if (!cond) throw new Error(label); }

// ── Werkzeug ─────────────────────────────────────────────────────────────────

const subtle = globalThis.crypto.subtle;

/** Der Eigentums-Nachweis, wie ihn der Client an jeden `join` haengt. */
async function joinProof(ident, { timestamp = Date.now().toString() } = {}) {
  const sig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, ident.priv,
    new TextEncoder().encode(ident.id + 'auth' + timestamp),
  );
  return { deviceId: ident.id, publicKeyJwk: ident.jwk, signature: sig && Buffer.from(sig).toString('base64'), timestamp };
}

/** Spiegelbild von `deriveRoomId` (src/app/auth/share.ts). */
function paarRaum(idA, idB) { return [idA, idB].sort().join(':'); }

async function leitung() {
  const ws = new WebSocket(WS_URL);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const rahmen = [];
  ws.on('message', (m) => { try { rahmen.push(JSON.parse(m.toString())); } catch {} });
  return {
    ws,
    rahmen,
    send(obj) { try { ws.send(JSON.stringify(obj)); } catch {} },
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

/**
 * Die Welle: mehrere `join` ohne einen einzigen `await` dazwischen. Genau so
 * schickt der Mux beim Verbinden alle seine Raeume — und genau daran haengt der
 * Befund. Die Nachweise sind darum VORHER fertig; ein `await` mittendrin waere
 * schon der Abstand, den die Gegenprobe absichtlich einbaut.
 */
function welle(l, rahmenListe) {
  for (const r of rahmenListe) l.send({ type: 'join', mux: true, ...r });
}

/** Beitreten und die Antwort abwarten. */
async function beitreten(l, roomId, zusatz = {}) {
  const ab = l.rahmen.length;
  l.send({ type: 'join', roomId, mux: true, ...zusatz });
  return l.warte((m) => (m.type === 'joined' || m.type === 'join_rejected') && m.room === roomId, 1500, ab);
}

/**
 * Sitzt `hoerer` wirklich in `raum`? Der `sender` (schon drin) schickt einen
 * Signaling-Rahmen mit einer eindeutigen Probe; wer ihn bekommt, ist Mitglied.
 * Das ist der Griff, den kein `joined` ersetzt.
 */
async function hoertMit(sender, hoerer, raum, probe, ms = 1200) {
  const ab = hoerer.rahmen.length;
  sender.send({ type: 'signal', room: raum, data: { sdp: probe } });
  const t = await hoerer.warte((m) => JSON.stringify(m).includes(probe), ms, ab);
  return !!t;
}

// ── Identitaeten ─────────────────────────────────────────────────────────────

const a = await makeIdentity();   // echte Seite A
const b = await makeIdentity();   // echte Seite B
const x = await makeIdentity();   // der Angreifer: kein Konto, nur ein Schluessel
const z = await makeIdentity();   // Kontakt des Angreifers (sein EIGENER Paar-Raum)
const m = await makeIdentity();   // der Mux-Nutzer
const p = await makeIdentity();   // sein erster Kontakt
const q = await makeIdentity();   // sein zweiter Kontakt

const RAUM_AB = paarRaum(a.id, b.id);   // der FREMDE Paar-Raum
const RAUM_XZ = paarRaum(x.id, z.id);   // der eigene Raum des Angreifers
const RAUM_MP = paarRaum(m.id, p.id);
const RAUM_MQ = paarRaum(m.id, q.id);

// Die Staffel: 16 eigene Paar-Raeume in einer Welle (1847: 1 von 16 bereit).
const staffelKontakte = [];
for (let i = 0; i < 16; i++) staffelKontakte.push(await makeIdentity());
const STAFFEL = staffelKontakte.map((k) => paarRaum(m.id, k.id));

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

  // ══ Fall 1: die Luecke — ein fremder Raum in derselben Welle ═══════════════

  await check('1 der eigene Raum in einer Welle traegt nicht in den fremden', async () => {
    const lX = await leitung(); offeneLeitungen.push(lX);
    const nachweis = await joinProof(x);
    // EINE Welle: der eigene Raum MIT Nachweis, der fremde OHNE. Auf dem
    // kaputten Stand kam `join_rejected:AB/proof_required` — und danach
    // `joined:AB`.
    welle(lX, [
      { roomId: RAUM_XZ, ...nachweis },
      { roomId: RAUM_AB },
    ]);

    // ANKER: der eigene Raum geht durch. Ohne ihn waere dieser Fall auch dann
    // gruen, wenn der Riegel einfach jeden Beitritt abwiese.
    const eigen = await lX.warte((m) => m.type === 'joined' && m.room === RAUM_XZ, 2000);
    assertTrue(!!eigen, '1 ANKER: der eigene Paar-Raum wird betreten');

    const abgewiesen = await lX.warte((m) => m.type === 'join_rejected' && m.room === RAUM_AB, 2000);
    assertEq(abgewiesen?.reason, 'proof_required', '1 der fremde Raum wird abgewiesen, mit Grund');

    const eingeschmuggelt = await lX.warte((m) => m.type === 'joined' && m.room === RAUM_AB, 1200);
    assertEq(eingeschmuggelt, null, '1 und es kommt KEIN joined fuer den fremden Raum hinterher');
  });

  await check('2 und er hoert das Signaling des fremden Paares nicht', async () => {
    const lX = await leitung(); offeneLeitungen.push(lX);
    const nachweis = await joinProof(x);
    welle(lX, [{ roomId: RAUM_XZ, ...nachweis }, { roomId: RAUM_AB }]);
    await lX.warte((m) => m.type === 'joined' && m.room === RAUM_XZ, 2000);

    const lA = await leitung(); offeneLeitungen.push(lA);
    const lB = await leitung(); offeneLeitungen.push(lB);
    assertEq((await beitreten(lA, RAUM_AB, await joinProof(a)))?.type, 'joined', '2 A ist in seinem Raum');
    assertEq((await beitreten(lB, RAUM_AB, await joinProof(b)))?.type, 'joined', '2 B ist in seinem Raum');

    // ANKER ZUERST: dass ueberhaupt etwas fliesst.
    assertTrue(await hoertMit(lA, lB, RAUM_AB, 'WELLE-ANKER-OFFER', 2000),
      '2 ANKER: die echte Gegenseite bekommt das offer');
    assertEq(await hoertMit(lA, lX, RAUM_AB, 'WELLE-FREMD-OFFER'), false,
      '2 der Angreifer bekommt es nicht');
  });

  // ══ Fall 3: der Alltags-Schaden — zwei eigene Raeume in einer Welle ════════

  await check('3 zwei eigene Paar-Raeume in einer Welle werden BEIDE betreten', async () => {
    const lM = await leitung(); offeneLeitungen.push(lM);
    const nachweis = await joinProof(m);
    welle(lM, [
      { roomId: RAUM_MP, ...nachweis },
      { roomId: RAUM_MQ, ...nachweis },
    ]);

    const j1 = await lM.warte((mm) => mm.type === 'joined' && mm.room === RAUM_MP, 2000);
    const j2 = await lM.warte((mm) => mm.type === 'joined' && mm.room === RAUM_MQ, 2000);
    assertTrue(!!j1, '3 joined fuer den ERSTEN Raum');
    assertTrue(!!j2, '3 joined fuer den ZWEITEN Raum');

    // Und funktional: beide Gegenueber erreichen ihn wirklich. Auf dem kaputten
    // Stand war der erste Raum nie betreten — das Gegenueber war online und
    // bekam in keiner Richtung etwas.
    const lP = await leitung(); offeneLeitungen.push(lP);
    const lQ = await leitung(); offeneLeitungen.push(lQ);
    assertEq((await beitreten(lP, RAUM_MP, await joinProof(p)))?.type, 'joined', '3 P ist drin');
    assertEq((await beitreten(lQ, RAUM_MQ, await joinProof(q)))?.type, 'joined', '3 Q ist drin');
    assertTrue(await hoertMit(lP, lM, RAUM_MP, 'WELLE-MP-OFFER', 2000), '3 der erste Raum traegt Verkehr');
    assertTrue(await hoertMit(lQ, lM, RAUM_MQ, 'WELLE-MQ-OFFER', 2000), '3 der zweite Raum traegt Verkehr');
  });

  await check('4 die Staffel: 16 eigene Paar-Raeume in einer Welle, alle 16 bereit', async () => {
    const lM = await leitung(); offeneLeitungen.push(lM);
    const nachweis = await joinProof(m);
    welle(lM, STAFFEL.map((raum) => ({ roomId: raum, ...nachweis })));

    const fehlend = [];
    for (const raum of STAFFEL) {
      const j = await lM.warte((mm) => mm.type === 'joined' && mm.room === raum, 3000);
      if (!j) fehlend.push(raum);
    }
    assertEq(fehlend.length, 0, `4 kein Raum bleibt ohne Antwort (offen: ${fehlend.length} von ${STAFFEL.length})`);

    // Eine Stichprobe funktional — der ERSTE der Welle, denn genau der fiel
    // heraus (1847: 1 von 16 bereit, und das war der letzte).
    const lK = await leitung(); offeneLeitungen.push(lK);
    assertEq((await beitreten(lK, STAFFEL[0], await joinProof(staffelKontakte[0])))?.type, 'joined', '4 der Kontakt ist drin');
    assertTrue(await hoertMit(lK, lM, STAFFEL[0], 'WELLE-STAFFEL-OFFER', 2000),
      '4 der ERSTE Raum der Welle traegt Verkehr');
  });

  // ══ Gegenprobe: mit Abstand war beides schon vorher heil ══════════════════

  await check('5 Gegenprobe — mit 300 ms Abstand bleibt der fremde Raum zu', async () => {
    const lX = await leitung(); offeneLeitungen.push(lX);
    assertEq((await beitreten(lX, RAUM_XZ, await joinProof(x)))?.type, 'joined', '5 der eigene Raum geht');
    await new Promise((r) => setTimeout(r, 300));
    const antwort = await beitreten(lX, RAUM_AB);
    assertEq(antwort?.type, 'join_rejected', '5 der fremde Raum bleibt zu');
    // `not_a_member`, nicht `proof_required`: der Nachweis aus dem ersten `join`
    // gilt auf dieser Leitung weiter (eine Unterschrift, viele Raeume) — er
    // traegt nur nicht in einen Raum, in dem die Kennung nicht vorkommt.
    assertEq(antwort?.reason, 'not_a_member', '5 und zwar am Namen, nicht am fehlenden Nachweis');
  });

  await check('6 Gegenprobe — mit 300 ms Abstand gehen zwei eigene Raeume', async () => {
    const lM = await leitung(); offeneLeitungen.push(lM);
    const nachweis = await joinProof(m);
    assertEq((await beitreten(lM, RAUM_MP, nachweis))?.type, 'joined', '6 erster Raum');
    await new Promise((r) => setTimeout(r, 300));
    assertEq((await beitreten(lM, RAUM_MQ, nachweis))?.type, 'joined', '6 zweiter Raum');
  });

} catch (err) {
  console.error('FEHLER:', err);
  failed = true;
} finally {
  for (const l of offeneLeitungen) l.schliessen();
  server.kill();
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(`\n${checksOk} ok, ${checksFail} fehlgeschlagen`);
if (failed || checksFail > 0) process.exit(1);
