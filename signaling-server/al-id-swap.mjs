/**
 * Aregoland Signaling — EINE AL-ID gezielt zurücknehmen (Card 2.1.19)
 *
 * Der Zwangstausch-Nachlauf trifft ein WORT und damit jeden, der es trägt.
 * Meldet sich jemand mit einem Namensrecht an genau einer Nummer, wäre das die
 * falsche Antwort: `*NIKE*` breit auf Liste 2 zu setzen nimmt `AL-ST26-NIKE`
 * auch jedem anderen weg, der das Wort rechtmäßig gewählt hat. Dieses Skript
 * setzt den Auftrag für genau eine Nummer.
 *
 * Aras' Richtung dazu: „wenn jemand Klagt oder auch etwas Schreibt das es Rechte
 * an der Name hat, müssen wir die dann ändern." Die Kampagne verspricht es dem
 * zahlenden Käufer im Dankeschön-Text, die öffentliche Regelseite sagt dasselbe,
 * und die App zeigt es ihm vor dem Absenden. Ein Ja der App muss wahr sein (P16),
 * ein Versprechen ohne Beweis ist Werbung (S7).
 *
 * KEINE NEUE SONDERROLLE (S11). Wir nehmen heute schon AL-IDs weg, nur
 * ungezielt — der breite Weg über die Sperrlisten steht unverändert daneben.
 * Enger zu zielen ist weniger Schaden, nicht mehr Macht.
 *
 * NUR GEGEN NACHWEIS. Der Satz, den du mitgibst, ist das Einzige, was dem
 * Betroffenen den Tausch erklärt — er bekommt ihn beim nächsten Anmelden zu
 * lesen. Er benennt die Sache, nie den Menschen (P11).
 *
 * WANN ES WIRKT: beim nächsten Server-Start, zusammen mit dem Nachlauf. Der
 * Abstand ist kein Mangel, sondern die Sicherung — bis dahin nimmt `cancel` den
 * Auftrag folgenlos zurück. Danach gibt es keinen Weg mehr: die alte AL-ID steht
 * nirgends (S2).
 *
 * Aufruf auf dem Server (das Skript liegt im Image, siehe COPY-Liste im Dockerfile):
 *
 *   docker exec aregoland-signaling node al-id-swap.mjs order AL-ST26-NIKE "Markeninhaber hat Rechte nachgewiesen, Registerauszug lag vor"
 *   docker exec aregoland-signaling node al-id-swap.mjs list
 *   docker exec aregoland-signaling node al-id-swap.mjs cancel AL-ST26-NIKE
 */
import { openDb } from './db.js';
import {
  alIdEmergencyReserved,
  normalizeVoucherAlId,
} from './al-id-policy.js';
import { foldNeighbours } from './al-id-hand.mjs';

const DB_PATH = process.env.DB_PATH || './spaces.db';

// Wortgleich mit dem CREATE in initDb() (server.js) — dieselbe Begründung wie bei
// Gutschein, Freibrief und Haus-Adresse: das hier soll auch auf einer Datenbank
// laufen, die der Server noch nie geöffnet hat. Ändert sich das Schema, gehören
// beide Stellen in denselben Zug.
const ORDER_DDL = `
  CREATE TABLE IF NOT EXISTS al_id_swap_orders (
    al_id      TEXT PRIMARY KEY NOT NULL,
    note       TEXT NOT NULL,
    created_at TEXT NOT NULL,
    done_at    TEXT
  )
`;

// Kürzester Grund, der noch etwas erklärt — wie beim Freibrief. Hier wiegt er
// schwerer als dort: er ist nicht nur unser Vermerk, sondern der Satz, den ein
// Mensch zu lesen bekommt, dem gerade seine Nummer weggenommen wurde.
const NOTE_MIN_LEN = 10;

