// Smoke-Test Deckblatt 1377 — die Anwesenheits-Antwort geht nur an einen
// nachgewiesenen Frager, verrät nichts über das Versteck und nichts an einen
// Gesperrten.
//
// BEFUND (Tester, 1377 Schritt A, live nachgemessen; Schritt B an einem echt
// gestarteten Server gefahren):
//   A. Eine Sitzung, die ihre Kennung nur BEHAUPTET (`auth_ok.proven: false`),
//      bekam zu jeder fremden Kennung in `watchIds` Status und Identitäts-
//      Schlüssel — anonym und unbegrenzt „ist der/die gerade online" (S17).
//   B1. `statuses` allein verriet es schon: versteckt-online → `null`, offline
//      → `false`. `hiddenPresenceUsers` wird beim Verbindungsende geräumt, im
//      Versteck steht also nur, wer gerade da ist.
//   B3. Der Kontakt-Block filterte die Antwort nicht — der Gesperrte sah
//      weiter, wann der Mensch an seinem Gerät ist.
//
// WAS HIER FESTGENAGELT WIRD (über UNSEREN Code; der Lauf redet nur über die
// Leitung mit dem Server und hängt an keinem Bezeichner):
//   H1 unbewiesene Sitzung → kein `statuses`, kein `keys`. Anker DAHINTER: eine
//      nachgewiesene Sitzung bekommt im selben Moment beides.
//   H2 der Schnappschuss kennt nur `true` und `null`: versteckt-online, offline
//      und eine unbekannte Kennung stehen alle auf `null`. Der Schlüssel ist
//      dabei der Online-Anker — er MUSS für das versteckt-online Ziel kommen
//      (374/467b unverändert) und darf für die anderen nicht kommen.
//   H3 dasselbe über `update_presence` im Versteck-Zweig,
//   H4 und im Sichtbar-Zweig — drei Wege, eine Rechnung.
//   H5 Block: der Gesperrte bekommt über das online Ziel `null` und keinen
//      Schlüssel, im `auth_ok` wie im `update_presence`. Anker: ein Unbeteiligter
//      bekommt im selben Moment den Schlüssel, und der Gesperrte bekommt ihn für
//      ein ANDERES Ziel, das ihn nicht gesperrt hat (der Block trifft das Paar,
//      nicht den Frager).
//   H6 Block über den Anker: ein zweites Profil derselben Person (gleicher
//      EUDI-Hash) ist ebenfalls gesperrt.
//   H7 Live-Push: „online", „versteckt", „wieder sichtbar" und „weg" erreichen
//      den Unbeteiligten und NICHT den Gesperrten. Abwesenheits-Prüfung mit dem
//      Anker daneben: der Unbeteiligte muss jede der vier Meldungen bekommen.
//   H8 ein zweites `auth` auf DERSELBEN Leitung erbt keine Abos — weder unter
//      einer frischen nachgewiesenen noch unter einer unbewiesenen Kennung.
//      Vorher blieb die Leitung abonniert und der Push wurde gegen die NEUE
//      Kennung geprüft (Befund des Prüf-Helfers zu 1377).
//   H9 eine neue Beobachtungs-Liste im `update_presence` ersetzt die alte, statt
//      sich darauf zu stapeln.
//   H10 Block über den beim Setzen GESPIEGELTEN Anker des Sperrenden: sein
//      Geschwister-Gerät bleibt zu, auch nachdem er den Anker verlassen hat.
//   H11 Block über den JETZIGEN Anker des Sperrenden (Live-Richtung aus 1249):
//      er hat den Anker gewechselt, sein Gerät unter dem neuen ist zu.
//      H10 und H11 haben je einen Aufbau, in dem nur ihr Weg trägt.
//   H12 Aufheben: nach `/contact-ban/revoke` kommt der Schlüssel wieder — der
//      Filter ist ein Block, kein „nie wieder".
//
// NICHT hier: dass ein nachgewiesener, nicht gesperrter Frager ohne jede
// Beziehung zum Ziel dessen Schlüssel — und damit „jetzt online" — bekommt. Das
// ist 374/467b (Erstkontakt) und bewusst offen (1377 Schritt B, Punkt 2).
//
// Lauf: `node signaling-server/presence-answer-gate.smoke.mjs`

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, signIdentityLink, signIdentityUnlink } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('presence-answer-gate.db');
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
function assertTrue(cond, label) {
  if (!cond) throw new Error(label);
}

