/**
 * Erreichbarkeit eines verknüpften Kontakts (4.73) — Chat + Pair-Room sicherstellen.
 *
 * WARUM ES DAS BRAUCHT: Die Start-Verbindungen speisen sich AUSSCHLIESSLICH aus der
 * Chat-Liste (`startPersistedConnections` in `App.tsx` liest `loadPersistedChats()`,
 * nie `loadContacts()`). Wer einen Kurzcode/QR EINLÖST, speicherte bisher nur den
 * Kontakt — ohne Chat betrat er den Pair-Room also NIE. Damit war er für die
 * Gegenseite unerreichbar, und zwar dauerhaft:
 *   • Die Gegenseite joint allein; `connect()` verschickt von sich aus KEIN Offer —
 *     der Handshake hängt an `peer_joined`. In einem leeren Room bleibt der Status
 *     ewig auf 'waiting' (`peersInRoom === 0` stoppt die Wiederhol-Treppe bewusst).
 *   • Der Weck-Ruf holt ihn nicht: `sendMessageWakeup` trägt bewusst keine Room, und
 *     empfängerseitig gibt es nur einen Zweig für Anrufe — ein 'message'-Wakeup
 *     verbindet nichts.
 *   • Zirkelschluss: den Chat legte er erst beim EMPFANG der Gruppen-Einladung an —
 *     was den Room-Beitritt voraussetzt, den erst der Chat auslöst.
 * Folge: Gruppen-Einladung, Momente, Pinnwand … verpufften alle. Andere Inhalte
 * fielen nur deshalb nicht auf, weil sie einen bestehenden Chat vorfanden.
 *
 * Die Gegenseite (Code-Eigentümer, `use-inbox-listener`) macht Chat + Verbindung
 * längst — das hier ist die fehlende, symmetrische Hälfte, keine neue Mechanik.
 *
 * Eiserne Regel: rein lokal + P2P. Der Chat-Eintrag liegt auf dem Gerät, der
 * Room-Beitritt ist Signaling (Vermitteln) — kein Server-Speicher, kein Index.
 *
 * 4458i: der Plan steht im Kern (Karte 4, Teil `link`,
 * `core/src/cards/people/link.rs`): wann ein Chat entsteht, wie er aussieht,
 * der Pair-Room, wer beim Start nachgezogen wird. Hier bleiben die Uhrzeit,
 * das Ablegen über den Chat-Speicher (sein Ereignis) und die Meldung.
 */
import { clockStamp } from "@/app/lib/clock-format";
import { savePersistedChat, type PersistedChat } from "@/app/lib/chats";
import { loadContacts } from "@/app/auth/contacts";
import { peopleAsk } from "@/app/lib/core/people-core";

/** Ein frisch verknüpfter Kontakt hat seinen Pair-Room — der Hörer verbindet ihn. */
export const CONTACT_LINKED_EVENT = "aregoland-contact-linked";

/**
 * Chat für einen verknüpften Kontakt anlegen (falls er fehlt) und seinen Pair-Room
 * melden. Liefert die Room-Id, oder null wenn nichts zu tun ist. Idempotent.
 */
export function ensureContactChat(
  myDeviceId: string,
  contact: { deviceId: string; displayName?: string },
): string | null {
  const now = new Date();
  const plan = peopleAsk<{ room: string | null; chat?: string | null }>("link", {
    q: "ensure", me: myDeviceId ?? "", contact: JSON.stringify(contact ?? null) ?? "null", stamp: clockStamp(now), now: now.getTime(),
  });
  if (!plan.room) return null;
  if (plan.chat) savePersistedChat(JSON.parse(plan.chat) as PersistedChat);
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent(CONTACT_LINKED_EVENT, { detail: { roomId: plan.room } }));
    } catch { /* noop */ }
  }
  return plan.room;
}

/**
 * Nachziehen für Kontakte, die VOR dieser Reparatur eingelöst wurden: die haben
 * einen Kontakt ohne Chat und blieben sonst für immer unerreichbar (der Einlöser-
 * Pfad legte den Chat nie an, und von allein entsteht er nie). Läuft beim Start,
 * ist idempotent und ohne Alt-Bestand ein No-Op. Nicht blockierte Kontakte ohne
 * Status 'pending'/'removed' — die sollen keinen Chat bekommen. Ohne Status heißt:
 * über den Geräte-Abgleich gekommen (2955ey), nicht „nicht gegenseitig".
 * Liefert die Zahl der nachgezogenen Kontakte.
 */
export function backfillContactChats(myDeviceId: string): number {
  if (!myDeviceId) return 0;
  const contacts = loadContacts();
  let added = 0;
  for (const i of peopleAsk<number[]>("link", { q: "backfill", me: myDeviceId, contacts: JSON.stringify(contacts) })) {
    if (ensureContactChat(myDeviceId, contacts[i])) added++;
  }
  return added;
}
