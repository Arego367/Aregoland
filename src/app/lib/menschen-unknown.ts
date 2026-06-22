/** Privacy-Setting für eingehende Pakete von Unbekannten (Aufgabe 1146b).
 *
 * Vorgänger war das Anfragen-System (`menschen-requests.ts`, Strikt/Locker).
 * Neu: zwei Werte — `block` verwirft eingehende Pakete von Sendern ausserhalb
 * von `aregoland_contacts` im P2P-Receiver clientseitig sofort; `allow` lässt
 * sie durch und die Sender erscheinen mit „Unbekannt"-Markierung in der
 * Menschen-Liste. Default ist `allow` (offene Kommunikations-Vision).
 *
 * Auf Kind-Konten greift der 4.9-Hardlock — Setting wird nicht angezeigt und
 * spielt keine Rolle, weil Anfragen via Verwalter-Inbox laufen.
 */

import { loadContacts, isBlocked } from "@/app/auth/contacts";
import { savePersistedChat, loadPersistedChats } from "@/app/lib/chats";
import { isChildAccount } from "@/app/lib/child-lock";
import { findContactByDevice } from "@/app/lib/contact-device-rosters";
import { loadFsk } from "@/app/auth/fsk";

const UNKNOWN_POLICY_KEY = "aregoland_unknown_policy";
const MIGRATION_MARKER_KEY = "aregoland_unknown_policy_migrated_v1";
const LEGACY_REQUEST_MODE_KEY = "aregoland_request_mode";
const LEGACY_PENDING_REQUESTS_KEY = "aregoland_pending_requests";

export type UnknownPolicy = "block" | "allow";

export function loadUnknownPolicy(): UnknownPolicy {
  try {
    const v = localStorage.getItem(UNKNOWN_POLICY_KEY);
    return v === "block" ? "block" : "allow";
  } catch {
    return "allow";
  }
}

export function setUnknownPolicy(p: UnknownPolicy): void {
  localStorage.setItem(UNKNOWN_POLICY_KEY, p);
  try { window.dispatchEvent(new Event("aregoland-unknown-policy-changed")); } catch { /* SSR */ }
}

/** Sender ist „unbekannt", wenn er weder ein direkter Kontakt ist NOCH ein
 *  weiteres Gerät eines bekannten Kontakts (Multi-Device Phase 2: dessen geteilte
 *  Geräte-Liste, {@link contact-device-rosters}). Letzteres löst Aras' Symptom
 *  „sende von Windows, keiner sieht es": die Windows-Geräte-ID steht nicht direkt in
 *  den Kontakten, aber im geteilten Roster des bekannten Kontakts (= seinem Handy),
 *  darf also nicht als Unbekannter verworfen werden. */
export function isUnknownSender(deviceId: string): boolean {
  if (!deviceId) return true;
  if (loadContacts().some((c) => c.deviceId === deviceId)) return false;
  return findContactByDevice(deviceId) === null;
}

/** True wenn ein eingehendes Paket des Senders verworfen werden soll
 *  (Policy `block` und Sender ausserhalb der Kontakte). Wird im P2P-Receiver
 *  und im Inbox-WS-Handler vor jeder Paket-Verarbeitung gecheckt. */
export function shouldDropFromUnknown(deviceId: string): boolean {
  if (loadUnknownPolicy() !== "block") return false;
  return isUnknownSender(deviceId);
}

/**
 * 454ar: Einheitliches Empfänger-Gate — „bekannter, erlaubter Kontakt? ja/nein".
 * Bei nein wird das eingehende Ereignis (Anruf-Signal; perspektivisch jedes
 * Empfänger-Gate) sofort verworfen, genau wie der Unbekannte-Filter eingehende
 * Nachrichten verwirft. Damit greift ein Kontakt-Entzug/-Block SOFORT auf der
 * Empfänger-Seite, ohne zweites paralleles System.
 * - Blockierte: immer weg.
 * - Kind-Konto FSK 0/6: NUR aktuell gespeicherte (= vom Verwalter freigegebene)
 *   Kontakte dürfen durch. „Kenne ich dich? Nein → kommt nicht durch" (Aras 550a).
 *   Der Verwalter steuert die Kontaktliste; wer nicht drin steht, klingelt nicht.
 *   Kein Anruf-Erlaubnis-Schein mehr — die Kontaktliste IST das Gate.
 * - Kind-Konto ab FSK 12: das Kind entscheidet selbst (Aras 550a) — ein Unbekannter
 *   darf klingeln, das Kind nimmt an oder lehnt ab, genau wie ein Erwachsener.
 * - Erwachsene: wie der bestehende Unbekannte-Filter (Setting `block` → Unbekannte weg).
 */
export function shouldDropIncomingFrom(deviceId: string): boolean {
  if (!deviceId) return true;
  if (isBlocked(deviceId)) return true;
  // 550a: Bis FSK 6 ist die Verwalter-Kontaktliste das harte Gate; ab FSK 12
  // entscheidet das Kind selbst (wie Erwachsene über den Unbekannte-Filter).
  if (isChildAccount() && (loadFsk()?.level ?? 0) < 12) return isUnknownSender(deviceId);
  return shouldDropFromUnknown(deviceId);
}

/** Einmalige Migration der Alt-Anfragen-Welt (1021m → 1146b):
 *   - `aregoland_request_mode` (strict/locker) → wird gelöscht. Beide alten
 *     Werte mappen defensiv auf den neuen Default `allow`, damit niemand mit
 *     Strikt-Modus durch das Update plötzlich blockiert wird.
 *   - `aregoland_pending_requests` (gesammelte Anfragen-Einträge) → werden in
 *     normale PersistedChats umgewandelt. Sie erscheinen damit in der
 *     Menschen-Liste, dank fehlender Kontakt-Beziehung automatisch mit der
 *     „Unbekannt"-Markierung. Anschliessend wird der Alt-Key entfernt. */
export function migratePendingRequestsOnce(): void {
  try {
    if (localStorage.getItem(MIGRATION_MARKER_KEY)) return;

    let migratedCount = 0;
    try {
      const raw = localStorage.getItem(LEGACY_PENDING_REQUESTS_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          const existingIds = new Set(loadPersistedChats().map((c) => c.id));
          for (const req of arr) {
            if (!req?.id || existingIds.has(req.id)) continue;
            const ts: number = typeof req.timestamp === "number" ? req.timestamp : Date.now();
            savePersistedChat({
              id: req.id,
              name: typeof req.name === "string" && req.name ? req.name : req.id,
              avatarUrl: typeof req.avatar === "string" ? req.avatar : "",
              isGroup: false,
              lastMessage: typeof req.preview === "string" ? req.preview : "",
              time: new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
              sortKey: ts,
              unreadCount: req.kind === "message" ? 1 : 0,
              roomId: "",
            });
            existingIds.add(req.id);
            migratedCount++;
          }
        }
      }
    } catch { /* einzelne Migrationen sind best effort */ }

    localStorage.removeItem(LEGACY_PENDING_REQUESTS_KEY);
    localStorage.removeItem(LEGACY_REQUEST_MODE_KEY);
    localStorage.setItem(MIGRATION_MARKER_KEY, new Date().toISOString());

    if (migratedCount > 0) {
      try {
        console.log(`[unknown-policy-Migration v1] ${migratedCount} Anfragen → PersistedChat (Unbekannt-Markierung)`);
        window.dispatchEvent(new Event("aregoland-chats-changed"));
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}
