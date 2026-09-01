// Deckblatt 1273 Schritt X — wie kommt ein Mitglied an den Übergabe-Stand,
// wenn der Gründer weg ist?
//
// DER BEFUND. `space_founder_deleted` geht GENAU EINMAL raus — in dem Augenblick,
// in dem das Gründer-Konto gelöscht wird. Wer da offline war, wer erst später
// dazukam oder wessen Stand einmal weggeräumt wurde, hatte danach nur noch EINEN
// Weg zurück: die Nachhol-Abfrage `GET /spaces/founder-deletion-status`. Und die
// antwortet seit 1273 Schritt D nur einem NACHGEWIESENEN Zugehörigen — was der
// Server an der vom Gründer publizierten Anwesenheits-Liste abliest. Hat der sie
// nie publiziert, kann sie niemand mehr nachreichen (den Schlüssel dafür hatte
// nur der gelöschte Gründer): dann wird kein Mitglied je wieder zugehörig, der
// Erbe sieht sein Angebot nie — und nach 60 Tagen löscht der Takt das Haus.
//
// DER WEG, DER NICHTS NEUES HINAUSGIBT. Neben dem Einmal-Ruf feuert ohnehin ein
// zweiter: `space_heir_advanced`, an dieselben Empfänger. Er konnte den Stand
// bisher nur FORTSCHREIBEN, nicht anlegen — ihm fehlte genau ein Feld.
//
// WIE WEIT DAS TRÄGT, gemessen (der Lauf unten geht die ganze Frist durch):
// **genau vier Ausrufe**, an den Tagen 14, 28, 42 und 56. Der Ruf hängt nicht an
// einem Takt, sondern am ABLAUF eines Erben-Fensters (14 Tage je Erbe); am Tag
// 60 baut der Takt das Haus ab, statt noch einmal auszurufen. Aus EINEM
// Augenblick werden also vier — ein echter Gewinn, aber nicht „wer in 60 Tagen
// einmal online ist". Wer alle vier verpasst, hat weiterhin keinen Stand.
//
// WARUM NICHT EINFACH DEN ERSTEN RUF WIEDERHOLEN: dass dieser Rundruf an JEDEN
// offenen Socket geht — Haus-Kennung, alte Gründer-Kennung, Grund —, ist ein
// eigener, bereits erfasster Befund (Deckblatt 1318). Ihn öfter zu senden würde
// ihn verbreitern. Das eine Feld verrät dagegen nichts: der Löschzeitpunkt ist
// die 60-Tage-Frist minus 60 Tage, und die Frist steht ohnehin im selben Ruf.
//
// ── AN WEN AUCH IMMER DIESEN LAUF ROT SIEHT, WEIL ER DEN RUNDRUF VERENGT ────
//
// `broadcastToAllOnline` ist seit 1273 der EINZIGE verbliebene Weg, auf dem ein
// Mitglied den Übergabe-Stand überhaupt bekommen kann: die Nachhol-Abfrage ist
// auf nachgewiesene Zugehörige gegated (Schritt D), und der P2P-Haus-Abgleich
// trägt den Stand nicht (er hätte keinen Unterschreiber — der Gründer ist
// gelöscht). Deckblatt 1318 will genau diesen Rundruf verengen; wer das tut,
// macht diesen Lauf rot.
//
// Das rote Ergebnis ist dann RICHTIG und der Lauf ist nicht das Problem. Wer ihn
// abschwächt, nimmt dem Erben sein Angebot weg und dem Haus seine letzten 60
// Tage. Ein Empfänger-Filter am Rundruf braucht also einen ERSATZ-Zustellweg —
// und der scheitert bis heute an derselben Frage, an der 1318 hängt: der Server
// führt bewusst keine Mitglieder-Liste (**S2**) und kann für ein Haus ohne
// publizierte Anwesenheits-Liste niemanden als zugehörig erkennen.
//
// GEMESSEN WIRD BEIDES ZUSAMMEN, und darin liegt der Wert: dasselbe Gerät, das
// über die ABFRAGE nichts bekommt (es ist kein nachgewiesener Zugehöriger),
// bekommt den vollständigen Stand über den Fortschritts-Ruf. Ohne die erste
// Hälfte wäre der Lauf auch grün, wenn die Abfrage längst antwortete.
//
// Der Wartungs-Takt liegt hinter keinem Endpunkt, darum läuft der Server hier
// IM SELBEN Prozess (Muster von `account-delete-leftovers.smoke.mjs`) und
// `runMaintenanceTick()` wird direkt gerufen. Die Client-Hälfte (was der
// Empfänger daraus macht) misst `tests/uebergabe-stand-haelt.smoke.mjs`.
//
// WO DIESER LAUF LÄUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`.
//
// VERLÄSSLICHKEIT — gemessen, nicht geschätzt:
//   * Gegen den HEILEN Stand: 8 von 8 Läufen grün, 0 falsch rot.
//   * Gegen den KAPUTTEN Stand: 3 Mutanten, jeder vor dem Lauf im Baum
//     nachgewiesen, je 3 Läufe, jedes Mal dieselbe Zahl:
//       - das eine Feld fällt aus dem Takt-Ruf      → 1 von 20 Prüfungen rot
//       - dasselbe am Ablehn-Weg                     → 1
//       - Erben-Fenster von 14 auf 7 Tage            → 3
//     Der letzte belegt, dass der Frist-Durchlauf wirklich die echte Mechanik
//     misst und nicht seine eigenen Eingaben: er meldete dann 8 Ausrufe an den
//     Tagen 7/14/…/56 statt 4 an 14/28/42/56 — auch der ERSTE Tag wandert mit,
//     weil die Schrittweite gemessen und nicht eingesetzt wird.
//     Die Client-Hälfte (was der Empfänger daraus macht) hat ihren eigenen Lauf
//     mit vier weiteren Gegenproben.
//   * Kein Timer, kein Netz nach außen, keine Uhr-Abhängigkeit: die Fristen sind
//     relativ zum Lauf gesetzt, der Takt wird direkt gerufen. ~2 s.
//
// Lauf:  node signaling-server/uebergabe-fortschritt-ruf.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { makeIdentity, online } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const TEST_DB = smokeDbPath('uebergabe-fortschritt-smoke.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';

