/**
 * Aregoland Signaling — eine bestimmte AL-H-ID an ein Haus geben (Aufgabe 1100m)
 *
 * Seit 1099e gilt der Vorrat unter fünf Zeichen für Häuser genauso wie für
 * Personen (Aras 1099b: „AL-H-ID behandeln wir genauso wie AL-ID") — `AL-H-1` bis
 * `AL-H-ZZZZ` vergibt der Zähler nie. Bei Personen führt der Gutschein (2.1.17)
 * aus diesem Vorrat heraus; bei Häusern führte bisher nichts. Der Häuser-Vorrat
 * hielt damit gut eine Million Adressen frei, an die niemand herankam: ein Tresor
 * ohne Schlüssel. Dieses Skript ist der Schlüssel.
 *
 * KEIN Gutschein, sondern ein Skript — wie `al-id-exemption.mjs`. Ein Gutschein
 * ist ein Geschenk an einen MENSCHEN, der ihn einlöst; hier setzt jemand von uns
 * eine Adresse an ein HAUS, dessen Gründer nachgewiesen hat, dass sie ihm
 * zusteht. Das ist derselbe Vorgang wie ein Freibrief, nicht wie ein Geschenk.
 * Bewusst auch keine Oberfläche: die App weiß von alldem nichts, und der Gründer
 * kann seine AL-H-ID weiterhin nicht selbst setzen.
 *
 * NUR GEGEN NACHWEIS. Der Satz, den du mitgibst, ist das Einzige, was in einem
 * Jahr noch erklärt, warum ausgerechnet dieses Haus eine Nummer mitten im Vorrat
 * trägt.
 *
 * Aufruf auf dem Server (das Skript liegt im Image, siehe COPY-Liste im Dockerfile):
 *
 *   docker exec aregoland-signaling node space-al-id.mjs set <space_id> AL-H-42 "Stadt Musterstadt, Amtsschreiben lag vor"
 *   docker exec aregoland-signaling node space-al-id.mjs list
 */
import { openDb } from './db.js';
import {
  canonAlId,
  alIdCanonSql,
  alIdWordBlock,
  alIdEmergencyReserved,
  AL_ID_WISH_MAX_LEN,
} from './al-id-policy.js';

const DB_PATH = process.env.DB_PATH || './spaces.db';

// Wortgleich mit dem CREATE in initDb() (server.js) — dieselbe Begründung wie bei
// Gutschein und Freibrief: das hier soll auch auf einer Datenbank laufen, die der
// Server noch nie geöffnet hat. Ändert sich das Schema, gehören beide Stellen in
// denselben Zug.
//
// Was hier NICHT drinsteht: die `space_id`. Die Zuordnung Haus → AL-H-ID führt
// `al_id_registry` ohnehin, und eine zweite Stelle liefe irgendwann davon weg.
// Hier steht nur, WARUM diese eine Nummer von Hand gesetzt wurde — dieselbe Form
// wie beim Freibrief (`al_id_exemptions`), und aus demselben Grund (S2): unser
// Vermerk über eine Nummer, kein Datum über jemanden.
const ASSIGNMENT_DDL = `
  CREATE TABLE IF NOT EXISTS space_al_id_assignments (
    al_id      TEXT PRIMARY KEY NOT NULL,
    note       TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`;

// Kürzester Nachweis-Satz, der noch etwas erklärt — wie beim Freibrief. Eine
// Zeile mit „x" darin wäre formal ausgefüllt und in einem Jahr wertlos.
const NOTE_MIN_LEN = 10;

function usage() {
  console.log(`Verwendung:
  node space-al-id.mjs set <space_id> <AL-H-ID> "<Nachweis>"   Adresse an ein Haus geben
  node space-al-id.mjs list                                    alle von Hand gesetzten anzeigen

Beispiel:
  node space-al-id.mjs set 7f3a…  AL-H-42  "Stadt Musterstadt, Amtsschreiben lag vor"

Die Schreibweise, die du eintippst, ist die, in der die Adresse angezeigt wird
(AL-H-Berlin, nicht AL-H-BERLIN). Das Haus muss es schon geben — angelegt wird
hier keines.`);
}

/**
 * Trägt diese AL-ID einen Freibrief (1099c)? Wortgleich mit `al-id-voucher.mjs`:
 * im Zweifel „nein" — ein Schimpfwort soll eher an einer kaputten Abfrage
 * scheitern als durch sie hindurchrutschen.
 */
function hasExemption(db, alId) {
  if (alIdEmergencyReserved(alId)) return false;
  try {
    const rows = db.exec(
      `SELECT 1 FROM al_id_exemptions WHERE ${alIdCanonSql('al_id')} = ? LIMIT 1`, [canonAlId(alId)]);
    return !!(rows.length && rows[0].values.length);
  } catch {
    return false;
  }
}

