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
 * 5658a — THE CALL ITSELF: the device also joins over the line
 * ({@link joinCallOverHouseLine}, again whenever the line comes back open),
 * and the node seats it under the server's join gates as far as they stand
 * there (`daemon/house-call-line.js`): its `space_call_joined`,
 * `space_call_participant_joined` and `space_call_error` come in here too.
 * The first `space_call_joined` either way is taken; a node's
 * `space_call_error` counts only while the server's line is down (the caller
 * decides: until the cut the server's word on a join stands).
 *
 * 5659a — THE CALL'S QUESTIONS: every `space_call_qa_*` frame the questions
 * write for our server goes on the line too ({@link QA_FRAMES_OUT}); the node
 * keeps the call's questions with the server's own rules and answers as the
 * server does. A question's id is the nonce of its sealed text, so both
 * copies name it alike. The node's question frames come in through
 * {@link onHouseQuestionFrame}; which of them the questions take
 * ({@link takeHouseQuestionFrame}): a key request or a key share always (a
 * device whose server line is down asks the holders over the node only), the
 * rest only while the server's line is down — until the cut the server's
 * questions stand, and the node's take over when it is gone.
 *
 * THE OLD WAY STAYS until the cut: the server's line carries every frame as
 * before, and what only the server can say (guests' seats, the end of a call
 * that only guests are left in, a soft block on the call) it alone says. A
 * house without a node line has the server alone.
 *
 * What it keeps: per call the fingerprints of the last frames, in memory.
 */
import { onHouseLineFrame, sendOnHouseLine, type HouseLineFrame } from '@/app/lib/house-line';
import { TwoWayDedupe } from '@/app/lib/house-rooms';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { callCapTicketDue, heldCallCapTicket, renewCallCapTicket } from '@/app/lib/call-cap-ticket';

/** What the app sends that also goes over the house line. */
export const CALL_FRAMES_OUT: ReadonlySet<string> = new Set([
  'space_call_sdp', 'space_call_ice', 'space_call_leave', 'space_call_mute_remote', 'space_call_kick',
]);

/** 5659a: the question frames the app writes for our server, on the house line too. */
export const QA_FRAMES_OUT: ReadonlySet<string> = new Set([
  'space_call_qa_sync', 'space_call_qa_key', 'space_call_qa_key_have', 'space_call_qa_key_request',
  'space_call_qa_key_share', 'space_call_qa_ask', 'space_call_qa_vote', 'space_call_qa_moderate',
  'space_call_qa_settings',
]);

/** 5659a: the node's question frames (as the server writes them). */
export const QA_FRAMES_IN: ReadonlySet<string> = new Set([
  'space_call_qa_meta', 'space_call_qa_snapshot', 'space_call_qa_question', 'space_call_qa_gone',
  'space_call_qa_refused', 'space_call_qa_key_request', 'space_call_qa_key_share',
]);

/** What the node's line brings for a call (as the server writes it). */
export const CALL_FRAMES_IN: ReadonlySet<string> = new Set([
  'space_call_sdp', 'space_call_ice', 'space_call_participant_left', 'space_call_kicked', 'space_call_muted_by_moderator',
  // 5658a: the call itself
  'space_call_joined', 'space_call_participant_joined', 'space_call_error',
]);

const idHex = (id: unknown): string => String(id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();

/**
 * A call frame as written for our server, on the house's line too — when the
 * line is open and logged in as `myDeviceId`. True when it went.
 */
export function copyCallFrameToHouseLine(spaceId: string | null, myDeviceId: string | null, frame: { type?: unknown; [k: string]: unknown }): boolean {
  if (!spaceId || !myDeviceId || typeof frame.type !== 'string') return false;
  if (!CALL_FRAMES_OUT.has(frame.type) && !QA_FRAMES_OUT.has(frame.type)) return false;
  if (frame.spaceId !== spaceId) return false;
  if (idHex(hausIdentity(spaceId)?.deviceId) !== idHex(myDeviceId)) return false;
  return sendOnHouseLine(spaceId, frame as HouseLineFrame);
}

/**
 * 5658a: join `spaceId`'s call over the house's line too — as the identity the
 * line logged in as. 5714a: with the identity's server-signed call cap ticket
 * (`capTicket`, call-cap-ticket.ts) instead of a self-said cap — the node
 * lowers the call's cap with the ticket's, as the server does with the stored
 * switch, and takes a missing ticket as the strictest cap. A missing or
 * half-spent ticket is asked for anew on the side (the next join carries it).
 * True when it went.
 */
export function joinCallOverHouseLine(spaceId: string | null, myDeviceId: string | null): boolean {
  if (!spaceId || !myDeviceId) return false;
  if (idHex(hausIdentity(spaceId)?.deviceId) !== idHex(myDeviceId)) return false;
  const capTicket = heldCallCapTicket(hausIdentity(spaceId)?.deviceId);
  if (callCapTicketDue(capTicket)) void renewCallCapTicket(spaceId);
  const frame: HouseLineFrame = { type: 'space_call_join', spaceId };
  if (capTicket) frame.capTicket = capTicket;
  return sendOnHouseLine(spaceId, frame);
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
    // 5658a: one manager, one device — the first joined either way is taken.
    case 'space_call_joined':
      return 'joined';
    case 'space_call_participant_joined':
      return `pjoined|${idHex(msg.deviceId)}`;
    case 'space_call_error':
      return `error|${String(msg.error ?? '')}`;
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
 * one target only when this device is it (a leave or a join: never this
 * device's own; the join's answer and error come to the joining line only).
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
    if (frame.type === 'space_call_participant_left' || frame.type === 'space_call_participant_joined') {
      if (idHex(frame.deviceId) === me) return;
    } else if (frame.type === 'space_call_joined' || frame.type === 'space_call_error') {
      // 5658a: the node writes these to the joining line only.
    } else if (idHex(frame.targetId) !== me) {
      return;
    }
    handler(frame as Record<string, unknown>);
  });
}

/**
 * 5659a: does the call's questions take this node question frame? A key
 * request or share always (the asker may reach us over the node only; the
 * questions open a key once), the rest only while our server's line is down.
 */
export function takeHouseQuestionFrame(type: unknown, serverLineOpen: boolean): boolean {
  if (type === 'space_call_qa_key_request' || type === 'space_call_qa_key_share') return true;
  return !serverLineOpen;
}

/**
 * 5659a: the node's question frames of `spaceId`'s call, from the house line
 * (the node writes each to the lines it is for). Returns the unsubscribe.
 */
export function onHouseQuestionFrame(
  spaceId: string,
  handler: (frame: Record<string, unknown>) => void,
): () => void {
  return onHouseLineFrame((lineSpace, frame) => {
    if (lineSpace !== spaceId || frame.spaceId !== spaceId) return;
    if (typeof frame.type !== 'string' || !QA_FRAMES_IN.has(frame.type)) return;
    handler(frame as Record<string, unknown>);
  });
}
