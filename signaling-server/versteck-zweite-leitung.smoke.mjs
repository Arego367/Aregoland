// Smoke-Test Deckblatt 1659 — eine ZWEITE Leitung holt niemanden aus dem
// Versteck.
//
// BEFUND (Tester, 1659 Schritt A, an einem echt gestarteten Server gemessen):
// Der `auth`-Zweig las ein FEHLENDES `hideOnlineStatus` als `false` und löschte
// den Menschen aus `hiddenPresenceUsers`. Ein Gerät hält aber mehrere Leitungen:
// die Inbox-Verbindung trägt die Einstellung (seit 469 immer „versteckt"), die
// Haus-/Kanal-/MLS-Leitung (`space-socket-auth.ts`) und der Anruf
// (`space-call-manager.ts`) wissen von ihr nichts und schweigen. Wer ein Haus
// ÖFFNETE (nicht erst: schrieb) oder einem Haus-Anruf beitrat, wurde damit für
// jeden Beobachter sichtbar — ohne es zu wollen und ohne es zu sehen (S6). Und
// es heilte nicht von selbst: der Aufräum-Zweig am Verbindungsende fasst das Set
// nur an, wenn gar kein Socket mehr offen ist, und die Inbox-Verbindung bleibt
// ja offen.
//
// WAS HIER FESTGENAGELT WIRD (Zusicherungen über UNSEREN Code, nicht über die
// Laufzeit): Nur eine AUSSAGE legt den Sichtbarkeits-Zustand um; Schweigen
// ändert nichts — im Handshake wie im laufenden `update_presence`. Ein
// ausdrückliches `false` bleibt eine Aussage und macht weiterhin sichtbar (sonst
// wäre der Riegel das Spiegelbild des Fehlers). Und der Riegel aus 1247 bleibt
// stehen: eine unbewiesene Sitzung fasst das Set gar nicht an (S17).
//
// SIEBEN HALTE. H1–H6 fragen den Schnappschuss ab (`auth_ok.statuses`), H7 den
// LIVE-Push an schon verbundene Beobachter — zwei verschiedene Stellen im
// Server, die beide am selben Zustand hängen.
//
// DIE SONDE SCHLÄGT IN BEIDE RICHTUNGEN AUS, und das ist Absicht: dieselbe
// Abfrage liefert bei H1/H2/H3/H5/H6 `null` und bei H4 `true`. Ein `null` ist
// hier also eine Messung und kein stummes Instrument — aber nur zusammen mit
// dem Anker daneben. Seit 1377 kennt der Schnappschuss nur noch `true` (online
// und sichtbar) und `null` (alles andere, auch „gar nicht online"); ein `null`
// allein hieße also nichts. Der Anker ist darum der mitgelieferte Identitäts-
// Schlüssel: er kommt nur für ein Ziel, das JETZT online ist (374/467b).
//   `null` + Schlüssel  → online und versteckt,
//   `true` + Schlüssel  → online und sichtbar,
//   kein Schlüssel      → das Ziel ist gar nicht online (der Aufbau ist zerbrochen).
// Jeder Halt prüft darum auf einen genauen Wert, nie auf „nicht true".
//
// Lauf: `node signaling-server/versteck-zweite-leitung.smoke.mjs`

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('versteck-zweite-leitung.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let checksOk = 0;
let checksFail = 0;
async function check(name, fn) {
  try { await fn(); checksOk++; console.log(`✓ ${name}`); }
  catch (err) { checksFail++; console.error(`✗ ${name} — ${err?.message || err}`); }
}
function assertEq(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`${label}: erwartet ${JSON.stringify(expected)}, bekommen ${JSON.stringify(actual)}`);
  }
}

const sockets = [];

/**
 * Meldet eine Leitung an. `felder` ist der Rahmen ÜBER den Nachweis hinaus —
 * genau hier liegt der Unterschied zwischen den Leitungsarten:
 *   Inbox   → { hideOnlineStatus: true, watchIds: [...] }
 *   Haus    → { watchIds: [] }            (schweigt zur Sichtbarkeit)
 *   Anruf   → { }                          (schickt nicht einmal watchIds)
 * `signiert: false` baut die unbewiesene Sitzung aus 1247 nach.
 */
