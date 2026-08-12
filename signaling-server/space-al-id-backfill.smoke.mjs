// Bestand-Nachzug der Haus-Kennung (Deckblatt 1101c).
//
// Aras: „jedes Haus soll immer eine eigene ID bekommen, immer." Vergeben wurde
// die AL-H-ID vorher nur in `POST /spaces` — also nur, wenn sich ein Haus ins
// Verzeichnis eintrug. Ab jetzt vergibt sie zusätzlich der Gründer-Anker
// (`POST /spaces/:id/subscription`), den JEDES eigene Haus beim Mount ohnehin
// aufruft; das deckt jedes Haus ab, dessen Gründer die App noch einmal öffnet.
//
// Diesen Smoke braucht der REST: Häuser, die der Server schon kennt, deren
// Gründer sich aber nicht mehr meldet. Ohne den Nachzug wäre „kein Haus ohne ID"
// ein Versprechen, das erst nach und nach wahr wird — und für ein verwaistes
// Haus nie. `backfillSpaceAlIds()` läuft beim Server-Start über beide Tabellen,
// in denen ein Haus überhaupt vorkommt (Gründer-Anker + Verzeichnis).
//
// Geprüft wird:
//   • ein Haus NUR mit Anker-Zeile (nie im Verzeichnis) bekommt eine Kennung —
//     genau der Fall, den die alte Vergabe ausließ;
//   • ein Haus NUR im Verzeichnis ebenso (Eintrag ohne Anker-Zeile);
//   • eine schon vergebene Kennung bleibt unverändert (first-wins — ein Haus,
//     das nach dem Nachzug eine andere Nummer trüge, wäre der schlimmere Fehler);
//   • jedes Haus bekommt eine EIGENE (kein geteilter Wert);
//   • der zweite Lauf zieht nichts mehr nach (idempotent) und fasst die schon
//     vergebenen nicht an — der Nachzug läuft bei JEDEM Server-Start.
//
// Was hier bewusst NICHT geprüft wird: dass der Endpunkt selbst vergibt (das
// steht in `founder-anchor.smoke.mjs`, dort läuft der echte HTTP-Weg) und dass
// ein Verzeichnis-Abgang die Kennung stehen lässt (`account-delete-leftovers.smoke.mjs`).
//
// Lauf: `node signaling-server/space-al-id-backfill.smoke.mjs`.

import { unlinkSync, existsSync } from 'fs';

const TEST_DB = '/tmp/aregoland-space-al-id-backfill-smoke.db';
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

// Eigener, mit keinem anderen Smoke geteilter Port — der Import startet
// `server.listen`, und geteilte Ports fallen mit EADDRINUSE um, wenn der
// Vorgänger seinen noch hält (Wache in tests/core-flows-gate.sh, Phase 1b).
process.env.DB_PATH = TEST_DB;
process.env.PORT = '30993';

const { backfillSpaceAlIds } = await import('./server.js');
const { openDb } = await import('./db.js');
const db = openDb(TEST_DB);

let ok = 0;
let bad = 0;
function check(cond, msg) {
  if (cond) { ok++; console.log(`✓ ${msg}`); }
  else { bad++; console.error(`✗ ${msg}`); }
}

const NOW = new Date().toISOString();

function seedAnchor(spaceId, gruenderId) {
  db.run(
    `INSERT INTO space_subscriptions (space_id, gruender_id, paid_until, auto_renew, pay_status, created_at, updated_at)
     VALUES (?, ?, NULL, 1, 'active', ?, ?)`,
    [spaceId, gruenderId, NOW, NOW],
  );
}
function seedDirectory(spaceId, gruenderId) {
  db.run(
    `INSERT INTO public_spaces (space_id, name, beschreibung, sprache, tags, mitgliederzahl, gruender_id, erstellt_am, letzte_aktivitaet, oeffentlich, fsk)
     VALUES (?, 'Bestandshaus', '', 'de', '[]', 1, ?, ?, ?, 1, 18)`,
    [spaceId, gruenderId, NOW, NOW],
  );
}
function alIdOf(spaceId) {
  const rows = db.exec(`SELECT al_id FROM al_id_registry WHERE device_id = ? AND kind = 'space'`, [spaceId]);
  return rows.length && rows[0].values.length ? rows[0].values[0][0] : null;
}

// ── Bestand, wie er nach dem Umbau vorliegt ──────────────────────────────────
seedAnchor('haus-nur-anker', 'AL-G1');          // nie im Verzeichnis — der Kernfall
seedDirectory('haus-nur-verzeichnis', 'AL-G2'); // Eintrag ohne Anker-Zeile
seedAnchor('haus-hat-schon', 'AL-G3');          // trägt seine Kennung bereits
db.run(
  `INSERT INTO al_id_registry (device_id, al_id, kind, seq, created_at) VALUES ('haus-hat-schon', 'AL-H-BESTAND', 'space', 7, ?)`,
  [NOW],
);

const nachgezogen = backfillSpaceAlIds();
check(nachgezogen === 2, `zwei Häuser nachgezogen (bekam ${nachgezogen})`);
check(String(alIdOf('haus-nur-anker')).startsWith('AL-H-'), 'Haus nur mit Anker-Zeile hat jetzt eine AL-H-ID');
check(String(alIdOf('haus-nur-verzeichnis')).startsWith('AL-H-'), 'Haus nur im Verzeichnis hat jetzt eine AL-H-ID');
check(alIdOf('haus-hat-schon') === 'AL-H-BESTAND', 'schon vergebene AL-H-ID bleibt unverändert (first-wins)');
check(alIdOf('haus-nur-anker') !== alIdOf('haus-nur-verzeichnis'), 'jedes Haus bekommt eine EIGENE');

const vorher = alIdOf('haus-nur-anker');
const zweiterLauf = backfillSpaceAlIds();
check(zweiterLauf === 0, `zweiter Lauf zieht nichts mehr nach (bekam ${zweiterLauf})`);
check(alIdOf('haus-nur-anker') === vorher, 'zweiter Lauf lässt die vergebenen unangetastet');

console.log(bad === 0 ? '\nAlle Smoke-Asserts grün.' : `\n${bad} Prüfung(en) FEHLGESCHLAGEN.`);
process.exit(bad === 0 ? 0 : 1);
