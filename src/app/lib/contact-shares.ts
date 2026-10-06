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
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import { writeLocal, localKey } from "@/app/lib/local-store";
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

export function loadContactShares(): IncomingContactShare[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getContactShare(recommendedDeviceId: string): IncomingContactShare | undefined {
  return loadContactShares().find((s) => s.recommendedDeviceId === recommendedDeviceId);
}

/**
 * Speichert eine eingehende Empfehlung. Mehrfach-Empfehlungen für dieselbe
 * Person werden zusammengefasst (jüngste gewinnt) — kein Duplikat in der Liste.
 */
export function addContactShare(share: IncomingContactShare): void {
  const filtered = loadContactShares().filter(
    (s) => s.recommendedDeviceId !== share.recommendedDeviceId,
  );
  filtered.push(share);
  writeLocal(KEY, JSON.stringify(filtered));
  emitChanged();
}

export function removeContactShare(recommendedDeviceId: string): void {
  const before = loadContactShares();
  const after = before.filter((s) => s.recommendedDeviceId !== recommendedDeviceId);
  if (after.length === before.length) return;
  writeLocal(KEY, JSON.stringify(after));
  emitChanged();
}
