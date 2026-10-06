// Deckblatt 1535 — die Meta- und die MLS-Leitung eines Hauses hängen an der
// ZUGEHÖRIGKEIT, und der Entzug wirkt auf einer schon offenen Leitung.
//
// ── DER BEFUND (gemessen, Tester 1535c) ────────────────────────────────────
//
// 1273 und 1521 haben `space-meta:` und `space-mls:` auf eine NACHGEWIESENE
// Sitzung gestellt — nicht auf Mitgliedschaft. Wer irgendein angemeldetes Konto
// hatte und die Haus-Kennung kannte, saß darin und bekam: die Versions-Probe im
// Klartext samt `lastChangedBy` (Geräte-Kennung des letzten Änderers), die Zahl
// der Anwesenden und jeden Zu- und Abgang. Er musste dafür nicht warten — seine
// eigene Probe mit `version: 0` kam bei den Mitgliedern an, deren Clients
// antworten darauf mit ihrer eigenen. Und die Haus-Kennung ist kein Geheimnis:
// 2435 geratene Kennungen pro Sekunde auf EINER Leitung, 0 abgewiesen, `peers`
// als Existenz-Melder ohne Fehltreffer (S12).
//
// Der Kern war aber nicht der Zutritt, sondern der WIDERRUF: Entfernen aus dem
// Haus widerrief gar nichts (die nächste Probe kam beim Entfernten weiter an),
// und selbst der Bann sperrte nur den NEUEN Beitritt — wer saß, blieb sitzen.
//
// ── WAS DIESER LAUF FESTNAGELT ────────────────────────────────────────────
//
// Vier Halte, und für jeden gibt es unten einen eigenen Mutanten:
//
//   H1  Beitritt: wer nicht zum Haus gehört, kommt nicht hinein.
//   H2  Zustellung: wer nicht (mehr) dazugehört, bekommt nichts — auch nicht
//       auf einer Leitung, die schon offen steht, und ohne Neuverbinden.
//   H3  Senden: er kann auch nicht ZIEHEN (seine eigene Probe erreicht niemanden).
//   H4  Anwesenheit: `joined`/`peer_joined`/`peer_left` gehen nur an Zugehörige
//       und zählen nur sie.
//
// Dazu die Ununterscheidbarkeit (ein Haus, das es NICHT gibt, sieht aus wie ein
// Haus, in dem man nicht Mitglied ist) und die Gegenrichtung: kein echtes
// Mitglied verliert die Leitung, und das Haus syncht weiter.
//
// ── WARUM JEDER HALT SEINEN EIGENEN AUFBAU BEKOMMT ────────────────────────
//
// Ein Mutant belegt nur die Zusicherungen BIS zu der, an der er stirbt. Wären
// H2, H3 und H4 an denselben Aufbau gehängt wie H1, hielte der erste rote Halt
// die drei dahinter unbelegt. Darum stirbt unten jeder Mutant an einem ANDEREN
// Halt, und es steht dabei, an welchem.
//
// ── DIE STELLE, DIE MAN ÜBERSIEHT ─────────────────────────────────────────
//
// „Er bekommt nichts" ist an einer leeren Leitung trivial wahr. Jede
// Zustell-Prüfung hier stellt darum ZUERST her, dass überhaupt etwas fließt:
// dieselbe Probe muss beim ZUGEHÖRIGEN Empfänger ankommen, sonst misst der
// Lauf nur, dass niemand gesendet hat. Die Anker stehen als eigene Prüfungen
// da, nicht als Vorbedingung ganz oben.
//
// WO DIESER LAUF LÄUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`.
//
// Lauf:  node signaling-server/haus-leitung-mitgliedschaft.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('haus-leitung-mitgliedschaft.db');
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
// Eine VORBEDINGUNG, die nicht hält, macht jede Zeile dahinter bedeutungslos —
// „er bekommt nichts" ist an einer Leitung, die nie zustande kam, trivial wahr.
// Darum bricht der Lauf hier ab, statt still weiterzuzählen — und schreibt seine
// Zeile vorher hin, damit im Protokoll steht, WORAN es lag.
function aufbau(cond, label) {
  expect(cond, `AUFBAU ${label}`);
  if (!cond) { console.log(`\n${ok} ok, ${fail} fehlgeschlagen (Aufbau gescheitert — Abbruch)`); process.exit(1); }
}

