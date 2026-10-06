// Deckblatt 1831 — ein Nein kommt sofort, und nur der Abgewiesene hoert es.
//
// DIE REGEL steht in **S2** („Warten hat eine Frist — ein Nein kommt sofort"):
// Weiss das Geraet, dass eine Sendung nicht ankommen wird, sagt es das und hoert
// auf — kein weiterer Versuch, kein Umweg ueber den Boten, keine sieben Tage.
// Aras, 1831h: „wir wollen das die Sende box diese Nachricht sofort aufhoert zu
// senden und nicht 7 Tage weiter versucht, wenn die Versuche nicht klappt, wird
// er es auch durch TURN versuchen. Nichts davon wollen wir."
//
// DER BEFUND, den das behebt (Tester 1801s §2): Ein Sperrender sah von aussen
// aus wie verbunden und schweigend. Der Server teilte den Paar-Raum still in
// zwei Haelften (1377f), die Nutzlast lief ins Leere, und das Absender-Geraet
// erfuhr die Sperre gar nicht — es probierte weiter, bis ein Deckel den Eintrag
// still wegwarf. Verborgen war die Sperre dabei ohnehin nicht: wer seine
// Warteschlange auslas, sah sie (**S12** — ein Schalter ist kein Schutz).
//
// DIE BAUFORM: ein Feld `abgewiesen` in der `joined`-Quittung des Paar-Raums.
// Kein neuer Speicher (**S2**) — gefragt wird die Sperr-Liste, die ohnehin liegt
// (`aregoland_contact_bans`), ueber genau dieselbe Funktion, die den Raum schon
// teilt. Eine Antwort beim Verbindungsaufbau ist Vermittlung, kein Speichern.
//
// DIE ZUSICHERUNGEN, die dieser Lauf haelt und die sonst niemand haelt:
//
//   1. Ohne Sperre steht das Feld NICHT da — sonst hiesse „es steht da" nichts.
//   2. Mit Sperre steht es da, fuer die nachgewiesene Kennung im Raumnamen.
//   3. Es steht auf BEIDEN Seiten — es sagt „hier kommt nichts hinueber", nicht
//      „du bist der Gesperrte". Wer gesperrt hat, steht nicht darin.
//   4. **S17**: Ein Dritter mit tadellosem eigenem Nachweis kommt in diesen Raum
//      gar nicht erst hinein und erfaehrt darum nichts. Wer eine fremde Kennung
//      behauptet, kann damit nicht abfragen, wer wen gesperrt hat.
//   5. Ein unbeteiligter Paar-Raum derselben Person bleibt ohne Feld — die
//      Sperre gilt einer Beziehung, nicht einem Konto.
//   6. Aufgehoben heisst sofort wieder ohne Feld. Es gibt keinen Zustand, der
//      stehenbliebe.
//
// WO DIESER LAUF LAEUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`. Er laedt keinen
// App-Code und braucht kein `tsx`.
//
// Lauf:  node signaling-server/paar-raum-abweisung.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { WebSocket } from './websocket-client.js';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { makeIdentity, online, lineProof } from './test-child-identity.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('paar-raum-abweisung-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const subtle = globalThis.crypto.subtle;

let checksOk = 0;
let checksFail = 0;
const offeneLeitungen = [];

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

/** Spiegelbild von `deriveRoomId` (src/app/auth/share.ts). */
function paarRaum(idA, idB) { return [idA, idB].sort().join(':'); }

/**
 * Der Eigentums-Nachweis, wie ihn der Client an jeden `join` haengt. 2955bs:
 * an DIESE Leitung gebunden (auth_v 3, Zweck `join`) — er braucht die Leitung.
 */
async function joinProof(ident, ws) {
  return lineProof(ws, ident, 'join');
}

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
 * Beitreten und die Antwort abwarten. JEDER Fall macht eine FRISCHE Leitung —
 * der Server merkt sich einen schon gefuehrten Nachweis je Leitung, und eine
 * wiederverwendete Leitung wuerde messen, was der vorige Fall hinterlassen hat.
 */