const { runMaintenanceTick } = await import('./server.js');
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
const jetzt = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const TAG = 24 * 60 * 60 * 1000;

// Ein Haus in laufender Übergabe, dessen Erben-Fenster GERADE verstrichen ist —
// der Takt stuft es also hoch und ruft den Fortschritt aus. Die 60-Tage-Frist
// läuft noch: sonst löschte der Takt das Haus, statt fortzuschreiben.
const HAUS = 'space-x-uebergabe';
const GELOESCHT_AM = iso(jetzt - 20 * TAG);
const FRIST = iso(jetzt + 40 * TAG);
db.run(
  `INSERT INTO space_founder_deleted
     (space_id, old_founder_id, founder_deleted_at, grace_ends_at,
      current_heir_index, current_heir_window_ends_at, status, reason)
   VALUES (?, ?, ?, ?, 1, ?, 'awaiting_heir', 'manual')`,
  [HAUS, 'AC-ALTER-GRUENDER', GELOESCHT_AM, FRIST, iso(jetzt - 60_000)],
);

// Ein ganz gewöhnliches Gerät. Es ist NICHT der Gründer und steht in keiner
// Anwesenheits-Liste — genau der Mensch aus dem Befund.
const mitglied = await makeIdentity();
const gerufen = [];
let sessionToken = null;
const ws = await online(TEST_PORT, mitglied, { onAuthOk: (m) => { sessionToken = m.session_token ?? null; } });
ws.on('message', (roh) => {
  try {
    const m = JSON.parse(roh.toString());
    if (m.type === 'space_heir_advanced' || m.type === 'space_founder_deleted') gerufen.push(m);
  } catch {}
});
await new Promise((r) => setTimeout(r, 300));

// ── Erste Hälfte: über die Abfrage bekommt dieses Gerät NICHTS ──────────────
{
  const r = await fetch(
    `${BASE}/spaces/founder-deletion-status?space_ids=${encodeURIComponent(HAUS)}`,
    { headers: { 'x-session-token': sessionToken ?? '' } },
  );
  const j = await r.json();
  expect(r.status === 200, 'Abfrage antwortet (200)');
  expect(Object.keys(j.deletions ?? {}).length === 0,
    'Abfrage: das Gerät bekommt den Übergabe-Stand NICHT (kein nachgewiesener Zugehöriger)');
  expect(Array.isArray(j.answered) && j.answered.length === 0,
    'Abfrage: das Haus gilt ausdrücklich als UNBEANTWORTET (1273 Schritt V)');
}

// Der Einmal-Ruf ist längst vorbei.
expect(gerufen.length === 0, 'vor dem Takt: kein Ruf angekommen');

