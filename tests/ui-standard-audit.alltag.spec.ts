import { pruefeBereich } from './ui-standard-audit.suite';

/**
 * UI-Standard-Pruefer — Bereich ALLTAG. Faelle: `ui-standard-audit.alltag.mount.ts`.
 * Warum getrennt je Bereich und wie gemessen wird: `ui-standard-audit.suite.ts`.
 */

/**
 * Was in diesem Bereich herausfiel und noch nicht behoben ist.
 * Schluessel `Fall · Art · Beschriftung`, Wert die Aufgabe, die dafuer laeuft.
 *
 * Leer — und das soll so bleiben. Hier standen achtundvierzig Zeilen fuer EINEN
 * Fehler: jeder freie Halbstunden-Schlitz der Tage-Ansicht war ein eigener
 * Knopf und mass auf 390 x 844 px 124 x 12 px statt 44 x 44 (R5). Vergroessern
 * ging nicht — die Hoehe einer Zeile IST ihre halbe Stunde. Deckblatt 1251 hat
 * die Knoepfe darum durch EINE Tipp-Flaeche je Spalte ersetzt, die die Uhrzeit
 * aus der Zeiger-Lage rechnet; der gleichwertige Tastatur-Weg ist „Termine" im
 * Kopf-Menue → „Neuer Termin" mit tippbarem Uhrzeit-Feld.
 */
const BEKANNTE_BEFUNDE: Record<string, string> = {};

pruefeBereich({ bereich: 'alltag', bekannteBefunde: BEKANNTE_BEFUNDE });
