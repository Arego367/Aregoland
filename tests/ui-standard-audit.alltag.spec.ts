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
  // Das Halte-Menue der Aufgaben-Zeile faellt links aus dem Fenster: die Flaeche
  // liegt bei x=-15, die drei Eintraege ragen 6 px hinaus. Nicht die Tages-
  // Ansicht, sondern der Menue-Baustein (`AppContextMenu`, 0.1.33) — er haengt
  // sich an den Druckpunkt (Anker ohne Groesse) und Radix schaltet fuer eine
  // seitliche Kante ausgerechnet das waagerechte Zurueckschieben ab. Trifft
  // jeden Druck zwischen etwa x=169 und x=221.
  'alltag/aufgabe-halte-menue · overflow · Auf morgen': '973b',
  'alltag/aufgabe-halte-menue · overflow · Aufs Wochenende': '973b',
  'alltag/aufgabe-halte-menue · overflow · Nächste Woche': '973b',
};

pruefeBereich({ bereich: 'alltag', bekannteBefunde: BEKANNTE_BEFUNDE });
