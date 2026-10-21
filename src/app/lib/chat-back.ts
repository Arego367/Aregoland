/**
 * 3523: Where „Zurück" out of a chat leads.
 *
 * The chat's back went to Menschen, always. Group chats have lived only in the
 * circle since 11.4 — back out of one landed on a list without that group. The
 * way back is the way in: the screen the chat was opened from. Without a known
 * origin (notification tap, restored after a restart) a group chat goes to its
 * circle and a 1:1 chat to Menschen.
 */

/** Screens a chat is opened from and that back may return to. */
export const CHAT_ORIGINS = ["menschen", "kreis", "groupProfile", "family", "calendar", "spaces", "cooking", "cloud"] as const;
export type ChatOrigin = (typeof CHAT_ORIGINS)[number];

/**
 * Screens that are only a short trip out of the open chat (account menu in the
 * chat's head) — opening the chat again from there keeps the origin it had.
 */
const TRIP_SCREENS = new Set(["chatConversation", "profile", "qrcode", "settings", "help"]);

/** The origin to keep when a chat opens while `screen` is up. */
export function chatOriginOnOpen(screen: string, previous: ChatOrigin | null): ChatOrigin | null {
  if ((CHAT_ORIGINS as readonly string[]).includes(screen)) return screen as ChatOrigin;
  if (TRIP_SCREENS.has(screen)) return previous;
  return null;
}

/** The screen back leads to. A group chat never goes to Menschen — no group stands there. */
export function chatBackTarget(isGroup: boolean, origin: ChatOrigin | null): ChatOrigin {
  if (isGroup) return origin && origin !== "menschen" ? origin : "kreis";
  return origin ?? "menschen";
}