// Identitäten VOR dem Server-Import — die Hand-Freischaltung der FSK-Stufe wird
// beim Start EINMAL gelesen, und ohne Stufe weist der Anker-Weg das Anlegen ab.
const gruender      = await makeIdentity();
const gruenderZweit = await makeIdentity();   // Zweitgerät des Gründers, NICHT in der Liste
const mitglied      = await makeIdentity();
const mitgliedZweit = await makeIdentity();   // Zweitgerät des Mitglieds, NICHT in der Liste
const zweitesMitglied = await makeIdentity(); // für „das Haus syncht weiter"
const frisch        = await makeIdentity();   // aufgenommen, aber noch in keiner Liste
const fremd         = await makeIdentity();   // angemeldet, gehört nirgends dazu
const gebannt       = await makeIdentity();   // steht in der Liste UND ist gebannt

const alle = [gruender, gruenderZweit, mitglied, mitgliedZweit, zweitesMitglied, frisch, fremd, gebannt];

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify(
  Object.fromEntries(alle.map((x) => [x.id, 18])),
);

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
const HAUS = gebundeneHausKennung(gruender.id, '1535-haus');
// Ein Haus, das es NICHT gibt — gebunden an denselben Gründer, damit die Form
// stimmt und der Unterschied allein „existiert / existiert nicht" ist.
const PHANTOM = gebundeneHausKennung(gruender.id, '1535-phantom');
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

// Anwesenheits-Liste über ihren echten, signierten Endpunkt publizieren. Der
// Gründer-Client tut genau das bei jeder Änderung an der Mitglieder-Liste.
async function listePublizieren(spaceId, leserIds) {
  const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: leserIds }];
  const version = Date.now();
  const ts = Date.now();
  const r = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: gruender.id, version, timestamp: ts, acls,
      signature: await sign(gruender.priv,
        `space-channel-acl|${spaceId}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (r.status !== 200) { console.error(`Anwesenheits-Liste: ${r.status}`); process.exit(1); }
}

async function ankerSetzen(spaceId) {
  const ts = Date.now();
  const r = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      gruender_id: gruender.id, timestamp: ts,
      signature: await sign(gruender.priv, `space-sub-init|${spaceId}|${gruender.id}|${ts}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (r.status !== 200) { console.error(`Anker: ${r.status}`); process.exit(1); }
}

// ── Knoten koppeln (echte, signierte Wege) ────────────────────────────────
async function daemonIdentity() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await subtle.exportKey('jwk', kp.publicKey);
  return { priv: kp.privateKey, jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } };
}
async function knotenKoppeln({ spaceId, label }) {
  const ident = await daemonIdentity();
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
      token, space_id: spaceId, scoped_rooms: [], label, claimed_by: gruender.id,
      signature: await sign(gruender.priv, `claim|${token}|${spaceId}|${gruender.id}|${cTs}`),
      timestamp: cTs,
    }),
  });
  if (r.status !== 200) { console.error(`claim ${label}: ${r.status}`); process.exit(1); }
  const { node } = await r.json();
  return { ident, node };
}

// 2955bs: der Nachweis ist an die Leitung gebunden (lineProof, auth_v 3) —
// er lässt sich erst bauen, wenn die Leitung offen ist. Darum liefert das hier
// keinen fertigen Rahmen mehr, sondern einen Bauer, den `beitreten` nach dem
// Öffnen auf genau DIESER Leitung aufruft.
function userAuthFrame(who) {
  return async (ws) => ({ type: 'auth', ...(await lineProof(ws, who, 'auth')) });
}
async function nodeAuthFrame(k) {
  const ts = Date.now();
  return { type: 'node_auth', node_id: k.node.id, timestamp: ts, signature: await sign(k.ident.priv, `node-auth|${k.node.id}|${ts}`) };
}

