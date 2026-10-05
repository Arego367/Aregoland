/**
 * Aregoland Signaling — AL-ID-Gutscheine anlegen und ansehen (Aufgabe 1042a)
 *
 * Ein Gutschein trägt eine AL-ID und sonst nichts. Wer ihn einlöst, bekommt genau
 * diese ID — auch eine aus dem Vorrat unter fünf Zeichen (1000) oder aus der
 * reservierten Liste (1001a), an die sonst niemand herankommt.
 *
 * KEIN Betrag, kein Preis, kein Wort über Geld. Ein Gutschein ist hier ein
 * Zettel mit einer AL-ID darauf, nichts weiter. Zwei Gründe seit 1290: einen
 * Preis nennt er nicht, weil über AL-ID-Preise nichts entschieden ist (P15
 * verlangt umgekehrt den Betrag in Euro, sobald es einen gibt); „geschenkt"
 * und „kostenlos" bleiben draußen, weil P15 eine Gratis-Behauptung verbietet.
 *
 * Das hier ist bewusst ein schlankes Skript und kein Verwaltungs-Bereich: Aras legt
 * Gutscheine bei Bedarf über den Server an, die App weiß von alldem nichts.
 *
 * Aufruf auf dem Server (das Skript liegt im Image, siehe COPY-Liste im Dockerfile):
 *
 *   docker exec aregoland-signaling node al-id-voucher.mjs create AL-Arego
 *   docker exec aregoland-signaling node al-id-voucher.mjs create Arego
 *   docker exec aregoland-signaling node al-id-voucher.mjs list
 *   docker exec aregoland-signaling node al-id-voucher.mjs remove 4KQ7-W1XM-9TB2
 *
 * 1431g: Was hinter `create` steht, IST die Kennung — nichts wird davor gesetzt,
 * nichts abgeschnitten. `Arego`, `ST-Lisa`, `AL-2027-7` und `AL-1` gehen alle;
 * nur die Schimpfwort-Liste hält einen Gutschein auf (Aras 1431k). Verglichen
 * wird exakt, und was gefaltet danebensteht, zeigt das Skript (`al-id-hand.mjs`).
 *
 * Der Code wird beim Anlegen EINMAL ausgegeben — er steht danach zwar noch in der
 * Datenbank (`list` zeigt ihn), aber der Weg zum Menschen ist diese eine Ausgabe.
 */
import { openDb } from './db.js';
import {
  normalizeVoucherAlId,
  normalizeVoucherPraefix,
  canonVoucherCode,
  canonAlId,
  alIdCanonSql,
  alIdEmergencyReserved,
  openVoucherLeadSql,
  AL_ID_MAX_LEN,
  AL_ID_OPEN_STUFEN,
  VOUCHER_CODE_ALPHABET,
  VOUCHER_CODE_LEN,
} from './al-id-policy.js';
import { randomBytes } from 'crypto';
import { heldExactly, foldNeighbours, foldNeighboursNotice } from './al-id-hand.mjs';

// Wer eine Kennung trotz eines gefaltet gleichen Nachbarn vergeben will, sagt es
// mit diesem Schalter — dieselbe Schreibweise wie in `space-al-id.mjs`.
const TROTZ_AEHNLICH = '--trotz-aehnlich';

const DB_PATH = process.env.DB_PATH || './spaces.db';

