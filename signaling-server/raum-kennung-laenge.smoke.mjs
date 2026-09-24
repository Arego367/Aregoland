// Deckblatt 2113 — der Server kürzt keine Raum-Kennung mehr.
//
// ── DER BEFUND (gemessen, Prüfer 2113) ────────────────────────────────────
//
// `join` kürzte die Raum-Kennung still auf 128 Zeichen und bestätigte den
// gekürzten Namen. Der Willkommens-Kanal heißt `space-chat:<Haus>:ch-global-<Haus>`
// — 148 Zeichen mit der gebundenen Haus-Kennung. Das Gerät vergleicht
// `joined.room` wörtlich mit dem, was es geschickt hat (1686), hielt seine
// Kanal-Leitung darum nie für beigetreten, und in keinem Global-Kanal ging eine
// Nachricht raus. Die beiden Haus-Kanal-Prüfläufe rechneten die Kürzung bis
// dahin selbst nach (`raumName = r.slice(0, 128)`) und sahen den Fehler so nie.
//
// ── WAS DIESER LAUF FESTNAGELT ────────────────────────────────────────────
//
//   K1  Der Willkommens-Kanal: `joined.room` ist WÖRTLICH die geschickte
//       Kennung — auf der Leitung, wie die App sie baut (ein Raum, ohne `mux`),
//       und auf einer Mux-Leitung.
//   K2  Senden unter dem vollen Namen kommt an — mit `room`-Feld (Mux, das Relay
//       prüft `ws._rooms` gegen genau diesen Namen) und ohne (die App-Leitung).
//   K3  Die Grenze: 256 Zeichen gehen wörtlich durch, 257 werden mit
//       `room_id_too_long` abgewiesen, statt still einen anderen Raum zu
//       betreten — und die Leitung bleibt für andere Räume stehen.
//
// Anker gegen einen Lauf, der gar nichts misst: jede Zeile, die eine Gleichheit
// behauptet, braucht vorher ein angekommenes `joined` überhaupt.
//
// WO DIESER LAUF LÄUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`.
//
// Lauf:  node signaling-server/raum-kennung-laenge.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import {
  gebundeneHausKennung, signiere, verankereHaus, publiziereAnwesenheitsListe,
} from './test-space-anchor.mjs';

