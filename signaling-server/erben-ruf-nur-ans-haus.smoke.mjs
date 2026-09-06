// Die Meldungen am Haus gehen an das Haus, nicht an alle (1521 Schritt C).
//
// DER BEFUND. Die Meldungen der Erben-Übergabe gingen über
// `broadcastToAllOnline` an JEDE angemeldete Sitzung. Gemessen (Tester, 1521a):
// ein angemeldetes Konto ohne jede Beziehung zu den Häusern bekam 7 von 7
// Meldungen, Feld für Feld dieselben wie ein Zugehöriger — Haus-Kennungen, die
// Aregoland-Kennung des weggefallenen Gründers, wer abgelehnt und wer
// übernommen hat. Eine Personen-Kennung an jeden, der gerade online ist
// (**R6**, **P9**). Der ABFRAGE-Weg daneben war seit 1273 auf nachgewiesene
// Zugehörige gegated — dieser Weg machte den Riegel zur halben Tür: wer warten
// kann, braucht gar nicht zu fragen.
//
// 1617 Schritt E: AUS VIER MELDUNGEN SIND ZWEI GEWORDEN. Die Erbfolge ist
// ausgebaut (Aras: „nieder damit komplett"), und mit ihr `space_heir_advanced`
// und `space_heir_accepted`. Was bleibt:
//   * `space_founder_gone`  — der Gründer ist weg, das Haus fällt am Tag X.
//     (Hieß bis 1617 `space_founder_deleted` und trug einen Erben-Index.)
//   * `space_grace_expired` — die Frist ist um, das Haus ist gefallen.
//
// DER GEGENSTAND DIESES LAUFS ÄNDERT SICH DADURCH NICHT. Beide Meldungen tragen
// weiterhin eine Haus-Kennung, und beide sagen etwas über das Schicksal eines
// Hauses — das geht einen Fremden so wenig an wie vorher.
//
// WAS DIESER LAUF EINKLAGT, in einem Satz: an einem Haus, dessen Gründer weg
// ist, bekommt der ZUGEHÖRIGE alles und der Fremde nichts — bei beiden
// Meldungen.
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
// 1617 Schritt E: Aus vier Meldungen sind zwei geworden. `space_heir_advanced`
// und `space_heir_accepted` gab es nur, solange eine Erbfolge lief — die ist
// ausgebaut. `space_founder_deleted` heißt jetzt `space_founder_gone` und sagt
// nur noch, DASS der Gründer weg ist und wann das Haus fällt; ein Erben-Index
// steht nicht mehr drin, weil niemand mehr nachrückt.
const ERBEN_TYPEN = new Set([
  'space_founder_gone', 'space_grace_expired',
  // Die alten Namen bleiben in der Menge stehen, und das ist Absicht: käme einer
  // davon je wieder, würde er hier eingesammelt und die Fremd-Prüfung darunter
  // fiele über ihn. Eine Meldung, die niemand mehr erwartet, ist gefährlicher
  // als eine, die man kennt.
  'space_founder_deleted', 'space_heir_advanced', 'space_heir_accepted',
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

// ══ Fall 1 — `space_founder_gone` (der Einmal-Ruf) ═════════════════════════
//
// Das Gründer-Konto fällt über den echten Auto-Cleanup: keine EUDI-Verknüpfung,
// Lebenszeichen älter als die 180-Tage-Grenze. Der Löschpfad ist derselbe wie
// bei `POST /account/delete`.
leeren();
db.run(`UPDATE user_auth SET letzter_heartbeat = ? WHERE device_id = ?`, [iso(Date.now() - 200 * TAG), gruender.id]);
await runAutoCleanup1137c();
await warte();

fall('space_founder_gone', 'Einmal-Ruf');
{
  const m = von(mitleser, 'space_founder_gone')[0];
  // Was der Zugehörige wirklich braucht, ist das ENDE — bis wann sein Haus noch
  // steht. Daran hängt, ob jemand die schon freigegebene Übertragung noch
  // annimmt, bevor das Haus fällt. Ohne diese Prüfung wäre der Lauf auch grün,
  // wenn jemand die Frist aus der Meldung nimmt und das Haus damit ohne
  // Vorwarnung verschwindet (**P14**, **P16**).
  expect(!!m && typeof m.grace_ends_at === 'string' && !Number.isNaN(new Date(m.grace_ends_at).getTime()),
    'Einmal-Ruf: der Zugehörige erfährt, bis wann sein Haus noch steht');
  // 1617 Schritt E: Die Kennung des weggefallenen Gründers ist RAUS. Bis dahin
  // hing das Erben-Banner daran (`isCurrentHeir`); es gibt kein Banner mehr und
  // keinen Erben. Damit ist sie eine Personen-Angabe über einen gelöschten
  // Menschen, die niemandem mehr dient (**R6**, **P9**).
  expect(!!m && m.old_founder_id === undefined,
    'Einmal-Ruf: die Kennung des weggefallenen Gründers ist raus — auch beim Zugehörigen');
  // Und der GRUND ist ebenfalls raus: „selbst gelöscht" gegen „wegen
  // Inaktivität" ist eine Angabe über einen Menschen, mit der der Empfänger
  // nichts anfangen kann — was er tun kann, hängt allein an der Frist (**P9**).
  expect(!!m && m.reason === undefined,
    'Einmal-Ruf: warum das Konto wegfiel, steht NICHT drin');
}

// 1617 Schritt E: Hier standen drei weitere Fälle — der Fortschritts-Ruf aus dem
// Takt, derselbe Ruf aus dem Ablehnen, und der Annahme-Ruf. Alle drei gehörten
// zur Erbfolge und sind mit ihr ausgebaut. Dass keiner von ihnen zurückkommt,
// misst `founder-anchor.smoke.mjs` an der Wirkung (der Anker bewegt sich nicht);
// dass sie hier nicht mehr AUFTAUCHEN, misst die Typen-Menge oben.

// ══ Fall 5 — `space_grace_expired`, und mit ihm die Reihenfolge ════════════
//
// Die Frist aus Fall 1 läuft noch; sie wird hier auf abgelaufen zurückgedreht.
// Das Haus fällt dabei ganz — samt seiner Anwesenheits-Liste. Wer die Empfänger
// erst DANACH einsammelt, fragt eine Liste, die es nicht mehr gibt.
leeren();
// 1617 Schritt E: Die Frist steht an der Abo-Zeile, nicht mehr in einer eigenen
// Tabelle. Sie wird auf 61 Tage zurückgedreht — der stündliche Lauf findet sie
// dann als abgelaufen und baut das Haus ab.
db.run(`UPDATE space_subscriptions SET founder_gone_at = ? WHERE space_id = ?`,
  [iso(Date.now() - 61 * TAG), HAUS]);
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
// Gegen `4c7d142` (main, 06.09.2026), Node v22.22.1: 5 von 5 Läufen grün, je 10
// Prüfungen, kein Flackern — und jedes Mal mit Ausgang 0. Der Ausgang gehört
// ausdrücklich dazu: siehe ganz unten.
//
// Mutanten (im Server gesetzt, jeder einzeln, mit seinem Sterbe-Halt):
//   * die Frist läuft nie ab (der stündliche Lauf feuert nicht)  → stirbt an „Fristablauf"
//   * die Kennung des weggefallenen Gründers wieder im Ruf       → stirbt an „Einmal-Ruf"
//   * der GRUND des Konto-Wegfalls wieder im Ruf                 → stirbt an „Einmal-Ruf" 
//
// DIE ZWEI MUTANTEN, UM DIE ES BEIM FILTER GEHT, sind gegen die frühere Fassung
// gemessen und gelten unverändert — sie hängen am Filter, nicht an der Zahl der
// Meldungen: „Filter ganz raus" (Rundruf an alle wie vorher) und „Filter liefert
// immer die leere Menge". Ein Lauf, der nur den Fremden zählt, fiele beim ersten
// um und beim zweiten NICHT — der leere Filter sähe für ihn richtig aus. Genau
// darum hat hier jede Prüfung ihr Gegenstück am ZUGEHÖRIGEN, und der Zugehörige
// ist ein Konto, das ausschließlich in der Anwesenheits-Liste steht
// (`mitleser`): weder Gründer noch Empfänger, es tut selbst nichts.
//
// Und die Reihenfolge bei `space_grace_expired` hat weiterhin ihren eigenen
// Halt: die Empfänger müssen VOR dem Abbau feststehen, sonst geht die Meldung an
// niemanden — und „an niemanden" ist genau das, was ein richtiger Filter im
// Normalfall auch tut. Gegen eine reine „der Fremde bekommt nichts"-Messung
// bliebe dieser Fehler vollständig grün.
//
// Kein Timer, kein Netz nach außen, keine Uhr-Abhängigkeit: die Fristen sind
// relativ zum Lauf gesetzt, Takt und Auto-Cleanup werden direkt gerufen.
//
// UND ER MUSS SICH SELBST BEENDEN. Der Server läuft IN DIESEM Prozess und hält
// eigene Leitungen offen; ohne diesen Aufruf läuft der Lauf nach der letzten
// Prüfung weiter, bis die Hänger-Bremse des Gates ihn abschneidet — und ein
// Lauf, der alle Halte besteht und trotzdem als Fehlschlag zählt, hält den
// Deploy für alle auf. Beim Umbau in 1617 ist genau diese eine Zeile
// verlorengegangen: „10 ok, 0 fehlgeschlagen" stand da, und der Lauf war rot.
process.exit(fail === 0 ? 0 : 1);
