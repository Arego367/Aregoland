/**
 * Aregoland Signaling — AL-ID-Gutscheine anlegen und ansehen (Aufgabe 1042a)
 *
 * Ein Gutschein trägt eine AL-ID und sonst nichts. Wer ihn einlöst, bekommt genau
 * diese ID — auch eine aus dem Vorrat unter fünf Zeichen (1000) oder aus der
 * reservierten Liste (1001a), an die sonst niemand herankommt.
 *
 * KEIN Betrag, kein Preis, kein Wort über Geld (P8). Ein Gutschein ist hier ein
 * Zettel mit einer AL-ID darauf, nichts weiter.
 *
 * Das hier ist bewusst ein schlankes Skript und kein Verwaltungs-Bereich: Aras legt
 * Gutscheine bei Bedarf über den Server an, die App weiß von alldem nichts.
 *
 * Aufruf auf dem Server (das Skript liegt im Image, siehe COPY-Liste im Dockerfile):
 *
 *   docker exec aregoland-signaling node al-id-voucher.mjs create AL-Arego
 *   docker exec aregoland-signaling node al-id-voucher.mjs list
 *   docker exec aregoland-signaling node al-id-voucher.mjs remove 4KQ7-W1XM-9TB2
 *
 * Der Code wird beim Anlegen EINMAL ausgegeben — er steht danach zwar noch in der
 * Datenbank (`list` zeigt ihn), aber der Weg zum Menschen ist diese eine Ausgabe.
 */
import { openDb } from './db.js';
import {
  normalizeVoucherAlId,
  canonVoucherCode,
  canonAlId,
  alIdCanonSql,
  alIdEmergencyReserved,
  VOUCHER_CODE_ALPHABET,
  VOUCHER_CODE_LEN,
} from './al-id-policy.js';
import { randomBytes } from 'crypto';

const DB_PATH = process.env.DB_PATH || './spaces.db';

// Wortgleich mit dem CREATE in initDb() (server.js). Steht hier ein zweites Mal,
// damit das Skript auch auf einer Datenbank läuft, die der Server noch nie
// geöffnet hat — `IF NOT EXISTS` macht daraus im Normalfall einen No-op. Ändert
// sich das Schema, gehören beide Stellen in denselben Zug.
const VOUCHER_DDL = `
  CREATE TABLE IF NOT EXISTS al_id_vouchers (
    code        TEXT PRIMARY KEY NOT NULL,
    al_id       TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    redeemed_at TEXT
  )
`;

/**
 * Zieht einen frischen Gutschein-Code.
 *
 * Zeichen kommen aus Crockford-Base32 (kein I, L, O, U) — ein Code steht auf
 * Papier und wird abgetippt oder vorgelesen. Die Zufallsbytes werden per Modulo 32
 * abgebildet; das ist hier verzerrungsfrei, weil 256 ohne Rest durch 32 teilbar
 * ist. Gedruckt wird in Vierergruppen; die Trennstriche fallen beim Einlösen weg
 * (canonVoucherCode).
 */
function drawVoucherCode() {
  const bytes = randomBytes(VOUCHER_CODE_LEN);
  let out = '';
  for (let i = 0; i < VOUCHER_CODE_LEN; i++) out += VOUCHER_CODE_ALPHABET[bytes[i] % 32];
  return out.replace(/(.{4})(?=.)/g, '$1-');
}

/**
 * Trägt diese AL-ID einen Freibrief (1099c)? Dieselbe Frage wie `isAlIdExempt` im
 * Server, nur ohne dessen `onError`-Wahl: hier ist die Antwort im Zweifel immer
 * „nein" — ein Schimpfwort soll eher an einer kaputten Abfrage scheitern als durch
 * sie hindurchrutschen.
 */
function hasExemption(db, alId) {
  // Die Namen der Notfall-Hilfe hebt kein Freibrief auf (R3). Das Anlege-Werkzeug
  // lässt so eine Zeile gar nicht erst entstehen; hier steht die Frage ein zweites
  // Mal, damit eine von Hand eingesetzte Zeile sie nicht doch aufhebt.
  if (alIdEmergencyReserved(alId)) return false;
  try {
    const rows = db.exec(
      `SELECT 1 FROM al_id_exemptions WHERE ${alIdCanonSql('al_id')} = ? LIMIT 1`, [canonAlId(alId)]);
    return !!(rows.length && rows[0].values.length);
  } catch {
    return false;
  }
}

function usage() {
  console.log(`Verwendung:
  node al-id-voucher.mjs create <AL-ID>   Gutschein für diese AL-ID anlegen
  node al-id-voucher.mjs list             alle Gutscheine anzeigen
  node al-id-voucher.mjs remove <Code>    noch nicht eingelösten Gutschein löschen

Beispiel: node al-id-voucher.mjs create AL-Arego
Die Schreibweise, die du hier eintippst, ist die, in der die AL-ID später angezeigt
wird (AL-Arego, nicht AL-AREGO).

Bindestriche im Kern gehen (AL-ST26-7) — nicht am Anfang, nicht am Ende und nie
zwei hintereinander. Ein „AL-H-" am Anfang geht nicht: das wäre ein Haus.

Europäische Buchstaben gehen auch (AL-ST26-München, AL-ST26-Kärnten). Für die
Sperrlisten und für „schon vergeben?" zählt der Grundbuchstabe: AL-München und
AL-MUNCHEN sind DIESELBE Nummer, es kann nur eine davon geben. Kyrillisch und
Griechisch gehen nicht — sie sähen aus wie lateinische Buchstaben.`);
}

