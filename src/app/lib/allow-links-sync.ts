/**
 * „Links erlauben"-Schalter — Schreib-/Geräteabgleich-Seite (Aufgabe 838).
 *
 * Getrennt von der schlanken Lese-Seite ({@link ./allow-links.ts}), weil hier die
 * P2P-Abgleich-Maschinerie (sync-engine → device-sync) hängt, die am Modul-Rand
 * `window` zieht — reine Anzeige-Flächen (FormattedText, Chat) sollen die NICHT
 * mitziehen. Nur der Selbst-Toggle (Konto → Sicherheit) und die Startkette (App.tsx)
 * berühren dieses Modul.
 *
 * Der Selbst-Wert wandert wie andere Konto-Einstellungen E2E zwischen den eigenen
 * verknüpften Geräten (registerSyncedValue, exakt wie cloud-access-sync) — rein
 * P2P, nie über den Server. Der Verwalter-Wert fürs Kind läuft NICHT hierüber,
 * sondern über den generischen guardian-settings-Kanal (kein Eintrag hier).
 */

import { registerSyncedValue, syncValueChanged, defineValuePot } from "@/app/lib/sync-engine";
import { isSelfLinksAllowed, applySelfAllowLinks, writeSelfLinks } from "@/app/lib/allow-links";
import { localKey } from "@/app/lib/local-store";

/** Topf-Name am gemeinsamen Daten-Verteiler (sync-engine.ts). */
const POT_ALLOW_LINKS = defineValuePot("allow_links");
/** LWW-Stempel (echter Änderungs-Zeitpunkt) — verwaltet die Engine über `atKey`. */
const SYNC_AT_KEY = localKey("aregoland_allow_links_at", {
  stays: "transport",
  why: "Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.",
});

/**
 * Selbst-Umschalten (Nutzer-Toggle in der Sicherheit-Seite): lokal speichern +
 * an die eigenen verknüpften Geräte verteilen (P2P E2E, kein Server). Nur für
 * Nicht-gesperrte Nutzer aufrufen — für ein FSK-0/6-Kind steuert der Verwalter.
 */
export function setSelfLinksAllowed(on: boolean): void {
  writeSelfLinks(on);
  syncValueChanged(POT_ALLOW_LINKS);
}

let allowLinksSyncWired = false;

/**
 * Meldet den Selbst-Wert am gemeinsamen Geräteabgleich an. Aufgerufen einmal in
 * der Startkette (App.tsx, vor initSyncEngine).
 */
export function initAllowLinksSync(): void {
  if (allowLinksSyncWired) return;
  allowLinksSyncWired = true;

  registerSyncedValue({
    pot: POT_ALLOW_LINKS,
    atKey: SYNC_AT_KEY,
    read: () => isSelfLinksAllowed(),
    apply: applySelfAllowLinks,
  });
}
