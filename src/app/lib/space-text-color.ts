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

import { houseAsk, houseText, houseValue } from "@/app/lib/core/house-core";
import { inkFor, isFreeColor, toEventColor } from "@/app/lib/event-colors";
import { PALETTE_SOLID_CLASS, toPaletteTone } from "@/app/lib/palette-color";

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
  // 3901b: in the core (`core/src/cards/house/look.rs`).
  return houseValue(houseAsk("look", { q: "toTextColor", raw: houseText(raw) }));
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

/**
 * Wie `spaceTextClass`, nur für die zweite Zeile (Beschreibung, Nebentext).
 *
 * **Sie ist bewusst NICHT gedämpft — auf dieser Fläche geht das nicht.** Der
 * Solid-Ton ist ein fester Mittelton (L 0.53), und weiß hält darauf 4,62 : 1
 * bis 5,71 : 1 (0.1.2). Im engsten Fall sind das **0,12 über der Grenze** —
 * jede Deckkraft unter 100 % reißt WCAG-AA. Gemessen: `text-white/80` ergab auf
 * blau 4,02 : 1 (1172h). Bei schwarz ist es noch enger: das hält schon voll nur
 * 3,68 : 1 bis 4,24 : 1, ein `/70` machte eine bewusste Nutzer-Wahl noch
 * schlechter, als sie ohnehin ist.
 *
 * Die zweite Zeile hebt sich darum über **Schriftgrad** ab (12 px gegen
 * 16 px fett), nicht über Deckkraft. Das ist ohnehin die verlässlichere
 * Unterscheidung — Farbe allein trägt nie die Bedeutung (0.3).
 *
 * Die Funktion bleibt trotzdem stehen, obwohl sie heute dasselbe liefert wie
 * `spaceTextClass`: die Aufruf-Stellen sagen so weiter, was sie meinen, und
 * eine Fläche mit echtem Spielraum könnte hier wieder dämpfen.
 */
export function spaceTextMutedClass(raw: unknown): string | undefined {
  return spaceTextClass(raw);
}

/**
 * The House surface itself (4319): its colour and its lettering in one paint.
 * A tone draws by its class with white lettering unless the House chose one
 * (as before); a free colour draws by `style`, and „Standard“ there is black
 * or white by contrast (`inkFor`) — on a free colour white is no longer the
 * safe default (a light yellow). A chosen „Hell“/„Dunkel“ stays the House's
 * choice. `className` carries surface and lettering, `inkClass` the lettering
 * alone (for an icon or a header title that sets its own colour);
 * `fallbackInk` is what a place carries without a choice on a tone.
 */
export function spaceSurfacePaint(
  color: string | null | undefined,
  textColor: unknown,
  fallbackInk = "text-white",
): { className: string; inkClass: string; style?: { backgroundColor: string } } {
  const chosen = spaceTextClass(textColor);
  if (isFreeColor(color)) {
    const hex = toEventColor(color);
    const ink = chosen ?? (inkFor(hex) === "#FFFFFF" ? "text-white" : "text-black");
    return { className: ink, inkClass: ink, style: { backgroundColor: hex } };
  }
  const ink = chosen ?? fallbackInk;
  return { className: `${PALETTE_SOLID_CLASS[toPaletteTone(color)]} ${ink}`, inkClass: ink };
}
