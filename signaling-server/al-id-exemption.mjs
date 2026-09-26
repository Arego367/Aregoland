/**
 * Aregoland Signaling — Freibriefe für offiziell eingetragene Namen (Aufgabe 1099c)
 *
 * Aras' Auflage zum Zwangstausch (1099b): „wenn es ein Unternehmen oder egal wer
 * auch immer offiziell in ein Land Eingetragen ist und ist da, dürfen wir es nicht
 * rausnehmen weil es in einem anderen Land ein Schimpfwort bedeuten würde. Das
 * geht nicht."
 *
 * Ein Freibrief steht an EINER AL-ID und lässt beide Sperrlisten (2.1.14) an ihr
 * abprallen: der Zwangstausch (2.1.19) lässt sie stehen, und ein Gutschein
 * (2.1.17) darf sie vergeben. Nicht mehr — der Zähler geht weiter um sie herum,
 * und frei aussuchen kann sie trotzdem niemand. Sonst schnappte sich den Namen,
 * wer zuerst tippt, statt dem, der ihn nachgewiesen hat.
 *
 * NUR GEGEN NACHWEIS. Ohne vorgelegte Eintragung gibt es keinen Freibrief; der
 * Satz, den du hier mitgibst, ist das Einzige, was in einem Jahr noch erklärt,
 * warum der Nachlauf genau diese eine Nummer überspringt.
 *
 * Wie beim Gutschein bewusst ein schlankes Skript und kein Verwaltungs-Bereich:
 * das kommt selten vor, die App weiß von alldem nichts.
 *
 * Aufruf auf dem Server (das Skript liegt im Image, siehe COPY-Liste im Dockerfile):
 *
 *   docker exec aregoland-signaling node al-id-exemption.mjs create AL-PULA "eingetragene Firma Pula d.o.o., Registerauszug HR lag vor"
 *   docker exec aregoland-signaling node al-id-exemption.mjs list
 *   docker exec aregoland-signaling node al-id-exemption.mjs remove AL-PULA
 */
import { openDb } from './db.js';
import {
  alIdWordBlock,
  alIdEmergencyReserved,
  normalizeVoucherAlId,
} from './al-id-policy.js';

const DB_PATH = process.env.DB_PATH || './spaces.db';

// Wortgleich mit dem CREATE in initDb() (server.js) — dieselbe Begründung wie beim
// Gutschein-Skript: das hier soll auch auf einer Datenbank laufen, die der Server
// noch nie geöffnet hat. Ändert sich das Schema, gehören beide Stellen in denselben
// Zug.
const EXEMPTION_DDL = `
  CREATE TABLE IF NOT EXISTS al_id_exemptions (
    al_id      TEXT PRIMARY KEY NOT NULL,
    note       TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`;

// Kürzester Nachweis-Satz, der noch etwas erklärt. Nicht Schikane: eine Zeile mit
// „x" darin wäre formal ausgefüllt und in einem Jahr wertlos — und dann steht
// jemand vor einer Nummer, die der Nachlauf überspringt, und weiß nicht, warum.
const NOTE_MIN_LEN = 10;

/**
 * Bringt eine getippte Kennung auf die Form, in der sie gespeichert wird — oder
 * `null`, wenn das keine sein kann.
 *
 * 1431g: Was getippt wird, IST die Kennung — mit jeder Vorsilbe oder keiner,
 * in der Schreibweise, die der Träger hat. Die Form kommt aus DERSELBEN Quelle
 * wie beim Gutschein und wird hier nicht ein zweites Mal getippt; genau daran
 * ist die alte Fassung gescheitert (sie kannte weder den Bindestrich im Kern
 * noch die europäischen Zeichen — und damit für jede Kampagnen-Nummer gar
 * keinen Freibrief, obwohl ein Tausch nicht rückholbar ist, S2).
 *
 * Ein Freibrief gilt für Personen wie für Häuser (Aras: „egal wer auch immer"),
 * und `AL-PULA` und `AL-H-PULA` sind zwei verschiedene Träger — jeder braucht
 * seinen eigenen.
 *
 * `exempt: () => true` schaltet die Schimpfwort-Prüfung darin ab. Das ist kein
 * Schlupfloch, sondern der Zweck des Werkzeugs: ein Freibrief wird gerade für
 * eine Nummer eingetragen, auf die ein Muster trifft. Geprüft wird hier nur die
 * FORM — ob es diese Kennung überhaupt geben kann.
 */
