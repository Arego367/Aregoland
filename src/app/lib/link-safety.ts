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

import { localKey } from "@/app/lib/local-store";
// 3642t (second part): the switch's rules and its stored value run in the core
// (card 7 part `links`, `core/src/cards/world/links.rs`, cards module).
import { actCard, queryCardOr, CoreCard } from "@/app/lib/core/app-core";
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

/**
 * Ist die Link-Prüfung angeschaltet? Default AUS. Gelesen, was der Speicher
 * wirklich hält ("1" = an). Solange das Karten-Modul lädt: aus — dann wird
 * nichts geprüft, wie vor dem Laden der Listen (use-link-safety liest neu,
 * sobald es steht).
 */
export function isLinkSafetyEnabled(): boolean {
  return queryCardOr<boolean, boolean>(CoreCard.World, { links: { q: "enabled" } }, false);
}

/** Feuert die Ereignisse, die der Kern nennt (nur dieses Moduls eigene). */
function fire(events: readonly string[]): void {
  for (const e of events) if (e === LINK_SAFETY_EVENT) dispatchLinkSafetyChanged();
}

/**
 * Lokal schreiben + Event feuern (KEIN Geräteabgleich — den macht
 * link-safety-sync). Ein vom Speicher abgelehntes Schreiben feuert trotzdem.
 */
export function writeSelfLinkSafety(on: boolean): void {
  fire(actCard<{ events: string[] }>(CoreCard.World, { links: { op: "setEnabled", on } }).events);
}

/**
 * Engine-Apply-Adapter (eingehender Geräteabgleich): schreibt lokal + Event,
 * kein Re-Broadcast. Nur genau `true` schaltet an (Regel im Kern).
 */
export function applySelfLinkSafety(value: unknown): void {
  fire(actCard<{ events: string[] }>(CoreCard.World, { links: { op: "apply", value } }).events);
}