// ── Ein Beitritts-Versuch auf frischer Leitung; die Leitung bleibt offen ───
//
// Der `auth`-Rahmen geht VOR dem `join` raus, und `join` erst nach der Antwort:
// der Server prüft den Nachweis asynchron. Eine feste Wartezeit wäre genau die
// Sorte Annahme, die unter Last umfällt und dann wie ein kaputter Riegel aussieht.
function beitreten(roomId, { authFrame = null, nodeAuth = null, offenHalten = false, frist = 1500 } = {}) {
  return new Promise((fertig) => {
    const ws = new WebSocket(WS_URL);
    const erg = { ws, joined: false, peers: null, closeCode: null, denied: false, rahmen: [] };
    let entschieden = false;
    const abschluss = (schliessen) => {
      if (entschieden) return; entschieden = true;
      clearTimeout(t);
      if (schliessen) { try { ws.close(); } catch {} }
      fertig(erg);
    };
    const t = setTimeout(() => abschluss(!offenHalten), frist);
    const join = () => { try { ws.send(JSON.stringify({ type: 'join', roomId })); } catch {} };
    ws.on('open', async () => {
      if (nodeAuth) ws.send(JSON.stringify(nodeAuth));
      else if (authFrame) {
        // 2955bs: Bauer → Rahmen auf dieser Leitung (Nonce-Abfrage inklusive).
        let frame;
        try { frame = typeof authFrame === 'function' ? await authFrame(ws) : authFrame; }
        catch { abschluss(true); return; }
        ws.send(JSON.stringify(frame));
      }
      else join();
    });
    ws.on('message', (roh) => {
      let m; try { m = JSON.parse(roh.toString()); } catch { return; }
      erg.rahmen.push(m);
      if (m.type === 'auth_ok' || m.type === 'node_auth_ok') { join(); return; }
      if (m.type === 'joined') { erg.joined = true; erg.peers = m.peers; abschluss(!offenHalten); return; }
      if (m.type === 'channel_access_denied') { erg.denied = true; abschluss(!offenHalten); return; }
    });
    // Nach der Entscheidung wird am Ergebnis NICHTS mehr geändert. Sonst
    // überschriebe ein später eintrudelndes `close` den schon gelesenen Stand —
    // und `closeCode` wäre mal 1000 (unser eigenes Zumachen nach der Frist),
    // mal `null`, je nachdem wer schneller war. Genau daran hing die
    // Ununterscheidbarkeits-Zeile, und sie wäre gelegentlich falsch rot geworden.
    ws.on('close', (code) => { if (!entschieden) erg.closeCode = code; abschluss(false); });
    ws.on('error', () => abschluss(false));
  });
}

// Alles, was auf einer schon offenen, beigetretenen Leitung ankommt.
function lauschen(sitz) {
  const eingang = [];
  sitz.ws.on('message', (roh) => {
    let m; try { m = JSON.parse(roh.toString()); } catch { return; }
    eingang.push(m);
  });
  return eingang;
}
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Aufbau ────────────────────────────────────────────────────────────────
for (const who of alle) offen.push(await online(TEST_PORT, who));  // Schlüssel live beweisen (374)

await ankerSetzen(HAUS);
await listePublizieren(HAUS, [mitglied.id, zweitesMitglied.id, gebannt.id]);

// Zweitgeräte: dieselbe Person, nicht abgespalten — genau der Rückfall, den
// `collectPermittedAccountDeviceIds` auflöst. Bewusst NICHT in die publizierte
// Liste, sonst prüfte dieser Lauf nur die Liste und nicht die Auflösung.
const jetzt = new Date().toISOString();
const linkEin = (hash, id) => db.run(
  `INSERT OR REPLACE INTO eudi_identity_link (eudi_hash, device_id, is_separated, created_at, last_seen_at)
   VALUES (?, ?, 0, ?, ?)`, [hash, id, jetzt, jetzt],
);
linkEin('hash-gruender-1535', gruender.id);
linkEin('hash-gruender-1535', gruenderZweit.id);
linkEin('hash-mitglied-1535', mitglied.id);
linkEin('hash-mitglied-1535', mitgliedZweit.id);

