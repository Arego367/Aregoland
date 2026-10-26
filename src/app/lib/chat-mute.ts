/**
 * Pro-Chat stummschalten (Aufgabe 446f).
 *
 * Ein stummgeschalteter Chat löst KEIN Banner, KEINEN Ton und KEINE Vibration
 * aus — weder die In-App-Meldung (Toast) noch die System-Benachrichtigung.
 * Der Ungelesen-Zähler läuft weiter (still), damit man die Nachrichten beim
 * nächsten Öffnen trotzdem findet.
 *
 * Identifiziert wird ein Chat über seine Chat-ID (`PersistedChat.id` = die
 * Geräte-ID des Kontakts bzw. die Gruppen-ID) — dieselbe ID, mit der auch
 * `block-dnd` arbeitet. Rein lokal, kein Server.
 *
 * 3882c: the store runs in the core (card 4, `core/src/cards/people/marks.rs`);
 * this file is the adapter, the change event stays here.
 */

import { localKey } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";

/** 3495cd: a chat was muted or unmuted — the shells' muted list follows (`muted-wake-mirror.ts`). */
export const CHAT_MUTE_CHANGED_EVENT = "aregoland-chat-mute-changed";
const MUTED_CHATS_KEY = localKey("aregoland_muted_chats", {
  stays: "unserved",
  why: "Das Stummschalten eines Chats ist eine Entscheidung des Menschen, kommt auf seinen anderen Geräten aber nicht an.",
});

// Declared here for the door list (card 0.78); the core names the key itself.
void MUTED_CHATS_KEY;

/** Lädt die Menge der stummgeschalteten Chat-IDs. */
export function loadMutedChats(): Set<string> {
  if (typeof localStorage === "undefined") return new Set();
  return new Set(peopleAsk<string[]>("marks", { q: "muted" }));
}

/** Ist dieser Chat stummgeschaltet? */
export function isChatMuted(chatId: string | null | undefined): boolean {
  if (!chatId) return false;
  return peopleAsk<boolean>("marks", { q: "isMuted", id: chatId });
}

/** Schaltet einen Chat stumm bzw. hebt die Stummschaltung auf. */
export function setChatMuted(chatId: string, muted: boolean): void {
  if (typeof localStorage === "undefined" || !chatId) return;
  peopleAct("marks", { op: "mute", id: chatId, on: muted });
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHAT_MUTE_CHANGED_EVENT));
}
