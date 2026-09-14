/**
 * „Links auf Gefahren prüfen"-Schalter — Lese-/Zustands-Seite (Aufgabe 866).
 * Standard AUS.
 *
 * Gleicher Zuschnitt wie {@link ./allow-links.ts}: bewusst OHNE Abhängigkeit auf
 * die Geräteabgleich-Maschinerie (sync-engine). Die Flächen, die den Schalter
 * abfragen, sollen nur diese schlanke Lese-Seite ziehen; die Schreib-/Verteil-
 * Seite lebt getrennt in {@link ./link-safety-sync.ts}, der Listen-Bestand in
 * {@link ./link-safety-lists.ts}.
 *
 * Abgrenzung zu „Links erlauben" (allow-links.ts): der DORTIGE Schalter
 * entscheidet, ob eine Adresse überhaupt klickbar dargestellt wird. DIESER
 * Schalter entscheidet, ob eine klickbare Adresse zusätzlich gegen die lokal
 * geladenen Betrugs-/Schadseiten-Listen geprüft wird. Beide sind unabhängig
 * voneinander und beide Default AUS.
 *
 * Kein Verwalter-Wert (anders als bei allow-links): Prüfen ist eine Schutz-
 * Handlung, die niemandem etwas verbietet — ein Kind darf sie selbst anschalten.
 *
 * EISERNE REGEL: rein lokal + P2P, nie über den Server. Der Schalter wandert
 * zwischen den eigenen Geräten (link-safety-sync), die geladenen Listen NICHT —
 * die lädt jedes Gerät bei Bedarf selbst direkt beim Anbieter.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
/** Selbst-Wert. "1" = an, fehlt = aus (Default). */
export const SELF_LINK_SAFETY_KEY = localKey("aregoland_link_safety", { travels: "pot", pot: "link_safety" });

/**
 * Feuert bei JEDER Änderung des Schalters (Selbst-Umschalten ODER eingehender
 * Geräteabgleich). UI und Prüf-Stelle hören darauf und lesen neu.
 */
export const LINK_SAFETY_EVENT = "aregoland-link-safety-changed";

export function dispatchLinkSafetyChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(LINK_SAFETY_EVENT));
  }
}

/** Ist die Link-Prüfung angeschaltet? Default AUS. */
export function isLinkSafetyEnabled(): boolean {
  try {
    return localStorage.getItem(SELF_LINK_SAFETY_KEY) === "1";
  } catch {
    return false;
  }
}

/** Lokal schreiben + Event feuern (KEIN Geräteabgleich — den macht link-safety-sync). */
export function writeSelfLinkSafety(on: boolean): void {
  try {
    if (on) writeLocal(SELF_LINK_SAFETY_KEY, "1");
    else localStorage.removeItem(SELF_LINK_SAFETY_KEY);
  } catch {
    return;
  }
  dispatchLinkSafetyChanged();
}

/** Engine-Apply-Adapter (eingehender Geräteabgleich): schreibt lokal + Event, kein Re-Broadcast. */
export function applySelfLinkSafety(value: unknown): void {
  writeSelfLinkSafety(value === true);
}
