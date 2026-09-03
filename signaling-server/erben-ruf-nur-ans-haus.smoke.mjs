// Deckblatt 1521 Schritt C — die Erben-Meldungen gehen an das Haus, nicht an alle.
//
// DER BEFUND. Die vier Meldungen der Erben-Übergabe gingen über
// `broadcastToAllOnline` an JEDE angemeldete Sitzung. Gemessen (Tester, 1521a):
// ein angemeldetes Konto ohne jede Beziehung zu den Häusern bekam 7 von 7
// Meldungen, Feld für Feld dieselben wie ein Zugehöriger — Haus-Kennungen, die
// Aregoland-Kennung des weggefallenen Gründers, wer abgelehnt und wer
// übernommen hat. Eine Personen-Kennung an jeden, der gerade online ist
// (**R6**, **P9**). Der ABFRAGE-Weg daneben ist seit 1273 auf nachgewiesene
// Zugehörige gegated — dieser Weg machte den Riegel zur halben Tür: wer warten
// kann, braucht gar nicht zu fragen.
//
// WAS DIESER LAUF EINKLAGT, in einem Satz: an einem Haus in Übergabe bekommt der
// ZUGEHÖRIGE alles und der Fremde nichts — bei allen vier Meldungen.
//
// ── WARUM BEIDE HÄLFTEN, und warum die zweite die wichtigere ist ────────────
//
// „Der Fremde bekommt nichts" allein wäre wertlos: das ist auch dann wahr, wenn
// gar nichts mehr gesendet wird. Ein Filter, der die leere Menge liefert, sieht
// von außen genauso aus wie ein richtiger. Jede Prüfung hier hat darum ihr
// Gegenstück am ZUGEHÖRIGEN — und der Zugehörige ist ein Konto, das
// ausschließlich in der Anwesenheits-Liste des Hauses steht (`mitleser`): weder
// Gründer noch Erbe, es tut selbst nichts. Ohne diese Trennung liefe die Messung
// über einen, der die Meldung auch auf anderem Weg bekommen könnte.
//
// ── DIE STELLE, DIE OHNE EIGENEN FALL STILL UMFÄLLT: die Reihenfolge ────────
//
// `space_grace_expired` wird gesendet, NACHDEM `deleteSpaceCompletely` gelaufen
// ist — und das räumt über `purgeSpaceBoundRows` die Anwesenheits-Liste des
// Hauses weg (`space_channel_acl`). Genau daran liest `idIsSpaceInsider` die
// Zugehörigkeit ab. Wer die Empfänger erst danach einsammelt, bekommt IMMER die
// leere Menge: die Meldung ginge an niemanden, jedes Mitglied behielte für immer
// ein Haus, das es nicht mehr gibt — und rot würde davon in einem Lauf, der nur
// den Fremden zählt, überhaupt nichts, weil „an niemanden" genau das ist, was
// der Filter im Normalfall auch tut. Der Fall unten misst darum ausdrücklich am
// ZUGEHÖRIGEN.
//
// ── ECHTE WEGE, KEINE GESTELLTE REIHENFOLGE ────────────────────────────────
//
// Der Gründer-Anker und die Anwesenheits-Liste entstehen über ihre echten
// Endpunkte (`POST /spaces/:id/subscription`, `POST /space-channel-acl`, beide
// signiert), und das Gründer-Konto fällt über den echten Auto-Cleanup-Pfad
// (`runAutoCleanup1137c` → `deleteAccountForUser`) — nicht über eine von Hand
// gesetzte Zeile. Nur so misst der erste Fall wirklich den Einmal-Ruf.
//
// VERLÄSSLICHKEIT — gemessen, nicht geschätzt. Die Zahlen stehen am Ende dieser
// Datei, direkt bei den Mutanten, gegen die sie gemessen wurden.
//
// WO DIESER LAUF LÄUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`.
//
// Lauf:  node signaling-server/erben-ruf-nur-ans-haus.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { webcrypto } from 'crypto';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import { gebundeneHausKennung } from './test-space-anchor.mjs';

const { subtle } = webcrypto;