// ── Zweite Hälfte: der Fortschritts-Ruf trägt alles zum Anlegen ────────────
runMaintenanceTick();
await new Promise((r) => setTimeout(r, 400));

const fortschritt = gerufen.filter((m) => m.type === 'space_heir_advanced' && m.space_id === HAUS);
expect(fortschritt.length === 1, `nach dem Takt: ein Fortschritts-Ruf (waren ${fortschritt.length})`);
expect(!gerufen.some((m) => m.type === 'space_founder_deleted'),
  'der Einmal-Ruf wird NICHT wiederholt — der Rundruf bleibt so eng wie er war');

if (fortschritt.length) {
  const m = fortschritt[0];
  // Genau die fünf Felder, aus denen der Empfänger einen Stand bauen kann. Ein
  // Ruf ohne eines davon legt beim Empfänger nichts an (fail-closed) — dann wäre
  // dieser Lauf grün und der Erbe säße trotzdem vor einem leeren Haus.
  expect(m.old_founder_id === 'AC-ALTER-GRUENDER', 'Ruf trägt die alte Gründer-Kennung');
  expect(m.founder_deleted_at === GELOESCHT_AM,
    `Ruf trägt den Löschzeitpunkt (war ${JSON.stringify(m.founder_deleted_at)})`);
  expect(m.grace_ends_at === FRIST, 'Ruf trägt die 60-Tage-Frist');
  expect(m.current_heir_index === 2, `Ruf trägt den fortgeschriebenen Erben-Index (war ${m.current_heir_index})`);
  expect(typeof m.current_heir_window_ends_at === 'string', 'Ruf trägt das neue Erben-Fenster');
  // Und NICHT den Grund: das wäre eine zusätzliche Angabe über einen Menschen an
  // jeden offenen Socket, und gelesen wird sie nirgends.
  expect(m.reason === undefined, 'Ruf trägt den Löschgrund NICHT');
}

// ── Der Weg daneben: dasselbe beim Ablehnen ────────────────────────────────
//
// `heir-decline` schreibt denselben Fortschritt fort und ruft denselben Typ aus.
// Zwei Rufe desselben Typs mit verschiedenem Inhalt wären die nächste Stelle, an
// der die eine Hälfte still nichts tut.
{
  gerufen.length = 0;
  const tsD = Date.now();
  const kanon = `space-heir-decline|${HAUS}|${mitglied.id}|${tsD}`;
  const sig = Buffer.from(await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, mitglied.priv, new TextEncoder().encode(kanon),
  )).toString('base64');
  const r = await fetch(`${BASE}/spaces/${encodeURIComponent(HAUS)}/heir-decline`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ device_id: mitglied.id, signature: sig, timestamp: tsD, public_key_jwk: mitglied.jwk }),
  });
  expect(r.status === 200, `Ablehnen angenommen (war ${r.status})`);
  await new Promise((r) => setTimeout(r, 300));
  const abgelehnt = gerufen.filter((m) => m.type === 'space_heir_advanced' && m.space_id === HAUS);
  expect(abgelehnt.length === 1, `Ablehnen ruft den Fortschritt aus (waren ${abgelehnt.length})`);
  if (abgelehnt.length) {
    expect(abgelehnt[0].founder_deleted_at === GELOESCHT_AM,
      'auch dieser Ruf trägt den Löschzeitpunkt');
  }
}