/**
 * Bringt eine getippte Haus-Adresse auf die Form, in der sie gespeichert wird —
 * oder `null`, wenn das keine sein kann.
 *
 * Das Präfix `AL-H-` ist PFLICHT und wird nicht ergänzt: hier wird eine
 * Haus-Adresse gesetzt, und ein vertipptes `AL-42` soll nicht stillschweigend zu
 * `AL-H-42` werden — das sind zwei verschiedene Träger (2.1.14). Die
 * Schreibweise des Kerns bleibt stehen (`AL-H-Berlin`), verglichen wird ohnehin
 * gefaltet.
 *
 * Keine MINDESTLÄNGE: der Vorrat unter fünf Zeichen ist der ganze Zweck dieses
 * Weges. Die Obergrenze ist dieselbe wie beim Wunsch (`AL_ID_WISH_MAX_LEN`) —
 * was darüber liegt, ist ein Vertipper.
 */
function normalizeSpaceAlId(raw) {
  const s = String(raw ?? '').trim();
  const m = /^AL-H-([A-Za-z0-9]+)$/i.exec(s);
  if (!m) return null;
  if (m[1].length > AL_ID_WISH_MAX_LEN) return null;
  return 'AL-H-' + m[1];
}

/**
 * Hat diese AL-ID schon jemand? Dieselben drei Verzeichnisse wie `isAlIdTaken` im
 * Server, in der vereinheitlichten Form: die Geräte-/Haus-Zeilen, der Konto-Anker
 * und ein noch nicht eingelöster Gutschein (der ist versprochen, der Zettel liegt
 * schon bei jemandem).
 */
function istVergeben(db, alId) {
  const canon = canonAlId(alId);
  for (const [table, extra] of [
    ['al_id_registry', ''],
    ['al_id_account_anchor', ''],
    ['al_id_vouchers', ' AND redeemed_at IS NULL'],
  ]) {
    try {
      const rows = db.exec(
        `SELECT 1 FROM ${table} WHERE ${alIdCanonSql('al_id')} = ?${extra} LIMIT 1`, [canon]);
      if (rows.length && rows[0].values.length) return true;
    } catch {
      // Eine Tabelle, die es (noch) nicht gibt, ist keine Belegung. Fehlte
      // dagegen die Datenbank selbst, wäre das oben schon aufgefallen.
    }
  }
  return false;
}

function set(db, spaceId, rawAlId, rawNote) {
  const alId = normalizeSpaceAlId(rawAlId);
  if (!alId) {
    console.error(`Abgelehnt: „${rawAlId}" ist keine mögliche Haus-Adresse.
Erwartet wird AL-H- und danach nur Buchstaben und Ziffern, höchstens ${AL_ID_WISH_MAX_LEN}.`);
    return 1;
  }
  const note = String(rawNote ?? '').trim();
  if (note.length < NOTE_MIN_LEN) {
    console.error(`Abgelehnt: ohne Nachweis-Satz wird keine Adresse gesetzt.
Wer in einem Jahr auf eine Haus-Nummer mitten im Vorrat schaut, soll den Grund finden.
Beispiel: "Stadt Musterstadt, Amtsschreiben lag vor"`);
    return 1;
  }

  // Das Haus muss es geben. Angelegt wird hier keines — dieses Skript setzt eine
  // Adresse, es macht kein Haus.
  const haus = db.exec(
    `SELECT al_id FROM al_id_registry WHERE device_id = ? AND kind = 'space'`, [String(spaceId ?? '')]);
  if (!haus.length || !haus[0].values.length) {
    console.error(`Abgelehnt: unter „${spaceId}" kennt der Server kein Haus.
Jedes bekannte Haus hat eine Zeile in al_id_registry (kind='space'); seit 1101c legt der
Server sie beim Start und bei jedem Gründer-Heartbeat an.`);
    return 1;
  }
  const alt = haus[0].values[0][0];

  // Die Sperrlisten gelten wie überall. Liste 1 sticht NICHTS — auch wir vergeben
  // kein Schimpfwort, an niemanden (Aras). Die eine Ausnahme ist ein Freibrief an
  // genau dieser Nummer (1099c): der Weg, auf dem ein offiziell eingetragener
  // Name zu seinem Träger kommt.
  if (alIdWordBlock(alId) === 'blocked' && !hasExemption(db, alId)) {
    console.error(`Abgelehnt: „${alId}" steht auf der Schimpfwort-Liste. Diese Adresse wird nie vergeben.
Ist der Name offiziell eingetragen und nachgewiesen, trägt ihn erst der Freibrief ein:
  node al-id-exemption.mjs create ${alId} "…"`);
    return 1;
  }
  // Die reservierte Liste sticht dieser Weg dagegen sehr wohl — genau dafür ist
  // sie da (nicht frei wählbar, aber von uns vergebbar). NUR die Namen der
  // Notfall-Hilfe nicht: R3 ist von außen bindend und auch für uns nicht im
  // Einzelfall abwägbar (G1). Dieselbe Grenze wie beim Gutschein.
  const notfall = alIdEmergencyReserved(alId);
  if (notfall) {
    console.error(`Abgelehnt: „${alId}" trägt „${notfall.word}" — ${notfall.note}.
Diese Namen bekommt niemand, auch kein nachgewiesener Träger (R3).`);
    return 1;
  }

  if (istVergeben(db, alId)) {
    console.error(`Abgelehnt: ${alId} gehört schon jemandem.`);
    return 1;
  }
  if (canonAlId(alt) === canonAlId(alId)) {
    console.error(`Nichts zu tun: das Haus trägt ${alt} bereits.`);
    return 1;
  }

  const nowIso = new Date().toISOString();
  db.run('BEGIN IMMEDIATE');
  try {
    // `seq = 0` heißt „nicht aus dem Zähler" — wie beim Wunsch und beim
    // Gutschein. Der Zähler selbst lernt nichts dazu: er fragt bei jedem Zug
    // ohnehin „schon belegt?" und findet die Zeile dann hier.
    //
    // Der Gründer erfährt es über denselben Kanal wie einen Zwangstausch
    // (`forced_*`, 2.1.19) — nur mit eigener Art: `assigned`. Kein `forced_word`,
    // denn es gibt kein getroffenes Wort; was er wissen muss, ist die neue
    // Adresse, und die steht in derselben Antwort.
    db.run(
      `UPDATE al_id_registry
          SET al_id = ?, seq = 0, changed_at = ?, forced_word = NULL, forced_at = ?, forced_kind = 'assigned'
        WHERE device_id = ? AND kind = 'space'`,
      [alId, nowIso, nowIso, spaceId]
    );
    db.run(
      `INSERT INTO space_al_id_assignments (al_id, note, created_at) VALUES (?, ?, ?)
       ON CONFLICT(al_id) DO UPDATE SET note = excluded.note, created_at = excluded.created_at`,
      [alId, note, nowIso]
    );
    db.run('COMMIT');
  } catch (err) {
    try { db.run('ROLLBACK'); } catch {}
    console.error(`Fehlgeschlagen: ${err?.message || err}`);
    return 1;
  }

  console.log(`${alId} gesetzt.
  Haus:    ${spaceId}
  vorher:  ${alt}
  Grund:   ${note}

Die alte Adresse ist damit tot — sie steht nirgends mehr und wird nie neu vergeben
(der Zähler läuft nur vorwärts). Sie war eine Anzeige, kein Schlüssel: Einladungen
laufen über den Kurzcode, das Verzeichnis liefert die Adresse bei jeder Abfrage
frisch. Der Gründer erfährt die neue bei seinem nächsten Heartbeat.`);
  return 0;
}