// Dauerhafter Haus-Bann — der Gebannte steht dabei WEITER in der Liste. Sonst
// wäre nicht zu sehen, ob ihn der Bann draußen hält oder bloß die fehlende Liste.
db.run(
  `INSERT INTO aregoland_space_bans (id, space_id, device_id, reason, set_by, set_at, status)
   VALUES (?, ?, ?, '', ?, ?, 'active')`,
  ['ban-1535', HAUS, gebannt.id, gruender.id, new Date().toISOString()],
);

const knoten = await knotenKoppeln({ spaceId: HAUS, label: '1535-haus-weit' });

const META = `space-meta:${HAUS}`;
const MLS  = `space-mls:${HAUS}`;
const META_PHANTOM = `space-meta:${PHANTOM}`;

// ══ H1 — Beitritt ════════════════════════════════════════════════════════
//
// Erst die GEGENRICHTUNG: ohne sie sagt ein „kommt nicht rein" nichts, denn ein
// Aufbau, in dem NIEMAND hineinkommt, wäre in allen Negativ-Zeilen grün.
for (const [name, wer] of [['Gründer', gruender], ['Mitglied', mitglied], ['zweites Mitglied', zweitesMitglied]]) {
  const m = await beitreten(META, { authFrame: await userAuthFrame(wer) });
  const l = await beitreten(MLS,  { authFrame: await userAuthFrame(wer) });
  expect(m.joined === true, `H1 ${name}: kommt in die Meta-Leitung`);
  expect(l.joined === true, `H1 ${name}: kommt in die MLS-Leitung`);
}
for (const [name, wer] of [['Gründer-Zweitgerät', gruenderZweit], ['Mitglied-Zweitgerät', mitgliedZweit]]) {
  const m = await beitreten(META, { authFrame: await userAuthFrame(wer) });
  expect(m.joined === true, `H1 ${name} (steht in KEINER Liste): kommt hinein — Konto-Auflösung`);
}
{
  const k = await beitreten(META, { nodeAuth: await nodeAuthFrame(knoten) });
  expect(k.joined === true, 'H1 Knoten des eigenen Hauses: kommt hinein');
}

// … und jetzt die Abweisungen.
{
  const fremdMeta = await beitreten(META, { authFrame: await userAuthFrame(fremd) });
  const fremdMls  = await beitreten(MLS,  { authFrame: await userAuthFrame(fremd) });
  expect(fremdMeta.joined === false, 'H1 Fremder (angemeldet, kennt die Haus-Kennung): kommt NICHT in die Meta-Leitung');
  expect(fremdMls.joined === false,  'H1 Fremder: kommt NICHT in die MLS-Leitung');

  const gebanntMeta = await beitreten(META, { authFrame: await userAuthFrame(gebannt) });
  expect(gebanntMeta.joined === false, 'H1 Gebannter (steht in der Liste!): kommt NICHT hinein');

  const anonym = await beitreten(META, {});
  expect(anonym.joined === false && anonym.closeCode === 4001,
    'H1 nie angemeldete Leitung: 4001 — der Riegel aus 1273 steht unverändert');

  // Ununterscheidbarkeit: echtes Haus ohne Mitgliedschaft ≡ Haus, das es nicht
  // gibt. Verglichen wird, was der Aufrufer WIRKLICH sieht — Ausgang, Close-Code
  // und die Folge der Rahmen —, nicht eine Behauptung darüber.
  const phantom = await beitreten(META_PHANTOM, { authFrame: await userAuthFrame(fremd) });
  const nurTypen = (r) => r.rahmen.map(x => x.type).join(',');
  expect(phantom.joined === false, 'H1 Haus, das es gar nicht gibt: kein Beitritt');
  expect(fremdMeta.closeCode === phantom.closeCode && nurTypen(fremdMeta) === nurTypen(phantom),
    `H1 ununterscheidbar: echtes Haus ohne Mitgliedschaft ≡ Phantom-Haus `
    + `(close ${fremdMeta.closeCode}/${phantom.closeCode}, Rahmen "${nurTypen(fremdMeta)}"/"${nurTypen(phantom)}")`);
  // Der Existenz-Melder aus 1535c: `peers` kam nur mit `joined`. Kein `joined`,
  // kein Melder — und zwar für BEIDE Lagen gleich.
  expect(fremdMeta.peers === null && phantom.peers === null,
    'H1 Existenz-Melder tot: weder das echte noch das Phantom-Haus nennt eine Anwesenheitszahl');
}

