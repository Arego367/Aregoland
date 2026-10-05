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
 * 1431g: JEDE Form, nicht mehr nur `AL-H-…`. Was hier getippt wird, IST die
 * Kennung — `Aregoland` ganz ohne Vorsilbe, `ST-Haus`, `AL-H-42`. Aras (1431k):
 * was wir von Hand vergeben, hält nur die Schimpfwort-Liste auf. Dieselbe Form
 * wie beim Gutschein (`normalizeVoucherAlId`); „schon vergeben?" wird exakt
 * gefragt, und was gefaltet danebensteht, zeigt das Skript, bevor es setzt
 * (`al-id-hand.mjs`).
 *
 * Aufruf auf dem Server (das Skript liegt im Image, siehe COPY-Liste im Dockerfile):
 *
 *   docker exec aregoland-signaling node space-al-id.mjs set <space_id> AL-H-42 "Stadt Musterstadt, Amtsschreiben lag vor"
 *   docker exec aregoland-signaling node space-al-id.mjs set <space_id> Aregoland "Unser eigenes Haus, Aras 1431f"
 *   docker exec aregoland-signaling node space-al-id.mjs list
 */
import { openDb } from './db.js';
import {
  canonAlId,
  alIdCanonSql,
  alIdEmergencyReserved,
  normalizeVoucherAlId,
  AL_ID_MAX_LEN,
} from './al-id-policy.js';
import { heldExactly, foldNeighbours, foldNeighboursNotice } from './al-id-hand.mjs';

// Wer eine Kennung trotz eines gefaltet gleichen Nachbarn setzen will, sagt es
// mit diesem Schalter — dieselbe Schreibweise wie im Gutschein-Skript.
const TROTZ_AEHNLICH = '--trotz-aehnlich';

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
  node space-al-id.mjs set <space_id> <Kennung> "<Nachweis>" [${TROTZ_AEHNLICH}]
                                       Kennung an ein Haus geben
  node space-al-id.mjs list            alle von Hand gesetzten anzeigen

Beispiele:
  node space-al-id.mjs set 7f3a…  AL-H-42    "Stadt Musterstadt, Amtsschreiben lag vor"
  node space-al-id.mjs set 7f3a…  Aregoland  "Unser eigenes Haus, Aras 1431f"

Was du eintippst, IST die Kennung — nichts wird davor gesetzt, nichts
abgeschnitten, und die Schreibweise bleibt (AL-H-Berlin, nicht AL-H-BERLIN).
Jede Vorsilbe geht oder keine; Buchstaben, Ziffern, europäische Zeichen,
dazwischen einzelne Bindestriche, höchstens ${AL_ID_MAX_LEN} Zeichen. Nur die
Schimpfwort-Liste und die Namen der Notfall-Hilfe halten sie auf.

Sieht die Kennung einer schon vergebenen zum Verwechseln ähnlich (AL-H-I neben
AL-H-1), sagt das Skript es und setzt nichts — mit ${TROTZ_AEHNLICH} am Ende
setzt es sie trotzdem. Das Haus muss es schon geben — angelegt wird hier keines.`);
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


function set(db, spaceId, rawAlId, rawNote, { trotzAehnlich = false } = {}) {
  // Die Sperrlisten gelten wie überall. Liste 1 sticht NICHTS — auch wir vergeben
  // kein Schimpfwort, an niemanden (Aras). Die eine Ausnahme ist ein Freibrief an
  // genau dieser Nummer (1099c): der Weg, auf dem ein offiziell eingetragener
  // Name zu seinem Träger kommt. Die Form und die Liste fragt dieselbe Stelle
  // wie beim Gutschein.
  const norm = normalizeVoucherAlId(rawAlId, { exempt: (id) => hasExemption(db, id) });
  if (norm.error === 'blocked') {
    console.error(`Abgelehnt: „${rawAlId}" steht auf der Schimpfwort-Liste. Diese Kennung wird nie vergeben.
Ist der Name offiziell eingetragen und nachgewiesen, trägt ihn erst der Freibrief ein:
  node al-id-exemption.mjs create ${rawAlId} "…"`);
    return 1;
  }
  if (norm.error) {
    console.error(`Abgelehnt: „${rawAlId}" ist keine mögliche Kennung.
Erlaubt sind Buchstaben, Ziffern und europäische Zeichen, dazwischen einzelne
Bindestriche (nicht am Anfang, nicht am Ende), höchstens ${AL_ID_MAX_LEN} Zeichen.`);
    return 1;
  }
  const alId = norm.alId;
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

  if (alt === alId) {
    console.error(`Nichts zu tun: das Haus trägt ${alt} bereits.`);
    return 1;
  }
  if (heldExactly(db, alId)) {
    console.error(`Abgelehnt: ${alId} gehört schon jemandem.`);
    return 1;
  }
  // Nicht sperren, aber zeigen (1431g). Die eigene alte Kennung des Hauses
  // zählt nicht als Nachbar — sie wird ja gerade abgelegt.
  const nachbarn = foldNeighbours(db, alId).filter((n) => n !== alt);
  if (nachbarn.length && !trotzAehnlich) {
    console.error(foldNeighboursNotice(alId, nachbarn, TROTZ_AEHNLICH));
    return 1;
  }

  const nowIso = new Date().toISOString();
  db.run('BEGIN IMMEDIATE');
  try {
    // 2912ab: asked again under the write lock — the running server may have
    // given the number away since the check above.
    if (heldExactly(db, alId)) {
      db.run('ROLLBACK');
      console.error(`Abgelehnt: ${alId} gehört schon jemandem.`);
      return 1;
    }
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

Die alte Kennung steht damit an keinem Haus mehr. Der Zähler zieht sie nie
wieder (er läuft nur vorwärts); von Hand ließe sie sich neu vergeben — einen
Grabstein gibt es nicht (Aras, 1694h). Sie war eine Anzeige, kein Schlüssel:
Einladungen laufen über den Kurzcode, das Verzeichnis liefert die Kennung bei
jeder Abfrage frisch. Der Gründer erfährt die neue bei seinem nächsten Heartbeat.
Eine schon eingeschaltete Webseiten-Adresse aus der alten Kennung bleibt stehen.`);
  return 0;
}

function list(db) {
  let rows = [];
  try {
    rows = db.exec(
      `SELECT a.al_id, a.note, a.created_at,
              (SELECT COUNT(*) FROM al_id_registry r
                WHERE r.kind = 'space' AND r.al_id = a.al_id) AS traegt
         FROM space_al_id_assignments a
        ORDER BY a.created_at DESC`);
  } catch { rows = []; }
  const werte = rows.length ? rows[0].values : [];
  if (!werte.length) {
    console.log('Keine Adresse von Hand gesetzt.');
    return 0;
  }
  const idBreite = Math.max(5, ...werte.map((v) => String(v[0]).length));
  console.log(`${'Kennung'.padEnd(idBreite)} Stand      Nachweis`);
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
    const trotzAehnlich = rest.includes(TROTZ_AEHNLICH);
    // 2912ab: the note is everything after the identifier (unquoted, the shell
    // splits it into words), like `al-id-exemption.mjs`.
    const [spaceId, alId, ...noteWords] = rest.filter((a) => a !== TROTZ_AEHNLICH);
    const note = noteWords.join(' ');
    if (!spaceId || !alId) { console.error('Fehlt: <space_id> und <Kennung>. Beispiel: set 7f3a… AL-H-42 "…"'); code = 1; }
    else code = set(db, spaceId, alId, note, { trotzAehnlich });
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
