/**
 * Abtippbares Geheimnis — die gemeinsame SCHREIBWEISE für Werte, die ein Mensch
 * abschreibt und später wieder eintippt.
 *
 * Zwei Werte teilen sie sich heute, und sie sind bewusst VERSCHIEDEN:
 *  - der Nest-Nachweis (`eudi-recovery.ts`) — holt das ganze Konto auf ein neues
 *    Gerät zurück,
 *  - das Entsperr-Geheimnis (`unlock-secret.ts`) — macht auf diesem Gerät die
 *    Sperre auf.
 * Wer den einen kennt, hat damit NICHT den anderen. Hier steht nur die Form:
 * Alphabet, Länge, Gruppierung, Vereinheitlichung. Was ein Wert bedeutet und wo
 * er liegen darf, entscheidet allein das Modul, das ihn benutzt.
 */

/** Alphabet ohne 0/O/1/I — abschreiben und abtippen ohne Verwechslung. */
export const READABLE_SECRET_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** 24 Zeichen aus 32 Möglichkeiten = 120 Bit Zufall. */
export const READABLE_SECRET_LENGTH = 24;
/** Anzeige in Vierer-Gruppen: XXXX-XXXX-XXXX-XXXX-XXXX-XXXX. */
const READABLE_SECRET_GROUP = 4;

/**
 * Würfelt einen frischen Wert. Gleichverteilt über das Alphabet — kein
 * Modulo-Bias (der würde die ersten Zeichen bevorzugen).
 */
export function generateReadableSecret(): string {
  const max = 256 - (256 % READABLE_SECRET_ALPHABET.length);
  let out = "";
  while (out.length < READABLE_SECRET_LENGTH) {
    const buf = crypto.getRandomValues(new Uint8Array(READABLE_SECRET_LENGTH));
    for (let i = 0; i < buf.length && out.length < READABLE_SECRET_LENGTH; i++) {
      if (buf[i] >= max) continue; // Rest-Bereich verwerfen statt verzerren
      out += READABLE_SECRET_ALPHABET[buf[i] % READABLE_SECRET_ALPHABET.length];
    }
  }
  return out;
}

/** Vierer-Gruppen fürs Abschreiben (nur Anzeige, nie zum Vergleichen/Ableiten). */
export function formatReadableSecret(value: string): string {
  const clean = (value ?? "").replace(/[\s-]/g, "").toUpperCase();
  const groups: string[] = [];
  for (let i = 0; i < clean.length; i += READABLE_SECRET_GROUP) {
    groups.push(clean.slice(i, i + READABLE_SECRET_GROUP));
  }
  return groups.join("-");
}

/**
 * Vereinheitlicht den getippten Wert: Groß/klein, Leerzeichen und Bindestriche
 * sind egal. So passt „abcd efgh" auf „ABCD-EFGH".
 */
export function normalizeReadableSecret(value: string): string {
  return (value ?? "").trim().toUpperCase().replace(/[\s-]/g, "");
}

/** Sieht der getippte Wert nach einem solchen Geheimnis aus? (Form-Test, kein Beweis) */
export function isReadableSecret(raw: string): boolean {
  const norm = normalizeReadableSecret(raw);
  return norm.length === READABLE_SECRET_LENGTH
    && [...norm].every((c) => READABLE_SECRET_ALPHABET.includes(c));
}
