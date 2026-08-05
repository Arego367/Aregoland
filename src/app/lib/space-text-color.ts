/**
 * Schriftfarbe eines Hauses auf seiner eigenen Farb-Fläche (0.1.42).
 *
 * Warum es das gibt: Eine voll-deckende Fläche, deren Farbe **wir** setzen
 * (Icon-Kachel, Farb-Fleck), trägt weiße Aufschrift — fertig, gemessen, 0.1.2.
 * Die Haus-Farbe wählt aber der **Nutzer**, und dann gehört die Aufschrift-Farbe
 * mit zur Wahl: wir bessern nicht nach, kein aufgezwungener Kontrast, keine
 * automatische Tönung. Werkzeuge geben, der Nutzer entscheidet.
 *
 * **Keine zweite Runde durch die acht Palette-Töne.** Alle acht liegen auf
 * derselben Helligkeit (`--icon-solid-l`, L 0.53); ein Ton auf einem Ton ergibt
 * rund 1 : 1 — man läse gar nichts. Die Wahl ist darum hell oder dunkel.
 *
 * **Feste Werte, keine Theme-Rolle.** `text-white`/`text-black` kippen bewusst
 * NICHT mit Hell/Dunkel, weil der Grund darunter auch nicht kippt (der
 * Solid-Ton ist ein fester Mittelton). Eine Rolle wie `text-fg` verspricht
 * Mitwandern — genau das ist hier falsch und war die Ursache dafür, dass der
 * Haus-Titel im Hell-Theme fast schwarz auf sattem Blau stand.
 *
 * Zur Einordnung, gerechnet über alle acht Solid-Töne: weiß hält 4,62 : 1 bis
 * 5,71 : 1, schwarz 3,68 : 1 bis 4,24 : 1. Weiß ist auf jedem einzelnen Ton
 * besser — die dunkle Aufschrift ist ein Werkzeug für den Nutzer, keine
 * Verbesserung, die wir empfehlen.
 */

export type SpaceTextColor = "light" | "dark";

/**
 * Gespeicherten/eingehenden Wert auf die Wahl abbilden. `undefined` heißt
 * „nichts gewählt" — dann bleibt jede Stelle bei dem, was sie ohnehin trägt.
 *
 * Bewusst zwei ausgeschriebene Vergleiche statt einer Tabelle: eine
 * Positiv-Liste, die mit `TABELLE[wert]` nachschlägt, liefert bei
 * `"__proto__"`/`"constructor"` ein Objekt bzw. eine Funktion zurück, und weder
 * `??` noch `||` fangen das ab. Der Wert kommt aus dem Haus-Sync, also von
 * jedem Mitglied — hier darf nichts durchrutschen.
 */
export function toSpaceTextColor(raw: unknown): SpaceTextColor | undefined {
  if (raw === "light") return "light";
  if (raw === "dark") return "dark";
  return undefined;
}

/**
 * Aufschrift-Klasse für die neutralen Texte auf der Haus-Fläche — Titel,
 * bedeutungsfreie Symbole. `undefined` bei „nichts gewählt": der Aufrufer
 * behält dann seine eigene Klasse (`ink ?? "text-white"`).
 *
 * NICHT für Gefahr/Warnung: die tragen ihre Bedeutung in der Farbe und bleiben
 * unangetastet (0.1.2).
 */
export function spaceTextClass(raw: unknown): string | undefined {
  const value = toSpaceTextColor(raw);
  if (!value) return undefined;
  return value === "light" ? "text-white" : "text-black";
}

/** Wie `spaceTextClass`, nur für die zweite Zeile (Beschreibung, Nebentext). */
export function spaceTextMutedClass(raw: unknown): string | undefined {
  const value = toSpaceTextColor(raw);
  if (!value) return undefined;
  return value === "light" ? "text-white/80" : "text-black/70";
}
