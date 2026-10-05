/**
 * Aregoland Signaling — „schon vergeben?" für die Vergabe VON HAND (1431g)
 *
 * Was wir von Hand vergeben — ein fester Gutschein (`al-id-voucher.mjs`), eine
 * Haus-Kennung (`space-al-id.mjs`) —, wird EXAKT gegen den Bestand gehalten,
 * nicht gefaltet. Aras (1431k): „wenn einer will 0 oder o haben, ist uns egal …
 * diese Hinderung passt nur vielleicht bei Generierung automatisch." Existiert
 * `AL-1`, darf `AL-I` von Hand trotzdem vergeben werden.
 *
 * Nicht sperren, aber ZEIGEN: was gefaltet mit der gewünschten Kennung
 * zusammenfällt (`AL-I0000` neben dem vergebenen `AL-10000`), bekommt der
 * Mensch zu sehen, der vergibt — und er entscheidet. Ohne den Hinweis träfe er
 * die Entscheidung blind.
 *
 * Dieselben drei Verzeichnisse wie `isAlIdTaken` im Server: die Geräte- und
 * Haus-Zeilen, der Konto-Anker und ein noch nicht eingelöster Gutschein (der ist
 * versprochen, der Zettel liegt schon bei jemandem). Eine Datei für beide
 * Skripte, damit die Frage nicht zweimal getippt wird und auseinanderläuft.
 */
import { canonAlId, alIdCanonSql } from './al-id-policy.js';

const VERZEICHNISSE = [
  ['al_id_registry', ''],
  ['al_id_account_anchor', ''],
  ['al_id_vouchers', ' AND redeemed_at IS NULL'],
];

/**
 * Eine Tabelle, die es (noch) nicht gibt, ist keine Belegung. 2912ab: NUR das —
 * jeder andere Fehler (die Datenbank ist gesperrt, weil der Server gerade
 * schreibt) geht laut hinaus. Als „nicht vergeben" geschluckt, vergäbe das
 * Skript eine Nummer, die jemand trägt.
 */
function onlyMissingTable(err) {
  if (/no such table/i.test(String(err?.message ?? err))) return;
  throw err;
}

/**
 * Hat genau diese Schreibweise schon jemand? Der Aufrufer fragt ein zweites
 * Mal INNERHALB seiner `BEGIN IMMEDIATE`-Transaktion, direkt vor dem Schreiben
 * (2912ab) — dazwischen kann der laufende Server dieselbe Nummer vergeben.
 */
export function heldExactly(db, alId) {
  for (const [table, extra] of VERZEICHNISSE) {
    try {
      const rows = db.exec(`SELECT 1 FROM ${table} WHERE al_id = ?${extra} LIMIT 1`, [String(alId)]);
      if (rows.length && rows[0].values.length) return true;
    } catch (err) {
      onlyMissingTable(err);
    }
  }
  return false;
}

/**
 * Was steht gefaltet gleich, aber anders geschrieben schon da? Die Kennungen,
 * sortiert und ohne Doppelte — leer, wenn nichts.
 */
export function foldNeighbours(db, alId) {
  const gefunden = new Set();
  for (const [table, extra] of VERZEICHNISSE) {
    try {
      const rows = db.exec(
        `SELECT DISTINCT al_id FROM ${table}
          WHERE ${alIdCanonSql('al_id')} = ? AND al_id <> ?${extra}`,
        [canonAlId(alId), String(alId)]);
      for (const [v] of rows.length ? rows[0].values : []) if (v) gefunden.add(String(v));
    } catch (err) {
      onlyMissingTable(err);
    }
  }
  return [...gefunden].sort();
}

/** Der Satz dazu, für beide Skripte gleich. */
export function foldNeighboursNotice(alId, nachbarn, flag) {
  return `Achtung: ${alId} sieht gefaltet genauso aus wie ${nachbarn.join(', ')} (O wie 0, I/L wie 1, Groß/klein).
Vergeben ist diese Schreibweise nicht — von Hand darf sie trotzdem vergeben werden.
Wer sie liest, kann die beiden verwechseln. Soll sie trotzdem vergeben werden,
denselben Aufruf mit ${flag} am Ende wiederholen.`;
}
