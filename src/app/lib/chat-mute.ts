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
 */

import { writeLocal, localKey } from "@/app/lib/local-store";

/** 3495cd: a chat was muted or unmuted — the shells' muted list follows (`muted-wake-mirror.ts`). */
export const CHAT_MUTE_CHANGED_EVENT = "aregoland-chat-mute-changed";
const MUTED_CHATS_KEY = localKey("aregoland_muted_chats", {
  stays: "unserved",
  why: "Das Stummschalten eines Chats ist eine Entscheidung des Menschen, kommt auf seinen anderen Geräten aber nicht an.",
});

/** Lädt die Menge der stummgeschalteten Chat-IDs. */
export function loadMutedChats(): Set<string> {
  if (typeof localStorage === "undefined") return new Set();
  try {
    const raw = JSON.parse(localStorage.getItem(MUTED_CHATS_KEY) ?? "[]");
    return Array.isArray(raw) ? new Set(raw.filter((x): x is string => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

/** Ist dieser Chat stummgeschaltet? */
export function isChatMuted(chatId: string | null | undefined): boolean {
  if (!chatId) return false;
  return loadMutedChats().has(chatId);
}

/** Schaltet einen Chat stumm bzw. hebt die Stummschaltung auf. */
export function setChatMuted(chatId: string, muted: boolean): void {
  if (typeof localStorage === "undefined" || !chatId) return;
  const all = loadMutedChats();
  if (muted) all.add(chatId);
  else all.delete(chatId);
  writeLocal(MUTED_CHATS_KEY, JSON.stringify([...all]));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHAT_MUTE_CHANGED_EVENT));
}