// ── WIE OFT der Ruf über die ganze Frist wirklich feuert ──────────────────
//
// Das ist die Zahl, an der die Zusicherung hängt, und sie darf nicht geschätzt
// werden: „wer in 60 Tagen einmal online ist, bekommt den Stand" wäre etwas
// ganz anderes als „wer einen von N Augenblicken trifft". Der Ruf feuert NICHT
// periodisch — er hängt am Ablauf eines Erben-Fensters.
//
// Gelaufen wird die ganze Frist, indem die gespeicherten Fristen den virtuellen
// Tag D abbilden: `grace_ends_at = jetzt + (60 - D)`. Das Fenster wird jeweils
// auf abgelaufen gesetzt, der Takt gerufen, und aus dem NEUEN Fenster liest der
// Lauf, wie weit die Übergabe gesprungen ist. Kein Warten, keine gestellte Uhr —
// gemessen wird die echte Funktion.
{
  const HAUS_LAUF = 'space-x-ganze-frist';
  const rufe = [];
  const mit = (m) => { if (m.type === 'space_heir_advanced' && m.space_id === HAUS_LAUF) rufe.push(m); };
  ws.on('message', (roh) => { try { mit(JSON.parse(roh.toString())); } catch {} });

  const setze = (tagD) => {
    const jetzt = Date.now();
    db.run(`DELETE FROM space_founder_deleted WHERE space_id = ?`, [HAUS_LAUF]);
    db.run(
      `INSERT INTO space_founder_deleted
         (space_id, old_founder_id, founder_deleted_at, grace_ends_at,
          current_heir_index, current_heir_window_ends_at, status, reason)
       VALUES (?, ?, ?, ?, ?, ?, 'awaiting_heir', 'manual')`,
      [HAUS_LAUF, 'AC-ALTER-GRUENDER', iso(jetzt - tagD * TAG),
       iso(jetzt + (60 - tagD) * TAG), rufe.length, iso(jetzt - 1000)],
    );
  };
  const lesenFensterTage = () => {
    const r = db.exec(
      `SELECT current_heir_window_ends_at FROM space_founder_deleted WHERE space_id = ?`, [HAUS_LAUF]);
    if (!r.length || !r[0].values.length) return null;   // Zeile weg = Frist abgelaufen
    return (new Date(r[0].values[0][0]).getTime() - Date.now()) / TAG;
  };

  // Die Schrittweite wird GEMESSEN, nicht eingesetzt: ein Probelauf am Tag 0 mit
  // abgelaufenem Fenster lässt den Takt sagen, wie weit er springt. Stünde die
  // 14 hier als Zahl, wäre der erste Tag unten eine Eingabe statt eines
  // Ergebnisses — und der Lauf bliebe grün, wenn jemand das Erben-Fenster
  // ändert (nachgemessen: mit der Fenster-Länge wandert die ganze Reihe).
  setze(0);
  runMaintenanceTick();
  await new Promise((r) => setTimeout(r, 250));
  const schrittweite = Math.round(lesenFensterTage());
  rufe.length = 0;

  let tagD = 0;
  let schritte = 0;
  const tage = [];
  // Der erste Ausruf kommt, wenn das Start-Fenster abläuft — und das setzt
  // `insertFounderDeletion` mit derselben Fenster-Länge.
  tagD = schrittweite;
  while (schritte < 20) {
    schritte++;
    setze(tagD);
    const vorher = rufe.length;
    runMaintenanceTick();
    await new Promise((r) => setTimeout(r, 250));
    const sprung = lesenFensterTage();
    if (sprung === null) break;                 // Haus wurde abgebaut
    if (rufe.length === vorher) break;          // kein Ausruf mehr
    tage.push(tagD);
    tagD = tagD + Math.round(sprung);
    if (tagD >= 60) {
      // Letzter Schritt: die Frist selbst läuft ab — der Takt baut ab, statt
      // fortzuschreiben. Einmal fahren, damit der Lauf das auch belegt.
      setze(60);
      const v2 = rufe.length;
      runMaintenanceTick();
      await new Promise((r) => setTimeout(r, 250));
      expect(rufe.length === v2, 'am Ende der Frist wird nicht mehr ausgerufen, sondern abgebaut');
      expect(lesenFensterTage() === null, 'und das Haus ist weg');
      break;
    }
  }

  expect(rufe.length === 4,
    `über die ganze 60-Tage-Frist feuert der Ruf GENAU 4 Mal (gemessen: ${rufe.length})`);
  // Und wann. Die Zahl allein sagte nichts darüber, ob sie sich gleichmäßig
  // verteilen — für die Zusicherung zählt genau das.
  expect(rufe.map((m) => m.current_heir_index).join(',') === '1,2,3,4',
    `und schreibt den Erben-Index dabei lückenlos fort (war ${rufe.map((m) => m.current_heir_index).join(',')})`);
  // WANN sie fallen. Die Zahl allein sagte nichts darüber, ob sie sich über die
  // Frist verteilen oder am Anfang zusammenliegen — für die Zusicherung zählt
  // genau das, und die Doku nennt diese Tage.
  expect(tage.join(',') === '14,28,42,56',
    `an den Tagen 14/28/42/56 der Frist (gemessen: ${tage.join(',')})`);
}

try { ws.close(); } catch {}
console.log(`\n${ok} Prüfungen bestanden, ${fail} fehlgeschlagen.`);
process.exit(fail === 0 ? 0 : 1);