/**
 * Bringt eine getippte Kennung auf die Form, in der sie gespeichert wird — oder
 * `{ error }`. Die Form kommt aus derselben Quelle wie beim Gutschein und wird
 * hier nicht ein zweites Mal getippt; eine zweite Fassung derselben Regel läuft
 * weg, und zwar still (genau das ist `al-id-exemption.mjs` passiert).
 *
 * `exempt: () => true` schaltet die Wort-Prüfung darin ab: ob die Nummer auf
 * einer Liste steht, ist hier gerade nicht die Frage — der Anlassfall ist eine
 * fremde Marke, die auf keiner steht. Geprüft wird nur, ob es diese Kennung
 * überhaupt geben kann.
 *
 * 1431g: Jede Vorsilbe oder keine, in der Schreibweise des Trägers — der Auftrag
 * wird EXAKT ausgeführt, weil von Hand `AL-I` neben `AL-1` stehen darf.
 *
 * Häuser sind hier NICHT dabei: eine Haus-Kennung setzt `space-al-id.mjs`, und
 * ein Haus hat keinen Menschen, der eine Meldung bekäme. Der Lauf sucht den
 * Träger ohnehin nur unter Personen (`kind = 'person'`).
 */
function normalizeOrderAlId(raw) {
  const geprueft = normalizeVoucherAlId(raw, { exempt: () => true });
  if (geprueft.error) return { error: 'form' };
  return { alId: geprueft.alId };
}

function usage() {
  console.log(`Verwendung:
  node al-id-swap.mjs order <AL-ID> "<Grund>"   Rücknahme beauftragen (wirkt beim nächsten Start)
  node al-id-swap.mjs list                      alle Aufträge anzeigen
  node al-id-swap.mjs cancel <AL-ID>            offenen Auftrag zurücknehmen

Beispiel:
  node al-id-swap.mjs order AL-ST26-NIKE "Markeninhaber hat Rechte nachgewiesen, Registerauszug lag vor"

Der Grund steht später in der Meldung an den Betroffenen. Er benennt die Sache,
nie den Menschen.`);
}

const [, , befehl, ...rest] = process.argv;
if (!befehl || befehl === '--help' || befehl === '-h') { usage(); process.exit(befehl ? 0 : 1); }

const db = await openDb(DB_PATH);
// Gegenprobe auf die Datenbank selbst — dieselbe wie bei Freibrief und
// Haus-Adresse: ohne sie legt ein Vertipper im Pfad eine frische Datei an und
// das Skript meldet fröhlich Erfolg an einer Datenbank, die niemand liest.
// 2912ab: the probe FIRST, the DDL after — the other way round a wrong path
// got the order table written into it before the probe said no.
try {
  db.exec(`SELECT 1 FROM al_id_registry LIMIT 1`);
} catch {
  console.error(`Abgebrochen: unter ${DB_PATH} liegt keine Aregoland-Datenbank (al_id_registry fehlt).`);
  console.error('Auf dem Server läuft das Skript im Container, der DB_PATH schon gesetzt hat:');
  console.error('  docker exec aregoland-signaling node al-id-swap.mjs list');
  process.exit(1);
}
try {
  db.run(ORDER_DDL);
} catch (err) {
  console.error(`Abgebrochen: unter ${DB_PATH} liegt keine benutzbare Datenbank (${err?.message || err}).`);
  process.exit(1);
}

function jetzt() { return new Date().toISOString(); }

/**
 * Wer trägt diese Nummer? Nur zur Ausgabe — entschieden wird beim Lauf. 1431g:
 * exakt gezählt, wie der Lauf sucht. Trägt sie niemand genau so, nennt die
 * Ausgabe, was gefaltet danebensteht — meist ist dann die Schreibweise
 * vertippt, und der Auftrag liefe ins Leere.
 */
function traeger(alId) {
  try {
    const r = db.exec(
      `SELECT COUNT(*) FROM al_id_registry WHERE al_id = ? AND kind = 'person'`, [alId]);
    const n = r.length && r[0].values.length ? r[0].values[0][0] : 0;
    if (n) return `${n} Geräte-Zeile(n) tragen sie`;
    const nachbarn = foldNeighbours(db, alId);
    return nachbarn.length
      ? `niemand trägt GENAU diese Schreibweise — gefaltet gleich steht da: ${nachbarn.join(', ')}. Vertippt? Dann mit cancel zurücknehmen.`
      : 'niemand trägt sie gerade';
  } catch { return 'Träger unbekannt (Abfrage fehlgeschlagen)'; }
}

