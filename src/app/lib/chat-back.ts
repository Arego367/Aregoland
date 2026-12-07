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
import { trailBack, type TrailStop } from "@/app/lib/screen-trail";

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

/**
 * 4220v: where back out of the open chat goes, on the screen trail (4114).
 * The chat went back to where it was OPENED from while every other screen
 * walks the trail; the group profile's stop below was the chat, so Kreis →
 * group chat → its head → group profile → back → chat („opened from the
 * profile") → back → profile … went round for ever (Mia's phone, Aras 4220p).
 * The trail has no loops by construction; `origin` ({@link chatBackTarget})
 * is the way back only when the trail knows nothing below the chat (a
 * notification tap, a restart). A group chat never goes to Menschen.
 */
export function chatBackStop<S extends string>(
  trail: readonly TrailStop<S>[],
  chatScreen: S,
  isGroup: boolean,
  origin: S,
  reachable: (screen: S) => boolean,
): { stop: TrailStop<S>; trail: TrailStop<S>[] } {
  const back = trailBack(trail, chatScreen, origin, reachable);
  // 6050: the trail goes with the stop — a group chat's Menschen stop is
  // replaced by its origin, and the trail is cut below Menschen.
  return isGroup && back.stop.screen === "menschen"
    ? { stop: { screen: origin }, trail: back.trail.slice(0, -1) }
    : back;
}