// ══ H4 — Anwesenheit ════════════════════════════════════════════════════
//
// Steht VOR H2/H3, damit jeder Halt seinen eigenen Aufbau hat.
//
// Gemessen wird hier ausdrücklich NICHT „der Fremde löst kein peer_joined aus" —
// das erledigt schon H1 (er kommt gar nicht in den Raum), und die Zeile wäre
// darum auch dann grün, wenn die Anwesenheit ungefiltert ginge. Gemessen wird
// der Fall, den nur dieser Filter fängt: jemand SITZT im Raum und verliert dort
// seine Zugehörigkeit. Ohne den Filter führte er weiter die Anwesenheitsliste
// des Hauses — ganz ohne dass ihm je ein Paket zugestellt wird.
{
  const a = await beitreten(META, { authFrame: await userAuthFrame(mitglied), offenHalten: true });
  expect(a.joined === true && a.peers === 1, `H4 erstes Mitglied: peers=1 (gemessen ${a.peers})`);

  const eingangA = lauschen(a);
  const s = await beitreten(META, { authFrame: await userAuthFrame(zweitesMitglied), offenHalten: true });
  aufbau(s.joined, 'H4: der später Entzogene sitzt zunächst wirklich im Raum');
  const eingangS = lauschen(s);
  // Der Beitritt des Sitzenden erzeugt selbst ein `peer_joined` bei A. Es muss
  // eingelaufen sein, BEVOR gezählt wird — sonst zählt der Lauf den Aufbau mit
  // und die Zahlen darunter wandern mit dem Zeitpunkt statt mit dem Riegel.
  await warte(300);
  const basisA = eingangA.filter(m => m.type === 'peer_joined').length;
  const basisS = eingangS.filter(m => m.type === 'peer_joined').length;

  // Der Gründer entfernt den Sitzenden — seine Leitung bleibt OFFEN.
  await listePublizieren(HAUS, [mitglied.id, gebannt.id]);

  // Ein Dritter kommt dazu. Der Zugehörige muss ihn sehen, der Sitzende nicht.
  const c = await beitreten(META, { authFrame: await userAuthFrame(gruender), offenHalten: true });
  await warte(400);
  const zugangA = eingangA.filter(m => m.type === 'peer_joined').slice(basisA);
  const zugangS = eingangS.filter(m => m.type === 'peer_joined').slice(basisS);
  expect(zugangA.length === 1,
    `H4 ANKER: der Zugehörige sieht den Zugang (gemessen ${zugangA.length}) — es passiert überhaupt etwas`);
  expect(zugangS.length === 0,
    `H4 der Entzogene sieht den Zugang NICHT (gemessen ${zugangS.length}) — keine Anwesenheitsliste mehr`);
  expect(zugangA[0]?.peers === 2,
    `H4 gezählt werden nur Zugehörige: peers=2 statt 3 (gemessen ${zugangA[0]?.peers})`);
  expect(c.joined === true && c.peers === 2,
    `H4 der Dazukommende zählt den Entzogenen ebenfalls nicht mit (gemessen ${c.peers})`);

  // … und der Abgang genauso.
  const vorherS = eingangS.length, vorherA = eingangA.length;
  try { c.ws.close(); } catch {}
  await warte(400);
  expect(eingangA.slice(vorherA).some(m => m.type === 'peer_left'),
    'H4 ANKER: der Zugehörige sieht den Abgang');
  expect(!eingangS.slice(vorherS).some(m => m.type === 'peer_left'),
    'H4 der Entzogene sieht den Abgang NICHT');

  for (const x of [a, s]) { try { x.ws.close(); } catch {} }
  await warte(200);
  await listePublizieren(HAUS, [mitglied.id, zweitesMitglied.id, gebannt.id]);
}

