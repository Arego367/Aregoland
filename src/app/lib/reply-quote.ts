/**
 * The quote of a reply (People card 4, „Antworten").
 *
 * Until 3382y the quote lived only in the sender's own history: the `msg` and
 * `group_msg` packets carried text, id and time, and the receiver showed a
 * plain bubble. Now the packet carries `re` — the quoted message's id, a
 * shortened copy of its text, and who wrote it, said from the SENDER's side:
 *
 *   `mine: true`  the sender quotes its own message,
 *   `mine: false` the sender quotes a message of somebody else — in a 1:1 chat
 *                 that is the receiver, in a circle `by` names the author's
 *                 device.
 *
 * The receiver labels the quote from its own history first (the quoted
 * message usually stands there under the same id), and only without it from
 * `mine`/`by`. The label is a name or „Du" — the same form the sender writes
 * into its own history. An older client ignores `re`; a packet without it or
 * with garbage in it shows the plain bubble, as before.
 */

import type { StoredMessage } from "@/app/lib/chats";

/** The longest quote text that travels — the bubble shows one line of it. */
export const REPLY_TEXT_MAX = 400;

/** `re` on the wire. */
export interface WireReply {
  id: string;
  text: string;
  /** The quoted message is the sender's own. */
  mine: boolean;
  /** In a circle: the device that wrote the quoted message. */
  by?: string;
}

/** The quote of a local message as it goes out. */
export function replyForWire(quoted: StoredMessage, authorDeviceId?: string): WireReply {
  const re: WireReply = {
    id: quoted.id,
    text: (quoted.text ?? "").slice(0, REPLY_TEXT_MAX),
    mine: quoted.sender === "me",
  };
  const by = quoted.sender === "me" ? authorDeviceId : quoted.senderDeviceId;
  if (by) re.by = by;
  return re;
}

/** A usable `re` from the wire, or `null`. */
export function readWireReply(raw: unknown): WireReply | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id || r.id.length > 200) return null;
  if (typeof r.text !== "string" || typeof r.mine !== "boolean") return null;
  const re: WireReply = { id: r.id, text: r.text.slice(0, REPLY_TEXT_MAX), mine: r.mine };
  if (typeof r.by === "string" && r.by && r.by.length <= 200) re.by = r.by;
  return re;
}

/**
 * The quote as the receiver stores it. `history` is the chat's own history,
 * `senderName` the name of who sent the reply, `isMe` answers whether a device
 * id is one of this person's own, `nameOf` names another circle member.
 */
export function replyFromWire(
  re: WireReply,
  history: readonly StoredMessage[],
  senderName: string,
  isMe: (deviceId: string) => boolean,
  nameOf: (deviceId: string) => string,
): NonNullable<StoredMessage["replyTo"]> {
  const own = history.find((m) => m.id === re.id);
  if (own) {
    const sender = own.sender === "me" ? "Du" : own.senderLabel || (own.senderDeviceId ? nameOf(own.senderDeviceId) : senderName);
    return { id: re.id, text: own.text.slice(0, REPLY_TEXT_MAX) || re.text, sender };
  }
  const sender = re.mine ? senderName : !re.by || isMe(re.by) ? "Du" : nameOf(re.by);
  return { id: re.id, text: re.text, sender };
}

/**
 * The `re` of a message already in the history — for a resend from the
 * history (delta path). The quoted message is looked up by its id; without it,
 * the stored label says whose it was („Du" = the sender's own).
 */
export function replyOfStored(msg: StoredMessage, history: readonly StoredMessage[], authorDeviceId?: string): WireReply | undefined {
  const q = msg.replyTo;
  if (!q?.id) return undefined;
  const quoted = history.find((m) => m.id === q.id);
  if (quoted) return replyForWire(quoted, authorDeviceId);
  return { id: q.id, text: (q.text ?? "").slice(0, REPLY_TEXT_MAX), mine: q.sender === "Du" };
}