function normalizeExemptAlId(raw) {
  const geprueft = normalizeVoucherAlId(raw, { exempt: () => true });
  return geprueft.error ? null : geprueft.alId;
}

/** Steht dieser AL-ID heute eine der beiden Listen im Weg? Nur zur Ausgabe. */
function listenLage(alId) {
  const block = alIdWordBlock(alId);
  if (block === 'blocked') return 'steht heute auf der Schimpfwort-Liste';
  if (block === 'reserved') return 'steht heute auf der reservierten Liste';
  return 'steht heute auf keiner der beiden Listen — der Freibrief greift, sobald ein Muster darauf trifft';
}

function usage() {
  console.log(`Verwendung:
  node al-id-exemption.mjs create <AL-ID> "<Nachweis>"   Freibrief für diese AL-ID eintragen
  node al-id-exemption.mjs list                          alle Freibriefe anzeigen
  node al-id-exemption.mjs remove <AL-ID>                Freibrief zurücknehmen

Beispiel:
  node al-id-exemption.mjs create AL-PULA "eingetragene Firma Pula d.o.o., Registerauszug HR lag vor"

Ein Freibrief gilt NUR für die eine genannte Kennung (AL-PULA und AL-H-PULA sind zwei
verschiedene) und nur, wenn eine offizielle Eintragung nachgewiesen wurde. Getippt
wird sie so, wie der Träger sie hat — jede Vorsilbe oder keine (ST-PULA, PULA). Er hält
den Zwangstausch auf und erlaubt die Vergabe per Gutschein — mehr nicht: der Zähler
geht weiter um die Nummer herum, und frei aussuchen kann sie niemand.`);
}

function create(db, rawAlId, rawNote) {
  const alId = normalizeExemptAlId(rawAlId);
  if (!alId) {
    console.error(`Abgelehnt: „${rawAlId}" ist keine mögliche Kennung, z.B. AL-PULA, AL-H-PULA oder ST-PULA.`);
    return 1;
  }
  const note = String(rawNote ?? '').trim();
  if (note.length < NOTE_MIN_LEN) {
    console.error(`Abgelehnt: der Nachweis fehlt. Schreib in einem Satz dazu, welche Eintragung vorlag — das ist das Einzige, was den Freibrief später noch erklärt.
Beispiel: node al-id-exemption.mjs create ${alId} "eingetragene Firma …, Registerauszug … lag vor"`);
    return 1;
  }

  // R3 ist von außen bindend und darum auch für uns nicht abwägbar (G1): hinter
  // den Namen der Notfall-Hilfe darf keine beliebige Person stecken, auch keine
  // eingetragene. Sein Name bleibt seiner — nur diese eine Adresse in unserer App
  // bekommt er nicht.
  const notfall = alIdEmergencyReserved(alId);
  if (notfall) {
    console.error(`Abgelehnt: ${alId} enthält „${notfall.word}" — ${notfall.note}.
Diesen Namen hebt kein Freibrief auf (R3). Bitte eine andere AL-ID wählen.`);
    return 1;
  }

  // 1431g: Eine Zeile je SCHREIBWEISE — von Hand können `AL-1` und `AL-I` zwei
  // Träger haben. Wirken tut der Freibrief trotzdem gefaltet (`isAlIdExempt`):
  // er schützt vor einem Tausch, und dort ist zu breit der sichere Fehler.
  const schon = db.exec(
    `SELECT al_id, note FROM al_id_exemptions WHERE al_id = ? LIMIT 1`, [alId]);
  if (schon.length && schon[0].values.length) {
    const [vorhanden, grund] = schon[0].values[0];
    console.error(`Abgelehnt: ${vorhanden} hat schon einen Freibrief („${grund}").
Zum Ändern erst zurücknehmen: node al-id-exemption.mjs remove ${vorhanden}`);
    return 1;
  }

  db.run(
    `INSERT INTO al_id_exemptions (al_id, note, created_at) VALUES (?, ?, ?)`,
    [alId, note, new Date().toISOString()]
  );
  console.log(`Freibrief eingetragen.

  AL-ID:    ${alId}
  Nachweis: ${note}
  Lage:     ${listenLage(alId)}

Wirksam wird er beim nächsten Server-Start (dann läuft der Nachlauf). Für die
Vergabe per Gutschein gilt er sofort.`);
  return 0;
}

