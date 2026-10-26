/**
 * Eingehende Kontakt-Empfehlungen (Aufgabe 343b, „Teilen" — Weg A).
 *
 * Lebenszyklus: Ein eigener Kontakt (der Empfehlende X) tippt dir im Profil
 * eines seiner Kontakte (der Empfohlene A) „Teilen" → sendet dir A's
 * Kontaktkarte (Name, Kennung). Beim Empfänger erscheint sie in der Menschen-
 * Liste als chat-artiger Eintrag „Empfehlung" (sky-blaue Akzent-Linie + Pill —
 * bewusst anders als die violette „Kontakt-Anfrage", 4.28). Antippen öffnet
 * einen Dialog mit A's Karte und lässt den Empfänger entscheiden:
 *  - Anfragen  → startet selbst eine Kontakt-Anfrage an A (343a/4.28); niemand
 *                wird ohne eigene Zustimmung verbunden. Empfehlung wird entfernt.
 *  - Verwerfen → Empfehlung rein lokal verworfen.
 *
 * Bewusst getrennt von `contact-requests.ts`: eine Anfrage bedeutet „jemand von
 * außen will dich", eine Empfehlung „ein Kontakt von dir tippt dir jemanden".
 *
 * Auf gelockten Kind-Konten (4.9) werden Empfehlungen gar nicht erst
 * gespeichert — Kontakte gewinnt ein Kind ausschließlich über die Verwalter-
 * Freigabe.
 *
 * Rein lokal, pro Gerät — kein device-sync, kein P2P. `localStorage.clear()`
 * beim Konto-Zurücksetzen räumt den Key mit.
 *
 * 3882a: the store and its rules run in the core (card 4,
 * `core/src/cards/people/shares.rs`); this file is the adapter. The change
 * event stays here.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import { localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
const KEY = localKey("aregoland_contact_shares", {
  travels: "sender",
  how: "Eine Empfehlung stellt der Kontakt jedem meiner Geräte zu.",
});

export interface IncomingContactShare {
  /** Aregoland-ID der empfohlenen Person (A) — das Ziel einer späteren Anfrage. */
  recommendedDeviceId: string;
  /** Anzeigename der empfohlenen Person. */
  recommendedDisplayName: ShareableName;
  /** Aregoland-ID des Empfehlenden (X). */
  fromDeviceId: string;
  /** Anzeigename des Empfehlenden. */
  fromDisplayName: ShareableName;
  /** Empfangs-Zeitpunkt (Unix-ms). */
  receivedAt: number;
  /** 1377f: öffentlicher Identitäts-Schlüssel der empfohlenen Person, wie der
   *  Empfehlende ihn hat — beim Empfang gegen `recommendedDeviceId`
   *  nachgerechnet (selbst-zertifizierend). Ohne ihn kann eine Anfrage an die
   *  Person nicht versiegelt werden; ältere Empfehlungen haben ihn nicht. */
  recommendedPublicKeyJwk?: JsonWebKey;
  /** Public AL-ID of the recommended person as the recommender has it
   *  (sealed path only); older recommendations have none. Display only. */
  recommendedAlId?: string;
}

function emitChanged(): void {
  window.dispatchEvent(new CustomEvent("aregoland-contact-shares-changed"));
}

// Declared here for the door list (card 0.78); the core names the key itself.
void KEY;

export function loadContactShares(): IncomingContactShare[] {
  return JSON.parse(peopleAsk<string>("shares", { q: "list" })) as IncomingContactShare[];
}

export function getContactShare(recommendedDeviceId: string): IncomingContactShare | undefined {
  const t = peopleAsk<string | null>("shares", { q: "get", id: recommendedDeviceId });
  return t === null ? undefined : (JSON.parse(t) as IncomingContactShare);
}

/**
 * Speichert eine eingehende Empfehlung. Mehrfach-Empfehlungen für dieselbe
 * Person werden zusammengefasst (jüngste gewinnt) — kein Duplikat in der Liste.
 */
export function addContactShare(share: IncomingContactShare): void {
  peopleAct("shares", { op: "add", share: JSON.stringify(share) });
  emitChanged();
}

export function removeContactShare(recommendedDeviceId: string): void {
  if (peopleAct<boolean>("shares", { op: "remove", id: recommendedDeviceId })) emitChanged();
}
