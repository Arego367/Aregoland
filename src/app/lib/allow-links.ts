/**
 * „Links erlauben"-Schalter — Lese-/Zustands-Seite (Aufgabe 838). Standard AUS.
 *
 * Bewusst OHNE Abhängigkeit auf die Geräteabgleich-Maschinerie (sync-engine): die
 * Anzeige-Flächen, die den Schalter abfragen (FormattedText, Chat, …), sollen nur
 * diese schlanke Lese-Seite ziehen und nicht die ganze P2P-Kette (die zieht am
 * Modul-Rand `window` und würde jeden Server-/Test-Render sprengen). Die Schreib-
 * und Verteil-Seite (Selbst-Umschalten an die eigenen Geräte, Registrierung am
 * Verteiler) lebt getrennt in {@link ./allow-links-sync.ts}.
 *
 * Ein Link (Chat, Tagebuch, Bedienung, …) wird nur klickbar dargestellt, wenn
 * {@link areLinksAllowed} true liefert. Sonst erscheint die Adresse als reiner Text.
 *
 * Zwei Wert-Quellen, ein effektiver Reader:
 * - **Selbst-Wert** (`aregoland_allow_links`): setzt der Nutzer selbst (Konto →
 *   Sicherheit). Wandert P2P zwischen den eigenen Geräten (siehe allow-links-sync).
 * - **Verwalter-Wert** (`CHILD_ALLOW_LINKS_KEY`, child-lock.ts): setzt der Verwalter
 *   für ein FSK-0/6-Kind, zugestellt über den generischen guardian-settings-Kanal.
 *
 * Beide Quellen Default AUS. EISERNE REGEL: rein lokal + P2P, nie über den Server.
 */

import { isChildLocked } from "@/app/lib/child-lock";
import { writeLocal, localKey } from "@/app/lib/local-store";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

// 4456b: which value counts (guardian's for a FSK 0/6 child, else the own),
// the raw reads and the hint are the core's (card 0, part `settings`,
// `core/src/cards/app/settings.rs`); whether the account is locked (web
// runtime) is handed in. Writing the own value and the event stay here.
interface LinksAnswer {
  allowed: boolean;
  self: boolean;
  lockedByGuardian: boolean;
  hint: "links.blockedGuardian" | "links.blockedSelf";
}
function links(): LinksAnswer {
  return queryCard<LinksAnswer>(CoreCard.App, { settings: { q: "links", locked: isChildLocked() } });
}

/** Selbst-Wert (der Nutzer schaltet selbst). "1" = an, fehlt = aus (Default). */
export const SELF_ALLOW_LINKS_KEY = localKey("aregoland_allow_links", { travels: "pot", pot: "allow_links" });

/**
 * Feuert bei JEDER Änderung des effektiven Zustands (Selbst-Umschalten,
 * eingehender Geräteabgleich ODER Verwalter-Zustellung). UI und Renderer hören
 * darauf (via useLinksAllowed) und lesen neu. Muss identisch zum Inline-Event im
 * 'allow_links'-Zweig von applyGuardianSetting (guardian-settings.ts) sein.
 */
export const ALLOW_LINKS_EVENT = "aregoland-allow-links-changed";

export function dispatchAllowLinksChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(ALLOW_LINKS_EVENT));
  }
}

/** Selbst-Wert lesen (Default AUS). */
export function isSelfLinksAllowed(): boolean {
  return links().self;
}

/**
 * Effektiver Schalter-Zustand: dürfen Links klickbar dargestellt werden?
 * FSK-0/6-Kind (mit Verwalter) → Verwalter-Wert; sonst → Selbst-Wert. Beide
 * Default AUS. DIE Stelle, die jede link-anzeigende Fläche fragt (838b, über den
 * Hook useLinksAllowed).
 */
export function areLinksAllowed(): boolean {
  return links().allowed;
}

/**
 * True, wenn der Verwalter den Schalter steuert (FSK-0/6-Kind) — das Kind kann ihn
 * dann nicht selbst umlegen (Schalter gesperrt + Hinweis). Ein Kind hat per
 * Definition einen Verwalter (identity.ts: is_child ⇔ guardians.length > 0), darum
 * genügt {@link isChildLocked}; ein separater Verwalter-Zähl-Check ist unnötig.
 */
export function isLinksLockedByGuardian(): boolean {
  return links().lockedByGuardian;
}

/** Selbst-Wert lokal schreiben + Event feuern (KEIN Geräteabgleich — den macht allow-links-sync). */
export function writeSelfLinks(on: boolean): void {
  try {
    if (on) writeLocal(SELF_ALLOW_LINKS_KEY, "1");
    else localStorage.removeItem(SELF_ALLOW_LINKS_KEY);
  } catch {
    return;
  }
  dispatchAllowLinksChanged();
}

/** Engine-Apply-Adapter (eingehender Geräteabgleich): schreibt lokal + Event, kein Re-Broadcast. */
export function applySelfAllowLinks(value: unknown): void {
  writeSelfLinks(value === true);
}

/**
 * i18n-Schlüssel des Hinweises beim Antippen eines ausgeschalteten Links (838d).
 * FSK-0/6-Kind → „Dein Verwalter kann das einschalten" (kein Weg zu einer
 * Einstellung, die es nicht umlegen darf); sonst → „…in Konto → Sicherheit".
 * Zur Tap-Zeit gelesen, damit ein FSK-Wechsel sofort greift.
 */
export function linkBlockedHintKey(): "links.blockedGuardian" | "links.blockedSelf" {
  return links().hint;
}
