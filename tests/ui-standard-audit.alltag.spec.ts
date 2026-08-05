import { pruefeBereich } from './ui-standard-audit.suite';

/**
 * UI-Standard-Pruefer — Bereich ALLTAG. Faelle: `ui-standard-audit.alltag.mount.ts`.
 * Warum getrennt je Bereich und wie gemessen wird: `ui-standard-audit.suite.ts`.
 */

/**
 * Was in diesem Bereich herausfiel und noch nicht behoben ist.
 * Schluessel `Fall · Art · Beschriftung`, Wert die Aufgabe, die dafuer laeuft.
 */
const BEKANNTE_BEFUNDE: Record<string, string> = {
  // Die Zeitraum-Wahl der Kalender-Ausfuhr (`IcsExportModal.tsx`) ist ein 2x2-
  // Raster aus vier ROHEN Knoepfen (`px-3 py-2`) statt eines Bausteins: 166x32
  // px, noetig sind 44x44. Vorher unsichtbar, weil der Pruefer reine Text-
  // Knoepfe uebersprang (behoben in `ui-standard-audit.ts`, zwei getrennte
  // Merklisten). Die Hoehe ist nur die Haelfte der Sache — „eins aus einer
  // festen Menge" gehoert auf `ChoicePills` (0.1.15), so wie dieselbe Stelle in
  // Menschen schon aufgeloest wurde. Beides zusammen laeuft als Aufgabe.
  'alltag/kalender-ausfuhr · tap · Ganzes Jahr': '971b',
  'alltag/kalender-ausfuhr · tap · Letzte 12 Monate': '971b',
  'alltag/kalender-ausfuhr · tap · Nächste 12 Monate': '971b',
  'alltag/kalender-ausfuhr · tap · Freier Zeitraum': '971b',
};

pruefeBereich({ bereich: 'alltag', bekannteBefunde: BEKANNTE_BEFUNDE });