function create(db, rawAlId) {
  // 1099c: Ein Freibrief an genau dieser Nummer sticht die Schimpfwort-Liste — der
  // Weg „von Hand", auf dem ein offiziell eingetragener Name zu seinem Träger
  // kommt (`al-id-exemption.mjs`). Der Prüfer wird mitgegeben, weil der Freibrief
  // in der Datenbank steht und `al-id-policy.js` datenbankfrei bleibt.
  const norm = normalizeVoucherAlId(rawAlId, { exempt: (alId) => hasExemption(db, alId) });
  if (norm.error === 'blocked') {
    // Liste 1 gilt auch für uns. Aras: „Schimpfwörter haben auf unsere App nichts
    // zu suchen" — nie, an niemanden, auch nicht per Gutschein.
    console.error(`Abgelehnt: „${rawAlId}" steht auf der Schimpfwort-Liste. Diese AL-ID wird nie vergeben.
Ist der Name offiziell eingetragen und nachgewiesen, trägt ihn erst der Freibrief ein:
  node al-id-exemption.mjs create ${rawAlId} "…"`);
    return 1;
  }
  if (norm.error === 'too_long') {
    console.error(`Abgelehnt: „${rawAlId}" ist zu lang.`);
    return 1;
  }
  // 1342dx: Der Bindestrich darf jetzt IM Kern stehen (`AL-ST26-7`) — nur nicht
  // als `H-` am Anfang. Das wäre eine Haus-Adresse, und Personen und Häuser
  // trennt genau dieses `H-`.
  //
  // 1342em: Gefragt wird auf dem Grundbuchstaben — `AL-Ħ-PULA` fällt hier
  // ebenfalls durch, weil `Ħ` wie `H` zählt und die Nummer damit dieselbe wäre
  // wie die des Hauses.
  if (norm.error === 'house') {
    console.error(`Abgelehnt: „${rawAlId}" beginnt mit „AL-H-" und wäre damit eine HAUS-Adresse, keine Personen-AL-ID.
Eine Haus-Adresse wird nicht per Gutschein vergeben, sondern von Hand:
  node space-al-id.mjs …`);
    return 1;
  }
  if (norm.error) {
    console.error(`Abgelehnt: „${rawAlId}" ist keine mögliche AL-ID.
Erlaubt sind Buchstaben, Ziffern und europäische Zeichen (AL-ST26-München),
dazwischen einzelne Bindestriche (AL-ST26-7) — nicht am Anfang, nicht am Ende,
nie zwei hintereinander. Ein „AL-" davor ist erlaubt.
Nicht erlaubt: kyrillische und griechische Buchstaben. Sie sehen lateinischen zum
Verwechseln ähnlich, und niemand könnte den Unterschied am Bildschirm sehen.`);
    return 1;
  }
  const alId = norm.alId;

  // Schon vergeben? Dann wäre der Gutschein nicht einlösbar — lieber jetzt sagen
  // als wenn der Beschenkte davorsteht. Gefragt wird in der vereinheitlichten Form
  // und in denselben beiden Verzeichnissen, die auch isAlIdTaken im Server fragt
  // (das kennt dazu noch die offenen Gutscheine — die prüfen wir gleich selbst).
  for (const table of ['al_id_registry', 'al_id_account_anchor']) {
    const rows = db.exec(`SELECT 1 FROM ${table} WHERE ${alIdCanonSql('al_id')} = ? LIMIT 1`, [canonAlId(alId)]);
    if (rows.length && rows[0].values.length) {
      console.error(`Abgelehnt: ${alId} gehört schon jemandem.`);
      return 1;
    }
  }

  // Zwei offene Gutscheine auf dieselbe AL-ID wären eine Enttäuschung mit Ansage:
  // der zweite ließe sich nie einlösen.
  const open = db.exec(
    `SELECT code FROM al_id_vouchers WHERE ${alIdCanonSql('al_id')} = ? AND redeemed_at IS NULL LIMIT 1`,
    [canonAlId(alId)]
  );
  if (open.length && open[0].values.length) {
    console.error(`Abgelehnt: Für ${alId} gibt es schon einen offenen Gutschein (${open[0].values[0][0]}).`);
    return 1;
  }

  // Code ziehen, bis einer frei ist. Bei 60 Bit ist der erste Zug praktisch immer
  // frei; die Schleife ist nur da, damit ein Treffer nicht still überschreibt.
  let printed = '';
  let canon = '';
  for (let attempt = 0; attempt < 20; attempt++) {
    printed = drawVoucherCode();
    canon = canonVoucherCode(printed);
    const clash = db.exec(`SELECT 1 FROM al_id_vouchers WHERE code = ? LIMIT 1`, [canon]);
    if (!clash.length || !clash[0].values.length) break;
    canon = '';
  }
  if (!canon) {
    console.error('Abgelehnt: kein freier Code gefunden. Noch einmal versuchen.');
    return 1;
  }

  db.run(
    `INSERT INTO al_id_vouchers (code, al_id, created_at, redeemed_at) VALUES (?, ?, ?, NULL)`,
    [canon, alId, new Date().toISOString()]
  );
  console.log(`Gutschein angelegt.

  AL-ID: ${alId}
  Code:  ${printed}

Einlösen in der App unter Mein Konto → AL-ID.
Groß-/Kleinschreibung und die Striche sind egal.`);
  return 0;
}

