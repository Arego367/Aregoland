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
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/**
 * How a stored quote marks an own message — a mark the core reads back
 * (`wire_small.rs`), the same in every language. A screen never prints it but
 * says `contactDetail.you` in the app language (6785).
 */
export const REPLY_OWN_LABEL = "Du";

/*
 * 4931b: cutting, reading and labelling the quote are the core's (card App
 * part `wire`, `core/src/cards/app/wire_small.rs`, card 0 0.134.8). Here
 * stay the history lookup by id and the two name lookups the label may take.
 */
function wire<T>(q: string, a: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.App, { wire: { q, a: JSON.stringify(a) } });
  } catch (err) {
    // A broken message throws as the web's own code threw on it.
    const m = err instanceof Error ? /\bTypeError: (.*)$/s.exec(err.message) : null;
    if (m) throw new TypeError(m[1]);
    throw err;
  }
}

/** A quote answer: the core writes it with JavaScript's bytes (a cut may halve a surrogate pair). */
/** The members of a message the quote reads (a message may carry a whole file). */
function pick(m: StoredMessage): Partial<StoredMessage> {
  return { id: m.id, text: m.text, sender: m.sender, senderLabel: m.senderLabel, senderDeviceId: m.senderDeviceId };
}

function wireText<T>(q: string, a: Record<string, unknown>): T {
  return JSON.parse(wire<string>(q, a)) as T;
}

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
  return wireText<WireReply>("forWire", { quoted: pick(quoted), author: authorDeviceId });
}

/** A usable `re` from the wire, or `null`. */
export function readWireReply(raw: unknown): WireReply | null {
  return wireText<WireReply | null>("read", { raw });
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
  const own = history.find((m) => m.id === re.id) ?? null;
  const a = wireText<{ reply: NonNullable<StoredMessage["replyTo"]>; nameOf?: string; isMe?: string }>("fromWire", { re, own: own && pick(own), senderName });
  if (a.isMe !== undefined) a.reply.sender = isMe(a.isMe) ? REPLY_OWN_LABEL : nameOf(a.isMe);
  else if (a.nameOf !== undefined) a.reply.sender = nameOf(a.nameOf);
  return a.reply;
}

/**
 * The `re` of a message already in the history — for a resend from the
 * history (delta path). The quoted message is looked up by its id; without it,
 * the stored label says whose it was („Du" = the sender's own).
 */
export function replyOfStored(msg: StoredMessage, history: readonly StoredMessage[], authorDeviceId?: string): WireReply | undefined {
  const id = msg.replyTo?.id;
  const quoted = id ? history.find((m) => m.id === id) ?? null : null;
  return wireText<WireReply | null>("ofStored", { msg: { replyTo: msg.replyTo }, quoted: quoted && pick(quoted), author: authorDeviceId }) ?? undefined;
}