// Wortgleich mit dem CREATE in initDb() (server.js). Steht hier ein zweites Mal,
// damit das Skript auch auf einer Datenbank läuft, die der Server noch nie
// geöffnet hat — `IF NOT EXISTS` macht daraus im Normalfall einen No-op. Ändert
// sich das Schema, gehören beide Stellen in denselben Zug.
const VOUCHER_DDL = `
  CREATE TABLE IF NOT EXISTS al_id_vouchers (
    code        TEXT PRIMARY KEY NOT NULL,
    al_id       TEXT,
    created_at  TEXT NOT NULL,
    redeemed_at TEXT,
    praefix     TEXT,
    kern_min    INTEGER,
    kern_max    INTEGER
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
  node al-id-voucher.mjs create <Kennung> [${TROTZ_AEHNLICH}]
                                          Gutschein für genau diese Kennung anlegen
  node al-id-voucher.mjs create-offen <Anzahl> <Präfix> <Stufe>
                                          viele offene Gutscheine auf einmal
  node al-id-voucher.mjs list             alle Gutscheine anzeigen
  node al-id-voucher.mjs remove <Code>    noch nicht eingelösten Gutschein löschen

Was hinter create steht, IST die Kennung — nichts wird davor gesetzt, nichts
abgeschnitten, und die Schreibweise bleibt (Arego, nicht AREGO):

  node al-id-voucher.mjs create AL-Arego     ergibt AL-Arego
  node al-id-voucher.mjs create Arego        ergibt Arego
  node al-id-voucher.mjs create ST-Lisa      ergibt ST-Lisa
  node al-id-voucher.mjs create AL-2027-7    ergibt AL-2027-7

Jede Vorsilbe geht oder keine, ab einem einzigen Zeichen. Erlaubt sind
Buchstaben, Ziffern und europäische Zeichen (ST-München), dazwischen einzelne
Bindestriche — nicht am Anfang, nicht am Ende, nie zwei hintereinander;
höchstens ${AL_ID_MAX_LEN} Zeichen. Kyrillisch und Griechisch gehen nicht — sie
sähen aus wie lateinische Buchstaben. Aufgehalten wird ein Gutschein nur von der
Schimpfwort-Liste.

Vergeben ist eine Kennung nur, wenn es GENAU diese Schreibweise schon gibt. Sieht
sie einer vergebenen zum Verwechseln ähnlich (AL-I neben AL-1, O wie 0,
groß/klein), sagt das Skript es und legt nichts an — mit ${TROTZ_AEHNLICH} am
Ende legt es trotzdem an.

OFFENE Gutscheine tragen keine Kennung, sondern ein Muster: Präfix und Länge. Der
Käufer sucht sich seine Nummer beim Einlösen in der App selbst aus — geprüft wird
sie dabei am Server (beide Sperrlisten, Notfall-Namen, schon vergeben, und zwar
gefaltet: hier sucht der Käufer aus, nicht wir). Damit lassen sie sich anlegen,
BEVOR jemand seinen Wunsch genannt hat.

  node al-id-voucher.mjs create-offen 1000 ST 4 > codes.txt        ergibt ST-<Wahl>
  node al-id-voucher.mjs create-offen 1000 AL-ST26 4 > codes.txt   ergibt AL-ST26-<Wahl>

  Präfix: alles, was vor der Wahl steht; der Bindestrich dahinter kommt von
  selbst. Das blanke AL (oder AL-H) geht nicht — das wäre der Vorrat.
  Stufe: 1 | 2 | 3 | 4 | 5+   — die Länge dessen, was der Käufer wählt.
  Das Präfix zählt nicht mit: Stufe 4 mit Präfix ST ergibt ST-Lisa.
  Auf die normale Ausgabe geht NUR je ein Code pro Zeile, damit die Umleitung
  gleich die fertige Datei ist; alles andere geht auf die Fehler-Ausgabe.`);
}

