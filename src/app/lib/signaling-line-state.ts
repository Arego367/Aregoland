/**
 * „Aregoland ist in einem anderen Fenster offen" (Aufgabe 1902, P14/P16).
 *
 * Ein Paar-Raum hat einen Platz je Gerät. Zwei Fenster (Tabs) desselben
 * Browser-Profils sind dasselbe Gerät — hielten beide ihre Leitung, nähme die
 * zweite der Gegenseite den Platz weg, oder sie verdrängten einander. Darum
 * hält nur EIN Fenster die gemeinsame Signaling-Leitung (`signaling-mux.ts`,
 * über die Web Locks API des Browsers); die übrigen treten zurück.
 *
 * Ein zurückgetretenes Fenster kann über den Paar-Raum weder senden noch
 * empfangen. Still darf das nicht passieren: dieses Modul hält den Zustand,
 * und die App zeigt ihn stehend an (`LineElsewhereBanner`), mit dem einen Weg
 * zurück — „Hier verwenden".
 *
 * Ein eigenes, kleines Modul statt eines Imports des Mux: der Hinweis steht in
 * der Schale vor dem ersten Bild, der Mux nicht (dasselbe Muster wie
 * `identity-proof-state.ts`).
 *
 * **Nur im Arbeitsspeicher.** Der Zustand gehört zu diesem Fenster und endet
 * mit ihm.
 */

/** Feuert, wenn dieses Fenster die Leitung bekommt oder abgibt. */
export const SIGNALING_LINE_EVENT = "aregoland-signaling-line-changed";

/** Bitte, die Leitung in DIESES Fenster zu holen — vom Knopf im Hinweis, vom Mux gehört. */
export const SIGNALING_LINE_TAKEOVER_EVENT = "aregoland-signaling-line-takeover";

let elsewhere = false;

/** Vom Mux: hält gerade ein anderes Fenster die Leitung? */
export function noteLineElsewhere(next: boolean): void {
  if (next === elsewhere) return;
  elsewhere = next;
  try { window.dispatchEvent(new Event(SIGNALING_LINE_EVENT)); } catch { /* SSR/Tests */ }
}

/** Hält ein anderes Fenster desselben Geräts die Leitung — kommt hier also nichts an? */
export function isLineElsewhere(): boolean {
  return elsewhere;
}

/** Die Leitung in dieses Fenster holen (Knopf im Hinweis). */
export function requestLineHere(): void {
  try { window.dispatchEvent(new Event(SIGNALING_LINE_TAKEOVER_EVENT)); } catch { /* SSR/Tests */ }
}
