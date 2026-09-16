/**
 * Typen fuer `al-id-regeln-seite.mjs` (Deckblatt 1342fb).
 *
 * Das Modul ist bewusst `.mjs` und nicht `.ts`: Es wird von DREI Seiten
 * geladen, die nichts gemeinsam haben — `vite.config.ts` (TypeScript),
 * dem Pruef-Lauf (nacktes node) und moeglichen Skripten. Als `.ts` brauchte
 * jeder dieser Wege einen Uebersetzer davor.
 */
export const QUELL_DATEI: string
export const QUELL_ABSCHNITT: string
export const SEITEN_PFAD: string
export const STIL: string
export function abschnittHolen(markdown: string, ueberschrift?: string): string
export function markdownZuHtml(markdown: string): string
export function seiteBauen(markdown: string): string
export function seiteAusDatei(dateiPfad: string): string
