/**
 * Marked messages (3384, card 0.1.104 „Messages from the whole chat, and
 * marking"): in any chat a person can mark a message — their own or the other
 * side's, for any reason — and find it again under „Markierte Nachrichten";
 * reporting, „Markierte (n)" takes them along. Only this device knows the
 * marks: nothing goes to the other side or to us until one reports.
 *
 * Per chat one list of message ids, newest mark last.
 *
 * 3882c: the store runs in the core (card 4, `core/src/cards/people/marks.rs`);
 * this file is the adapter, the change event stays here.
 */
import { localKeyFamily } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";

const marksKeyOf = localKeyFamily("aregoland_message_marks_", {
  stays: "device",
  why: "Was ich auf diesem Gerät in einem Chat markiert habe — nur dieses Gerät weiß davon; die andere Seite erfährt nichts, und zu uns geht es erst, wenn jemand meldet.",
});

/** Fired with `{ roomId }` when the marks of a chat changed. */
export const MESSAGE_MARKS_EVENT = "aregoland-message-marks-changed";

// Declared here for the door list (card 0.78); the core names the keys itself.
void marksKeyOf;

export function markedIds(roomId: string): Set<string> {
  if (!roomId) return new Set();
  return new Set(peopleAsk<string[]>("marks", { q: "marked", room: roomId }));
}

export function isMarked(roomId: string, messageId: string): boolean {
  return peopleAsk<boolean>("marks", { q: "isMarked", room: roomId ?? "", id: messageId ?? "" });
}

/**
 * Marks or unmarks one message. @returns whether the store took it.
 */
export function setMarked(roomId: string, messageId: string, on: boolean): boolean {
  if (!roomId || !messageId) return false;
  const { ok } = peopleAct<{ ok: boolean }>("marks", { op: "mark", room: roomId, id: messageId, on });
  try { window.dispatchEvent(new CustomEvent(MESSAGE_MARKS_EVENT, { detail: { roomId } })); } catch { /* tests */ }
  return ok;
}
