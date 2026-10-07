// Smoke-Test Deckblatt 1377 — ob ein Mensch gerade online ist, erfährt nur ein
// nachgewiesener Frager, für den der Server einen GRUND kennt, und nie einer,
// den das Ziel gesperrt hat. Über ALLE Wege: Momentaufnahme, `delivered` der
// Kontakt-Wege, Raum-Meldungen.
//
// BEFUND (Tester, 1377 Schritt A live, Schritt B und die Tabelle 1377h an einem
// echt gestarteten Server gefahren):
//   A.  Eine Sitzung, die ihre Kennung nur BEHAUPTET, bekam zu jeder fremden
//       Kennung Status und Schlüssel — anonym und unbegrenzt (S17).
//   B1. `statuses` allein verriet es: versteckt-online → `null`, offline →
//       `false` (das Versteck-Set wird beim Verbindungsende geräumt).
//   B2. Jedes nachgewiesene Konto bekam es, ohne Beziehung zum Ziel — und eine
//       neue Kennung kostet nichts (1377h Teil 3.1).
//   B3. Die Sperre filterte es nicht.
//   1377h: `delivered` von `/sym-pairing`, `/contact-share`, `/sym-removal`,
//       `/space-sync` und die Raum-Meldungen im `inbox:`-Raum sagten es
//       jedem; im Paar-Raum bekam der Gesperrte `peer_joined`/`peer_left`.
// Entschieden vom CEO (1377e/f) nach S13 und P9.
//
// WAS HIER FESTGENAGELT WIRD (über UNSEREN Code; der Lauf redet nur über die
// Leitung mit dem Server und hängt an keinem Bezeichner). Jeder Halt ist
// unabhängig und trägt seinen Anker — eine Abwesenheit steht immer neben der
// Gegenprobe, dass dasselbe Instrument im selben Lauf sehr wohl ausschlägt:
//   H1  unbewiesen → kein `statuses`, kein `keys` — auch wenn die Sitzung die
//       Kennung eines Fragers MIT Grund behauptet, über `auth` und über beide
//       Zweige von `update_presence` (1377n).
//   H2  Momentaufnahme kennt nur `true`/`null`; der Schlüssel ist der Anker
//       „online" (374/467b: auch für ein verstecktes Ziel, an einen Frager mit
//       Grund).
//   H3  dasselbe über `update_presence` (Versteck-Zweig),
//   H4  und über den Sichtbar-Zweig.
//   H5  nachgewiesen OHNE Grund → nichts.
//   H6  Das Verzeichnis ist kein Grund mehr (es ist entfallen, 2952jl) — auch
//       nicht im eigenen FSK-Band.
//   H7  Grund Haus — nur, wenn der Frager es nennt, selbst darin ist, UND das
//       Ziel das Haus gerade selbst offen hat. Die Liste des Gründers allein
//       trägt nicht: er kann jede Kennung hineinschreiben (Prüf-Helfer, 1377f).
//   H8  Grund Verwalter/Kind — in beide Richtungen.
//   H9  Grund gleiches Konto.
//   H9b Offline mit Grund: der zuletzt nachgewiesene Schlüssel kommt trotzdem,
//       Status null — sonst verriete das Fehlen des Schlüssels „offline" (2943
//       B MED 12). Nie nachgewiesen → kein Schlüssel.
//   H10 Sperre nimmt den Grund (Paar-Raum), auch über den Anker des Gesperrten —
//       in der Momentaufnahme UND im `delivered` der Kontakt-Wege.
//   H11 Sperre über den gespiegelten Anker des SPERRENDEN (er hat den Anker
//       verlassen) — und H12 über seinen jetzigen (er hat gewechselt).
//   H13 `/sym-pairing`: ohne Grund `delivered: null` für online, offline und
//       unbekannt — und zugestellt wird trotzdem. Mit Grund die echte Antwort.
//   H14 `/contact-request` mit genanntem Haus: echte Antwort; ohne: `null`.
//   H15 `/contact-share`: mit Grund echt, ohne `null`; der Schlüssel der
//       empfohlenen Person reist in der Klartext-Fassung mit.
//   H16 `/sym-removal`, `/space-sync`: kein `delivered` mehr.
//   H17 Inbox-Raum: `joined` ohne `peers`, kein `peer_joined`/`peer_left`.
//   H18 Paar-Raum mit Sperre: getrennte Hälften, kein Rahmen hinüber.
//   H19 Aufheben der Sperre → der Grund gilt wieder.
//   H20 Paar-Raum sagt `gegenseite`: ob die ANDERE Kennung da ist. Eine eigene
//       zweite Leitung (Tab, Zombie nach Neustart) hätte in der App Aufträge
//       fälschlich geschlossen (Prüf-Helfer, 1377f). Seit 1902 nimmt sie der
//       ersten den Platz (`join_rejected` `replaced`) statt neben ihr zu sitzen.
//
// Lauf: `node signaling-server/presence-answer-gate.smoke.mjs`

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import {
  makeIdentity, signIdentityLink, signIdentityUnlink, signChildLink, lineProof,
} from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('presence-answer-gate.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const JSON_H = { 'Content-Type': 'application/json' };
const CALL_ACL_CHANNEL = '__call__';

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
/** Wartet, bis `pruefe()` etwas liefert — mit Frist statt fester Uhr. */
async function warteBis(pruefe, label, ms = 5000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const r = pruefe();
    if (r) return r;
    if (Date.now() > deadline) throw new Error(`Frist: ${label}`);
    await warte(20);
  }
}
const sign = async (priv, text) => Buffer.from(await subtle.sign(
  { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text),
)).toString('base64');
const paarRaum = (a, b) => [a, b].sort().join(':');