const TEST_DB = smokeDbPath('erben-ruf-nur-ans-haus.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const JSON_H = { 'Content-Type': 'application/json' };

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

// ── Die Beteiligten ────────────────────────────────────────────────────────
//
// VOR dem Server-Import erzeugt: die Hand-Freischaltung der FSK-Stufe
// (`AREGOLAND_ACCOUNT_FSK`) wird beim Start EINMAL gelesen, und ohne Stufe weist
// der Anker-Weg das Haus-Anlegen mit 403 ab. Wer die Reihenfolge dreht, sieht
// einen Riegel, der gar nicht der gemessene ist.
const gruender = await makeIdentity();   // Gründer des Hauses; sein Konto fällt gleich
const erbe     = await makeIdentity();   // steht in der Anwesenheits-Liste, lehnt ab und nimmt an
const mitleser = await makeIdentity();   // steht NUR in der Anwesenheits-Liste, tut sonst nichts
const fremd    = await makeIdentity();   // echtes, angemeldetes Konto — in keinem Haus

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify({
  [gruender.id]: 18, [erbe.id]: 18, [mitleser.id]: 18, [fremd.id]: 18,
});

const { runMaintenanceTick, runAutoCleanup1137c } = await import('./server.js');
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
const iso = (ms) => new Date(ms).toISOString();
const TAG = 24 * 60 * 60 * 1000;
const CALL_ACL_CHANNEL = '__call__';
const HAUS = gebundeneHausKennung(gruender.id, '1521-uebergabe');

const sign = async (priv, text) => Buffer.from(await subtle.sign(
  { name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(text),
)).toString('base64');

// Spiegel von `canonicalAclsHash` in server.js — die Publikation wird gegen
// diesen Hash signiert.
async function aclsHashHex(acls) {
  const norm = acls
    .map(e => ({ c: String(e.channel_id ?? ''), r: [...(e.reader_ids ?? [])].map(String).sort() }))
    .filter(e => e.c)
    .sort((a, b) => (a.c < b.c ? -1 : a.c > b.c ? 1 : 0));
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(norm)));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const eingang = new Map();               // Kennung → empfangene Erben-Meldungen
const ERBEN_TYPEN = new Set([
  'space_founder_deleted', 'space_heir_advanced', 'space_heir_accepted', 'space_grace_expired',
]);
const offen = [];

async function bring(who) {
  eingang.set(who.id, []);
  const ws = await online(TEST_PORT, who);
  ws.on('message', (roh) => {
    try {
      const m = JSON.parse(roh.toString());
      if (ERBEN_TYPEN.has(m.type)) eingang.get(who.id).push(m);
    } catch {}
  });
  offen.push(ws);
  return ws;
}

await bring(gruender);
await bring(erbe);
await bring(mitleser);
await bring(fremd);

// Die Gegenprobe zur Gegenprobe: eine Leitung, die sich NIE angemeldet hat. Sie
// stand schon vor 1521 nicht in `onlineUsers` (der Eintrag hängt seit 1247 am
// Nachweis) — sie ist hier, damit „der Fremde bekommt nichts" nicht mit „eine
// rohe Leitung bekommt nichts" verwechselt wird. Der Unterschied ist der ganze
// Befund: der Fremde war ANGEMELDET und bekam trotzdem alles.
const rohEmpfangen = [];
const rohWs = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws-signal`);
await new Promise((res, rej) => { rohWs.once('open', res); rohWs.once('error', rej); });
rohWs.on('message', (roh) => {
  try { const m = JSON.parse(roh.toString()); if (ERBEN_TYPEN.has(m.type)) rohEmpfangen.push(m); } catch {}
});
offen.push(rohWs);

// ── Haus anlegen: Anker + Anwesenheits-Liste, beide über ihre echten Wege ───
{
  const ts = Date.now();
  const res = await fetch(`${BASE}/spaces/${encodeURIComponent(HAUS)}/subscription`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      gruender_id: gruender.id, timestamp: ts,
      signature: await sign(gruender.priv, `space-sub-init|${HAUS}|${gruender.id}|${ts}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (res.status !== 200) { console.error(`Anker nicht angelegt: ${res.status}`); process.exit(1); }

  const acls = [{ channel_id: CALL_ACL_CHANNEL, reader_ids: [gruender.id, erbe.id, mitleser.id] }];
  const version = Date.now();
  const ts2 = Date.now();
  const aclRes = await fetch(`${BASE}/space-channel-acl`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      space_id: HAUS, gruender_id: gruender.id, version, timestamp: ts2, acls,
      signature: await sign(gruender.priv,
        `space-channel-acl|${HAUS}|${gruender.id}|${version}|${await aclsHashHex(acls)}|${ts2}`),
      gruender_public_key_jwk: gruender.jwk,
    }),
  });
  if (aclRes.status !== 200) { console.error(`Anwesenheits-Liste nicht publiziert: ${aclRes.status}`); process.exit(1); }
}