// ══ H2 — Zustellung, und der WIDERRUF auf offener Leitung ═══════════════
//
// Der Kern des Deckblatts. Gemessen (1535c): das Entfernen aus dem Haus
// widerrief gar nichts — die nächste Probe kam beim Entfernten weiter an.
{
  const g  = await beitreten(META, { authFrame: await userAuthFrame(gruender), offenHalten: true });
  const m  = await beitreten(META, { authFrame: await userAuthFrame(zweitesMitglied), offenHalten: true });
  aufbau(g.joined && m.joined, 'H2: Gründer und Mitglied sitzen beide in der Meta-Leitung');
  const eingangM = lauschen(m);

  const probe = (v) => JSON.stringify({
    type: 'space-version-probe', spaceId: HAUS, version: v,
    lastChangedBy: gruender.id, lastChangedRole: 'founder',
    lastChangedAt: new Date().toISOString(), responderId: gruender.id,
  });

  // ANKER — ohne ihn misst die Zeile darunter nur, dass niemand gesendet hat.
  g.ws.send(probe(7));
  await warte(300);
  expect(eingangM.some(x => x.type === 'space-version-probe' && x.version === 7),
    'H2 Anker: die Probe des Gründers kommt beim Mitglied an (es fließt überhaupt etwas)');

  // Der Gründer entfernt das Mitglied — er publiziert die Liste ohne es neu.
  // Die Leitung des Entfernten bleibt dabei OFFEN; nichts wird neu verbunden.
  await listePublizieren(HAUS, [mitglied.id, gebannt.id]);
  const vorher = eingangM.length;
  g.ws.send(probe(99));
  await warte(400);
  expect(!eingangM.slice(vorher).some(x => x.type === 'space-version-probe'),
    'H2 WIDERRUF: nach dem Entfernen kommt die nächste Probe NICHT mehr an — ohne Neuverbinden');

  // Gegenprobe auf derselben Leitung: es liegt nicht daran, dass gar nichts mehr
  // fließt. Ein weiterhin Zugehöriger bekommt dieselbe Probe.
  const m2 = await beitreten(META, { authFrame: await userAuthFrame(mitglied), offenHalten: true });
  const eingangM2 = lauschen(m2);
  g.ws.send(probe(100));
  await warte(400);
  expect(eingangM2.some(x => x.type === 'space-version-probe' && x.version === 100),
    'H2 Gegenprobe: der weiterhin Zugehörige bekommt dieselbe Probe sehr wohl');

  // Und der Bann wirkt genauso auf die offene Leitung — er sperrte bis 1535 nur
  // den NEUEN Beitritt (gemessen: `version: 100` kam nach dem Bann noch an).
  const eingangVorBann = eingangM2.length;
  db.run(
    `INSERT INTO aregoland_space_bans (id, space_id, device_id, reason, set_by, set_at, status)
     VALUES (?, ?, ?, '', ?, ?, 'active')`,
    ['ban-1535-live', HAUS, mitglied.id, gruender.id, new Date().toISOString()],
  );
  g.ws.send(probe(101));
  await warte(400);
  expect(!eingangM2.slice(eingangVorBann).some(x => x.type === 'space-version-probe'),
    'H2 WIDERRUF per Bann: wer sitzt, bleibt NICHT sitzen');
  db.run(`UPDATE aregoland_space_bans SET status = 'lifted' WHERE id = ?`, ['ban-1535-live']);

  for (const s of [g, m, m2]) { try { s.ws.close(); } catch {} }
  await warte(200);
}

