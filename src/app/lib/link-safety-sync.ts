/**
 * „Links auf Gefahren prüfen"-Schalter — Schreib-/Geräteabgleich-Seite (Aufgabe 866).
 *
 * Getrennt von der schlanken Lese-Seite ({@link ./link-safety.ts}), weil hier die
 * P2P-Abgleich-Maschinerie (sync-engine → device-sync) hängt, die am Modul-Rand
 * `window` zieht — reine Prüf-/Anzeige-Flächen sollen die NICHT mitziehen.
 * Baugleich zu {@link ./allow-links-sync.ts}.
 *
 * Es wandert NUR der Schalter (an/aus) zwischen den eigenen verknüpften Geräten,
 * E2E per P2P, nie über den Server. Die heruntergeladenen Listen wandern NICHT
 * mit: sie sind ein paar MB reiner Fremd-Daten, die jedes Gerät bei Bedarf selbst
 * direkt beim Anbieter lädt (link-safety-lists.ts). Ein Zweitgerät zeigt den
 * Schalter also an, lädt aber erst, wenn der Nutzer es dort anstößt.
 */

import { registerSyncedValue, syncValueChanged, defineValuePot } from "@/app/lib/sync-engine";
import { isLinkSafetyEnabled, applySelfLinkSafety, writeSelfLinkSafety } from "@/app/lib/link-safety";
import { localKey } from "@/app/lib/local-store";
import { whenCards } from "@/app/lib/core/app-core";

/** Topf-Name am gemeinsamen Daten-Verteiler (sync-engine.ts). */
const POT_LINK_SAFETY = defineValuePot("link_safety");
/** LWW-Stempel (echter Änderungs-Zeitpunkt) — verwaltet die Engine über `atKey`. */
const SYNC_AT_KEY = localKey("aregoland_link_safety_at", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/**
 * Selbst-Umschalten (Nutzer-Toggle in der Sicherheit-Seite): lokal speichern +
 * an die eigenen verknüpften Geräte verteilen (P2P E2E, kein Server).
 */
export function setLinkSafetyEnabled(on: boolean): void {
  writeSelfLinkSafety(on);
  syncValueChanged(POT_LINK_SAFETY);
}

let linkSafetySyncWired = false;

/**
 * Meldet den Schalter am gemeinsamen Geräteabgleich an. Aufgerufen einmal in der
 * Startkette (BackgroundPiece, vor initSyncEngine).
 *
 * 3642t: der Schalter liegt im Karten-Modul (Karte 7, Teil `links`). Angemeldet
 * wird erst, wenn es steht — vorher läse `read` „aus" und schickte das den
 * anderen Geräten. Was in der Zwischenzeit hereinkommt, kommt beim nächsten
 * Abgleich wieder (sync-engine 3630f).
 */
export function initLinkSafetySync(): void {
  if (linkSafetySyncWired) return;
  linkSafetySyncWired = true;

  void whenCards().then(() => {
    registerSyncedValue({
      pot: POT_LINK_SAFETY,
      atKey: SYNC_AT_KEY,
      read: () => isLinkSafetyEnabled(),
      apply: applySelfLinkSafety,
    });
  });
}