// ── Die Menschen dieses Laufs ─────────────────────────────────────────────
// Alle Stufen stehen VOR dem Start fest (Hand-Freischaltung
// `AREGOLAND_ACCOUNT_FSK`) — der Server liest sie beim Start.
const ziel = await makeIdentity();          // online, versteckt — wie jede App
const weg = await makeIdentity();           // war online, ist weg
const kontakt = await makeIdentity();       // Grund: Paar-Raum mit `ziel`
const fremd = await makeIdentity();         // nachgewiesen, ohne jeden Grund
const gelistet = await makeIdentity();      // Band 18, online, ohne Grund zu `verzErw`
const verzErw = await makeIdentity();       // fragt im Band 18
const gruender = await makeIdentity();      // Haus
const mitglied = await makeIdentity();      // Haus
const hausFrager = await makeIdentity();    // Haus
const verwalter = await makeIdentity();
const kind = await makeIdentity();
const geraet1 = await makeIdentity();       // ein Konto, zwei Geräte
const geraet2 = await makeIdentity();
const gesperrt = await makeIdentity();      // von `ziel` gesperrt, Kontakt
const gesperrt2 = await makeIdentity();     // zweites Profil derselben Person
const anderes = await makeIdentity();       // online, Kontakt von `gesperrt` — Anker
const GIBT_ES_NICHT = 'AC-1377-GIBT-ES-NICHT';

// 2945o: the anchored house of H7 is gated by its level ({18}) — the member
// who later leaves the list needs a level, or the house room cuts him for his
// age before the measured rule is reached.
const ausgetreten = await makeIdentity();
const STUFEN = Object.fromEntries([
  [gelistet.id, 18], [verzErw.id, 18],
  [gruender.id, 18], [mitglied.id, 18], [hausFrager.id, 18], [ausgetreten.id, 18],
]);

/**
 * Meldet eine Leitung an und sammelt ab dem ersten Byte alles ein. Der
 * Zeitstempel ist die Millisekunden-ZAHL als Text — ein ISO-String ergibt beim
 * Server `NaN`, der Nachweis scheitert still, und dann sähe „kein Schlüssel"
 * wie ein dichter Server aus (die Falle aus 1377 Schritt B).
 */
async function anmelden(identity, felder = {}, { signiert = true } = {}) {
  const ws = new WebSocket(WS_URL);
  sockets.push(ws);
  const eingang = [];
  ws.on('message', (m) => { try { eingang.push(JSON.parse(m.toString())); } catch {} });
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const rahmen = { type: 'auth', deviceId: identity.id, publicKeyJwk: identity.jwk, hideOnlineStatus: true, watchIds: [], ...felder };
  // 2955bs: der Nachweis ist an DIESE Leitung gebunden (auth_v 3) — gebaut
  // erst nach `open`, auf `ws`.
  if (signiert) Object.assign(rahmen, await lineProof(ws, identity, 'auth'));
  ws.send(JSON.stringify(rahmen));
  const deadline = Date.now() + 5000;
  let authOk = null;
  while (!authOk && Date.now() < deadline) {
    authOk = eingang.find((m) => m.type === 'auth_ok') || null;
    if (!authOk) await warte(20);
  }
  if (!authOk) throw new Error('Frist: kein auth_ok');
  return {
    ws, authOk, alle: () => eingang,
    pushes: () => eingang.filter((m) => m.type === 'presence_update'),
    raum: (room) => eingang.filter((m) => m.room === room),
  };
}

/** Eine Momentaufnahme aus Sicht von `frager`: frische Leitung, nur für diese Frage. */
async function sicht(frager, ids, felder = {}) {
  const l = await anmelden(frager, { watchIds: ids, ...felder });
  try { l.ws.close(); } catch {}
  return l.authOk;
}

/** `update_presence` schicken und die Antwort darauf abwarten. */
async function nachfragen(leitung, felder) {
  const vorher = leitung.pushes().length;
  leitung.ws.send(JSON.stringify({ type: 'update_presence', ...felder }));
  const deadline = Date.now() + 3000;
  while (leitung.pushes().length === vorher && Date.now() < deadline) await warte(20);
  const neu = leitung.pushes().slice(vorher);
  if (!neu.length) throw new Error('Frist: keine Antwort auf update_presence');
  return neu[neu.length - 1];
}

/** Einem Raum beitreten und die Quittung abwarten. */
async function beitreten(leitung, room) {
  const vorher = leitung.raum(room).filter((m) => m.type === 'joined' || m.type === 'join_rejected').length;
  leitung.ws.send(JSON.stringify({ type: 'join', roomId: room, mux: true }));
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const q = leitung.raum(room).filter((m) => m.type === 'joined' || m.type === 'join_rejected');
    if (q.length > vorher) {
      const antwort = q[q.length - 1];
      if (antwort.type !== 'joined') throw new Error(`Aufbau: Beitritt zu ${room} abgewiesen (${antwort.reason})`);
      return antwort;
    }
    await warte(20);
  }
  throw new Error(`Frist: keine Quittung für ${room}`);
}