function create(db, rawAlId, { trotzAehnlich = false } = {}) {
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
    console.error(`Abgelehnt: „${rawAlId}" ist zu lang (höchstens ${AL_ID_MAX_LEN} Zeichen).`);
    return 1;
  }
  if (norm.error) {
    console.error(`Abgelehnt: „${rawAlId}" ist keine mögliche Kennung.
Erlaubt sind Buchstaben, Ziffern und europäische Zeichen (ST-München),
dazwischen einzelne Bindestriche (AL-2027-7) — nicht am Anfang, nicht am Ende,
nie zwei hintereinander.
Nicht erlaubt: kyrillische und griechische Buchstaben. Sie sehen lateinischen zum
Verwechseln ähnlich, und niemand könnte den Unterschied am Bildschirm sehen.`);
    return 1;
  }
  const alId = norm.alId;
  // 2912ab: the voucher passes the reserved list — but never its emergency
  // names. R3 is binding from outside and not ours to weigh (G1); the same
  // limit as in `space-al-id.mjs`, `al-id-exemption.mjs` and the open voucher.
  const notfall = alIdEmergencyReserved(alId);
  if (notfall) {
    console.error(`Abgelehnt: „${alId}" trägt „${notfall.word}" — ${notfall.note}.
Diese Namen bekommt niemand, auch nicht per Gutschein (R3).`);
    return 1;
  }

  // Zwei offene Gutscheine auf dieselbe Kennung wären eine Enttäuschung mit
  // Ansage: der zweite ließe sich nie einlösen.
  const open = db.exec(
    `SELECT code FROM al_id_vouchers WHERE al_id = ? AND redeemed_at IS NULL LIMIT 1`, [alId]);
  if (open.length && open[0].values.length) {
    console.error(`Abgelehnt: Für ${alId} gibt es schon einen offenen Gutschein (${open[0].values[0][0]}).`);
    return 1;
  }
  // Schon vergeben? Dann wäre der Gutschein nicht einlösbar — lieber jetzt sagen
  // als wenn der Beschenkte davorsteht. 1431g: EXAKT gefragt — von Hand darf
  // `AL-I` neben `AL-1` stehen (Aras 1431k).
  if (heldExactly(db, alId)) {
    console.error(`Abgelehnt: ${alId} gehört schon jemandem.`);
    return 1;
  }
  // Nicht sperren, aber zeigen: was gefaltet genauso aussieht, sieht der, der
  // den Gutschein anlegt — und entscheidet.
  const nachbarn = foldNeighbours(db, alId);
  if (nachbarn.length && !trotzAehnlich) {
    console.error(foldNeighboursNotice(alId, nachbarn, TROTZ_AEHNLICH));
    return 1;
  }

  const gezogen = freierCode(db);
  if (!gezogen) {
    console.error('Abgelehnt: kein freier Code gefunden. Noch einmal versuchen.');
    return 1;
  }
  const { printed, canon } = gezogen;

  // 2912ab: check and write under ONE write lock — the running server may give
  // the number away between the check above and this insert.
  db.run('BEGIN IMMEDIATE');
  try {
    if (heldExactly(db, alId)) {
      db.run('ROLLBACK');
      console.error(`Abgelehnt: ${alId} gehört schon jemandem.`);
      return 1;
    }
    db.run(
      `INSERT INTO al_id_vouchers (code, al_id, created_at, redeemed_at) VALUES (?, ?, ?, NULL)`,
      [canon, alId, new Date().toISOString()]
    );
    db.run('COMMIT');
  } catch (err) {
    try { db.run('ROLLBACK'); } catch {}
    console.error(`Fehlgeschlagen: ${err?.message || err}`);
    return 1;
  }
  console.log(`Gutschein angelegt.

  AL-ID: ${alId}
  Code:  ${printed}

Einlösen in der App unter Mein Konto → AL-ID.
Groß-/Kleinschreibung und die Striche sind egal.`);
  return 0;
}

/**
 * Zieht einen Code, der noch nicht in der Tabelle steht — `{ printed, canon }`
 * oder `null`.
 *
 * Bei 60 Bit ist der erste Zug praktisch immer frei; die Schleife ist nur da,
 * damit ein Treffer nicht still einen bestehenden Zettel überschreibt. Beim
 * Massen-Anlegen (`create-offen`) wird sie tausendfach durchlaufen — auch dort
 * bleibt die Wahrscheinlichkeit eines Treffers verschwindend.
 */
function freierCode(db) {
  for (let versuch = 0; versuch < 20; versuch++) {
    const printed = drawVoucherCode();
    const canon = canonVoucherCode(printed);
    const clash = db.exec(`SELECT 1 FROM al_id_vouchers WHERE code = ? LIMIT 1`, [canon]);
    if (!clash.length || !clash[0].values.length) return { printed, canon };
  }
  return null;
}

