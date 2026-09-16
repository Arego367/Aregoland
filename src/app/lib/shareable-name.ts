/**
 * Ein Name, der das Gerät verlassen darf (0.1.60 „Wie ein Mensch heißt").
 *
 * **Anlass.** Der Spitzname, den ich einem Kontakt gebe (`contact-notes.ts`),
 * ist rein lokal — er sagt, wie ICH jemanden nenne. Die Anzeige-Kaskade
 * (`resolveSenderDisplayName`, `resolveMemberName`, `resolvePeerLabel`) stellt
 * ihn an die erste Stelle, die Sende-Kaskade (`resolveShareableSenderName`,
 * `resolvePeerName`) lässt ihn weg. Beide liefern einen gewöhnlichen Text, und
 * eine Verwechslung sieht von außen niemand: gemessen standen vier Stellen im
 * Kreis und im Familien-Rückbau, an denen der Anzeige-Wert in eine gesendete
 * Struktur wanderte (1727i) — der Kontakt las, wie ich ihn bei mir nenne.
 *
 * **Darum ist ein gesendeter Name eine Marke, kein Text.** Jedes Namens-Feld
 * eines Datensatzes, der zu einem anderen Menschen reist, trägt diesen Typ. Aus
 * einem beliebigen Text wird keine Marke; sie entsteht nur an drei Stellen:
 *
 * * in der Sende-Kaskade (`app-helpers.ts`: `resolveShareableSenderName`,
 *   `resolvePeerName`, `ownKnownDisplayName`, `ownShareableName`),
 * * beim Einlesen eines empfangenen Datensatzes ({@link wireName}) — dort ist
 *   der Name der Schnappschuss des Absenders und nie meiner,
 * * im leeren Namen ({@link NO_NAME}).
 *
 * Wer einen Anzeige-Wert in ein solches Feld schreibt, übersetzt nicht (**S12**:
 * unmöglich gemacht, nicht verboten). Dass niemand die Marke von Hand
 * ausstellt, hält `tests/shareable-name.smoke.mjs` fest.
 *
 * Die Marke IST der Text — lesen, anzeigen und vergleichen geht unverändert.
 * Gesperrt ist nur die Richtung in ein gesendetes Feld.
 */
declare const shareableNameBrand: unique symbol;
export type ShareableName = string & { readonly [shareableNameBrand]: true };

/** Kein Name. Der Empfänger löst beim Rendern selbst auf (0.1.60). */
export const NO_NAME = "" as ShareableName;

/**
 * Ein Name, wie er in einem EMPFANGENEN Datensatz steht — der Schnappschuss des
 * Absenders. Nur beim Einlesen von der Leitung oder aus dem eigenen Speicher,
 * oder um einen schon markierten Namen zu bereinigen (`trim`); nie für einen
 * Wert, den ich selbst aufgelöst habe (dafür die Sende-Kaskade).
 * Kein Text wird zu `""`, genau wie die Einlese-Stellen es vorher taten.
 */
export function wireName(value: unknown): ShareableName {
  return (typeof value === "string" ? value : "") as ShareableName;
}
