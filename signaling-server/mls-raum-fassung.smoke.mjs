// Deckblatt 1658 — der dritte Haus-Raum fasst so viele wie die beiden anderen.
//
// DER BEFUND. Die Beitritts-Grenze im `join`-Zweig lautete:
//
//     const limit = isInbox || isDeviceSync ? 50 : (isSpaceChat || isSpaceMeta) ? 500 : 2;
//
// `isSpaceMls` kam darin nicht vor. Der dritte Haus-Raum — `space-mls:<Haus>`,
// über den die MLS-Gruppen-Commits laufen (1521 Schritt D) — fiel damit in den
// Rest-Zweig und fasste ZWEI Leitungen, während `space-chat:` und `space-meta:`
// desselben Hauses 500 durften.
//
// Gelesen hat es 1658 am Quelltext, gemessen hat es 1665 (Tester, bei der
// Gegenprobe zu 1535), ohne dass die beiden voneinander wussten: Gerät 1 und 2
// kamen in `space-mls:` hinein, Gerät 3, 4 und 5 bekamen `close 1008 Room full`;
// an `space-meta:` kamen dieselben fünf alle hinein. Alle fünf waren
// nachgewiesene Zugehörige desselben Hauses.
//
// WARUM DAS MEHR IST ALS EINE SCHIEFE ZAHL: `src/app/lib/mls/commit-broadcast.ts`
// meldet sich OHNE `mux: true` an (beide `join`-Rahmen, im `onReady` von
// `attachSpaceSocketAuth`). Für eine Nicht-Mux-Leitung kappt ein voller Raum
// nicht den Beitritt, sondern die GANZE Leitung mit `1008` — und diese Leitungen
// verbinden sich nicht von selbst neu. In einem Haus mit mehr als zwei
// MLS-Geräten kam das dritte also gar nicht erst in die Schlüssel-Verteilung.
// Darum misst dieser Lauf nicht nur „ist drin", sondern auch „die Leitung steht
// noch": eine Fassung, die den Beitritt höflich ablehnt und die Leitung stehen
// lässt, wäre ein anderer Zustand als der, den 1665 gemessen hat.
//
// ── WIE DIESER LAUF MISST: gegen `space-meta:`, nicht gegen eine Wunschzahl ──
//
// Die Zusicherung lautet „so viele wie an den beiden anderen Haus-Räumen". Eine
// fest eingetippte Zahl würde das NICHT messen — sie würde messen, was der
// Schreiber dieses Laufs für richtig hielt, und beim nächsten Umbau an
// `space-meta:` still auseinanderlaufen. Gemessen wird darum der VERGLEICH:
// jedes Gerät versucht beide Räume, und für jedes muss dasselbe herauskommen.
// Fasst jemand `space-meta:` an und lässt `space-mls:` stehen, wird dieser Lauf
// rot. (Derselbe Griff wie in `mls-raum-riegel.smoke.mjs`, dort für den Riegel
// statt für die Fassung.)
//
// Die Liste steht trotzdem daneben, denn ein reiner Vergleich wäre auch dann
// grün, wenn BEIDE Räume nur zwei fassten — genau der Zustand, den 1665 gemessen
// hat, nur einen Raum weiter.
//
// ── WAS DIESER LAUF NICHT MISST, und das gehört hingeschrieben ──────────────
//
// Er misst „mehr als zwei" und „dieselbe Zahl wie `space-meta:` bis GERAETE".
// Er misst NICHT, dass es genau 500 sind und nicht 50: dafür bräuchte es 51
// gleichzeitige Leitungen im Gate, und ein Fehlgriff in den 50er-Zweig
// (`isInbox || isDeviceSync`) bliebe hier grün. Der Mutant dazu steht unten in
// den Zahlen ausdrücklich mit „0 rot" — wer ihn für gefangen hält, irrt.
//
// WO DIESER LAUF LÄUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`. In die
// kuratierte Liste von Phase 1 gehört er NICHT: er lädt keinen App-Code und
// braucht darum kein `tsx`.
//
// Lauf:  node signaling-server/mls-raum-fassung.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('mls-raum-fassung.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;
const JSON_H = { 'Content-Type': 'application/json' };