const sockets = [];
const warte = (ms = 250) => new Promise((r) => setTimeout(r, ms));

/**
 * Meldet eine Leitung an und sammelt ab dem ersten Byte alles ein, was kommt.
 * `signiert: false` baut die unbewiesene Sitzung nach. Der Zeitstempel ist die
 * Millisekunden-ZAHL als Text — der Server rechnet `Number(ts)`; ein ISO-String
 * ergibt `NaN`, der Nachweis scheitert still, und dann sähe „kein Schlüssel"
 * wie ein dichter Server aus (die Falle aus 1377 Schritt B).
 */
async function anmelden(identity, felder = {}, { signiert = true } = {}) {
  const ws = new WebSocket(WS_URL);
  sockets.push(ws);
  const eingang = [];
  ws.on('message', (m) => {
    try { eingang.push(JSON.parse(m.toString())); } catch {}
  });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const rahmen = { type: 'auth', deviceId: identity.id, publicKeyJwk: identity.jwk, fsk_stufe: 18, ...felder };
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
  const deadline = Date.now() + 5000;
  let authOk = null;
  while (!authOk && Date.now() < deadline) {
    authOk = eingang.find((m) => m.type === 'auth_ok') || null;
    if (!authOk) await warte(20);
  }
  if (!authOk) throw new Error('Frist: kein auth_ok');
  const pushes = () => eingang.filter((m) => m.type === 'presence_update');
  return { ws, authOk, pushes, alle: () => eingang };
}

/** Schickt ein `update_presence` und wartet auf die nächste Antwort darauf. */
async function nachfragen(leitung, felder) {
  const vorher = leitung.pushes().length;
  leitung.ws.send(JSON.stringify({ type: 'update_presence', ...felder }));
  const deadline = Date.now() + 3000;
  while (leitung.pushes().length === vorher && Date.now() < deadline) await warte(20);
  const neu = leitung.pushes().slice(vorher);
  if (!neu.length) throw new Error('Frist: keine Antwort auf update_presence');
  return neu[neu.length - 1];
}

