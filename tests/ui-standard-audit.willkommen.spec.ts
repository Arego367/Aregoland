import { pruefeBereich } from './ui-standard-audit.suite';

/**
 * UI-Standard-Pruefer — Bereich WILLKOMMEN. Faelle: `ui-standard-audit.willkommen.mount.ts`.
 * Warum getrennt je Bereich und wie gemessen wird: `ui-standard-audit.suite.ts`.
 */

/**
 * Was in diesem Bereich herausfiel und noch nicht behoben ist.
 * Schluessel `Fall · Art · Beschriftung`, Wert die Aufgabe, die dafuer laeuft.
 */
const BEKANNTE_BEFUNDE: Record<string, string> = {
  // Zurzeit leer — jeder bisher gefundene Befund ist behoben. Ein neuer faerbt
  // den Pruefer ab hier sofort rot; eine Zeile kommt nur dazu, wenn dafuer eine
  // Aufgabe laeuft.
};

pruefeBereich({ bereich: 'willkommen', bekannteBefunde: BEKANNTE_BEFUNDE });
