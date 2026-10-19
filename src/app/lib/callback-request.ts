/**
 * „Um Rückruf bitten" (cover sheet 1827, draft `Abwesenheit-Anruf-1827.html`,
 * Aras' go 1827y).
 *
 * WHAT IT IS ON THE WIRE. A 1:1 text of the row `message` with one more field,
 * `cb: 1` — so it is a Sendung like any message (0.1.68: clock, check, cross,
 * send again), it waits, wakes, travels to my own devices and ends after seven
 * days or holds while an absence lasts, all from that one row. No new kind, no
 * second way. Its `text` is „Bitte um Rückruf": an app from before 1827 shows
 * it as that plain message, which is what it is.
 *
 * WHEN IT IS OPEN. Derived from the history, never stored: a request is closed
 * as soon as a later call line of the right direction stands in the same chat
 * — at the asker an incoming or missed call (he was called back), at the asked
 * one an outgoing call (she called back). Each side reads its own call lines;
 * nothing goes over the wire for it, and a second own device that logged the
 * call closes it there too.
 *
 * „Zurücknehmen" takes it away on both sides: out of my history and my queue,
 * and the existing delete-for-both (`msg_delete`) to the other side.
 */

import type { StoredMessage } from "@/app/lib/chats";

/** The marker on the `msg` packet. */
export const CALLBACK_WIRE_FIELD = "cb";

export interface OpenCallbacks {
  /** My request, still open. */
  mine: StoredMessage | null;
  /** Their request to me, still open. */
  theirs: StoredMessage | null;
}

function closesMine(m: StoredMessage): boolean {
  return m.type === "call" && (m.callDirection === "incoming" || m.callDirection === "missed");
}

function closesTheirs(m: StoredMessage): boolean {
  return m.type === "call" && m.callDirection === "outgoing";
}

/** The open requests of one 1:1 history — the latest of each side, if still open. */
export function openCallbacks(history: readonly StoredMessage[]): OpenCallbacks {
  let mine: StoredMessage | null = null;
  let theirs: StoredMessage | null = null;
  let mineClosed = false;
  let theirsClosed = false;
  for (let i = history.length - 1; i >= 0 && (!mine || !theirs); i--) {
    const m = history[i];
    if (!mine && !mineClosed) {
      if (m.callbackRequest && m.sender === "me") mine = m;
      else if (closesMine(m)) mineClosed = true;
    }
    if (!theirs && !theirsClosed) {
      if (m.callbackRequest && m.sender === "them") theirs = m;
      else if (closesTheirs(m)) theirsClosed = true;
    }
    if (mineClosed && theirsClosed) break;
  }
  return { mine, theirs };
}

/** Is this message a request that is still open in its history? */
export function isOpenCallback(history: readonly StoredMessage[], msgId: string): boolean {
  const open = openCallbacks(history);
  return open.mine?.id === msgId || open.theirs?.id === msgId;
}

/**
 * The last call line of the history, if it is the latest call and nobody
 * answered it — where „Um Rückruf bitten" stands under „Keine Antwort"
 * (draft: „solange es der letzte Anruf ist").
 */
export function unansweredLastCallId(history: readonly StoredMessage[]): string | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.type !== "call") continue;
    return m.callDirection === "outgoing" && m.callDurationSeconds == null ? m.id : null;
  }
  return null;
}