/**
 * Legt VIELE offene Gutscheine auf einmal an (1342es).
 *
 * Ein offener Gutschein trägt keine AL-ID, sondern ein Muster: Präfix und die
 * Länge dessen, was der Käufer sich aussuchen darf. Damit lässt er sich anlegen,
 * BEVOR irgendjemand seinen Wunsch genannt hat — genau das braucht Startnext,
 * wenn die Codes zum Herunterladen bereitstehen sollen.
 *
 * ── Die Ausgabe ist zum Hochladen gedacht ────────────────────────────────
 *
 * Auf die normale Ausgabe geht NUR je ein Code pro Zeile, sonst nichts. Alles
 * andere — Kopfzeile, Zusammenfassung, Fehler — geht auf die Fehler-Ausgabe.
 * Damit ist `… create-offen 1000 ST26 4 > codes.txt` schon die fertige Datei;
 * mit einer Kopfzeile mittendrin wäre sie es nicht, und jemand müsste sie von
 * Hand nachbearbeiten. Wer nur schauen will, sieht beides zusammen.
 *
 * Angelegt wird in EINER Transaktion: tausend Zettel halb angelegt wären
 * schlimmer als keine — man wüsste nicht, welche gedruckt sind.
 */
function createOffen(db, rawAnzahl, rawPraefix, rawStufe) {
  const anzahl = Number(rawAnzahl);
  if (!Number.isInteger(anzahl) || anzahl < 1 || anzahl > 10000) {
    console.error(`Abgelehnt: „${rawAnzahl}" ist keine Anzahl zwischen 1 und 10000.`);
    return 1;
  }
  const stufe = String(rawStufe ?? '').trim();
  if (!Object.prototype.hasOwnProperty.call(AL_ID_OPEN_STUFEN, stufe)) {
    console.error(`Abgelehnt: „${rawStufe}" ist keine Stufe. Möglich: ${Object.keys(AL_ID_OPEN_STUFEN).join(' | ')}
Die Stufe ist die Länge dessen, was der Käufer sich aussucht — das Präfix zählt nicht mit.`);
    return 1;
  }
  const { min, max } = AL_ID_OPEN_STUFEN[stufe];

  const p = normalizeVoucherPraefix(rawPraefix);
  if (p.error === 'counter') {
    console.error(`Abgelehnt: „${rawPraefix}" allein ist das Präfix des Zählers. Damit könnte sich jeder
Käufer eine Nummer aus dem Vorrat nehmen (AL-1 …). Ein einzelnes AL-… wird fest vergeben:
  node al-id-voucher.mjs create AL-1`);
    return 1;
  }
  if (p.error === 'blocked') {
    console.error(`Abgelehnt: „${rawPraefix}" steht auf der Schimpfwort-Liste.`);
    return 1;
  }
  if (p.error) {
    console.error(`Abgelehnt: „${rawPraefix}" geht als Präfix nicht.
Erlaubt sind Buchstaben, Ziffern und europäische Zeichen, dazwischen einzelne
Bindestriche — ohne Leerzeichen, und nicht kyrillisch oder griechisch.
Beispiele: ST ergibt ST-<Wahl>, AL-ST26 ergibt AL-ST26-<Wahl>.`);
    return 1;
  }
  const praefix = p.praefix;

  const jetzt = new Date().toISOString();
  const codes = [];
  db.run('BEGIN IMMEDIATE');
  try {
    for (let i = 0; i < anzahl; i++) {
      const gezogen = freierCode(db);
      if (!gezogen) throw new Error('kein freier Code gefunden');
      db.run(
        `INSERT INTO al_id_vouchers (code, al_id, created_at, redeemed_at, praefix, kern_min, kern_max)
         VALUES (?, NULL, ?, NULL, ?, ?, ?)`,
        [gezogen.canon, jetzt, praefix, min, max]
      );
      codes.push(gezogen.printed);
    }
    db.run('COMMIT');
  } catch (e) {
    db.run('ROLLBACK');
    console.error(`Abgebrochen: ${e?.message || e}. Es wurde KEIN Gutschein angelegt.`);
    return 1;
  }

  const wahl = max === null ? `${min} Zeichen und mehr` : `genau ${min} Zeichen`;
  console.error(`${anzahl} offene Gutscheine angelegt.
  Muster: ${praefix}<Wahl>   (die Wahl: ${wahl})
  Einlösen in der App unter Mein Konto → AL-ID; die Nummer sucht der Käufer sich dort selbst aus.
  Unten steht je ein Code pro Zeile — zum Umleiten in eine Datei.`);
  for (const c of codes) console.log(c);
  return 0;
}

