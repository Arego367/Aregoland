// Räume-Chat Speicher- und Typ-Definitionen (extrahiert aus SpacesScreen.tsx
// für 1160b). Wird sowohl vom Räume-Bildschirm als auch vom Mini-Chat in
// Container-Bubbles benutzt — letzterer routet seinen Verlauf in den passenden
// Raum-Chat, wenn der Container ≥ 2 Mitglieder hat.

export interface SpaceChatMessage {
  id: string;
  channelId: string;
  authorId: string;
  authorName: string;
  text: string;
  /** ISO timestamp. */
  timestamp: string;
  type?: "text" | "image" | "audio" | "file";
  fileData?: string;
  fileName?: string;
  fileMime?: string;
  mentions?: string[];
  /**
   * 1160b: wenn gesetzt, gehört diese Nachricht zu einem Container-Mini-Chat.
   * Im Raum-Chat-Verlauf rendert die Nachricht als Pille (analog zur 1:1-Pille
   * aus 1155d) und im Mini-Chat unter dem Container als kompakter Kommentar.
   */
  relatedTaskId?: string;
  relatedTaskTitle?: string;
}

const SPACE_CHATS_KEY = "aregoland_space_chats";
const SPACE_CHATS_CHANGED_EVENT = "aregoland:space-chats-changed";

function readAll(): Record<string, SpaceChatMessage[]> {
  try {
    return JSON.parse(localStorage.getItem(SPACE_CHATS_KEY) ?? "{}") as Record<
      string,
      SpaceChatMessage[]
    >;
  } catch {
    return {};
  }
}

export function loadSpaceChatMessages(channelId: string): SpaceChatMessage[] {
  return readAll()[channelId] ?? [];
}

export function saveSpaceChatMessage(channelId: string, msg: SpaceChatMessage): void {
  try {
    const all = readAll();
    const msgs = all[channelId] ?? [];
    msgs.push(msg);
    all[channelId] = msgs.slice(-500);
    localStorage.setItem(SPACE_CHATS_KEY, JSON.stringify(all));
    dispatchSpaceChatsChanged(channelId);
  } catch {
    /* ignore */
  }
}

export function dispatchSpaceChatsChanged(channelId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(SPACE_CHATS_CHANGED_EVENT, { detail: { channelId } }),
  );
}

export function subscribeSpaceChatsChanged(
  handler: (channelId: string | null) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = (e: Event) => {
    const detail = (e as CustomEvent<{ channelId?: string }>).detail;
    handler(detail?.channelId ?? null);
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === SPACE_CHATS_KEY || e.key === null) handler(null);
  };
  window.addEventListener(SPACE_CHATS_CHANGED_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SPACE_CHATS_CHANGED_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Liefert den globalen Channel des Raums — der Single-Channel-Default für
 * implizit erzeugte Räume (Mini-Chat-Recycling). Fällt auf den ersten
 * Channel zurück, falls kein `isGlobal`-Flag gesetzt ist.
 */
export function getGlobalChannelId(channels: { id: string; isGlobal?: boolean }[]): string | null {
  if (channels.length === 0) return null;
  const global = channels.find((ch) => ch.isGlobal);
  return (global ?? channels[0]).id;
}