async function beitretenMit(ident, roomId) {
  const l = await leitung();
  offeneLeitungen.push(l);
  const ab = l.rahmen.length;
  l.send({ type: 'join', roomId, mux: true, ...(await joinProof(ident, l.ws)) });
  const antwort = await l.warte(
    (m) => (m.type === 'joined' || m.type === 'join_rejected') && m.room === roomId, 1500, ab,
  );
  return { leitung: l, antwort };
}

async function post(pfad, body, kopf = {}) {
  const r = await fetch(BASE + pfad, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...kopf },
    body: JSON.stringify(body),
  });
  let json = null;
  try { json = await r.json(); } catch {}
  return { status: r.status, json };
}

/** Sperren bzw. Aufheben — beide mit der Unterschrift, die der Endpunkt verlangt. */
async function sperre(pfad, wortmarke, blocker, ziel) {
  const timestamp = Date.now();
  const sig = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, blocker.priv,
    new TextEncoder().encode(`${wortmarke}|${blocker.id}|${ziel.id}|${timestamp}`),
  );
  return post(pfad, {
    target_id: ziel.id,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    blocker_public_key_jwk: blocker.jwk,
  }, { 'x-aregoland-id': blocker.id });
}

const a = await makeIdentity();   // der Absender
const b = await makeIdentity();   // die Gegenseite, die sperrt
const c = await makeIdentity();   // ein zweiter Kontakt von A — unbeteiligt
const x = await makeIdentity();   // ein Dritter mit tadellosem eigenem Nachweis
const RAUM_AB = paarRaum(a.id, b.id);
const RAUM_AC = paarRaum(a.id, c.id);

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

  // Konten anlegen — `/contact-ban` prueft die Kennung gegen den hinterlegten
  // Schluessel, es muss sie also geben.
  for (const ident of [a, b, c, x]) {
    const ws = await online(TEST_PORT, ident);
    try { ws.close(); } catch {}
  }

  await check('1 ohne Sperre steht das Feld NICHT da', async () => {
    const { antwort } = await beitretenMit(a, RAUM_AB);
    assertEq(antwort?.type, 'joined', '1 A kommt in seinen Paar-Raum');
    assertEq(antwort?.abgewiesen, undefined, '1 kein `abgewiesen` ohne Sperre');
  });

  await check('2 mit Sperre bekommt der Absender sein Nein', async () => {
    const gesetzt = await sperre('/contact-ban', 'contact-ban-set', b, a);
    assertEq(gesetzt.status, 200, '2 Vorbedingung: die Sperre steht');
    const { antwort } = await beitretenMit(a, RAUM_AB);
    assertEq(antwort?.type, 'joined', '2 der Beitritt selbst klappt weiter');
    assertEq(antwort?.abgewiesen, true, '2 und traegt das Nein');
  });

  await check('3 dieselbe Auskunft fuer die andere Seite — sie sagt nicht, WER gesperrt hat', async () => {
    const { antwort } = await beitretenMit(b, RAUM_AB);
    assertEq(antwort?.abgewiesen, true, '3 auch die sperrende Seite sieht „hier kommt nichts hinueber"');
    // Das Feld traegt nichts weiter: keine Kennung, kein Grund, keine Richtung.
    const schluessel = Object.keys(antwort).sort().join(',');
    assertTrue(!/grund|reason|blocker|wer/i.test(schluessel),
      `3 die Antwort nennt keinen Grund und niemanden (${schluessel})`);
  });

  await check('4 S17: ein Dritter kommt gar nicht hinein und erfaehrt nichts', async () => {
    const { antwort } = await beitretenMit(x, RAUM_AB);
    assertEq(antwort?.type, 'join_rejected', '4 ein Fremder wird abgewiesen');
    assertEq(antwort?.abgewiesen, undefined, '4 und bekommt das Feld nicht');
  });

  await check('5 ein unbeteiligter Paar-Raum derselben Person bleibt ohne Feld', async () => {
    const { antwort } = await beitretenMit(a, RAUM_AC);
    assertEq(antwort?.type, 'joined', '5 A kommt in seinen anderen Paar-Raum');
    assertEq(antwort?.abgewiesen, undefined, '5 die Sperre gilt einer Beziehung, nicht einem Konto');
  });

  await check('6 aufgehoben heisst sofort wieder ohne Feld', async () => {
    const weg = await sperre('/contact-ban/revoke', 'contact-ban-revoke', b, a);
    assertEq(weg.status, 200, '6 Vorbedingung: die Sperre ist aufgehoben');
    const { antwort } = await beitretenMit(a, RAUM_AB);
    assertEq(antwort?.type, 'joined', '6 A kommt weiter hinein');
    assertEq(antwort?.abgewiesen, undefined, '6 und das Nein ist weg — es bleibt kein Zustand stehen');
  });

  // 2958il (P64): the block is set while BOTH sides already sit in the pair
  // room — the usual case (B opens A's profile and blocks). Until then only a
  // NEW join carried the no: A's open app went on showing „in Zustellung" and
  // rang into the split room until a reload.
  await check('7 a block set while both sit in the room reaches both lines at once', async () => {
    const { leitung: la, antwort: ja } = await beitretenMit(a, RAUM_AB);
    const { leitung: lb, antwort: jb } = await beitretenMit(b, RAUM_AB);
    const { leitung: lc } = await beitretenMit(a, RAUM_AC);
    assertEq(ja?.abgewiesen, undefined, '7 precondition: no block yet (A)');
    assertEq(jb?.abgewiesen, undefined, '7 precondition: no block yet (B)');
    const abA = la.rahmen.length;
    const abB = lb.rahmen.length;
    const abC = lc.rahmen.length;
    const gesetzt = await sperre('/contact-ban', 'contact-ban-set', b, a);
    assertEq(gesetzt.status, 200, '7 precondition: the block is set');
    const neinA = await la.warte((m) => m.type === 'joined' && m.room === RAUM_AB && m.abgewiesen === true, 1500, abA);
    assertTrue(!!neinA, '7 A (sender) hears the no live, without a new join');
    assertEq(neinA.gegenseite, false, '7 and no longer sees the other side');
    const neinB = await lb.warte((m) => m.type === 'joined' && m.room === RAUM_AB && m.abgewiesen === true, 1500, abB);
    assertTrue(!!neinB, '7 B hears the same — it names nobody');
    const schluessel = Object.keys(neinA).sort().join(',');
    assertTrue(!/grund|reason|blocker|wer/i.test(schluessel), `7 the frame names no reason (${schluessel})`);
    const fremd = await lc.warte((m) => m.abgewiesen === true, 400, abC);
    assertEq(fremd, null, '7 an uninvolved pair room of A hears nothing');
    // 2958is: the lift reaches both lines live too — a joined WITHOUT the no
    // (that clears the refusal in the app), and exactly one side gets the
    // peer_joined that rebuilds the connection.
    const vorA = la.rahmen.length;
    const vorB = lb.rahmen.length;
    const vorC = lc.rahmen.length;
    const weg = await sperre('/contact-ban/revoke', 'contact-ban-revoke', b, a);
    assertEq(weg.status, 200, '7 block revoked');
    const jaA = await la.warte((m) => m.type === 'joined' && m.room === RAUM_AB && m.abgewiesen === undefined, 1500, vorA);
    assertTrue(!!jaA, '7 after the lift A hears a joined without the no');
    assertEq(jaA?.gegenseite, true, '7 … and sees the other side again');
    const jaB = await lb.warte((m) => m.type === 'joined' && m.room === RAUM_AB && m.abgewiesen === undefined, 1500, vorB);
    assertTrue(!!jaB, '7 B (the blocker) hears the same');
    await new Promise((r) => setTimeout(r, 300));
    const pjA = la.rahmen.slice(vorA).filter((m) => m.type === 'peer_joined' && m.room === RAUM_AB).length;
    const pjB = lb.rahmen.slice(vorB).filter((m) => m.type === 'peer_joined' && m.room === RAUM_AB).length;
    assertEq(pjA + pjB, 1, '7 exactly one side is told to rebuild (no glare)');
    const fremdNach = await lc.warte((m) => m.room === RAUM_AC, 400, vorC);
    assertEq(fremdNach, null, '7 an uninvolved pair room of A hears nothing of the lift');
  });
} catch (err) {
  console.error('Lauf abgebrochen:', err?.message || err);
  failed = true;
} finally {
  for (const l of offeneLeitungen) l.schliessen();
  try { server.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 300));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(`\n${checksOk} ok, ${checksFail} Fehler`);
if (failed || checksFail > 0) process.exit(1);