async function signCanonical(priv, data) {
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data));
  return Buffer.from(sig).toString('base64');
}
async function sperren(blocker, targetId) {
  const ts = Date.now();
  const res = await fetch(`${BASE}/contact-ban`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': blocker.id },
    body: JSON.stringify({
      target_id: targetId, timestamp: ts, blocker_public_key_jwk: blocker.jwk,
      signature: await signCanonical(blocker.priv, `contact-ban-set|${blocker.id}|${targetId}|${ts}`),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status !== 200 || data.status !== 'active') {
    throw new Error(`Aufbau: Block nicht gesetzt (${res.status} ${JSON.stringify(data)})`);
  }
}
async function entsperren(blocker, targetId) {
  const ts = Date.now();
  const res = await fetch(`${BASE}/contact-ban/revoke`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aregoland-id': blocker.id },
    body: JSON.stringify({
      target_id: targetId, timestamp: ts, blocker_public_key_jwk: blocker.jwk,
      signature: await signCanonical(blocker.priv, `contact-ban-revoke|${blocker.id}|${targetId}|${ts}`),
    }),
  });
  if (res.status !== 200) throw new Error(`Aufbau: Block nicht aufgehoben (${res.status})`);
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

    // Ziel: online, versteckt — wie jede echte App seit 469.
    const ziel = await makeIdentity();
    const zielLeitung = await anmelden(ziel, { hideOnlineStatus: true, watchIds: [] });
    assertEq(zielLeitung.authOk.proven, true, 'Aufbau: das Ziel ist nachgewiesen online');

    // Eine Kennung, die gerade offline ist (gab es mal, ist weg), und eine, die
    // es gar nicht gibt. Beide müssen genauso aussehen wie das Versteck.
    const weg = await makeIdentity();
    const wegLeitung = await anmelden(weg, { hideOnlineStatus: true, watchIds: [] });
    try { wegLeitung.ws.close(); } catch {}
    await warte(400);
    const GIBT_ES_NICHT = 'AC-1377-GIBT-ES-NICHT';

    // H1 — die Lücke aus Schritt A.
    await check('H1 unbewiesene Sitzung → kein statuses, keine keys (Anker: nachgewiesene bekommt beides)', async () => {
      const fremd = await makeIdentity();
      const u = await anmelden(fremd, { hideOnlineStatus: true, watchIds: [ziel.id] }, { signiert: false });
      assertEq(u.authOk.proven, false, 'Aufbau: diese Sitzung ist wirklich unbewiesen');
      assertEq(u.authOk.statuses, undefined, 'unbewiesen: statuses fehlt');
      assertEq(u.authOk.keys, undefined, 'unbewiesen: keys fehlt');

      const echt = await makeIdentity();
      const p = await anmelden(echt, { hideOnlineStatus: true, watchIds: [ziel.id] });
      assertEq(p.authOk.proven, true, 'Anker: diese Sitzung ist nachgewiesen');
      assertEq(p.authOk.statuses?.[ziel.id], null, 'Anker: statuses nennt das Ziel (versteckt → null)');
      assertEq(p.authOk.keys?.[ziel.id]?.x, ziel.jwk.x, 'Anker: der Schlüssel des online Ziels kommt');
    });

    // H2 — Punkt 1 aus Schritt B: `null` darf nicht „online" heißen.
    await check('H2 auth_ok: versteckt-online, offline und unbekannt → alle null; Schlüssel nur fürs online Ziel', async () => {
      const frager = await makeIdentity();
      const p = await anmelden(frager, { hideOnlineStatus: true, watchIds: [ziel.id, weg.id, GIBT_ES_NICHT] });
      const s = p.authOk.statuses || {};
      assertTrue(ziel.id in s && weg.id in s && GIBT_ES_NICHT in s, `Aufbau: alle drei stehen in der Antwort (${JSON.stringify(s)})`);
      assertEq(s[ziel.id], null, 'versteckt-online');
      assertEq(s[weg.id], null, 'offline');
      assertEq(s[GIBT_ES_NICHT], null, 'unbekannte Kennung');
      assertEq(p.authOk.keys?.[ziel.id]?.x, ziel.jwk.x, 'Online-Anker: Schlüssel des versteckt-online Ziels');
      assertEq(p.authOk.keys?.[weg.id], undefined, 'kein Schlüssel für das offline Ziel');
      assertEq(p.authOk.keys?.[GIBT_ES_NICHT], undefined, 'kein Schlüssel für die unbekannte Kennung');
    });

    // H3 — derselbe Schnappschuss über den zweiten Weg (Versteck-Zweig).
    await check('H3 update_presence (versteckt): dieselbe Rechnung', async () => {
      const frager = await makeIdentity();
      const p = await anmelden(frager, { hideOnlineStatus: true, watchIds: [] });
      const antwort = await nachfragen(p, { hideOnlineStatus: true, watchIds: [ziel.id, weg.id] });
      assertEq(antwort.statuses?.[ziel.id], null, 'versteckt-online');
      assertEq(antwort.statuses?.[weg.id], null, 'offline');
      assertEq(antwort.keys?.[ziel.id]?.x, ziel.jwk.x, 'Online-Anker: Schlüssel kommt');
      assertEq(antwort.keys?.[weg.id], undefined, 'kein Schlüssel für das offline Ziel');
    });

    // H4 — und über den dritten (Sichtbar-Zweig).
    await check('H4 update_presence (sichtbar): dieselbe Rechnung', async () => {
      const frager = await makeIdentity();
      const p = await anmelden(frager, { hideOnlineStatus: true, watchIds: [] });
      const antwort = await nachfragen(p, { hideOnlineStatus: false, watchIds: [ziel.id, weg.id] });
      assertEq(antwort.statuses?.[ziel.id], null, 'versteckt-online');
      assertEq(antwort.statuses?.[weg.id], null, 'offline');
      assertEq(antwort.keys?.[ziel.id]?.x, ziel.jwk.x, 'Online-Anker: Schlüssel kommt');
      assertEq(antwort.keys?.[weg.id], undefined, 'kein Schlüssel für das offline Ziel');
    });

    // H5/H6 — Punkt 3 aus Schritt B: der Block.
    const gesperrt = await makeIdentity();
    const gesperrt2 = await makeIdentity(); // zweites Profil derselben Person
    const unbeteiligt = await makeIdentity();
    const EUDI = 'eudi-hash-1377-gesperrt';
    for (const id of [gesperrt, gesperrt2]) {
      const r = await fetch(`${BASE}/identity/link`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(await signIdentityLink(id, EUDI, { device_name: 'Profil' })),
      });
      assertTrue(r.ok, `Aufbau: /identity/link für ein Profil (${r.status})`);
    }
    // Ein zweites online Ziel, das niemanden gesperrt hat.
    const anderes = await makeIdentity();
    await anmelden(anderes, { hideOnlineStatus: true, watchIds: [] });
    await sperren(ziel, gesperrt.id);

    await check('H5 Gesperrter: null und kein Schlüssel (Anker: Unbeteiligter bekommt ihn, der Gesperrte fürs andere Ziel)', async () => {
      const g = await anmelden(gesperrt, { hideOnlineStatus: true, watchIds: [ziel.id, anderes.id] });
      assertEq(g.authOk.proven, true, 'Aufbau: der Gesperrte ist nachgewiesen');
      assertEq(g.authOk.statuses?.[ziel.id], null, 'auth_ok: Status des sperrenden Ziels');
      assertEq(g.authOk.keys?.[ziel.id], undefined, 'auth_ok: kein Schlüssel des sperrenden Ziels');
      assertEq(g.authOk.keys?.[anderes.id]?.x, anderes.jwk.x, 'Anker: Schlüssel eines Ziels, das nicht gesperrt hat');

      const antwort = await nachfragen(g, { hideOnlineStatus: true, watchIds: [ziel.id, anderes.id] });
      assertEq(antwort.statuses?.[ziel.id], null, 'update_presence: Status des sperrenden Ziels');
      assertEq(antwort.keys?.[ziel.id], undefined, 'update_presence: kein Schlüssel des sperrenden Ziels');
      assertEq(antwort.keys?.[anderes.id]?.x, anderes.jwk.x, 'Anker: update_presence liefert das andere Ziel');

      // Der Sichtbar-Zweig rechnet an einer eigenen Stelle — eigene Frage.
      const sicht = await nachfragen(g, { hideOnlineStatus: false, watchIds: [ziel.id, anderes.id] });
      assertEq(sicht.statuses?.[ziel.id], null, 'update_presence (sichtbar): Status des sperrenden Ziels');
      assertEq(sicht.keys?.[ziel.id], undefined, 'update_presence (sichtbar): kein Schlüssel des sperrenden Ziels');
      assertEq(sicht.keys?.[anderes.id]?.x, anderes.jwk.x, 'Anker: der Sichtbar-Zweig liefert das andere Ziel');

      const u = await anmelden(unbeteiligt, { hideOnlineStatus: true, watchIds: [ziel.id] });
      assertEq(u.authOk.keys?.[ziel.id]?.x, ziel.jwk.x, 'Anker: der Unbeteiligte bekommt den Schlüssel im selben Moment');
    });

    await check('H6 zweites Profil derselben Person (gleicher Anker) → ebenfalls gesperrt', async () => {
      const g2 = await anmelden(gesperrt2, { hideOnlineStatus: true, watchIds: [ziel.id, anderes.id] });
      assertEq(g2.authOk.proven, true, 'Aufbau: das zweite Profil ist nachgewiesen');
      assertEq(g2.authOk.keys?.[anderes.id]?.x, anderes.jwk.x, 'Anker: das zweite Profil bekommt überhaupt Schlüssel');
      assertEq(g2.authOk.keys?.[ziel.id], undefined, 'kein Schlüssel des sperrenden Ziels');
      assertEq(g2.authOk.statuses?.[ziel.id], null, 'Status des sperrenden Ziels');
    });

    // H7 — die vier Live-Pushes. Ein SICHTBARES Ziel, sonst schickt der Server
    // gar nichts (Pushes gibt es nur über Sichtbare), und sichtbare Beobachter,
    // sonst abonniert er sie nicht (Gegenseitigkeit) — ohne beides wäre jede
    // Abwesenheit unten trivial wahr.
    await check('H7 Live-Push: online/versteckt/sichtbar/weg erreichen den Unbeteiligten, nicht den Gesperrten', async () => {
      const sichtbar = await makeIdentity();
      await sperren(sichtbar, gesperrt.id);
      const beobG = await anmelden(gesperrt, { hideOnlineStatus: false, watchIds: [sichtbar.id] });
      const beobU = await anmelden(unbeteiligt, { hideOnlineStatus: false, watchIds: [sichtbar.id] });
      const nurZiel = (l) => l.pushes().filter((m) => m.statuses && sichtbar.id in m.statuses);
      const warteAufU = async (n) => {
        const d = Date.now() + 3000;
        while (nurZiel(beobU).length < n && Date.now() < d) await warte(20);
        await warte(200); // dem Gesperrten dieselbe Zeit lassen, sonst ist seine Null trivial
      };

      const s = await anmelden(sichtbar, { hideOnlineStatus: false, watchIds: [] });
      await warteAufU(1);
      s.ws.send(JSON.stringify({ type: 'update_presence', hideOnlineStatus: true, watchIds: [] }));
      await warteAufU(2);
      s.ws.send(JSON.stringify({ type: 'update_presence', hideOnlineStatus: false, watchIds: [] }));
      await warteAufU(3);
      try { s.ws.close(); } catch {}
      await warteAufU(4);

      const u = nurZiel(beobU).map((m) => m.statuses[sichtbar.id]);
      assertEq(JSON.stringify(u), JSON.stringify([true, null, true, false]),
        'Anker: der Unbeteiligte bekommt alle vier Meldungen in dieser Reihenfolge');
      assertEq(nurZiel(beobU)[0].keys?.[sichtbar.id]?.x, sichtbar.jwk.x, 'Anker: „online" trägt den Schlüssel');
      assertEq(JSON.stringify(nurZiel(beobG)), '[]', 'der Gesperrte bekommt keine einzige');
    });

    // H8 — ein zweites `auth` auf DERSELBEN Leitung erbt keine Abos. Vorher blieb
    // die Leitung in `presenceWatchers` stehen, und der Push wurde gegen die neue
    // Kennung geprüft (Befund des Prüf-Helfers). Zwei Fassungen: neu angemeldet
    // nachgewiesen (frische Kennung, keine eigene watchIds) und unbewiesen.
    await check('H8 neues auth auf derselben Leitung → keine Pushes aus dem alten Abo (Anker: Unbeteiligter bekommt sie)', async () => {
      const t = await makeIdentity();
      await sperren(t, gesperrt.id);
      const nurT = (l) => l.pushes().filter((m) => m.statuses && t.id in m.statuses);
      const beobU = await anmelden(unbeteiligt, { hideOnlineStatus: false, watchIds: [t.id] });

      const leitungen = [];
      for (const signiert of [true, false]) {
        const l = await anmelden(gesperrt, { hideOnlineStatus: false, watchIds: [t.id] });
        const neu = await makeIdentity();
        const rahmen = { type: 'auth', deviceId: neu.id, publicKeyJwk: neu.jwk, hideOnlineStatus: false, watchIds: [], fsk_stufe: 18 };
        if (signiert) {
          const ts = Date.now().toString();
          const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, neu.priv, new TextEncoder().encode(neu.id + 'auth' + ts));
          rahmen.signature = Buffer.from(sig).toString('base64');
          rahmen.timestamp = ts;
        }
        l.ws.send(JSON.stringify(rahmen));
        const d = Date.now() + 3000;
        const authOks = () => l.alle().filter((m) => m.type === 'auth_ok');
        while (authOks().length < 2 && Date.now() < d) await warte(20);
        assertEq(authOks().length, 2, 'Aufbau: das zweite auth wurde beantwortet');
        assertEq(authOks()[1].proven, signiert, 'Aufbau: die neue Anmeldung ist so bewiesen wie gewollt');
        leitungen.push(l);
      }
      await warte(300);

      const tl = await anmelden(t, { hideOnlineStatus: false, watchIds: [] });
      const d = Date.now() + 3000;
      while (nurT(beobU).length < 1 && Date.now() < d) await warte(20);
      await warte(200);
      assertEq(nurT(beobU).length, 1, 'Anker: der Unbeteiligte bekommt „online"');
      assertEq(nurT(leitungen[0]).length, 0, 'nachgewiesen neu angemeldet: kein Push aus dem alten Abo');
      assertEq(nurT(leitungen[1]).length, 0, 'unbewiesen neu angemeldet: kein Push aus dem alten Abo');
      try { tl.ws.close(); } catch {}
    });

    // H9 — eine neue Beobachtungs-Liste im `update_presence` (Sichtbar-Zweig)
    // ersetzt die alte, statt sich darauf zu stapeln.
    await check('H9 update_presence mit neuer Liste → das alte Ziel meldet sich nicht mehr (Anker: das neue schon)', async () => {
      const t1 = await makeIdentity();
      const t2 = await makeIdentity();
      const w = await makeIdentity();
      const wl = await anmelden(w, { hideOnlineStatus: false, watchIds: [t1.id] });
      await nachfragen(wl, { hideOnlineStatus: false, watchIds: [t2.id] });
      const von = (id) => wl.pushes().filter((m) => m.statuses?.[id] === true);
      await anmelden(t2, { hideOnlineStatus: false, watchIds: [] });
      await anmelden(t1, { hideOnlineStatus: false, watchIds: [] });
      const d = Date.now() + 3000;
      while (von(t2.id).length < 1 && Date.now() < d) await warte(20);
      await warte(200);
      assertEq(von(t2.id).length, 1, 'Anker: das neu beobachtete Ziel meldet „online"');
      assertEq(von(t1.id).length, 0, 'das nicht mehr beobachtete Ziel meldet nichts');
    });

    // H10/H11 — der Block greift auch über den Anker des SPERRENDEN. Zwei Wege
    // in `isContactBanned`, und jeder bekommt einen Aufbau, in dem NUR er trägt
    // (sonst misst der Halt den anderen mit — beim ersten Entwurf passiert:
    // `mirrorAnchorIntoActiveBans` trägt den Anker beim Verankern nach, und der
    // gespiegelte Wert deckte die Live-Richtung zu).
    const post = async (pfad, body) => {
      const r = await fetch(`${BASE}${pfad}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      return r.status;
    };
    const verankern = async (id, hash) =>
      assertEq(await post('/identity/link', await signIdentityLink(id, hash, { device_name: 'Gerät' })), 200, `Aufbau: /identity/link ${hash}`);
    const abkoppeln = async (id, hash) =>
      assertEq(await post('/identity/unlink', await signIdentityUnlink(id, hash, id.id)), 200, `Aufbau: /identity/unlink ${hash}`);
    async function sichtAufGesperrt(frager, ziel) {
      const f = await anmelden(frager, { hideOnlineStatus: true, watchIds: [ziel.id, anderes.id] });
      assertEq(f.authOk.keys?.[anderes.id]?.x, anderes.jwk.x, 'Anker: der Frager bekommt überhaupt Schlüssel');
      assertEq(f.authOk.keys?.[ziel.id], undefined, 'kein Schlüssel des anderen Geräts des Sperrenden');
      assertEq(f.authOk.statuses?.[ziel.id], null, 'Status des anderen Geräts');
    }

    // H10 — nur der beim Setzen gespiegelte Anker trägt: das sperrende Gerät
    // hat den Anker danach VERLASSEN, ein zweites Gerät hängt noch darunter.
    await check('H10 gespiegelter Anker des Sperrenden: sein Geschwister-Gerät ist zu, auch nachdem er selbst gegangen ist', async () => {
      const frager = await makeIdentity();
      const s1 = await makeIdentity();
      const s2 = await makeIdentity();
      const E = 'eudi-hash-1377-verlassen';
      await verankern(s1, E);
      await sperren(s1, frager.id);
      await abkoppeln(s1, E);
      await verankern(s2, E);
      await anmelden(s2, { hideOnlineStatus: true, watchIds: [] });
      await sichtAufGesperrt(frager, s2);
    });

    // H11 — nur die Live-Richtung trägt (1249): der gespiegelte Anker zeigt auf
    // den ALTEN, das sperrende Gerät hängt inzwischen unter einem neuen, und
    // gefragt wird nach einem Gerät unter dem neuen.
    await check('H11 Anker des Sperrenden gewechselt: sein Gerät unter dem NEUEN Anker ist zu', async () => {
      const frager = await makeIdentity();
      const t1 = await makeIdentity();
      const t2 = await makeIdentity();
      const ALT = 'eudi-hash-1377-alt';
      const NEU = 'eudi-hash-1377-neu';
      await verankern(t1, ALT);
      await sperren(t1, frager.id);
      await abkoppeln(t1, ALT);
      await verankern(t1, NEU);
      await verankern(t2, NEU);
      await anmelden(t2, { hideOnlineStatus: true, watchIds: [] });
      await sichtAufGesperrt(frager, t2);
    });

    // H12 — der Block ist aufhebbar, und mit ihm die Sperre der Auskunft.
    await check('H12 nach /contact-ban/revoke kommt der Schlüssel wieder', async () => {
      await entsperren(ziel, gesperrt.id);
      const g = await anmelden(gesperrt, { hideOnlineStatus: true, watchIds: [ziel.id] });
      assertEq(g.authOk.keys?.[ziel.id]?.x, ziel.jwk.x, 'Schlüssel nach dem Aufheben');
    });
  } catch (err) {
    checksFail++;
    console.error('\n' + (err?.message || err));
    for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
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