const leeren = () => { for (const k of eingang.keys()) eingang.set(k, []); rohEmpfangen.length = 0; };
const von = (who, typ) => eingang.get(who.id).filter((m) => m.type === typ && m.space_id === HAUS);
const warte = (ms = 400) => new Promise((r) => setTimeout(r, ms));

// Ein Fall, zwei Hälften — immer beide, nie nur eine.
function fall(typ, label) {
  expect(von(mitleser, typ).length === 1,
    `${label}: der Zugehörige bekommt sie (waren ${von(mitleser, typ).length})`);
  expect(von(fremd, typ).length === 0,
    `${label}: das fremde ANGEMELDETE Konto bekommt sie NICHT (waren ${von(fremd, typ).length})`);
  expect(rohEmpfangen.filter((m) => m.type === typ).length === 0,
    `${label}: die nie angemeldete Leitung bekommt sie NICHT`);
}

// ══ Fall 1 — `space_founder_deleted` (der Einmal-Ruf) ══════════════════════
//
// Das Gründer-Konto fällt über den echten Auto-Cleanup: keine EUDI-Verknüpfung,
// Lebenszeichen älter als die 180-Tage-Grenze. Der Löschpfad ist derselbe wie
// bei `POST /account/delete`.
leeren();
db.run(`UPDATE user_auth SET letzter_heartbeat = ? WHERE device_id = ?`, [iso(Date.now() - 200 * TAG), gruender.id]);
await runAutoCleanup1137c();
await warte();

fall('space_founder_deleted', 'Einmal-Ruf');
{
  const m = von(mitleser, 'space_founder_deleted')[0];
  // Die Kennung des weggefallenen Gründers ist die EINE Personen-Angabe, die der
  // Empfänger wirklich braucht: an ihr hängt lokal `isCurrentHeir` und damit das
  // Übergabe-Banner mit Annehmen/Ablehnen. Sie bleibt drin — sie geht jetzt nur
  // noch an das Haus. Ohne diese Prüfung wäre der Lauf auch grün, wenn jemand
  // sie streicht und dem Erben damit sein Angebot nimmt.
  expect(!!m && m.old_founder_id === gruender.id,
    'Einmal-Ruf: der Zugehörige bekommt die alte Gründer-Kennung (das Banner hängt daran)');
}

// ══ Fall 2 — `space_heir_advanced` aus dem Takt ════════════════════════════
leeren();
db.run(`UPDATE space_founder_deleted SET current_heir_window_ends_at = ? WHERE space_id = ?`,
  [iso(Date.now() - 60_000), HAUS]);
runMaintenanceTick();
await warte();

fall('space_heir_advanced', 'Fortschritts-Ruf (Takt)');
{
  const m = von(mitleser, 'space_heir_advanced')[0];
  // 1273 Schritt X: dieser Ruf muss den Übergabe-Stand auch ANLEGEN können —
  // dafür braucht er `old_founder_id` UND `founder_deleted_at`. Fehlt eines,
  // legt der Empfänger nichts an (fail-closed) und der Erbe sieht sein Angebot
  // nie. Der Empfänger-Filter darf daran nichts ändern.
  expect(!!m && m.old_founder_id === gruender.id && typeof m.founder_deleted_at === 'string',
    'Fortschritts-Ruf: trägt weiterhin alles zum Anlegen (1273 Schritt X bleibt heil)');
}

// ══ Fall 3 — `space_heir_advanced` aus dem Ablehnen ════════════════════════
leeren();
{
  const ts = Date.now();
  const r = await fetch(`${BASE}/spaces/${encodeURIComponent(HAUS)}/heir-decline`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      device_id: erbe.id, timestamp: ts, public_key_jwk: erbe.jwk,
      signature: await sign(erbe.priv, `space-heir-decline|${HAUS}|${erbe.id}|${ts}`),
    }),
  });
  expect(r.status === 200, `Ablehnen angenommen (war ${r.status})`);
}
await warte();

fall('space_heir_advanced', 'Fortschritts-Ruf (Ablehnen)');
{
  const m = von(mitleser, 'space_heir_advanced')[0];
  // `declined_by` sagte jedem Empfänger, WER ausgeschlagen hat. Es hatte im
  // ganzen Baum genau eine Fundstelle — die Schreibstelle. Auch dem Zugehörigen
  // gehört das nicht mitgeteilt (**P9**): der Ruf gibt ihm nichts, sondern nur
  // etwas ÜBER einen anderen. Beide Wege sehen für ihn jetzt gleich aus.
  expect(!!m && m.declined_by === undefined,
    'Ablehnen: die Kennung des Ablehnenden ist RAUS — auch beim Zugehörigen');
  expect(!!m && von(mitleser, 'space_heir_advanced').length === 1,
    'Ablehnen: derselbe Ruf-Typ wie der Takt, der Empfänger sieht keinen Unterschied');
}

