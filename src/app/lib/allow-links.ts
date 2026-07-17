/**
 * „Links erlauben"-Schalter (Aufgabe 838). Standard AUS für ALLE.
 *
 * Ein Link (im Chat, im Tagebuch, in der Bedienung, …) wird nur dann klickbar
 * dargestellt, wenn dieser Schalter AN ist. Ist er AUS (Default), erscheint die
 * Adresse als reiner Text — nicht klickbar, nicht link-formatiert. Der EINE
 * effektive Reader dafür ist {@link areLinksAllowed}; die Anzeige-Stellen fragen
 * ausschließlich ihn (nicht die localStorage-Schlüssel direkt).
 *
 * Zwei Wert-Quellen, ein effektiver Reader:
 * - **Selbst-Wert** (`aregoland_allow_links`): setzt der Nutzer selbst in
 *   Einstellungen → Konto → Sicherheit. Wandert P2P zwischen den eigenen Geräten
 *   desselben Nutzers (registerSyncedValue am gemeinsamen Verteiler, exakt wie
 *   {@link ./cloud-access-sync.ts}) — rein lokal + E2E, NIE über den Server.
 * - **Verwalter-Wert** ({@link CHILD_ALLOW_LINKS_KEY}): setzt der Verwalter für ein
 *   FSK-0/6-Kind. Kommt über den generischen Verwalter-Zustellweg
 *   (guardian-settings 'allow_links' → applyGuardianSetting) auf JEDES Kind-Gerät.
 *   Das Kind kann ihn nicht selbst ändern (Schalter gesperrt).
 *
 * Effektiv (siehe {@link areLinksAllowed}): ein FSK-0/6-Kind (das per Definition
 * einen Verwalter hat, siehe identity.ts) folgt dem Verwalter-Wert; alle anderen
 * (Erwachsene, FSK 12+, Kind ohne Verwalter) folgen ihrem Selbst-Wert. Beide
 * Quellen Default AUS.
 *
 * EISERNE REGEL: rein lokal + P2P. Der Server erfährt den Schalter nie — er ist
 * eine reine Anzeige-Entscheidung auf dem Gerät.
 */

import { registerSyncedValue, syncValueChanged } from "@/app/lib/sync-engine";
import { isChildLocked, CHILD_ALLOW_LINKS_KEY } from "@/app/lib/child-lock";

export { CHILD_ALLOW_LINKS_KEY };

/** Selbst-Wert (der Nutzer schaltet selbst). "1" = an, fehlt = aus (Default). */
const SELF_KEY = "aregoland_allow_links";
/** LWW-Stempel (echter Änderungs-Zeitpunkt) — verwaltet die Engine über `atKey`. */
const SYNC_AT_KEY = "aregoland_allow_links_at";
/** Topf-Name am gemeinsamen Daten-Verteiler (sync-engine.ts). */
const POT_ALLOW_LINKS = "allow_links";

/**
 * Feuert bei JEDER Änderung des effektiven Zustands (Selbst-Umschalten,
 * eingehender Geräteabgleich ODER Verwalter-Zustellung). UI und Renderer hören
 * darauf und lesen {@link areLinksAllowed} neu. Muss identisch zum Inline-Event
 * im 'allow_links'-Zweig von applyGuardianSetting (guardian-settings.ts) sein.
 */
export const ALLOW_LINKS_EVENT = "aregoland-allow-links-changed";

function dispatchAllowLinksChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(ALLOW_LINKS_EVENT));
  }
}

/** Selbst-Wert lesen (Default AUS). */
export function isSelfLinksAllowed(): boolean {
  try {
    return localStorage.getItem(SELF_KEY) === "1";
  } catch {
    return false;
  }
}

/** Roher Verwalter-Wert fürs Kind (Default AUS, bis der Verwalter freigibt). */
function isGuardianLinksAllowed(): boolean {
  try {
    return localStorage.getItem(CHILD_ALLOW_LINKS_KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * Effektiver Schalter-Zustand: dürfen Links klickbar dargestellt werden?
 * FSK-0/6-Kind (mit Verwalter) → Verwalter-Wert; sonst → Selbst-Wert. Beide
 * Default AUS. DIE Stelle, die jede link-anzeigende Fläche fragt (838b).
 */
export function areLinksAllowed(): boolean {
  return isChildLocked() ? isGuardianLinksAllowed() : isSelfLinksAllowed();
}

/**
 * True, wenn der Verwalter den Schalter steuert (FSK-0/6-Kind) — das Kind kann
 * ihn dann nicht selbst umlegen (Schalter gesperrt + Hinweis). Ein Kind hat per
 * Definition einen Verwalter (identity.ts: is_child ⇔ guardians.length > 0), darum
 * genügt {@link isChildLocked}; ein separater Verwalter-Zähl-Check ist unnötig.
 */
export function isLinksLockedByGuardian(): boolean {
  return isChildLocked();
}

/** Empfangenen Selbst-Wert lokal übernehmen (LWW entscheidet die Engine). Kein Re-Broadcast. */
function applySelfAllowLinks(value: unknown): void {
  try {
    if (value === true) localStorage.setItem(SELF_KEY, "1");
    else localStorage.removeItem(SELF_KEY);
  } catch {
    return;
  }
  dispatchAllowLinksChanged();
}

/**
 * Selbst-Umschalten (Nutzer-Toggle in der Sicherheit-Seite): lokal speichern +
 * an die eigenen verknüpften Geräte verteilen (P2P E2E, kein Server). Nur für
 * Nicht-gesperrte Nutzer aufrufen — für ein FSK-0/6-Kind steuert der Verwalter.
 */
export function setSelfLinksAllowed(on: boolean): void {
  try {
    if (on) localStorage.setItem(SELF_KEY, "1");
    else localStorage.removeItem(SELF_KEY);
  } catch {
    return;
  }
  dispatchAllowLinksChanged();
  syncValueChanged(POT_ALLOW_LINKS);
}

// ── Registrierung am Verteiler ────────────────────────────────────────────────

let allowLinksSyncWired = false;

/**
 * Meldet den Selbst-Wert am gemeinsamen Geräteabgleich an. Aufgerufen einmal in
 * der Startkette (App.tsx, vor initSyncEngine). Die Verwalter-Wert-Zustellung
 * läuft getrennt über den generischen guardian-settings-Kanal (kein Eintrag hier).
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