function list(db) {
  const rows = db.exec(
    `SELECT code, al_id, created_at, redeemed_at FROM al_id_vouchers ORDER BY created_at`);
  if (!rows.length || !rows[0].values.length) {
    console.log('Keine Gutscheine angelegt.');
    return 0;
  }
  // 1100e: Die AL-ID-Spalte richtet sich nach der LÄNGSTEN wirklich vorhandenen
  // AL-ID statt nach einer festen Breite. Seit die Obergrenze bei 32 Zeichen
  // liegt (`AL_ID_WISH_MAX_LEN`), sprengte eine feste 14 die Tabelle beim ersten
  // langen Namen — und wer hier hinsieht, will Codes und IDs untereinander lesen.
  const zeilen = rows[0].values.map(([code, alId, createdAt, redeemedAt]) => ({
    code: String(code).replace(/(.{4})(?=.)/g, '$1-'),
    alId: String(alId),
    stand: redeemedAt
      ? `eingelöst am ${String(redeemedAt).slice(0, 10)}`
      : `offen (angelegt am ${String(createdAt).slice(0, 10)})`,
  }));
  const idBreite = Math.max(5, ...zeilen.map((z) => z.alId.length));
  console.log(`${'Code'.padEnd(16)} ${'AL-ID'.padEnd(idBreite)} Stand`);
  for (const z of zeilen) {
    console.log(`${z.code.padEnd(16)} ${z.alId.padEnd(idBreite)} ${z.stand}`);
  }
  return 0;
}

function remove(db, rawCode) {
  const canon = canonVoucherCode(rawCode);
  if (!canon) {
    console.error('Abgelehnt: das ist kein Code.');
    return 1;
  }
  const rows = db.exec(`SELECT al_id, redeemed_at FROM al_id_vouchers WHERE code = ?`, [canon]);
  if (!rows.length || !rows[0].values.length) {
    console.error('Abgelehnt: diesen Gutschein gibt es nicht.');
    return 1;
  }
  const [alId, redeemedAt] = rows[0].values[0];
  // Ein eingelöster Gutschein bleibt stehen. Löschte man ihn, wäre sein Code wieder
  // frei und derselbe Zettel ein zweites Mal gültig — die Einmaligkeit hängt an
  // genau dieser Zeile.
  if (redeemedAt) {
    console.error(`Abgelehnt: dieser Gutschein (${alId}) wurde schon eingelöst und bleibt stehen.`);
    return 1;
  }
  db.run(`DELETE FROM al_id_vouchers WHERE code = ? AND redeemed_at IS NULL`, [canon]);
  console.log(`Gutschein für ${alId} gelöscht.`);
  return 0;
}

const [command, argument] = process.argv.slice(2);
if (!command || command === 'help' || command === '--help') {
  usage();
  process.exit(command ? 0 : 1);
}

const db = openDb(DB_PATH);
let code = 1;
try {
  // Redest du mit der richtigen Datenbank? `openDb` LEGT eine fehlende Datei an —
  // ein falscher DB_PATH ergäbe also eine blitzblanke Datenbank, in der jede AL-ID
  // frei aussieht. Das Skript würde brav einen Code drucken, den niemand je
  // einlösen kann. Also lieber laut abbrechen: die AL-ID-Verzeichnisse legt der
  // Server an, fehlen sie, ist das hier nicht seine Datenbank.
  const known = db.exec(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'al_id_registry'`);
  if (!known.length || !known[0].values.length) {
    console.error(`Abgebrochen: unter ${DB_PATH} liegt keine Aregoland-Datenbank (al_id_registry fehlt).
Auf dem Server läuft das Skript im Container, der DB_PATH schon gesetzt hat:
  docker exec aregoland-signaling node al-id-voucher.mjs ${process.argv.slice(2).join(' ')}`);
    db.close();
    process.exit(1);
  }
  db.run(VOUCHER_DDL);
  if (command === 'create') {
    if (!argument) { console.error('Fehlt: die AL-ID. Beispiel: create AL-Arego'); code = 1; }
    else code = create(db, argument);
  } else if (command === 'list') {
    code = list(db);
  } else if (command === 'remove') {
    if (!argument) { console.error('Fehlt: der Code.'); code = 1; }
    else code = remove(db, argument);
  } else {
    usage();
    code = 1;
  }
} finally {
  db.close();
}
process.exit(code);
