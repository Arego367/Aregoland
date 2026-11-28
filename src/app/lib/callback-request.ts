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
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/*
 * 4932b: which request is open and where „Um Rückruf bitten" stands are the
 * core's (card App part `callsmall`, `core/src/cards/app/call_small.rs`,
 * card 0 0.134.8). The core gets the fields its rules read of each history
 * row and answers with the rows' places.
 */
function ask<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { callsmall: { q, a: JSON.stringify(a) } });
}

function rows(history: readonly StoredMessage[]): unknown[] {
  return history.map((m) => ({
    id: m.id,
    type: m.type,
    sender: m.sender,
    callbackRequest: m.callbackRequest,
    callDirection: m.callDirection,
    callDurationSeconds: m.callDurationSeconds,
  }));
}

/** The marker on the `msg` packet. */
export const CALLBACK_WIRE_FIELD = "cb";

export interface OpenCallbacks {
  /** My request, still open. */
  mine: StoredMessage | null;
  /** Their request to me, still open. */
  theirs: StoredMessage | null;
}

/** The open requests of one 1:1 history — the latest of each side, if still open. */
export function openCallbacks(history: readonly StoredMessage[]): OpenCallbacks {
  const at = ask<{ mine: number | null; theirs: number | null }>("callbacks", { rows: rows(history) });
  return { mine: at.mine == null ? null : history[at.mine], theirs: at.theirs == null ? null : history[at.theirs] };
}

/** Is this message a request that is still open in its history? */
export function isOpenCallback(history: readonly StoredMessage[], msgId: string): boolean {
  return ask<boolean>("isOpen", { rows: rows(history), id: msgId });
}

/**
 * The last call line of the history, if it is the latest call and nobody
 * answered it — where „Um Rückruf bitten" stands under „Keine Antwort"
 * (draft: „solange es der letzte Anruf ist").
 */
export function unansweredLastCallId(history: readonly StoredMessage[]): string | null {
  const at = ask<number | null>("unanswered", { rows: rows(history) });
  return at == null ? null : history[at].id;
}