// ══ H3 — Senden: er kann auch nicht ZIEHEN ══════════════════════════════
//
// Gemessen (1535c): der Fremde musste nicht auf Zufall warten. Seine eigene
// Probe mit `version: 0` kam bei den Mitgliedern an, und deren Clients
// antworten auf eine kleinere Version mit ihrer eigenen — samt `lastChangedBy`.
{
  const g = await beitreten(META, { authFrame: await userAuthFrame(gruender), offenHalten: true });
  aufbau(g.joined, 'H3: der Gründer sitzt in der Meta-Leitung');
  const eingangG = lauschen(g);

  // Der Entfernte aus H2 sitzt hier nicht mehr — für H3 braucht es einen, der
  // WIRKLICH auf der Leitung steht und sendet. Also einer, der noch dazugehört,
  // als ANKER, und danach derselbe nach dem Entzug.
  const m = await beitreten(META, { authFrame: await userAuthFrame(zweitesMitglied), offenHalten: true });
  await listePublizieren(HAUS, [mitglied.id, zweitesMitglied.id, gebannt.id]);
  const zieher = (wer) => JSON.stringify({
    type: 'space-version-probe', spaceId: HAUS, version: 0,
    lastChangedBy: '', lastChangedRole: 'guest', lastChangedAt: '', responderId: wer.id,
  });

  // ANKER: solange er dazugehört, kommt sein Zug beim Gründer an.
  const m2 = await beitreten(META, { authFrame: await userAuthFrame(zweitesMitglied), offenHalten: true });
  m2.ws.send(zieher(zweitesMitglied));
  await warte(300);
  expect(eingangG.some(x => x.type === 'space-version-probe' && x.responderId === zweitesMitglied.id),
    'H3 Anker: der Zug eines Zugehörigen erreicht den Gründer');

  // Jetzt derselbe Sitz, nach dem Entzug — ohne Neuverbinden.
  await listePublizieren(HAUS, [mitglied.id, gebannt.id]);
  const vorher = eingangG.length;
  m2.ws.send(zieher(zweitesMitglied));
  await warte(400);
  expect(!eingangG.slice(vorher).some(x => x.type === 'space-version-probe'),
    'H3 der Entzogene kann nicht mehr ZIEHEN — sein Zug erreicht niemanden');

  for (const s of [g, m, m2]) { try { s.ws.close(); } catch {} }
  await warte(200);
  await listePublizieren(HAUS, [mitglied.id, zweitesMitglied.id, gebannt.id]);
}

// ══ Das Haus syncht weiter ══════════════════════════════════════════════
{
  const a = await beitreten(MLS, { authFrame: await userAuthFrame(mitglied), offenHalten: true });
  const b = await beitreten(MLS, { authFrame: await userAuthFrame(zweitesMitglied), offenHalten: true });
  const eingangA = lauschen(a), eingangB = lauschen(b);
  const commit = (wer) => JSON.stringify({
    algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'AAAA', epoch: 3,
    senderRegistrationId: 1, senderDeviceId: wer.id,
  });
  a.ws.send(commit(mitglied));
  b.ws.send(commit(zweitesMitglied));
  await warte(400);
  expect(eingangB.some(x => x.senderDeviceId === mitglied.id)
      && eingangA.some(x => x.senderDeviceId === zweitesMitglied.id),
    'Gegenrichtung: zwei Mitglieder in der MLS-Leitung — der Commit geht hin UND her');
  for (const s of [a, b]) { try { s.ws.close(); } catch {} }
  await warte(200);
}