function list(db) {
  let rows = [];
  try {
    rows = db.exec(
      `SELECT a.al_id, a.note, a.created_at,
              (SELECT COUNT(*) FROM al_id_registry r
                WHERE r.kind = 'space' AND ${alIdCanonSql('r.al_id')} = ${alIdCanonSql('a.al_id')}) AS traegt
         FROM space_al_id_assignments a
        ORDER BY a.created_at DESC`);
  } catch { rows = []; }
  const werte = rows.length ? rows[0].values : [];
  if (!werte.length) {
    console.log('Keine Adresse von Hand gesetzt.');
    return 0;
  }
  const idBreite = Math.max(5, ...werte.map((v) => String(v[0]).length));
  console.log(`${'AL-H-ID'.padEnd(idBreite)} Stand      Nachweis`);
  for (const [alId, note, createdAt, traegt] of werte) {
    // „getauscht" heißt: die Adresse steht nicht mehr an einem Haus — ein
    // Zwangstausch (2.1.19) ist seither darübergelaufen. Der Vermerk bleibt
    // trotzdem stehen; er erklärt, warum diese Nummer je aus dem Vorrat kam.
    const stand = Number(traegt) > 0 ? 'aktiv     ' : 'getauscht ';
    console.log(`${String(alId).padEnd(idBreite)} ${stand} ${String(createdAt).slice(0, 10)}  ${note}`);
  }
  return 0;
}

const [, , command, ...rest] = process.argv;
const db = openDb(DB_PATH);
let code = 0;
try {
  // Wie beim Gutschein: `openDb` legt eine fehlende Datei einfach an, ein falscher
  // DB_PATH ergäbe also eine blitzblanke Datenbank, in der jede Adresse frei
  // aussieht und kein Haus existiert. Also lieber laut abbrechen.
  const known = db.exec(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'al_id_registry'`);
  if (!known.length || !known[0].values.length) {
    console.error(`Abgebrochen: unter ${DB_PATH} liegt keine Aregoland-Datenbank (al_id_registry fehlt).
Auf dem Server läuft das Skript im Container, der DB_PATH schon gesetzt hat:
  docker exec aregoland-signaling node space-al-id.mjs ${process.argv.slice(2).join(' ')}`);
    db.close();
    process.exit(1);
  }
  db.run(ASSIGNMENT_DDL);
  if (command === 'set') {
    const [spaceId, alId, note] = rest;
    if (!spaceId || !alId) { console.error('Fehlt: <space_id> und <AL-H-ID>. Beispiel: set 7f3a… AL-H-42 "…"'); code = 1; }
    else code = set(db, spaceId, alId, note);
  } else if (command === 'list') {
    code = list(db);
  } else {
    usage();
    code = 1;
  }
} finally {
  db.close();
}
process.exit(code);
