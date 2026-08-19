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
  /**
   * EIN Fehler, achtundvierzig Zeilen: das Zeitraster der Tage-Ansicht.
   *
   * Jeder freie Halbstunden-Schlitz ist ein eigener Knopf und misst auf
   * 390 x 844 px 124 x 12 px statt 44 x 44 (R5). Es ist kein Versehen an einer
   * Klasse, sondern die Rechnung des Rasters: `pxPerMin = gridHeight / range`
   * presst das eingestellte Tages-Fenster in die vorhandene Hoehe — es rollt
   * nicht und hat keine Vergroesserung. Fuer 44 px je Schlitz duerfte das
   * Fenster hoechstens 6,5 Stunden umfassen; kein einstellbares Fenster kommt
   * dorthin. Was daraus wird (eine Flaeche statt achtundvierzig Knoepfe,
   * benannte WCAG-Ausnahme, oder rollen statt pressen), entscheidet Deckblatt
   * 1251 — hier wird nichts stillschweigend gerichtet.
   *
   * Je Zeile ein Schluessel, weil der Vergleich auf `Fall · Art · Beschriftung`
   * genau passen muss und die Beschriftung die Uhrzeit traegt. Sie gehoeren
   * allesamt raus, sobald 1251 entschieden ist — der Durchgang klagt das von
   * selbst ein („BEHOBEN: Zeile streichen").
   */
  'alltag/tage-ansicht · tap · frei 00:00': '1251',
  'alltag/tage-ansicht · tap · frei 00:30': '1251',
  'alltag/tage-ansicht · tap · frei 01:00': '1251',
  'alltag/tage-ansicht · tap · frei 01:30': '1251',
  'alltag/tage-ansicht · tap · frei 02:00': '1251',
  'alltag/tage-ansicht · tap · frei 02:30': '1251',
  'alltag/tage-ansicht · tap · frei 03:00': '1251',
  'alltag/tage-ansicht · tap · frei 03:30': '1251',
  'alltag/tage-ansicht · tap · frei 04:00': '1251',
  'alltag/tage-ansicht · tap · frei 04:30': '1251',
  'alltag/tage-ansicht · tap · frei 05:00': '1251',
  'alltag/tage-ansicht · tap · frei 05:30': '1251',
  'alltag/tage-ansicht · tap · frei 06:00': '1251',
  'alltag/tage-ansicht · tap · frei 06:30': '1251',
  'alltag/tage-ansicht · tap · frei 07:00': '1251',
  'alltag/tage-ansicht · tap · frei 07:30': '1251',
  'alltag/tage-ansicht · tap · frei 08:00': '1251',
  'alltag/tage-ansicht · tap · frei 08:30': '1251',
  'alltag/tage-ansicht · tap · frei 09:00': '1251',
  'alltag/tage-ansicht · tap · frei 09:30': '1251',
  'alltag/tage-ansicht · tap · frei 10:00': '1251',
  'alltag/tage-ansicht · tap · frei 10:30': '1251',
  'alltag/tage-ansicht · tap · frei 11:00': '1251',
  'alltag/tage-ansicht · tap · frei 11:30': '1251',
  'alltag/tage-ansicht · tap · frei 12:00': '1251',
  'alltag/tage-ansicht · tap · frei 12:30': '1251',
  'alltag/tage-ansicht · tap · frei 13:00': '1251',
  'alltag/tage-ansicht · tap · frei 13:30': '1251',
  'alltag/tage-ansicht · tap · frei 14:00': '1251',
  'alltag/tage-ansicht · tap · frei 14:30': '1251',
  'alltag/tage-ansicht · tap · frei 15:00': '1251',
  'alltag/tage-ansicht · tap · frei 15:30': '1251',
  'alltag/tage-ansicht · tap · frei 16:00': '1251',
  'alltag/tage-ansicht · tap · frei 16:30': '1251',
  'alltag/tage-ansicht · tap · frei 17:00': '1251',
  'alltag/tage-ansicht · tap · frei 17:30': '1251',
  'alltag/tage-ansicht · tap · frei 18:00': '1251',
  'alltag/tage-ansicht · tap · frei 18:30': '1251',
  'alltag/tage-ansicht · tap · frei 19:00': '1251',
  'alltag/tage-ansicht · tap · frei 19:30': '1251',
  'alltag/tage-ansicht · tap · frei 20:00': '1251',
  'alltag/tage-ansicht · tap · frei 20:30': '1251',
  'alltag/tage-ansicht · tap · frei 21:00': '1251',
  'alltag/tage-ansicht · tap · frei 21:30': '1251',
  'alltag/tage-ansicht · tap · frei 22:00': '1251',
  'alltag/tage-ansicht · tap · frei 22:30': '1251',
  'alltag/tage-ansicht · tap · frei 23:00': '1251',
  'alltag/tage-ansicht · tap · frei 23:30': '1251',
};

pruefeBereich({ bereich: 'alltag', bekannteBefunde: BEKANNTE_BEFUNDE });