async function anmelden(identity, felder = {}, { signiert = true } = {}) {
  const ws = new WebSocket(WS_URL);
  sockets.push(ws);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const authOkP = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('Frist: kein auth_ok')), 5000);
    ws.on('message', (m) => {
      try {
        const msg = JSON.parse(m.toString());
        if (msg.type === 'auth_ok') { clearTimeout(t); res(msg); }
      } catch {}
    });
  });
  const rahmen = { type: 'auth', deviceId: identity.id, publicKeyJwk: identity.jwk, ...felder };
  if (signiert) {
    const ts = Date.now().toString();
    const sig = await subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' }, identity.priv,
      new TextEncoder().encode(identity.id + 'auth' + ts),
    );
    rahmen.signature = Buffer.from(sig).toString('base64');
    rahmen.timestamp = ts;
  }
  ws.send(JSON.stringify(rahmen));
  const authOk = await authOkP;
  return { ws, authOk };
}

/**
 * Was sieht ein Beobachter gerade über `zielId`? Ein FRISCHER Beobachter je
 * Abfrage, damit jeder Halt seinen eigenen Zustand herstellt statt sich auf eine
 * Vorbedingung ganz oben zu verlassen — eine stehengebliebene Leitung könnte
 * sonst eine alte Antwort tragen und die Messung stumm machen.
 */
async function sichtAuf(zielId) {
  const beobachter = await makeIdentity();
  const { authOk } = await anmelden(beobachter, { watchIds: [zielId], hideOnlineStatus: true });
  if (!authOk.statuses || !(zielId in authOk.statuses)) {
    throw new Error('Aufbau zerbrochen: das Ziel steht gar nicht in der Antwort');
  }
  // 1377: `null` heißt auch „offline" — ohne Schlüssel misst das `null` nichts.
  if (!authOk.keys || !authOk.keys[zielId]) {
    throw new Error('Aufbau zerbrochen: kein Schlüssel — das Ziel ist gar nicht online');
  }
  return authOk.statuses[zielId];
}

const warte = (ms = 250) => new Promise((r) => setTimeout(r, ms));