// Fünf, weil 1665 mit fünf gemessen hat — drei würden den Befund auch fangen,
// aber dann beschriebe dieser Lauf eine andere Messung als die, auf die er sich
// beruft. Die alte Grenze war 2; alles darüber ist der Nachweis.
const GERAETE = 5;

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

// Vor dem Server-Import: die Hand-Freischaltung der FSK-Stufe wird beim Start
// EINMAL gelesen, und ohne Stufe weist der Anker-Weg das Haus-Anlegen ab.
const gruender = await makeIdentity();
const geraete = [];
for (let i = 0; i < GERAETE; i++) geraete.push(await makeIdentity());

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify(
  Object.fromEntries([gruender, ...geraete].map((w) => [w.id, 18])),
);

await import('./server.js');

{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) { console.error('Server horcht nicht — Smoke abgebrochen.'); process.exit(1); }
}

const HAUS = gebundeneHausKennung(gruender.id, '1658-haus');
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

// Anker + Anwesenheits-Liste über ihre echten, signierten Endpunkte. Alle fünf
// Geräte stehen darin — seit 1535 fragt der Beitritt nach der ZUGEHÖRIGKEIT,
// ein Nicht-Zugehöriger käme also aus einem ganz anderen Grund nicht hinein und
// dieser Lauf mäße dann die Fassung gar nicht mehr.
async function hausAnlegen(spaceId, g, leser) {
  const ts = Date.now();
  const r1 = await fetch(`${BASE}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      gruender_id: g.id, timestamp: ts,
      signature: await sign(g.priv, `space-sub-init|${spaceId}|${g.id}|${ts}`),
      gruender_public_key_jwk: g.jwk,
    }),
  });
  if (r1.status !== 200) { console.error(`Anker (${spaceId}): ${r1.status}`); process.exit(1); }
  const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: leser.map(x => x.id) }];
  const version = Date.now();
  const ts2 = Date.now();
  const r2 = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: spaceId, gruender_id: g.id, version, timestamp: ts2, acls,
      signature: await sign(g.priv,
        `space-channel-acl|${spaceId}|${g.id}|${version}|${await aclsHashHex(acls)}|${ts2}`),
      gruender_public_key_jwk: g.jwk,
    }),
  });
  if (r2.status !== 200) { console.error(`Anwesenheits-Liste (${spaceId}): ${r2.status}`); process.exit(1); }
}

async function userAuthFrame(who) {
  const ts = Date.now().toString();
  return {
    type: 'auth', deviceId: who.id, publicKeyJwk: who.jwk,
    signature: await sign(who.priv, who.id + 'auth' + ts), timestamp: ts,
  };
}

// Ein Beitritt auf frischer Leitung, die danach OFFEN BLEIBT — sonst wäre der
// Raum nach jedem Versuch wieder leer und die Fassung nie erreicht.
//
// Ohne `mux`, wie der echte Client: nur so kappt eine Ablehnung die ganze
// Leitung, und genau das ist der Schaden, um den es hier geht. `auth` vor
// `join`, `join` erst nach `auth_ok` — der Server prüft den Nachweis asynchron,
// ein sofort hinterhergeschicktes `join` könnte die Sitzung überholen.
function beitreten(roomId, authFrame) {
  return new Promise((fertig) => {
    const ws = new WebSocket(WS_URL);
    const erg = { ws, joined: false, peers: null, closeCode: null, rejected: null };
    let raus = false;
    const schluss = () => { if (raus) return; raus = true; clearTimeout(frist); fertig(erg); };
    const frist = setTimeout(schluss, 3000);
    ws.on('open', () => { try { ws.send(JSON.stringify(authFrame)); } catch {} });
    ws.on('message', (roh) => {
      let m; try { m = JSON.parse(roh.toString()); } catch { return; }
      if (m.type === 'auth_ok') { try { ws.send(JSON.stringify({ type: 'join', roomId })); } catch {} return; }
      if (m.type === 'joined') { erg.joined = true; erg.peers = m.peers; schluss(); return; }
      if (m.type === 'join_rejected') { erg.rejected = m.reason ?? 'unbekannt'; schluss(); return; }
    });
    ws.on('close', (code) => { erg.closeCode = code; schluss(); });
    ws.on('error', () => { schluss(); });
  });
}

// ── Aufbau ────────────────────────────────────────────────────────────────
for (const who of [gruender, ...geraete]) {
  offen.push(await online(TEST_PORT, who));   // Schlüssel live beweisen (374)
}
await hausAnlegen(HAUS, gruender, [gruender, ...geraete]);

const MLS  = `space-mls:${HAUS}`;
const META = `space-meta:${HAUS}`;

// Nacheinander, damit die Anwesenheitszahl `peers` deterministisch 1..GERAETE
// durchzählt: gleichzeitige Beitritte kämen in beliebiger Reihenfolge an.
async function raumFuellen(roomId) {
  const zeilen = [];
  for (const g of geraete) zeilen.push(await beitreten(roomId, await userAuthFrame(g)));
  return zeilen;
}

const mls  = await raumFuellen(MLS);
const meta = await raumFuellen(META);

// ── Hälfte 1: `space-mls:` fasst so viel wie `space-meta:` ────────────────
for (let i = 0; i < GERAETE; i++) {
  expect(mls[i].joined === meta[i].joined,
    `Gerät ${i + 1}: gleicher Ausgang an beiden Haus-Räumen `
    + `(mls=${mls[i].joined ? 'drin' : 'draußen'}, meta=${meta[i].joined ? 'drin' : 'draußen'})`);
}

// ── Hälfte 2: und die Zahl ist die richtige ──────────────────────────────
//
// Ein reiner Vergleich wäre auch grün, wenn BEIDE Räume nur zwei fassten.
for (let i = 0; i < GERAETE; i++) {
  expect(mls[i].joined === true && mls[i].peers === i + 1,
    `Gerät ${i + 1} ist im MLS-Raum drin (peers=${mls[i].peers ?? '—'}`
    + `${mls[i].closeCode ? `, close ${mls[i].closeCode}` : ''}${mls[i].rejected ? `, abgelehnt: ${mls[i].rejected}` : ''})`);
}
for (let i = 0; i < GERAETE; i++) {
  expect(meta[i].joined === true && meta[i].peers === i + 1,
    `Kontrolle — Gerät ${i + 1} ist im Meta-Raum drin (peers=${meta[i].peers ?? '—'})`);
}

// ── Hälfte 3: die Leitung steht noch ─────────────────────────────────────
//
// Der eigentliche Schaden. Ohne `mux` beantwortet der Server einen vollen Raum
// mit `close 1008` auf die ganze Leitung, nicht mit einer Absage für den einen
// Raum. Eine Fassung, die nur den Beitritt verweigerte, wäre ein anderer und
// deutlich milderer Zustand — dieser Halt hält beide auseinander.
for (let i = 0; i < GERAETE; i++) {
  expect(mls[i].ws.readyState === 1 && mls[i].closeCode === null,
    `Gerät ${i + 1}: MLS-Leitung ist ganz geblieben`
    + `${mls[i].closeCode ? ` — kam aber close ${mls[i].closeCode}` : ''}`);
}

// ── Schluss ──────────────────────────────────────────────────────────────
for (const z of [...mls, ...meta]) { try { z.ws.close(); } catch {} }
for (const ws of offen) { try { ws.close(); } catch {} }
await new Promise((r) => setTimeout(r, 200));

console.log(`\n${ok} ok, ${fail} fehlgeschlagen`);

// ── VERLÄSSLICHKEIT — gemessen, nicht geschätzt ──────────────────────────
//
// Gemessen gegen `a5f8a233` + der Änderung dieses Deckblatts. Der Stand steht
// dabei, weil eine Zahl für den Baum gilt, in dem sie erhoben wurde: landet
// zwischen dieser Messung und der Auslieferung ein fremder Commit auf
// `server.js`, beschreiben diese Zeilen einen Baum, den danach niemand mehr hat.
//
//   * Gegen den HEILEN Stand, auf der Laufzeit, auf der DAS GATE LÄUFT
//     (Bau-Server, Node v22.23.2 — nicht der Arbeitsplatz): 5 von 5 Läufen
//     grün, je 20 Prüfungen, 0 falsch rot. Am Arbeitsplatz (v22.22.1) dieselbe
//     Zahl, 5 von 5.
//   * Phase 1b im Ganzen (der Umbau sitzt im `join`-Zweig und kann jeden
//     Server-Smoke treffen): 139 von 139 grün, dieser eingeschlossen.
//   * Gegen den KAPUTTEN Stand: 4 Mutanten, jeder vor dem Lauf im Baum
//     nachgewiesen (ein Mutant, der gar nicht greift, meldet sonst „alles
//     grün"), je 3 Läufe, jedes Mal dieselbe Zahl von 20 Prüfungen:
//       - `isSpaceMls` raus aus dem 500er-Zweig (der Befund)      → 9 rot
//       - `isSpaceMeta` raus aus dem 500er-Zweig (die Symmetrie)  → 6 rot
//       - `isSpaceMls` in den 50er-Zweig                          → 0 rot  ⚠
//       - reine Umbenennung `isSpaceMls` → anderer Name (7 Stellen) → 0 rot ✓
//
// AN WELCHEM HALT SIE STERBEN — sonst wäre unbelegt, was hinter dem ersten
// roten liegt:
//       - Mutant 1 stirbt an ALLEN DREI Hälften, je an Gerät 3, 4 und 5:
//         Vergleich (`mls=draußen, meta=drin`), MLS-Liste (`close 1008`) und
//         „Leitung ist ganz geblieben". Der Wortlaut ist die Messung aus 1665.
//       - Mutant 2 stirbt an Hälfte 1 und an der Meta-Kontrolle, je an Gerät
//         3, 4 und 5 — Hälfte 3 fasst nur die MLS-Leitungen und bleibt grün.
//     Zwei Mutanten auf drei bzw. zwei verschiedenen Halten; kein Halt dieses
//     Laufs ist ungemessen geblieben.
//
// DER DRITTE MUTANT IST GRÜN, UND DAS IST KEINE PANNE, SONDERN DIE GRENZE
// dieses Laufs — sie steht oben im Kopf schon: er fährt GERAETE Leitungen, also
// fünf. Ein Fehlgriff in den 50er-Zweig bliebe darunter und käme hier nie zum
// Vorschein. Wer ihn fangen will, braucht 51 gleichzeitige Leitungen im Gate;
// das ist der Preis, und er ist bewusst nicht bezahlt. Eine stehen gebliebene
// Zahl an dieser Stelle hätte dem nächsten Leser gesagt, dieser Lauf hüte die
// 500 — und das tut er nicht.
//
// DER VIERTE MUSS GRÜN BLEIBEN, darum steht er dabei. Er ist der einzige, der
// gesetzt wird, um ihn NICHT rot zu sehen: eine durchgängige Umbenennung ändert
// nichts an der Zusicherung. Wäre dieser Lauf davon rot geworden, hinge er an
// Namen statt am Verhalten und gehörte umgeschrieben, bevor er ins Gate darf.
//
//   * Kein Timer nach außen, kein Netz: eigener Server auf einem vergebenen
//     Port, Wegwerf-Datenbank, jede Leitung frisch. Der Beitritt läuft
//     nacheinander, damit `peers` deterministisch 1..GERAETE durchzählt.
process.exit(fail === 0 ? 0 : 1);
