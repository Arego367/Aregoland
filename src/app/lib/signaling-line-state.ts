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

import { listenLatchFailure, listenLatchReasonKeys, type ListenLatchFailure } from "@/app/lib/listen-latch";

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

/**
 * Warum die gemeinsame Leitung in DIESEM Fenster nicht trägt — oder `null`
 * (1902r). Zwei Gründe, und sie haben dieselbe Gestalt: der Empfang ist beim
 * Start ausgefallen (`listen-latch.ts`, 1966z), oder ein anderes Fenster
 * desselben Geräts hält die Leitung. Wer über die Leitung etwas tut (Anruf,
 * Gruppen-Anruf, eigene Geräte fragen), fragt HIER, nicht nur nach dem ersten
 * Grund — sonst sagt das zurückgetretene Fenster „die Gegenseite ist nicht
 * erreichbar, versuch es gleich noch einmal", und kein zweiter Versuch hilft
 * (**P14**, **P16**). Die Texte sind die der beiden Hinweise (A22).
 *
 * `takeover`: der Weg hinaus ist „Hier verwenden" ({@link requestLineHere}).
 */
export function lineDownReasonKeys(
  failure: ListenLatchFailure | null = listenLatchFailure(),
): { title: string; desc: string; takeover: boolean } | null {
  const latch = listenLatchReasonKeys(failure);
  if (latch) return { ...latch, takeover: false };
  if (elsewhere) {
    return { title: "settings.lineElsewhereTitle", desc: "settings.lineElsewhereDesc", takeover: true };
  }
  return null;
}
