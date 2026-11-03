/**
 * Aregoland — files handed to a chat from outside it (cover sheet 4317).
 *
 * „An wen senden?" (a Wolke file, a phone-gallery tile, what another app
 * shared with Aregoland) picks a chat; the chat is then opened and the files go
 * out there as a normal attachment — through the chat's own send path, never
 * a second one. This module is only the hand-over: the files wait here, in
 * memory, for the chat they were picked for. Nothing is stored; a hand-over
 * the chat does not take within {@link HANDOFF_TTL_MS} is dropped (the person
 * meanwhile went elsewhere — nothing goes out late into a chat nobody looks at).
 */

export const HANDOFF_TTL_MS = 60_000;
export const CHAT_HANDOFF_EVENT = 'aregoland-chat-file-handoff';

interface Handoff {
  chatId: string;
  files: File[];
  at: number;
}

let pending: Handoff | null = null;

/** Hand files to the chat `chatId`. A newer hand-over replaces an older one. */
export function handOffFilesToChat(chatId: string, files: File[], now: number = Date.now()): void {
  if (!chatId || files.length === 0) return;
  pending = { chatId, files: [...files], at: now };
  try {
    window.dispatchEvent(new CustomEvent(CHAT_HANDOFF_EVENT, { detail: { chatId } }));
  } catch { /* no window (test) */ }
}

/**
 * The files waiting for `chatId`, taken exactly once. Empty for another chat
 * (they stay for theirs) and after the time is up (they are dropped).
 */
export function takeHandedOffFiles(chatId: string, now: number = Date.now()): File[] {
  if (!pending) return [];
  if (now - pending.at > HANDOFF_TTL_MS) {
    pending = null;
    return [];
  }
  if (pending.chatId !== chatId) return [];
  const files = pending.files;
  pending = null;
  return files;
}