const TEST_DB = smokeDbPath('raum-kennung-laenge.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}
function aufbau(cond, label) {
  expect(cond, `AUFBAU ${label}`);
  if (!cond) { console.log(`\n${ok} ok, ${fail} fehlgeschlagen (Aufbau gescheitert — Abbruch)`); process.exit(1); }
}

const gruender = await makeIdentity();
const mitglied = await makeIdentity();

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify({ [gruender.id]: 18, [mitglied.id]: 18 });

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

const schluessel = (wer) => ({ privateKey: wer.priv, publicKeyJwk: wer.jwk });
const HAUS = gebundeneHausKennung(gruender.id, '2113-haus');
// Dieselbe Regel wie `createGlobalChannel` (`spaces-domain.ts`) und der Raum der
// Kanal-Leitung (`SpacesScreen.tsx`): `space-chat:<Haus>:<Kanal>`.
const GLOBAL = `space-chat:${HAUS}:ch-global-${HAUS}`;

const liveVerbindung = [];
for (const wer of [gruender, mitglied]) liveVerbindung.push(await online(TEST_PORT, wer));
await verankereHaus(BASE, HAUS, gruender.id, schluessel(gruender));
await publiziereAnwesenheitsListe(BASE, HAUS, gruender.id, schluessel(gruender), [mitglied.id]);

async function bis(bedingung, frist = 6000) {
  const ende = Date.now() + frist;
  while (Date.now() < ende) {
    if (bedingung()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return bedingung();
}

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
  aufbau(await bis(() => l.eingang.some((m) => m.type === 'auth_ok')), `auth_ok für ${wer.id.slice(0, 12)}`);
  return l;
}

/** Tritt bei und wartet auf die Antwort — `joined` oder `join_rejected`, welcher Raum auch immer. */
async function tritt(l, roomId, { mux = false } = {}) {
  const seit = l.eingang.length;
  l.ws.send(JSON.stringify(mux ? { type: 'join', roomId, mux: true } : { type: 'join', roomId }));
  await bis(() => l.closeCode !== null
    || l.eingang.slice(seit).some((m) => m.type === 'joined' || m.type === 'join_rejected'));
  return l.eingang.slice(seit).find((m) => m.type === 'joined' || m.type === 'join_rejected') ?? null;
}

// ══ K1 — der Willkommens-Kanal wird unter seinem vollen Namen bestätigt ══════
aufbau(GLOBAL.length === 148, `der Willkommens-Kanal hat ${GLOBAL.length} Zeichen (erwartet 148 — sonst misst K1 nichts über 128)`);

const gApp = await leitung(gruender);
const mApp = await leitung(mitglied);
const gMux = await leitung(gruender);
{
  const a = await tritt(gApp, GLOBAL);
  aufbau(a?.type === 'joined', `K1: die App-Leitung des Gründers bekommt \`joined\` (${a?.type ?? 'nichts'})`);
  expect(a.room === GLOBAL,
    `K1 App-Leitung: \`joined.room\` ist wörtlich die geschickte Kennung (${String(a.room).length} von ${GLOBAL.length} Zeichen)`);
  const b = await tritt(mApp, GLOBAL);
  aufbau(b?.type === 'joined', 'K1: die App-Leitung des Mitglieds bekommt `joined`');
  expect(b.room === GLOBAL, 'K1 Mitglied: `joined.room` ist wörtlich die geschickte Kennung');
  const c = await tritt(gMux, GLOBAL, { mux: true });
  aufbau(c?.type === 'joined', 'K1: die Mux-Leitung bekommt `joined`');
  expect(c.room === GLOBAL, 'K1 Mux-Leitung: `joined.room` ist wörtlich die geschickte Kennung');
}

// ══ K2 — Senden unter dem vollen Namen kommt an ══════════════════════════════
{
  let seit = mApp.eingang.length;
  gApp.ws.send(JSON.stringify({ _t: 'msg', id: 'k2-ohne-room', text: 'hallo' }));
  expect(await bis(() => mApp.eingang.slice(seit).some((m) => m.id === 'k2-ohne-room')),
    'K2 App-Leitung ohne `room`-Feld: der Rahmen kommt beim Mitglied an');

  seit = mApp.eingang.length;
  gMux.ws.send(JSON.stringify({ _t: 'msg', room: GLOBAL, id: 'k2-mit-room', text: 'hallo' }));
  expect(await bis(() => mApp.eingang.slice(seit).some((m) => m.id === 'k2-mit-room')),
    'K2 Mux-Leitung mit vollem `room`: der Rahmen kommt beim Mitglied an');

  seit = gApp.eingang.length;
  mApp.ws.send(JSON.stringify({ _t: 'msg', id: 'k2-zurueck', text: 'hallo' }));
  expect(await bis(() => gApp.eingang.slice(seit).some((m) => m.id === 'k2-zurueck')),
    'K2 Gegenrichtung: der Rahmen des Mitglieds kommt beim Gründer an');
}

// ══ K3 — die Grenze: 256 wörtlich, 257 mit Grund abgewiesen ══════════════════
{
  const x = await leitung(gruender);
  const auf = (n) => `raum-2113-${'x'.repeat(n - 'raum-2113-'.length)}`;
  const r256 = auf(256);
  const r257 = auf(257);

  const a = await tritt(x, r256, { mux: true });
  expect(a?.type === 'joined' && a.room === r256, `K3 256 Zeichen: \`joined\` mit wörtlich derselben Kennung (${a?.type}, ${String(a?.room).length})`);

  const b = await tritt(x, r257, { mux: true });
  expect(b?.type === 'join_rejected' && b.reason === 'room_id_too_long' && b.room === r257,
    `K3 257 Zeichen: \`join_rejected\` mit \`room_id_too_long\` und der geschickten Kennung (${b?.type}/${b?.reason})`);
  expect(!x.eingang.some((m) => m.type === 'joined' && typeof m.room === 'string' && r257.startsWith(m.room) && m.room !== r256),
    'K3 257 Zeichen: kein `joined` für irgendeinen gekürzten Namen');

  const c = await tritt(x, 'raum-2113-danach', { mux: true });
  expect(x.closeCode === null && c?.type === 'joined' && c.room === 'raum-2113-danach',
    'K3 nach der Abweisung trägt die Leitung weiter andere Räume');
  try { x.ws.close(); } catch {}
}

// ── Schluss ──────────────────────────────────────────────────────────────
for (const l of [gApp, mApp, gMux]) { try { l.ws.close(); } catch {} }
for (const ws of liveVerbindung) { try { ws.close(); } catch {} }

console.log(`\n${ok} ok, ${fail} fehlgeschlagen`);
process.exit(fail ? 1 : 0);