function list(db) {
  const rows = db.exec(`SELECT al_id, note, created_at FROM al_id_exemptions ORDER BY created_at`);
  if (!rows.length || !rows[0].values.length) {
    console.log('Keine Freibriefe eingetragen.');
    return 0;
  }
  for (const [alId, note, createdAt] of rows[0].values) {
    console.log(`${alId}  (seit ${String(createdAt).slice(0, 10)})
  Nachweis: ${note}
  Lage:     ${listenLage(alId)}`);
  }
  return 0;
}

function remove(db, rawAlId) {
  const alId = normalizeExemptAlId(rawAlId);
  if (!alId) {
    console.error(`Abgelehnt: „${rawAlId}" ist keine mögliche AL-ID.`);
    return 1;
  }
  // Exakt: zurückgenommen wird genau der eine Freibrief, der getippt wurde —
  // nie der eines gefaltet gleichen Nachbarn.
  const rows = db.exec(`SELECT al_id FROM al_id_exemptions WHERE al_id = ?`, [alId]);
  if (!rows.length || !rows[0].values.length) {
    console.error(`Abgelehnt: für ${alId} gibt es keinen Freibrief.`);
    return 1;
  }
  const vorhanden = rows[0].values[0][0];
  db.run(`DELETE FROM al_id_exemptions WHERE al_id = ?`, [alId]);
  // Der Hinweis ist wichtig: ab dem nächsten Server-Start greifen beide Listen
  // wieder, und wenn eine von ihnen trifft, ist die AL-ID beim nächsten Nachlauf
  // weg — ohne Weg zurück (S2).
  console.log(`Freibrief für ${vorhanden} zurückgenommen.
Ab dem nächsten Server-Start gelten für diese AL-ID wieder beide Sperrlisten.`);
  return 0;
}

const [command, ...rest] = process.argv.slice(2);
if (!command || command === 'help' || command === '--help') {
  usage();
  process.exit(command ? 0 : 1);
}

const db = openDb(DB_PATH);
let code = 1;
try {
  // Redest du mit der richtigen Datenbank? Dieselbe Falle wie beim Gutschein-Skript:
  // `openDb` LEGT eine fehlende Datei an, ein falscher DB_PATH ergäbe also eine
  // blitzblanke Datenbank — der Freibrief stünde dann in einer Datei, die niemand
  // liest, und der Nachlauf nähme dem Träger seine AL-ID trotzdem weg.
  const known = db.exec(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'al_id_registry'`);
  if (!known.length || !known[0].values.length) {
    console.error(`Abgebrochen: unter ${DB_PATH} liegt keine Aregoland-Datenbank (al_id_registry fehlt).
Auf dem Server läuft das Skript im Container, der DB_PATH schon gesetzt hat:
  docker exec aregoland-signaling node al-id-exemption.mjs ${process.argv.slice(2).join(' ')}`);
    db.close();
    process.exit(1);
  }
  db.run(EXEMPTION_DDL);
  if (command === 'create') {
    if (!rest[0]) { console.error('Fehlt: die AL-ID. Beispiel: create AL-PULA "…"'); code = 1; }
    else code = create(db, rest[0], rest.slice(1).join(' '));
  } else if (command === 'list') {
    code = list(db);
  } else if (command === 'remove') {
    if (!rest[0]) { console.error('Fehlt: die AL-ID.'); code = 1; }
    else code = remove(db, rest[0]);
  } else {
    usage();
    code = 1;
  }
} finally {
  db.close();
}
process.exit(code);