/** Sammelt alle `presence_update`-Pushes einer offenen Leitung ein. */
function sammlePresence(ws) {
  const eingang = [];
  ws.on('message', (m) => {
    try {
      const msg = JSON.parse(m.toString());
      if (msg.type === 'presence_update') eingang.push(msg);
    } catch {}
  });
  return eingang;
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const childOutput = [];
  child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
  child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
  let childExit = null;
  child.on('exit', (code, signal) => { childExit = { code, signal }; });

  try {
    let ready = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
      try {
        const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) { ready = true; break; }
      } catch {}
      await warte(100);
    }
    if (!ready) throw new Error('server not ready');

    const a = await makeIdentity();

    // ── Aufbau: A hält seine Inbox-Verbindung, versteckt (469-Default) ───────
    const inbox = await anmelden(a, { hideOnlineStatus: true, watchIds: [] });
    assertEq(inbox.authOk.proven, true, 'Aufbau: die Inbox-Verbindung ist nachgewiesen');

    // H1 — Anker. Ohne ihn misst jeder folgende Halt gegen nichts.
    await check('H1 nur Inbox-Verbindung → A ist versteckt (null)', async () => {
      assertEq(await sichtAuf(a.id), null, 'Sicht auf A');
    });

    // H2 — der gemessene Befund: die Haus-Leitung schweigt zur Sichtbarkeit.
    let haus;
    await check('H2 + Haus-Leitung (schweigt) → A bleibt versteckt', async () => {
      haus = await anmelden(a, { watchIds: [] });
      assertEq(haus.authOk.proven, true, 'die Haus-Leitung ist nachgewiesen (sonst greift 1247 statt 1659)');
      await warte();
      assertEq(await sichtAuf(a.id), null, 'Sicht auf A');
    });

    // H3 — es heilt auch nicht von selbst: das Schließen der Zweitleitung legt
    // A nicht zurück. Vor dem Fix blieb A hier für den Rest der Sitzung sichtbar.
    await check('H3 Haus-Leitung wieder zu → A immer noch versteckt', async () => {
      try { haus.ws.close(); } catch {}
      await warte(400);
      assertEq(await sichtAuf(a.id), null, 'Sicht auf A');
    });

    // H4 — die Gegenrichtung. Ein AUSDRÜCKLICHES `false` ist eine Aussage und
    // muss weiterhin sichtbar machen; sonst wäre der Riegel das Spiegelbild des
    // Fehlers und niemand käme je aus dem Versteck. Dieser Halt ist zugleich der
    // Beweis, dass die Sonde in beide Richtungen ausschlägt.
    await check('H4 ausdrückliches hideOnlineStatus:false → A wird sichtbar (true)', async () => {
      await anmelden(a, { hideOnlineStatus: false, watchIds: [] });
      await warte();
      assertEq(await sichtAuf(a.id), true, 'Sicht auf A');
    });

    // H5 — die zweite Tür: `update_presence` reicht nur eine Beobachtungs-Liste
    // nach und schweigt zur Sichtbarkeit. Ohne dieselbe Regel dort wäre der
    // Riegel im Handshake halb. Erst wieder verstecken (ausdrücklich), dann
    // schweigend nachfassen.
    await check('H5 update_presence ohne das Feld → ändert den Zustand nicht', async () => {
      inbox.ws.send(JSON.stringify({ type: 'update_presence', hideOnlineStatus: true, watchIds: [] }));
      await warte();
      assertEq(await sichtAuf(a.id), null, 'Vorbedingung: A ist wieder versteckt');
      inbox.ws.send(JSON.stringify({ type: 'update_presence', watchIds: [] }));
      await warte();
      assertEq(await sichtAuf(a.id), null, 'Sicht auf A nach dem schweigenden update_presence');
    });

    // H6 — der Riegel aus 1247 bleibt stehen (S17): eine unbewiesene Sitzung
    // unter A's Kennung fasst das Set gar nicht an, auch nicht mit einem
    // ausdrücklichen `false`. Das Aufdecken kann also niemand für einen anderen
    // auslösen; A deckt sich nur selbst auf.
    await check('H6 unbewiesene Sitzung mit false → A bleibt versteckt (S17)', async () => {
      const fremd = await anmelden(a, { hideOnlineStatus: false, watchIds: [] }, { signiert: false });
      assertEq(fremd.authOk.proven, false, 'Aufbau: diese Sitzung ist wirklich unbewiesen');
      await warte();
      assertEq(await sichtAuf(a.id), null, 'Sicht auf A');
    });
    // H7 — die zweite Hälfte desselben Fehlers: der LIVE-Push „ist jetzt
    // online" an schon verbundene Beobachter (`if (!hideOnline && authOwner)`
    // nach dem `auth_ok`). H1–H6 fragen den Schnappschuss ab; dieser Weg schickt
    // von sich aus. Der Halt ist eine Abwesenheits-Prüfung und hat darum seinen
    // Anker DAHINTER: dieselbe Leitung muss beim ausdrücklichen `false` sehr
    // wohl einen Push bekommen — sonst misst der erste Teil ein totes Instrument.
    await check('H7 schweigende Leitung schickt Beobachtern kein „ist jetzt online"', async () => {
      // Erst A wieder verstecken (H6 hat ihn dort gelassen, aber der Halt stellt
      // seinen Zustand selbst her statt sich darauf zu verlassen).
      inbox.ws.send(JSON.stringify({ type: 'update_presence', hideOnlineStatus: true, watchIds: [] }));
      await warte();
      assertEq(await sichtAuf(a.id), null, 'Vorbedingung: A ist versteckt');

      // Der Beobachter muss SELBST sichtbar sein — sonst abonniert der Server ihn
      // gar nicht (Gegenseitigkeit) und die Abwesenheit unten wäre trivial wahr.
      const b = await makeIdentity();
      const beob = await anmelden(b, { hideOnlineStatus: false, watchIds: [a.id] });
      const eingang = sammlePresence(beob.ws);

      await anmelden(a, { watchIds: [] }); // schweigende Zweitleitung
      await warte(500);
      assertEq(eingang.length, 0, `kein Push erwartet, bekommen: ${JSON.stringify(eingang)}`);

      // Anker: derselbe Beobachter, dieselbe Leitung — beim ausdrücklichen
      // `false` MUSS ein Push kommen. Kommt er nicht, war die Null oben nichts wert.
      await anmelden(a, { hideOnlineStatus: false, watchIds: [] });
      await warte(500);
      assertEq(eingang.length, 1, `Anker: genau ein Push erwartet, bekommen: ${JSON.stringify(eingang)}`);
      assertEq(eingang[0].statuses?.[a.id], true, 'Anker: der Push meldet A als online');
    });
  } catch (err) {
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
    throw err;
  } finally {
    for (const ws of sockets) { try { ws.close(); } catch {} }
    child.kill('SIGTERM');
    for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
      try { if (existsSync(p)) unlinkSync(p); } catch {}
    }
  }

  console.log(`\n${checksOk} checks passed, ${checksFail} failed.`);
  process.exit(checksFail === 0 ? 0 : 1);
}

run().catch((err) => { console.error(err); process.exit(1); });