// ══ Das Fenster — gemessen, nicht behauptet ═════════════════════════════
//
// Zwischen dem Aufnehmen eines Mitglieds und dem Publizieren der neuen Liste
// liegen zwei getrennte Aufrufe desselben Gründer-Geräts. Wer dazwischen
// beitritt, kommt NICHT hinein — das ist der Preis des Riegels, und er gehört
// gemessen statt weggeschätzt. Wichtiger als das Fenster ist, dass es sich
// SCHLIESST: der Abgewiesene bekommt ein `close` (nicht Schweigen), an das der
// MLS-Empfänger seinen Wiederaufbau hängt.
{
  const vorher = await beitreten(MLS, { authFrame: await userAuthFrame(frisch) });
  expect(vorher.joined === false, 'Fenster: der frisch Aufgenommene kommt VOR der Publikation nicht hinein');
  expect(vorher.closeCode === 4001,
    `Fenster: er bekommt einen Close (${vorher.closeCode}) statt Schweigen — sein Client baut nach 3 s neu auf`);

  await listePublizieren(HAUS, [mitglied.id, zweitesMitglied.id, gebannt.id, frisch.id]);
  const nachher = await beitreten(MLS, { authFrame: await userAuthFrame(frisch) });
  expect(nachher.joined === true,
    'Fenster SCHLIESST SICH: mit der publizierten Liste kommt er hinein — ohne Server-Neustart');
}

// ── Schluss ──────────────────────────────────────────────────────────────
for (const ws of offen) { try { ws.close(); } catch {} }
await warte(200);

console.log(`\n${ok} ok, ${fail} fehlgeschlagen`);

// ── VERLÄSSLICHKEIT — gemessen, nicht geschätzt ─────────────────────────
//
// Gemessen am 05.09.2026, gegen `58ca7d42` plus den Riegel dieses Deckblatts.
//
//   * Gegen den HEILEN Stand: 5 von 5 Läufen grün (36 Prüfungen), 0 falsch rot.
//   * Gegen den KAPUTTEN Stand: 7 Mutanten, jeder vor dem Lauf im Baum
//     nachgewiesen, je 3–5 Läufe, jedes Mal dieselbe Zahl. Und — das ist der
//     Punkt der Aufstellung — jeder stirbt an einem ANDEREN Halt: ein Mutant
//     belegt nur die Zusicherungen BIS zu der, an der er fällt.
//
//       Mutant                                   rot  stirbt an
//       ────────────────────────────────────────────────────────────────────
//       M1 Beitritts-Gate raus                    7   H1 (Zutritt)
//       M2 Empfänger-Filter im Fan-Out raus       2   H2 (Widerruf/Zustellung)
//       M3 Sender-Filter im Fan-Out raus          1   H3 (der Entzogene zieht)
//       M4 Anwesenheits-Filter raus               4   H4 (Anwesenheit)
//       M5 ZU ENG: nur die Liste, kein Gründer-   9   H1-Gegenrichtung
//          Anker und keine Konto-Auflösung            (Abbruch am Aufbau von H2)
//       M6 STILL statt Close am Beitritt          1   Fenster (Wiederaufbau)
//       M7 nur UMBENANNT (drei Namen, 15 Stellen) 0   — muss GRÜN bleiben
//
//     M5 ist die Gegenrichtung: ein Lauf, der nur zählt, wer draußen bleibt,
//     sähe ihn als besonders gründlichen Riegel. Er sperrt den GRÜNDER aus
//     seinem eigenen Haus aus und legt das Haus still.
//
//     M6 ist der, den man nicht erwartet: er verletzt keine Zusicherung über
//     Geheimhaltung, sondern die über die WIEDERKEHR. Ohne ihn wäre die
//     Entscheidung „Close statt Schweigen" eine unbelegte Behauptung.
//
//     M7 muss GRÜN bleiben und tut es (3 von 3): dieser Lauf misst über die
//     Leitung, nicht über Namen im Server. Wer die Funktionen umbenennt, macht
//     niemandem etwas kaputt — und dieser Lauf hält keinen Deploy dafür auf.
//
//   * Kein Timer nach außen, kein Netz: eigener Server auf freiem Port,
//     Wegwerf-Datenbank. Die Wartezeiten (300–400 ms) messen keine Frist,
//     sondern lassen Rahmen einlaufen; jede Zeile, die eine ABWESENHEIT
//     behauptet, hat direkt daneben einen ANKER, der die Anwesenheit desselben
//     Rahmens beim Zugehörigen belegt. Ohne den wäre „er bekommt nichts" auch
//     dann grün, wenn niemand gesendet hat.
process.exit(fail === 0 ? 0 : 1);