function list(db) {
  const rows = db.exec(
    `SELECT code, al_id, created_at, redeemed_at, praefix, kern_min, kern_max
       FROM al_id_vouchers ORDER BY created_at`);
  if (!rows.length || !rows[0].values.length) {
    console.log('Keine Gutscheine angelegt.');
    return 0;
  }
  // 1100e: Die AL-ID-Spalte richtet sich nach der LÄNGSTEN wirklich vorhandenen
  // AL-ID statt nach einer festen Breite. Seit die Obergrenze bei 32 Zeichen
  // liegt (`AL_ID_WISH_MAX_LEN`), sprengte eine feste 14 die Tabelle beim ersten
  // langen Namen — und wer hier hinsieht, will Codes und IDs untereinander lesen.
  //
  // 1342es: Ein OFFENER Gutschein hat keine AL-ID, sondern ein Muster. In die
  // AL-ID-Spalte kommt darum das Muster selbst (`AL-ST26-????`) — das ist das,
  // was auf dem Zettel steht. Ein leeres Feld wäre hier das Schlimmste: man
  // sähe einen Zettel und wüsste nicht, was er kann. Das Präfix steht seit 1431g
  // ganz in der Zeile, samt Bindestrich (`ST-`, `AL-ST26-`).
  const muster = (praefix, min, max) => {
    const wahl = max === null || max === undefined ? '?'.repeat(min) + '…' : '?'.repeat(min);
    return `${praefix}${wahl}`;
  };
  const zeilen = rows[0].values.map(([code, alId, createdAt, redeemedAt, praefix, kernMin, kernMax]) => ({
    code: String(code).replace(/(.{4})(?=.)/g, '$1-'),
    alId: alId ? String(alId) : muster(praefix, kernMin, kernMax),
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
  const rows = db.exec(
    `SELECT al_id, redeemed_at, praefix FROM al_id_vouchers WHERE code = ?`, [canon]);
  if (!rows.length || !rows[0].values.length) {
    console.error('Abgelehnt: diesen Gutschein gibt es nicht.');
    return 1;
  }
  const [festeAlId, redeemedAt, praefix] = rows[0].values[0];
  // Ein offener Gutschein hat keine AL-ID — benannt wird er über sein Muster,
  // sonst stünde im Satz eine Leerstelle.
  const alId = festeAlId || `${praefix}… (offen)`;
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

const [command, argument, argument2, argument3] = process.argv.slice(2);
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
  // Ein Präfix von vor 1431g auf die ganze Form ziehen — derselbe Satz wie beim
  // Server-Start, damit `list` und `remove` auch dann das Richtige zeigen, wenn
  // der Server die Zeile noch nicht gesehen hat.
  db.run(openVoucherLeadSql);
  if (command === 'create') {
    if (!argument) { console.error('Fehlt: die Kennung. Beispiel: create AL-Arego'); code = 1; }
    else code = create(db, argument, { trotzAehnlich: [argument2, argument3].includes(TROTZ_AEHNLICH) });
  } else if (command === 'create-offen') {
    if (!argument || !argument2 || !argument3) {
      console.error('Fehlt: Anzahl, Präfix und Stufe. Beispiel: create-offen 1000 ST26 4');
      code = 1;
    } else code = createOffen(db, argument, argument2, argument3);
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
