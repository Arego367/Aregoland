/**
 * 5657a — THE HOUSE CALL'S SIGNALS OVER THE HOUSE LINE (card 6.73, plan 4724p/x piece 3a).
 *
 * A house call's devices tell each other how to reach one another
 * (`space_call_sdp`, `space_call_ice`, sealed under the call's sender key),
 * say they leave (`space_call_leave`), and a moderator mutes or removes one
 * (`space_call_mute_remote`, `space_call_kick`). Until now all five went to
 * our server only. Since 5524a the app holds a line straight to the house's
 * node (`house-line.ts`); here these five take it too (the node's side:
 * `daemon/house-call-line.js`, which hands each to the participant it is for
 * under the server's gates, asked of the call roster the node keeps):
 *
 *  - {@link copyCallFrameToHouseLine}: after the server's line, the same frame
 *    on the house line — only as the identity the line logged in as (the node
 *    takes the line's device as the sender, never what a frame names).
 *  - {@link onHouseCallFrame}: the node's frames for this device
 *    (`space_call_sdp`, `space_call_ice`, `space_call_participant_left`,
 *    `space_call_kicked`, `space_call_muted_by_moderator`), written as the
 *    server writes them, so the call reads both ways alike.
 *  - DUPLICATES: the same frame usually comes twice, once per way; the copy
 *    over the OTHER way is dropped ({@link HouseCallDedupe}) — an SDP is
 *    applied once, a leave rotates the keys once.
 *
 * THE OLD WAY STAYS until the cut: the server's line carries every frame as
 * before, and what only the server can say (who joins, guests' seats, a
 * moderator's hand-over, the end of a call that only guests are left in) it
 * alone says until the call state moves (5658a). A house without a node line
 * has the server alone.
 *
 * What it keeps: per call the fingerprints of the last frames, in memory.
 */
import { onHouseLineFrame, sendOnHouseLine, type HouseLineFrame } from '@/app/lib/house-line';
import { TwoWayDedupe } from '@/app/lib/house-rooms';
import { hausIdentity } from '@/app/lib/identities/haus-identity';

/** What the app sends that also goes over the house line. */
export const CALL_FRAMES_OUT: ReadonlySet<string> = new Set([
  'space_call_sdp', 'space_call_ice', 'space_call_leave', 'space_call_mute_remote', 'space_call_kick',
]);

/** What the node's line brings for a call (as the server writes it). */
export const CALL_FRAMES_IN: ReadonlySet<string> = new Set([
  'space_call_sdp', 'space_call_ice', 'space_call_participant_left', 'space_call_kicked', 'space_call_muted_by_moderator',
]);

const idHex = (id: unknown): string => String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();

/**
 * A call frame as written for our server, on the house's line too — when the
 * line is open and logged in as `myDeviceId`. True when it went.
 */
export function copyCallFrameToHouseLine(spaceId: string | null, myDeviceId: string | null, frame: { type?: unknown; [k: string]: unknown }): boolean {
  if (!spaceId || !myDeviceId || typeof frame.type !== 'string' || !CALL_FRAMES_OUT.has(frame.type)) return false;
  if (frame.spaceId !== spaceId) return false;
  if (idHex(hausIdentity(spaceId)?.deviceId) !== idHex(myDeviceId)) return false;
  return sendOnHouseLine(spaceId, frame as HouseLineFrame);
}

/** The key a call frame is known by in both ways, or null (not one of ours). */
export function callFrameKey(msg: { type?: unknown; [k: string]: unknown }): string | null {
  switch (msg.type) {
    case 'space_call_sdp':
      return `sdp|${idHex(msg.fromId)}|${idHex(msg.targetId)}|${JSON.stringify(msg.sealedSdp ?? null)}`;
    case 'space_call_ice':
      return `ice|${idHex(msg.fromId)}|${idHex(msg.targetId)}|${JSON.stringify(msg.sealedCandidate ?? null)}`;
    case 'space_call_participant_left':
      return `left|${idHex(msg.deviceId)}|${String(msg.reason ?? '')}`;
    case 'space_call_kicked':
      return `kicked|${idHex(msg.targetId)}|${idHex(msg.moderatorId)}`;
    case 'space_call_muted_by_moderator':
      return `muted|${idHex(msg.targetId)}|${idHex(msg.moderatorId)}|${String(msg.track ?? 'audio')}`;
    default:
      return null;
  }
}

/** One call's two ways: which copy of a frame is taken. */
export class HouseCallDedupe {
  private readonly seen: TwoWayDedupe;

  constructor(now: () => number = Date.now) {
    this.seen = new TwoWayDedupe(now);
  }

  /** True when this copy is to be taken (`way`: which way it came). */
  pass(way: 'server' | 'house', msg: { type?: unknown; [k: string]: unknown }): boolean {
    const key = callFrameKey(msg);
    return key === null ? true : this.seen.pass(way, key);
  }
}

/**
 * The node's call frames for `myDeviceId` in `spaceId`'s call, from the house
 * line: only this house's, only one of {@link CALL_FRAMES_IN}, and a frame for
 * one target only when this device is it (a leave: never this device's own).
 * Returns the unsubscribe.
 */
export function onHouseCallFrame(
  spaceId: string,
  myDeviceId: string,
  handler: (frame: Record<string, unknown>) => void,
): () => void {
  const me = idHex(myDeviceId);
  return onHouseLineFrame((lineSpace, frame) => {
    if (lineSpace !== spaceId || frame.spaceId !== spaceId) return;
    if (typeof frame.type !== 'string' || !CALL_FRAMES_IN.has(frame.type)) return;
    if (frame.type === 'space_call_participant_left') {
      if (idHex(frame.deviceId) === me) return;
    } else if (idHex(frame.targetId) !== me) {
      return;
    }
    handler(frame as Record<string, unknown>);
  });
}
