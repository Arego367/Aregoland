/**
 * Marked messages (3384, card 0.1.104 „Messages from the whole chat, and
 * marking"): in any chat a person can mark a message — their own or the other
 * side's, for any reason — and find it again under „Markierte Nachrichten";
 * reporting, „Markierte (n)" takes them along. Only this device knows the
 * marks: nothing goes to the other side or to us until one reports.
 *
 * Per chat one list of message ids, newest mark last.
 */
import { dropLocal, localKeyFamily, readLocal, writeLocal } from "@/app/lib/local-store";

const marksKeyOf = localKeyFamily("aregoland_message_marks_", {
  stays: "device",
  why: "Was ich auf diesem Gerät in einem Chat markiert habe — nur dieses Gerät weiß davon; die andere Seite erfährt nichts, und zu uns geht es erst, wenn jemand meldet.",
});

/** Fired with `{ roomId }` when the marks of a chat changed. */
export const MESSAGE_MARKS_EVENT = "aregoland-message-marks-changed";

export function markedIds(roomId: string): Set<string> {
  if (!roomId) return new Set();
  try {
    const v = JSON.parse(readLocal(marksKeyOf(roomId)) ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function isMarked(roomId: string, messageId: string): boolean {
  return markedIds(roomId).has(messageId);
}

/**
 * Marks or unmarks one message. @returns whether the store took it.
 */
export function setMarked(roomId: string, messageId: string, on: boolean): boolean {
  if (!roomId || !messageId) return false;
  const ids = [...markedIds(roomId)].filter((x) => x !== messageId);
  if (on) ids.push(messageId);
  let ok = true;
  if (ids.length) ok = writeLocal(marksKeyOf(roomId), JSON.stringify(ids));
  else dropLocal(marksKeyOf(roomId));
  try { window.dispatchEvent(new CustomEvent(MESSAGE_MARKS_EVENT, { detail: { roomId } })); } catch { /* tests */ }
  return ok;
}