if (befehl === 'order') {
  // 2912ab: the reason is everything after the AL-ID — unquoted, the shell
  // splits it into words, and only the first would have been kept (and shown
  // to the person concerned), like `al-id-exemption.mjs` does it.
  const [rohId, ...grundWorte] = rest;
  const grund = grundWorte.join(' ');
  const norm = normalizeOrderAlId(rohId);
  if (norm.error) {
    console.error(`Abgelehnt: „${rohId}" ist keine mögliche Kennung.`);
    console.error('Getippt wird sie so, wie der Träger sie hat, z.B. AL-ST26-NIKE, AL-Pula oder ST-Nike.');
    process.exit(1);
  }
  const alId = norm.alId;
  // R3 steht über allem und ist für uns nicht abwägbar (G1). Ein Kind muss sich
  // auf einen Notfall-Namen verlassen können — auch gegen uns. Hier abgelehnt
  // UND beim Lauf noch einmal übersprungen: die Liste kann sich zwischen beidem
  // ändern, und die spätere Stelle ist die, an der es wirklich zählt.
  if (alIdEmergencyReserved(alId)) {
    console.error(`Abgelehnt: „${alId}" trägt einen Namen der Notfall-Hilfe (R3).`);
    console.error('Darauf muss sich ein Kind verlassen können — auch gegen uns.');
    process.exit(1);
  }
  if (!grund || grund.trim().length < NOTE_MIN_LEN) {
    console.error('Abgelehnt: ohne Grund kein Auftrag.');
    console.error(`Der Grund ist das Einzige, was dem Betroffenen den Tausch erklärt — mindestens ${NOTE_MIN_LEN} Zeichen.`);
    process.exit(1);
  }
  const offen = db.exec(`SELECT done_at FROM al_id_swap_orders WHERE al_id = ?`, [alId]);
  if (offen.length && offen[0].values.length) {
    const erledigt = offen[0].values[0][0];
    console.error(erledigt
      ? `Abgelehnt: für „${alId}" lief schon einmal ein Auftrag (${erledigt}).`
      : `Abgelehnt: für „${alId}" steht schon ein Auftrag offen.`);
    console.error('Zwei Begründungen für dieselbe Sache — und niemand wüsste, welche gilt.');
    process.exit(1);
  }
  db.run(`INSERT INTO al_id_swap_orders (al_id, note, created_at, done_at) VALUES (?, ?, ?, NULL)`,
    [alId, grund.trim(), jetzt()]);
  console.log(`Auftrag steht: ${alId}`);
  console.log(`  Stand:   ${traeger(alId)}`);
  console.log(`  Grund:   ${grund.trim()}`);
  console.log('');
  console.log('Er wirkt beim NÄCHSTEN Server-Start. Bis dahin nimmt ihn `cancel` folgenlos zurück —');
  console.log('danach nicht mehr: die alte AL-ID steht danach nirgends (S2). Der Betroffene erfährt');
  console.log('beim nächsten Anmelden, welche Nummer es war und warum; sein Konto bleibt.');
  process.exit(0);
}

if (befehl === 'cancel') {
  const norm = normalizeOrderAlId(rest[0]);
  if (norm.error) { console.error(`Abgelehnt: „${rest[0]}" ist keine mögliche AL-ID.`); process.exit(1); }
  const r = db.exec(`SELECT done_at FROM al_id_swap_orders WHERE al_id = ?`, [norm.alId]);
  if (!r.length || !r[0].values.length) { console.error(`Kein Auftrag zu „${norm.alId}".`); process.exit(1); }
  if (r[0].values[0][0]) {
    console.error(`Abgelehnt: der Auftrag zu „${norm.alId}" ist schon gelaufen (${r[0].values[0][0]}).`);
    console.error('Zurück geht es nicht — die alte AL-ID steht nirgends mehr (S2).');
    process.exit(1);
  }
  db.run(`DELETE FROM al_id_swap_orders WHERE al_id = ?`, [norm.alId]);
  console.log(`Auftrag zurückgenommen: ${norm.alId}`);
  process.exit(0);
}

if (befehl === 'list') {
  const r = db.exec(`SELECT al_id, note, created_at, done_at FROM al_id_swap_orders ORDER BY created_at`);
  const zeilen = r.length ? r[0].values : [];
  if (!zeilen.length) { console.log('Kein Auftrag eingetragen.'); process.exit(0); }
  for (const [alId, note, createdAt, doneAt] of zeilen) {
    console.log(`${alId}`);
    console.log(`  ${doneAt ? `gelaufen am ${doneAt}` : `OFFEN — wirkt beim nächsten Start (${traeger(alId)})`}`);
    console.log(`  eingetragen ${createdAt}`);
    console.log(`  Grund: ${note}`);
    console.log('');
  }
  process.exit(0);
}

usage();
process.exit(1);