async function post(pfad, body, headers = {}) {
  const r = await fetch(`${BASE}${pfad}`, { method: 'POST', headers: { ...JSON_H, ...headers }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function sperren(blocker, targetId) {
  const ts = Date.now();
  const r = await post('/contact-ban', {
    target_id: targetId, timestamp: ts, blocker_public_key_jwk: blocker.jwk,
    signature: await sign(blocker.priv, `contact-ban-set|${blocker.id}|${targetId}|${ts}`),
  }, { 'x-aregoland-id': blocker.id });
  if (r.status !== 200 || r.json?.status !== 'active') throw new Error(`Aufbau: Block nicht gesetzt (${r.status})`);
}
async function entsperren(blocker, targetId) {
  const ts = Date.now();
  const r = await post('/contact-ban/revoke', {
    target_id: targetId, timestamp: ts, blocker_public_key_jwk: blocker.jwk,
    signature: await sign(blocker.priv, `contact-ban-revoke|${blocker.id}|${targetId}|${ts}`),
  }, { 'x-aregoland-id': blocker.id });
  if (r.status !== 200) throw new Error(`Aufbau: Block nicht aufgehoben (${r.status})`);
}
async function verankern(id, hash) {
  const r = await post('/identity/link', await signIdentityLink(id, hash, { device_name: 'Gerät' }));
  assertEq(r.status, 200, `Aufbau: /identity/link ${hash}`);
}
async function abkoppeln(id, hash) {
  const r = await post('/identity/unlink', await signIdentityUnlink(id, hash, id.id));
  assertEq(r.status, 200, `Aufbau: /identity/unlink ${hash}`);
}
function sharePayload(id, extra = {}) {
  return Buffer.from(JSON.stringify({
    v: 1, deviceId: id.id, displayName: '', publicKeyJwk: id.jwk,
    exp: Date.now() + 86_400_000, n: `n-${id.id}-${Math.random()}`, ...extra,
  })).toString('base64');
}
/** Einer der vier Kontakt-Wege, so unterschrieben wie die App es tut. */
async function kontaktWeg(weg, absender, zielId, extra = {}) {
  const ts = Date.now();
  const body = {
    payload: sharePayload(absender), timestamp: ts,
    signature: await sign(absender.priv, `${weg}|${absender.id}|${zielId}|${ts}`), ...extra,
  };
  return post(`/${weg}/${encodeURIComponent(zielId)}`, body);
}

async function aclsHashHex(acls) {
  const norm = acls
    .map((e) => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter((e) => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function run() {
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: {
      ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '',
      AREGOLAND_ACCOUNT_FSK: JSON.stringify(STUFEN),
    },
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

    // ── Aufbau ──────────────────────────────────────────────────────────────
    const zielL = await anmelden(ziel);
    assertEq(zielL.authOk.proven, true, 'Aufbau: das Ziel ist nachgewiesen online');
    // Grund „Kontakt": das Ziel sitzt im Paar-Raum mit `kontakt` (dort sitzt
    // es nur, wenn seine App `kontakt` als Chat hat).
    await beitreten(zielL, paarRaum(ziel.id, kontakt.id));

    const wegL = await anmelden(weg);
    await beitreten(wegL, paarRaum(weg.id, kontakt.id));
    try { wegL.ws.close(); } catch {}
    await warte(400);

    // ── H1 ──────────────────────────────────────────────────────────────────
    await check('H1 unbewiesene Sitzung → kein statuses, keine keys (Anker: nachgewiesen mit Grund bekommt beides)', async () => {
      const u = await anmelden(fremd, { watchIds: [ziel.id] }, { signiert: false });
      assertEq(u.authOk.proven, false, 'Aufbau: diese Sitzung ist wirklich unbewiesen');
      assertEq(u.authOk.statuses, undefined, 'unbewiesen: statuses fehlt');
      assertEq(u.authOk.keys, undefined, 'unbewiesen: keys fehlt');
      const k = await sicht(kontakt, [ziel.id]);
      assertEq(k.statuses?.[ziel.id], null, 'Anker: statuses nennt das Ziel (versteckt → null)');
      assertEq(k.keys?.[ziel.id]?.x, ziel.jwk.x, 'Anker: der Schlüssel des online Ziels kommt');
      // Die schärfere Fassung (1377n): die Sitzung BEHAUPTET die Kennung von
      // `kontakt` — also eines Fragers, für den der Server einen Grund kennt.
      // Wäre der Frager in der Rechnung nur behauptet, bekäme sie genau das,
      // was `kontakt` bekommt. Beide Türen: `auth` und beide Zweige von
      // `update_presence`. Anker vorweg: nachgewiesen bekommt `kontakt` über
      // `update_presence` den Schlüssel.
      const echt = await anmelden(kontakt);
      const echtAntwort = await nachfragen(echt, { watchIds: [ziel.id] });
      assertEq(echtAntwort.keys?.[ziel.id]?.x, ziel.jwk.x, 'Anker: nachgewiesen über update_presence → Schlüssel');
      try { echt.ws.close(); } catch {}
      await warte(200);
      const falsch = await anmelden(kontakt, { watchIds: [ziel.id] }, { signiert: false });
      assertEq(falsch.authOk.proven, false, 'Aufbau: die Sitzung mit der behaupteten Kennung ist unbewiesen');
      assertEq(falsch.authOk.statuses, undefined, 'behauptet Kennung mit Grund: statuses fehlt');
      assertEq(falsch.authOk.keys, undefined, 'behauptet Kennung mit Grund: keys fehlt');
      for (const felder of [{ watchIds: [ziel.id] }, { watchIds: [ziel.id], hideOnlineStatus: true }, { watchIds: [ziel.id], hideOnlineStatus: false }]) {
        falsch.ws.send(JSON.stringify({ type: 'update_presence', ...felder }));
      }
      await warte(600);
      const verraten = falsch.pushes().filter((m) => m.statuses || m.keys);
      assertEq(verraten.length, 0, 'behauptet Kennung mit Grund, update_presence (alle Zweige): keine Antwort mit statuses/keys');
    });

    // ── H2–H4 ───────────────────────────────────────────────────────────────
    await check('H2 auth_ok: versteckt-online, offline und unbekannt → alle null; Schlüssel nur fürs online Ziel', async () => {
      const k = await sicht(kontakt, [ziel.id, weg.id, GIBT_ES_NICHT]);
      const s = k.statuses || {};
      assertTrue(ziel.id in s && weg.id in s && GIBT_ES_NICHT in s, `Aufbau: alle drei stehen in der Antwort (${JSON.stringify(s)})`);
      assertEq(s[ziel.id], null, 'versteckt-online');
      assertEq(s[weg.id], null, 'offline');
      assertEq(s[GIBT_ES_NICHT], null, 'unbekannte Kennung');
      assertEq(k.keys?.[ziel.id]?.x, ziel.jwk.x, 'Online-Anker: Schlüssel des versteckt-online Ziels');
      assertEq(k.keys?.[weg.id], undefined, 'kein Schlüssel für das offline Ziel');
      assertEq(k.keys?.[GIBT_ES_NICHT], undefined, 'kein Schlüssel für die unbekannte Kennung');
    });
    await check('H3 update_presence (versteckt): dieselbe Rechnung', async () => {
      const l = await anmelden(kontakt);
      const a = await nachfragen(l, { hideOnlineStatus: true, watchIds: [ziel.id, weg.id] });
      assertEq(a.statuses?.[ziel.id], null, 'versteckt-online');
      assertEq(a.statuses?.[weg.id], null, 'offline');
      assertEq(a.keys?.[ziel.id]?.x, ziel.jwk.x, 'Online-Anker: Schlüssel kommt');
      assertEq(a.keys?.[weg.id], undefined, 'kein Schlüssel für das offline Ziel');
    });
    await check('H4 update_presence (sichtbar): dieselbe Rechnung', async () => {
      const l = await anmelden(kontakt);
      const a = await nachfragen(l, { hideOnlineStatus: false, watchIds: [ziel.id, weg.id] });
      assertEq(a.statuses?.[ziel.id], null, 'versteckt-online');
      assertEq(a.statuses?.[weg.id], null, 'offline');
      assertEq(a.keys?.[ziel.id]?.x, ziel.jwk.x, 'Online-Anker: Schlüssel kommt');
      assertEq(a.keys?.[weg.id], undefined, 'kein Schlüssel für das offline Ziel');
    });

    // ── H5: der Kern von 1377f ─────────────────────────────────────────────
    await check('H5 nachgewiesen OHNE Grund → null und kein Schlüssel (Anker: mit Grund im selben Moment beides)', async () => {
      const f = await sicht(fremd, [ziel.id]);
      assertEq(f.proven, true, 'Aufbau: der Frager ist nachgewiesen');
      assertEq(f.statuses?.[ziel.id], null, 'ohne Grund: Status');
      assertEq(f.keys?.[ziel.id], undefined, 'ohne Grund: kein Schlüssel');
      const l = await anmelden(fremd);
      const a = await nachfragen(l, { hideOnlineStatus: true, watchIds: [ziel.id] });
      assertEq(a.keys?.[ziel.id], undefined, 'ohne Grund: auch nicht über update_presence');
      const k = await sicht(kontakt, [ziel.id]);
      assertEq(k.keys?.[ziel.id]?.x, ziel.jwk.x, 'Anker: mit Grund kommt der Schlüssel');
    });

    // ── H6: kein Verzeichnis-Grund mehr ─────────────────────────────────────
    await check('H6 das Verzeichnis ist entfallen: die Tür ist weg, und das gleiche Band allein ist kein Grund', async () => {
      await anmelden(gelistet);
      const d = await post('/directory', { deviceId: gelistet.id, displayName: 'Gelistet 1377' });
      assertEq(d.status, 404, 'POST /directory gibt es nicht mehr');
      const erw = await sicht(verzErw, [gelistet.id]);
      assertEq(erw.proven, true, 'Aufbau: der Frager im Band 18 ist nachgewiesen');
      assertEq(erw.keys?.[gelistet.id], undefined, 'Band 18 fragt nach einem Online-Ziel im Band 18 → nichts');
      const k = await sicht(kontakt, [ziel.id]);
      assertEq(k.keys?.[ziel.id]?.x, ziel.jwk.x, 'Anker: mit Grund kommt der Schlüssel');
    });

    // ── H7: Haus ────────────────────────────────────────────────────────────
    const HAUS = gebundeneHausKennung(gruender.id, '1377-haus');
    await check('H7 Grund Haus: genannt, Frager darin, und das ZIEL hat das Haus selbst offen — die Liste des Gründers allein trägt nicht', async () => {
      await anmelden(gruender);
      let ts = Date.now();
      const anker = await post(`/spaces/${encodeURIComponent(HAUS)}/subscription`, {
        gruender_id: gruender.id, timestamp: ts,
        signature: await sign(gruender.priv, `space-sub-init|${HAUS}|${gruender.id}|${ts}`),
        gruender_public_key_jwk: gruender.jwk,
      });
      assertEq(anker.status, 200, 'Aufbau: Haus-Anker');
      // Der Gründer schreibt auch `ziel` auf die Liste — ohne dass `ziel` je
      // gefragt wurde. Genau der Angriff aus dem Befund des Prüf-Helfers zu
      // 1377f: die Liste veröffentlicht der Gründer allein.
      const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: [gruender.id, mitglied.id, hausFrager.id, ziel.id] }];
      const version = Date.now();
      ts = Date.now();
      const liste = await post('/space-channel-acl', {
        space_id: HAUS, gruender_id: gruender.id, version, timestamp: ts, acls,
        signature: await sign(gruender.priv, `space-channel-acl|${HAUS}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts}`),
        gruender_public_key_jwk: gruender.jwk,
      });
      assertEq(liste.status, 200, 'Aufbau: Mitglieder-Liste');
      const mitgliedL = await anmelden(mitglied);
      // Vor dem Öffnen: das Mitglied steht auf der Liste, hat das Haus aber nicht offen.
      const zu = await sicht(hausFrager, [mitglied.id], { watchSpaces: { [mitglied.id]: HAUS } });
      assertEq(zu.keys?.[mitglied.id], undefined, 'Mitglied auf der Liste, Haus nicht offen → nichts');
      await beitreten(mitgliedL, `space-meta:${HAUS}`);
      const mit = await sicht(hausFrager, [mitglied.id], { watchSpaces: { [mitglied.id]: HAUS } });
      assertEq(mit.keys?.[mitglied.id]?.x, mitglied.jwk.x, 'Anker: das Mitglied hat das Haus offen → Schlüssel');
      // Der Angriff: der Gründer fragt nach `ziel`, das er selbst gelistet hat.
      const angriff = await sicht(gruender, [ziel.id], { watchSpaces: { [ziel.id]: HAUS } });
      assertEq(angriff.proven, true, 'Aufbau: der Gründer ist nachgewiesen');
      assertEq(angriff.keys?.[ziel.id], undefined, 'Gründer listet ein fremdes Ziel und fragt → nichts (das Ziel hat das Haus nie geöffnet)');
      const ohne = await sicht(hausFrager, [mitglied.id]);
      assertEq(ohne.keys?.[mitglied.id], undefined, 'Haus nicht genannt → nichts (der Server sucht es nicht)');
      const aussen = await sicht(fremd, [mitglied.id], { watchSpaces: { [mitglied.id]: HAUS } });
      assertEq(aussen.keys?.[mitglied.id], undefined, 'Fremder nennt das Haus → nichts');
      const zielDraussen = await sicht(hausFrager, [ziel.id], { watchSpaces: { [ziel.id]: HAUS } });
      assertEq(zielDraussen.keys?.[ziel.id], undefined, 'Mitglied nennt das Haus für ein gelistetes Ziel, das es nicht offen hat → nichts');
      // Und die Lage, in der die Leitung bleibt, die Mitgliedschaft aber nicht:
      // der Beitritt zum Haus-Raum ist an der Tür geprüft, danach bleibt die
      // Leitung stehen, auch wenn der Gründer die Liste ändert (der Server
      // prüft beim Weiterleiten je Rahmen nach). Wer von der Liste genommen
      // ist, ist kein Grund mehr — auch wenn seine Leitung noch im Raum sitzt.
      const ausgetretenL = await anmelden(ausgetreten);
      const mitAus = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: [gruender.id, mitglied.id, hausFrager.id, ziel.id, ausgetreten.id] }];
      const v2 = version + 1;
      ts = Date.now();
      const liste2 = await post('/space-channel-acl', {
        space_id: HAUS, gruender_id: gruender.id, version: v2, timestamp: ts, acls: mitAus,
        signature: await sign(gruender.priv, `space-channel-acl|${HAUS}|${gruender.id}|${v2}|${await aclsHashHex(mitAus)}|${ts}`),
        gruender_public_key_jwk: gruender.jwk,
      });
      assertEq(liste2.status, 200, 'Aufbau: Liste mit dem späteren Aussteiger');
      await beitreten(ausgetretenL, `space-meta:${HAUS}`);
      const vorAus = await sicht(hausFrager, [ausgetreten.id], { watchSpaces: { [ausgetreten.id]: HAUS } });
      assertEq(vorAus.keys?.[ausgetreten.id]?.x, ausgetreten.jwk.x, 'Anker: gelistet und Haus offen → Schlüssel');
      const v3 = version + 2;
      ts = Date.now();
      const liste3 = await post('/space-channel-acl', {
        space_id: HAUS, gruender_id: gruender.id, version: v3, timestamp: ts, acls,
        signature: await sign(gruender.priv, `space-channel-acl|${HAUS}|${gruender.id}|${v3}|${await aclsHashHex(acls)}|${ts}`),
        gruender_public_key_jwk: gruender.jwk,
      });
      assertEq(liste3.status, 200, 'Aufbau: Liste ohne ihn');
      assertEq(ausgetretenL.ws.readyState, 1, 'Aufbau: seine Leitung ist noch offen');
      const nachAus = await sicht(hausFrager, [ausgetreten.id], { watchSpaces: { [ausgetreten.id]: HAUS } });
      assertEq(nachAus.keys?.[ausgetreten.id], undefined, 'von der Liste genommen, Leitung noch im Haus-Raum → nichts');
    });

    // ── H8: Verwalter und Kind ──────────────────────────────────────────────
    await check('H8 Grund Verwalter/Kind: in beide Richtungen (Anker: ein Fremder nicht)', async () => {
      await anmelden(verwalter);
      await anmelden(kind);
      const link = await post('/child-link', await signChildLink(kind, verwalter));
      assertEq(link.status, 200, 'Aufbau: /child-link');
      const vonOben = await sicht(verwalter, [kind.id]);
      assertEq(vonOben.keys?.[kind.id]?.x, kind.jwk.x, 'Verwalter fragt nach dem Kind → Schlüssel');
      const vonUnten = await sicht(kind, [verwalter.id]);
      assertEq(vonUnten.keys?.[verwalter.id]?.x, verwalter.jwk.x, 'Kind fragt nach dem Verwalter → Schlüssel');
      const aussen = await sicht(fremd, [kind.id]);
      assertEq(aussen.keys?.[kind.id], undefined, 'Fremder fragt nach dem Kind → nichts');
    });

    // ── H9: gleiches Konto ──────────────────────────────────────────────────
    await check('H9 Grund gleiches Konto (Anker: vor dem Verknüpfen nichts)', async () => {
      await anmelden(geraet2);
      const vorher = await sicht(geraet1, [geraet2.id]);
      assertEq(vorher.keys?.[geraet2.id], undefined, 'Anker: zwei fremde Geräte → nichts');
      await verankern(geraet1, 'eudi-hash-1377-konto');
      await verankern(geraet2, 'eudi-hash-1377-konto');
      const nachher = await sicht(geraet1, [geraet2.id]);
      assertEq(nachher.keys?.[geraet2.id]?.x, geraet2.jwk.x, 'gleiches Konto → Schlüssel');
    });

    // ── H9b: offline mit Grund (2943 B MED 12, 3041l) ────────────────────────
    await check('H9b offline mit Grund: der zuletzt nachgewiesene Schlüssel kommt, Status null (Anker: nie nachgewiesen → nichts)', async () => {
      const fort = await makeIdentity();
      await verankern(fort, 'eudi-hash-1377-konto');
      const l = await anmelden(fort);
      assertEq(l.authOk.proven, true, 'Aufbau: das Gerät war nachgewiesen online');
      try { l.ws.close(); } catch {}
      await warte(400);
      const a = await sicht(geraet1, [fort.id]);
      assertEq(a.statuses?.[fort.id], null, 'offline → Status null');
      assertEq(a.keys?.[fort.id]?.x, fort.jwk.x, 'offline mit Grund → der zuletzt nachgewiesene Schlüssel (sonst verriete sein Fehlen „offline")');
      const nie = await makeIdentity();
      await verankern(nie, 'eudi-hash-1377-konto');
      const b = await sicht(geraet1, [nie.id]);
      assertEq(b.keys?.[nie.id], undefined, 'Anker: nie nachgewiesen online → kein Schlüssel');
    });

    // ── H10–H12: Sperre ─────────────────────────────────────────────────────
    const gesperrtL = await anmelden(gesperrt);
    await beitreten(zielL, paarRaum(ziel.id, gesperrt.id));
    await beitreten(gesperrtL, paarRaum(ziel.id, gesperrt.id));
    const anderesL = await anmelden(anderes);
    await beitreten(anderesL, paarRaum(anderes.id, gesperrt.id));
    await beitreten(gesperrtL, paarRaum(anderes.id, gesperrt.id));
    await check('H10 Sperre nimmt den Grund — auch dem zweiten Profil (Anker: vorher Schlüssel, andere Beziehung weiter offen)', async () => {
      const vorher = await sicht(gesperrt, [ziel.id]);
      assertEq(vorher.keys?.[ziel.id]?.x, ziel.jwk.x, 'Anker: vor der Sperre gibt der Paar-Raum den Grund');
      await verankern(gesperrt, 'eudi-hash-1377-gesperrt');
      await verankern(gesperrt2, 'eudi-hash-1377-gesperrt');
      await sperren(ziel, gesperrt.id);
      const nachher = await sicht(gesperrt, [ziel.id, anderes.id]);
      assertEq(nachher.keys?.[ziel.id], undefined, 'nach der Sperre: kein Schlüssel');
      assertEq(nachher.statuses?.[ziel.id], null, 'nach der Sperre: Status');
      assertEq(nachher.keys?.[anderes.id]?.x, anderes.jwk.x, 'Anker: der Grund zu einem anderen bleibt');
      await beitreten(zielL, paarRaum(ziel.id, gesperrt2.id));
      const zweit = await sicht(gesperrt2, [ziel.id]);
      assertEq(zweit.keys?.[ziel.id], undefined, 'zweites Profil (gleicher Anker): nichts');
      // Dieselbe Sperre auf dem zweiten Weg: der Kontakt-Weg sagt dem Gesperrten
      // nicht, ob es ankam — obwohl der Paar-Raum sonst der Grund wäre.
      const weg1 = await kontaktWeg('sym-pairing', gesperrt, ziel.id);
      assertEq(weg1.status, 202, 'Aufbau: angenommen');
      assertEq(weg1.json?.delivered, null, 'Kontakt-Weg nach der Sperre: null');
      const weg2 = await kontaktWeg('sym-pairing', anderes, gesperrt.id);
      assertEq(weg2.json?.delivered, true, 'Anker: der Kontakt-Weg eines Ungesperrten sagt es (Paar-Raum)');
    });

    async function sperrendesGeraet({ hashAlt, hashNeu }) {
      const frager = await makeIdentity();
      const s1 = await makeIdentity();
      const s2 = await makeIdentity();
      await verankern(s1, hashAlt);
      await sperren(s1, frager.id);
      await abkoppeln(s1, hashAlt);
      if (hashNeu) await verankern(s1, hashNeu);
      await verankern(s2, hashNeu || hashAlt);
      const s2L = await anmelden(s2);
      await beitreten(s2L, paarRaum(s2.id, frager.id));
      const a = await sicht(frager, [s2.id]);
      assertEq(a.proven, true, 'Aufbau: der Frager ist nachgewiesen');
      assertEq(a.keys?.[s2.id], undefined, 'kein Schlüssel des anderen Geräts des Sperrenden');
      assertEq(a.statuses?.[s2.id], null, 'Status des anderen Geräts');
    }
    await check('H11 gespiegelter Anker des Sperrenden: sein Geschwister-Gerät ist zu, auch nachdem er selbst gegangen ist', async () => {
      await sperrendesGeraet({ hashAlt: 'eudi-hash-1377-verlassen', hashNeu: null });
    });
    await check('H12 Anker des Sperrenden gewechselt: sein Gerät unter dem NEUEN Anker ist zu', async () => {
      await sperrendesGeraet({ hashAlt: 'eudi-hash-1377-alt', hashNeu: 'eudi-hash-1377-neu' });
    });

    // ── H13–H16: die Kontakt-Wege ───────────────────────────────────────────
    await check('H13 /sym-pairing: ohne Grund null für online/offline/unbekannt — zugestellt wird trotzdem; mit Grund echt', async () => {
      const vorher = zielL.alle().filter((m) => m.type === 'sym_pairing').length;
      const on = await kontaktWeg('sym-pairing', fremd, ziel.id);
      const off = await kontaktWeg('sym-pairing', fremd, weg.id);
      const unbek = await kontaktWeg('sym-pairing', fremd, GIBT_ES_NICHT);
      for (const [name, r] of [['online', on], ['offline', off], ['unbekannt', unbek]]) {
        assertEq(r.status, 202, `Aufbau: ${name} angenommen`);
        assertEq(r.json?.delivered, null, `ohne Grund, ${name}: delivered`);
        assertEq(r.json?.viaFallback, undefined, `ohne Grund, ${name}: kein viaFallback`);
      }
      await warte(300);
      assertEq(zielL.alle().filter((m) => m.type === 'sym_pairing').length, vorher + 1, 'Zustellung ja: das Ziel bekam den Rahmen');
      const mitOn = await kontaktWeg('sym-pairing', kontakt, ziel.id);
      assertEq(mitOn.json?.delivered, true, 'mit Grund, online: delivered true');
      const mitOff = await kontaktWeg('sym-pairing', kontakt, weg.id);
      assertEq(mitOff.json?.delivered, null, 'mit Grund, aber das Ziel ist weg — sein Paar-Raum ist leer, also kein Grund mehr: null');
    });
    await check('H14 /contact-request: genanntes Haus → echte Antwort; ohne Nennung → null', async () => {
      // 2943bv (Aras): Fremde sind standardmäßig aus — das Mitglied hat
      // „Anfragen erlauben" selbst eingeschaltet, sonst käme keine Anfrage an.
      const ts = Date.now();
      const an = await post('/contact-request-policy', {
        deviceId: mitglied.id, accept: true, timestamp: ts, publicKeyJwk: mitglied.jwk,
        signature: await sign(mitglied.priv, `contact-request-policy|${mitglied.id}|1|${ts}`),
      });
      assertEq(an.status, 200, 'Aufbau: das Mitglied erlaubt Anfragen (2943bv)');
      const mit = await kontaktWeg('contact-request', hausFrager, mitglied.id, { space_id: HAUS });
      assertEq(mit.status, 202, 'Aufbau: angenommen');
      assertEq(mit.json?.delivered, true, 'Haus genannt, beide darin, online: true');
      const ohne = await kontaktWeg('contact-request', hausFrager, mitglied.id);
      assertEq(ohne.json?.delivered, null, 'Haus nicht genannt: null');
      const aussen = await kontaktWeg('contact-request', fremd, mitglied.id, { space_id: HAUS });
      assertEq(aussen.json?.delivered, null, 'Fremder nennt das Haus: null');
    });
    await check('H15 /contact-share: mit Grund echt, ohne null; der Schlüssel der empfohlenen Person reist mit', async () => {
      const recommended = { deviceId: gelistet.id, displayName: 'Gelistet 1377', publicKeyJwk: { ...gelistet.jwk, d: 'NICHT-MIT' } };
      const vorher = zielL.alle().filter((m) => m.type === 'contact_share').length;
      const mit = await kontaktWeg('contact-share', kontakt, ziel.id, { recommended });
      assertEq(mit.status, 202, 'Aufbau: angenommen');
      assertEq(mit.json?.delivered, true, 'mit Grund (Paar-Raum): true');
      await warte(300);
      const neu = zielL.alle().filter((m) => m.type === 'contact_share').slice(vorher);
      assertEq(neu.length, 1, 'Aufbau: die Empfehlung kam an');
      const k = neu[0].recommended?.publicKeyJwk;
      assertEq(k?.x, gelistet.jwk.x, 'der öffentliche Schlüssel reist mit');
      assertEq(k?.d, undefined, 'und NUR der öffentliche Teil — fremde Felder fallen weg');
      const ohne = await kontaktWeg('contact-share', fremd, ziel.id, { recommended });
      assertEq(ohne.json?.delivered, null, 'ohne Grund: null');
    });
    await check('H16 /sym-removal und /space-sync: kein delivered mehr (Anker: angenommen)', async () => {
      const rem = await (async () => {
        const ts = Date.now();
        return post(`/sym-removal/${encodeURIComponent(ziel.id)}`, {
          deviceId: fremd.id, publicKeyJwk: fremd.jwk, timestamp: ts,
          signature: await sign(fremd.priv, `sym-removal|${fremd.id}|${ziel.id}|${ts}`),
        });
      })();
      assertEq(rem.status, 202, 'Anker: /sym-removal angenommen');
      assertEq(rem.json?.delivered, undefined, '/sym-removal: kein delivered');
      const token = (await anmelden(fremd)).authOk.session_token;
      assertTrue(typeof token === 'string' && token, 'Aufbau: Sitzungs-Token');
      const sync = await post('/space-sync', { target_user_id: ziel.id, space_id: 'haus-h16', enc: 'x' }, { 'x-session-token': token });
      assertEq(sync.status, 200, 'Anker: /space-sync angenommen');
      assertEq(sync.json?.delivered, undefined, '/space-sync: kein delivered');
    });

    // ── H17: Inbox-Raum ─────────────────────────────────────────────────────
    await check('H17 Inbox-Raum: joined ohne peers, kein Kommen/Gehen des Inhabers (Anker: im Paar-Raum sehr wohl)', async () => {
      const inhaber = await makeIdentity();
      const lauscher = await anmelden(fremd, {}, { signiert: false });
      const q = await beitreten(lauscher, `inbox:${inhaber.id}`);
      assertEq(q.peers, undefined, 'joined trägt keine Zahl');
      const inhaberL = await anmelden(inhaber);
      await beitreten(inhaberL, `inbox:${inhaber.id}`);
      await warte(300);
      try { inhaberL.ws.close(); } catch {}
      await warte(400);
      const meldungen = lauscher.raum(`inbox:${inhaber.id}`).filter((m) => m.type === 'peer_joined' || m.type === 'peer_left');
      assertEq(meldungen.length, 0, `kein peer_joined/peer_left, bekommen: ${JSON.stringify(meldungen)}`);
      // Anker: dasselbe Instrument hört im Paar-Raum Kommen und Gehen.
      const a = await makeIdentity();
      const b = await makeIdentity();
      const aL = await anmelden(a);
      const qa = await beitreten(aL, paarRaum(a.id, b.id));
      assertEq(qa.peers, 1, 'Anker: der Paar-Raum nennt die Zahl');
      const bL = await anmelden(b);
      await beitreten(bL, paarRaum(a.id, b.id));
      await warte(300);
      assertEq(aL.raum(paarRaum(a.id, b.id)).filter((m) => m.type === 'peer_joined').length, 1, 'Anker: peer_joined kommt an');
    });

    // ── H18: Paar-Raum mit Sperre ───────────────────────────────────────────
    await check('H18 Paar-Raum mit Sperre: getrennte Hälften, kein Rahmen hinüber (Anker: ohne Sperre alles)', async () => {
      const s = await makeIdentity();   // sperrt
      const g = await makeIdentity();   // gesperrt
      const raum = paarRaum(s.id, g.id);
      const gL = await anmelden(g);
      await beitreten(gL, raum);
      await sperren(s, g.id);
      const sL = await anmelden(s);
      const qs = await beitreten(sL, raum);
      assertEq(qs.peers, 1, 'der Sperrende sieht nur sich');
      await warte(300);
      assertEq(gL.raum(raum).filter((m) => m.type === 'peer_joined').length, 0, 'der Gesperrte bekommt kein peer_joined');
      sL.ws.send(JSON.stringify({ type: 'offer', room: raum, sdp: 'x' }));
      gL.ws.send(JSON.stringify({ type: 'offer', room: raum, sdp: 'y' }));
      await warte(300);
      assertEq(gL.raum(raum).filter((m) => m.type === 'offer').length, 0, 'kein Rahmen vom Sperrenden zum Gesperrten');
      assertEq(sL.raum(raum).filter((m) => m.type === 'offer').length, 0, 'und keiner zurück');
      try { sL.ws.close(); } catch {}
      await warte(400);
      assertEq(gL.raum(raum).filter((m) => m.type === 'peer_left').length, 0, 'der Gesperrte bekommt kein peer_left');
      // Anker: dasselbe Paar ohne Sperre.
      await entsperren(s, g.id);
      const sL2 = await anmelden(s);
      await beitreten(sL2, raum);
      await warte(300);
      assertEq(gL.raum(raum).filter((m) => m.type === 'peer_joined').length, 1, 'Anker: ohne Sperre kommt peer_joined');
      sL2.ws.send(JSON.stringify({ type: 'offer', room: raum, sdp: 'z' }));
      await warte(300);
      assertEq(gL.raum(raum).filter((m) => m.type === 'offer').length, 1, 'Anker: ohne Sperre geht der Rahmen hinüber');
    });

    // ── H19: Aufheben ───────────────────────────────────────────────────────
    // ── H20: gegenseite ────────────────────────────────────────────────────
    await check('H20 Paar-Raum sagt, ob die ANDERE Kennung da ist — eine eigene zweite Leitung zählt nicht', async () => {
      const a = await makeIdentity();
      const b = await makeIdentity();
      const raum = paarRaum(a.id, b.id);
      const a1 = await anmelden(a);
      const q1 = await beitreten(a1, raum);
      assertEq(q1.gegenseite, false, 'allein im Raum: gegenseite false');
      // 1902: die zweite EIGENE Leitung sitzt nicht neben der ersten, sie nimmt
      // ihr den Platz — so zählt sie weder in `peers` noch als Gegenseite.
      const a2 = await anmelden(a);
      const q2 = await beitreten(a2, raum);
      assertEq(q2.peers, 1, 'zweite EIGENE Leitung: sie zählt nicht als zweite in peers');
      assertEq(q2.gegenseite, false, 'zweite EIGENE Leitung: gegenseite false');
      const weg1 = await warteBis(
        () => a1.raum(raum).find((m) => m.type === 'join_rejected'),
        'die erste Leitung hört nicht, dass sie ihren Platz abgegeben hat',
      );
      assertEq(weg1.reason, 'replaced', 'die erste Leitung gibt ihren Platz ab');
      assertEq(a1.raum(raum).filter((m) => m.type === 'peer_joined').length, 0,
        'die eigene zweite Leitung meldet sich der ersten nicht als Gegenüber');
      const bL = await anmelden(b);
      const qb = await beitreten(bL, raum);
      assertEq(qb.peers, 2, 'Anker: die andere Kennung sieht genau die eine Leitung von a');
      assertEq(qb.gegenseite, true, 'Anker: die andere Kennung tritt bei → gegenseite true');
      const pj2 = await warteBis(
        () => a2.raum(raum).find((m) => m.type === 'peer_joined'),
        'kein peer_joined an die Leitung, die den Platz hält',
      );
      assertEq(pj2.gegenseite, true, 'Anker: peer_joined von der anderen Kennung → gegenseite true');
      // Abwesenheit: die abgegebene Leitung sitzt nicht mehr im Raum. Das
      // peer_joined an a2 ist schon da, das an a1 wäre im selben Takt gegangen.
      assertEq(a1.raum(raum).filter((m) => m.type === 'peer_joined').length, 0,
        'die abgegebene Leitung hört den Beitritt der Gegenseite nicht mehr');
    });

    await check('H19 nach /contact-ban/revoke gilt der Grund wieder', async () => {
      await entsperren(ziel, gesperrt.id);
      const a = await sicht(gesperrt, [ziel.id]);
      assertEq(a.keys?.[ziel.id]?.x, ziel.jwk.x, 'Schlüssel nach dem Aufheben');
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