// ══ Fall 4 — `space_heir_accepted` ═════════════════════════════════════════
leeren();
{
  const ts = Date.now();
  const r = await fetch(`${BASE}/spaces/${encodeURIComponent(HAUS)}/heir-accept`, {
    method: 'POST', headers: JSON_H,
    body: JSON.stringify({
      device_id: erbe.id, timestamp: ts, public_key_jwk: erbe.jwk,
      signature: await sign(erbe.priv, `space-heir-accept|${HAUS}|${erbe.id}|${ts}`),
    }),
  });
  expect(r.status === 200, `Annehmen angenommen (war ${r.status})`);
}
await warte();

fall('space_heir_accepted', 'Annahme-Ruf');
expect(von(erbe, 'space_heir_accepted').length === 1,
  'Annahme-Ruf: der neue Gründer bekommt ihn — der Anker-Schwenk davor nimmt ihm nichts');

// ══ Fall 5 — `space_grace_expired`, und mit ihm die Reihenfolge ════════════
//
// Die Übergabe von oben ist mit der Annahme aufgelöst; für den Fristablauf steht
// hier eine frische Zeile mit abgelaufener Frist. Das Haus fällt dabei ganz —
// samt seiner Anwesenheits-Liste. Wer die Empfänger erst DANACH einsammelt,
// fragt eine Liste, die es nicht mehr gibt.
leeren();
db.run(
  `INSERT INTO space_founder_deleted
     (space_id, old_founder_id, founder_deleted_at, grace_ends_at,
      current_heir_index, current_heir_window_ends_at, status, reason)
   VALUES (?, ?, ?, ?, 0, ?, 'awaiting_heir', 'manual')`,
  [HAUS, gruender.id, iso(Date.now() - 61 * TAG), iso(Date.now() - 60_000),
   iso(Date.now() - 60_000)],
);
runMaintenanceTick();
await warte();

fall('space_grace_expired', 'Fristablauf');
expect(
  (db.exec(`SELECT space_id FROM space_channel_acl WHERE space_id = ?`, [HAUS])[0]?.values ?? []).length === 0,
  'Fristablauf: die Anwesenheits-Liste ist mit dem Haus gefallen — die Empfänger mussten VORHER feststehen',
);

// ── Schluss ────────────────────────────────────────────────────────────────
for (const ws of offen) { try { ws.close(); } catch {} }
await warte(200);

console.log(`\n${ok} ok, ${fail} fehlgeschlagen`);

// ── VERLÄSSLICHKEIT — gemessen, nicht geschätzt ────────────────────────────
//
//   * Gegen den HEILEN Stand: 5 von 5 Läufen grün, 0 falsch rot.
//   * Gegen den KAPUTTEN Stand: 4 Mutanten, jeder vor dem Lauf im Baum
//     nachgewiesen, je 3 Läufe, jedes Mal dieselbe Zahl (von 23 Prüfungen):
//       - Filter ganz raus (Rundruf an alle wie vorher)   → 5 von 23 rot
//       - Filter liefert immer die leere Menge             → 10 von 23 rot
//       - `space_grace_expired` erst NACH dem Abbau
//         eingesammelt (die Reihenfolge)                   → 1 von 23 rot
//       - `declined_by` wieder mitgesendet                 → 1 von 23 rot
//     Die ersten beiden sind das Paar, um das es geht: 5 gegen 10. Ein Lauf, der
//     nur den Fremden zählt, fiele beim ersten Mutanten um und beim zweiten
//     nicht — der leere Filter sähe für ihn richtig aus.
//     Der dritte ist der Grund, warum jeder Fall seine Zugehörigen-Hälfte hat:
//     er dreht NUR die Reihenfolge an einer Stelle, und gegen ihn bleibt eine
//     reine „der Fremde bekommt nichts"-Messung vollständig grün.
//   * Kein Timer, kein Netz nach außen, keine Uhr-Abhängigkeit: die Fristen sind
//     relativ zum Lauf gesetzt, Takt und Auto-Cleanup werden direkt gerufen.
process.exit(fail === 0 ? 0 : 1);
