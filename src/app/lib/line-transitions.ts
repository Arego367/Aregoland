/**
 * The pair line's transitions (5984ax, card 0 part `line`): what the P2P
 * manager decides when the shared signaling line or the room tells it
 * something (joined, the other side joined or left), when its WebRTC
 * connection changes state, when its data channel closes, and how it reads
 * the other side's presence for the delivery probe.
 *
 * These are decisions only, and they are the core's (`core/src/cards/app/
 * line.rs`, card 0 0.134.8) — the same for the native apps. The facts are
 * read by `p2p-manager.ts` and handed in, and the effects (tear down, set the
 * status, cancel or start the renegotiate ladder, the log lines) stay there
 * in their order.
 */
import type { PeerPresence } from "@/app/lib/delivery-diag";
import { lineAsk } from "@/app/lib/core/line-core";

/** What the room's count says after a lifecycle frame (740/2076). */
export interface RoomCount {
  /** Others in the room (the server's `peers` minus us); undefined = not known. */
  peersInRoom: number | undefined;
  /** Is the OTHER identity on the line (1377f)? undefined = nobody said. */
  otherSideOnLine: boolean | undefined;
}

/**
 * 740/2076 — the room's count after `joined`, `peer_joined` or `peer_left`.
 * `peers` is the room size the server names (us included), undefined when
 * the frame carries none. A join without a count stays unknown; a peer's
 * join without one counts one more (fail-open, never „empty" by mistake —
 * Forgejo #49); a leave without one counts one less, never below zero.
 */
export function roomCountAfter(
  event: "joined" | "peerJoined" | "peerLeft",
  peers: number | undefined,
  gegenseite: boolean | undefined,
  before: number | undefined,
): RoomCount {
  // 2076: an empty room says the other side is gone; a room that still holds someone does not say who.
  return lineAsk<RoomCount>({ q: "roomCount", event, peers: typeof peers === "number" ? peers : undefined, gegenseite, before });
}

/**
 * 2076 — is the other device of this pair room on the signaling line right
 * now? `unknown` wherever nobody said: no connection, the line is down, or
 * the server did not name the other side.
 */
export function peerPresenceOf(s: { known: boolean; peersInRoom: number | undefined; otherSideOnLine: boolean | undefined }): PeerPresence {
  return lineAsk<PeerPresence>({ q: "presence", known: s.known, peersInRoom: s.peersInRoom, otherSideOnLine: s.otherSideOnLine });
}

/**
 * Does the room go (back) to 'waiting'? On the line's (re)open (2943 G LOW 9:
 * a channel still open after a zombie kill stays 'connected'), and on the
 * server's `joined` from 'connecting' or 'disconnected' (a join to a line
 * already open fires no line-open, the room would stay 'connecting').
 */
export function toWaiting(s: { event: "lineOpen" | "joined"; channelOpen: boolean; status: string }): boolean {
  return lineAsk<boolean>({ q: "toWaiting", event: s.event, channelOpen: s.channelOpen, status: s.status });
}

/**
 * The WebRTC connection changed state.
 * * `connected` — the layer stands (the ladder is reset); the room is
 *   reported connected only when the channel is open already (1852: before
 *   it, a resend run hit the window and got `false` for every send);
 * * `connectedQuiet` — the layer stands, the channel's open reports it;
 * * `drop` — `disconnected`/`failed`: tear down, wait, start the ladder
 *   (680: both ends may live on silently in the room);
 * * `none` — any other state.
 */
export function pcChange(s: { state: string; channelOpen: boolean }): "connected" | "connectedQuiet" | "hold" | "drop" | "none" {
  return lineAsk<"connected" | "connectedQuiet" | "hold" | "drop" | "none">({ q: "pcChange", state: s.state, channelOpen: s.channelOpen });
}

/**
 * The data channel closed.
 * * `ignore` — a replaced channel's late close (2912w) must not flip the new one;
 * * `forget` — the fresh sends of the closed line are forgotten (2943dl), nothing more;
 * * `rebuild` — and the room broke from 'connected': wait and start the
 *   ladder (680; an own teardown has set another status already).
 */
export function channelClose(s: { current: boolean; destroyed: boolean; status: string }): "ignore" | "forget" | "rebuild" {
  return lineAsk<"ignore" | "forget" | "rebuild">({ q: "channelClose", current: s.current, destroyed: s.destroyed, status: s.status });
}
