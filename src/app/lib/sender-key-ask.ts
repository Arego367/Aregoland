// 2114d: Asking an author for a sender key this device is missing.
//
// A member's device can only open a chat message of a sender-key house if it
// holds the author DEVICE's sender key for that channel
// (`loadReceivedSenderKey(authorId, channelId)`). That key used to arrive only
// as a push from the author (`distributeOwnSenderKey`), and every occasion for
// that push is on the author's side — above all the author OPENING the channel.
// The relay buffers nothing (S2), so a push that found the reader offline was
// gone, and the reader could do nothing about it: measured at 2114b, 0 of 3
// messages across five reopens and an app restart, until the author reopened
// the channel.
//
// This module is the missing half, built in the form the house cloud already
// uses for its folder keys (`requestSpaceCloudFolderKeys`,
// `space-cloud-folder-key-sync.ts`):
//
//   * **Asker** — the channel line finds a waiting message whose author key is
//     missing and sends the AUTHOR's device a content-free ask over the sealed
//     house sync (`sendSpaceSync`, Olm 1:1 envelope). Fire-and-forget: an
//     offline author means no answer, and the channel line asks again later
//     (`SenderKeyAskPacer`) — the catch-up is the next moment both are online,
//     never a server buffer.
//   * **Author** — answers with the SAME door that pushes the key on channel
//     open, `distributeOwnSenderKey`, addressed to the asking device alone. What
//     reaches the asker goes through `handleIncomingSenderKeyShare` exactly like
//     every other share, bounds of the receiving store included (1984c).
//
// Scope: only the author's own key. A member forwarding ANOTHER member's key is
// a different trust statement and deliberately not built here.
//
// What the answer side holds:
//   * **S17** — who asks is the Olm-authenticated sender of the envelope
//     (`encSender`), never a field of the ask. Whether that device may have the
//     key is read from the local roster and the channel's read rule — the same
//     rule the push uses (`memberCanReadChannel`). Naming a channel makes
//     nobody a reader.
//   * **S13** — the ask is read, never obeyed: its shape is checked at the entry
//     (`parseSenderKeyAsk`), and what does not have the form is dropped — not
//     answered, not stored.
//   * **No amplifier** — one answer per asking device and channel per
//     `ANSWER_MIN_GAP_MS`, and a global cap per minute. The memory for that is
//     bounded and in RAM only; an ask makes nobody's store grow. An author that
//     has no key for the channel yet does not create one to answer.
//   * **P16** — the asker is told nothing. It learns it has the key when the key
//     arrives through the normal door, and not before.

import { sendSpaceSync } from './spaces-api';
import { loadSpaces, type Space } from './spaces-domain';
import { loadOwnSenderKey } from './sender-keys';
import { distributeOwnSenderKey } from './sender-key-distribution';
import { isSpaceReportAckMessage, isSpaceReportMessage } from './space-report-send';
import { isSpaceLeaveMessage } from './space-leave-sync';
import { CoreCard, actCard, queryCard } from './core/app-core';

/*
 * 4930f: the ask's shape, what a report mark carries, the pacer, whom a scan
 * asks, the author's checks and its limiter are the core's (card App part
 * `skask`, `core/src/cards/app/sender_key_ask.rs`, card 0 0.134.8; the pacer's
 * and limiter's state per instance there). Here stay the sends, the key
 * store, the house store and the key's distribution.
 */
function skAsk<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { skask: { q, a: JSON.stringify(a) } });
}
function skDo<T>(op: string, a: Record<string, unknown>): T {
  return actCard<T>(CoreCard.App, { skask: { op, a: JSON.stringify(a) } });
}
const gateDrop = typeof FinalizationRegistry === 'undefined'
  ? null
  : new FinalizationRegistry<number>((g) => {
      try { skDo('gateDrop', { g }); } catch { /* the core is gone with the page */ }
    });
function newGate(kind: 'pacerNew' | 'limiterNew', owner: object): number {
  const g = skDo<number>(kind, {});
  gateDrop?.register(owner, g);
  return g;
}

export const SENDER_KEY_ASK_KIND = 'sender-key-ask';

/** Travels inside the sealed house-sync envelope. Carries no key material. */
export interface SenderKeyAskMessage {
  kind: typeof SENDER_KEY_ASK_KIND;
  v: 1;
  space_id: string;
  channel_id: string;
}

/** Longest id this door reads. Real ids are far shorter (`ch-<32 hex>`,
 *  `ch-global-<space>`); anything longer is not ours. */
/** Discriminator only — the house-sync branch routes on it. */
export function isSenderKeyAskMessage(payload: unknown): boolean {
  return skAsk<boolean>('isAsk', { payload: payload === undefined ? null : payload });
}

/**
 * 4012ce: how an ask goes out — sealed, to the one author device, and marked
 * like a report so it passes the asker's own posting block at `/space-sync`
 * (a soft block stops writing, never reading; the ask carries no post).
 */
export const SENDER_KEY_ASK_SYNC_OPTS = { noFanout: true, report: true } as const;

/**
 * 2961ax/4012ce: what the receiving app takes out of a packet marked as a
 * report (it passed a soft block on the server): the report itself, or a
 * reader's sender-key ask — nothing else, a full sync under the mark would
 * carry the very posts the block cuts off.
 */
export function reportMarkCarries(payload: unknown): boolean {
  // 4015ah: a leave rides the mark too — a soft-blocked member may still leave.
  // 5999: so does the answer to a report — it is part of the report's way.
  return skAsk<boolean>('carries', { payload: payload === undefined ? null : payload, report: isSpaceReportMessage(payload) || isSpaceReportAckMessage(payload), leave: isSpaceLeaveMessage(payload) });
}

/** The shape check at the entry (S13). `null` = not an ask we read. */
export function parseSenderKeyAsk(payload: unknown): SenderKeyAskMessage | null {
  const t = skAsk<string | null>('parse', { payload: payload === undefined ? null : payload });
  return t === null ? null : JSON.parse(t) as SenderKeyAskMessage;
}

// ── Asker ──────────────────────────────────────────────────────────────────

/** First re-ask after this long, doubling up to the cap. */
export const ASK_FIRST_GAP_MS = 15_000;
/** Longest a reader waits between two asks while the channel is open — and so
 *  the longest the key stays missing after the author came online. */
export const ASK_MAX_GAP_MS = 120_000;

/**
 * When to ask again. Keyed per channel and author device; the gap doubles from
 * `ASK_FIRST_GAP_MS` to `ASK_MAX_GAP_MS`, so an author that stays offline costs
 * one ask every two minutes and not a stream. Module-level on purpose: a
 * rebuilt channel line must not start the doubling over.
 */
export class SenderKeyAskPacer {
  private gate = 0;
  private g(): number {
    if (!this.gate) this.gate = newGate('pacerNew', this);
    return this.gate;
  }

  /** True = ask now (and the next ask is booked). */
  due(key: string, now: number): boolean {
    return skDo<boolean>('pacerDue', { g: this.g(), key, now });
  }

  /** Earliest moment one of `keys` is due again; `null` if none is booked. */
  nextDue(keys: readonly string[]): number | null {
    return skAsk<number | null>('pacerNext', { g: this.g(), keys });
  }

  /** The key arrived (or the author is gone): start over next time. */
  forget(key: string): void {
    skDo('pacerForget', { g: this.g(), key });
  }

  /** 4930f: the instance's number in the core (the scan runs on it). */
  gateNumber(): number {
    return this.g();
  }
}

const askPacer = new SenderKeyAskPacer(); // its core instance is made on first use (no core call at load)

export function askPacerKey(channelId: string, authorDeviceId: string): string {
  return skAsk<string>('pacerKey', { channel: channelId, author: authorDeviceId });
}

/**
 * Asks each listed author device for its sender key of `channelId`, as far as
 * the pacer allows. Only devices of CURRENT members of the house are asked —
 * a name out of a message is not a reason to write to anybody. Returns the
 * moment the next ask for one of them is due (for the caller's timer), or
 * `null` when there is nobody left to ask.
 */
export async function askForMissingSenderKeys(args: {
  space: Pick<Space, 'id' | 'members'>;
  channelId: string;
  authorDeviceIds: readonly string[];
  myDeviceId: string;
  now?: number;
  send?: (target: string, msg: SenderKeyAskMessage) => Promise<unknown>;
  /**
   * 3510ee: the house's node holds every channel key — it is asked as well
   * (the author may be away for days). Test seam; by default over the node's
   * Olm line (`askHouseNodesForSenderKeys`).
   */
  askNodes?: (spaceId: string, channelId: string, authorDeviceIds: string[], myDeviceId: string) => Promise<string[]>;
}): Promise<number | null> {
  const now = args.now ?? Date.now();
  const send = args.send
    ?? ((target: string, msg: SenderKeyAskMessage) => sendSpaceSync(target, msg, SENDER_KEY_ASK_SYNC_OPTS));
  const plan = skDo<{ send: string[]; nodes: string[] | null; next: number | null }>('scan', {
    g: askPacer.gateNumber(), members: (args.space.members ?? []).map((m) => ({ deviceId: m.deviceId, memberDevices: m.memberDevices })),
    authors: args.authorDeviceIds, me: args.myDeviceId, channel: args.channelId, spaceId: args.space.id, now,
  });
  for (const target of plan.send) {
    const msg: SenderKeyAskMessage = {
      kind: SENDER_KEY_ASK_KIND, v: 1, space_id: args.space.id, channel_id: args.channelId,
    };
    try { await send(target, msg); } catch { /* offline — the pacer asks again */ }
  }
  // 3510ee: the house's node, on the same pacer (one ask per node and channel).
  if (plan.nodes) {
    try { await (args.askNodes ?? askHouseNodesForSenderKeys)(args.space.id, args.channelId, plan.nodes, args.myDeviceId); } catch { /* the pacer asks again */ }
  }
  return plan.next;
}

/**
 * 3510ee: asks each node that reads the house (an active grant) for the
 * authors' keys of one channel, over the node's Olm line. The node answers
 * only a device that reads the channel now (daemon/node-key-answer.js).
 * Returns the nodes the ask reached.
 */
export async function askHouseNodesForSenderKeys(spaceId: string, channelId: string, authorDeviceIds: string[], myDeviceId: string): Promise<string[]> {
  const { houseNodeReadersOf, sendToNodeOverOlm } = await import('./node-sender-keys');
  const reached: string[] = [];
  for (const nodeId of houseNodeReadersOf(spaceId)) {
    const ok = await sendToNodeOverOlm({
      myDeviceId, spaceId, nodeId,
      message: { kind: 'sender_key_ask', spaceId, channelId, authorIds: authorDeviceIds },
    });
    if (ok) reached.push(nodeId);
  }
  return reached;
}

/** The key of this author arrived — the next miss starts at the first gap. */
export function forgetSenderKeyAsk(channelId: string, authorDeviceId: string): void {
  askPacer.forget(askPacerKey(channelId, authorDeviceId));
}

// ── Author ─────────────────────────────────────────────────────────────────

/** One answer per asking device and channel within this gap. The asker's own
 *  pacer never asks faster; a faster stream is not an honest asker. */
export const ANSWER_MIN_GAP_MS = 10_000;
/** Answers per minute over all askers together. */
export const ANSWER_MAX_PER_MINUTE = 30;

/** RAM-only bounds of the answer side. Exported for the check run. */
export class SenderKeyAnswerLimiter {
  private gate = 0;

  allow(askerDeviceId: string, channelId: string, now: number): boolean {
    if (!this.gate) this.gate = newGate('limiterNew', this);
    return skDo<boolean>('limiterAllow', { g: this.gate, asker: askerDeviceId, channel: channelId, now });
  }
}

let theLimiter: SenderKeyAnswerLimiter | null = null;
const answerLimiter = (): SenderKeyAnswerLimiter => (theLimiter ??= new SenderKeyAnswerLimiter());

export type SenderKeyAskVerdict =
  | 'answered'
  | 'malformed'
  | 'wrong-space'
  | 'no-space'
  | 'not-member'
  | 'no-channel'
  | 'not-reader'
  | 'not-mine'
  | 'no-own-key'
  | 'throttled';

/**
 * The author side. `askerDeviceId` MUST be the envelope's authenticated sender
 * (`encSender`), `envelopeSpaceId` the envelope's routing house — never values
 * out of the ask. Returns what happened, for the check run; the asker is never
 * told (S10 — a refusal would itself be information).
 */
export async function answerSenderKeyAsk(
  payload: unknown,
  ctx: { envelopeSpaceId: string; askerDeviceId: string; myDeviceId: string; now?: number },
  deps: {
    findSpace?: (spaceId: string) => Space | undefined;
    hasOwnKey?: (channelId: string) => boolean;
    distribute?: typeof distributeOwnSenderKey;
    limiter?: SenderKeyAnswerLimiter;
  } = {},
): Promise<SenderKeyAskVerdict> {
  // The house only when the ask has the form, names the envelope's house and a
  // real asker — the order of the web's checks, so a malformed ask reads no store.
  const pre = skAsk<{ verdict?: SenderKeyAskVerdict }>('answer', {
    payload: payload === undefined ? null : payload, envelope: ctx.envelopeSpaceId, asker: ctx.askerDeviceId, me: ctx.myDeviceId, space: null,
  });
  if (pre.verdict && pre.verdict !== 'no-space') return pre.verdict;
  const asker = ctx.askerDeviceId;
  const findSpace = deps.findSpace ?? ((id: string) => loadSpaces().find(s => s.id === id));
  const space = findSpace(ctx.envelopeSpaceId);
  const got = skAsk<{ verdict?: SenderKeyAskVerdict; key?: string }>('answer', {
    payload: payload === undefined ? null : payload, envelope: ctx.envelopeSpaceId, asker, me: ctx.myDeviceId,
    space: space ? { id: space.id, founderId: space.founderId, members: space.members, channels: space.channels, rooms: space.rooms } : null,
  });
  if (got.verdict) return got.verdict;
  const channelId = got.key!;
  // Whoever may not read a channel holds no key for it (the reconcile skips it).
  const hasOwnKey = deps.hasOwnKey ?? ((id: string) => !!loadOwnSenderKey(id));
  if (!hasOwnKey(channelId)) return 'no-own-key';
  const limiter = deps.limiter ?? answerLimiter();
  if (!limiter.allow(asker, channelId, ctx.now ?? Date.now())) return 'throttled';
  const distribute = deps.distribute ?? distributeOwnSenderKey;
  await distribute({
    myDeviceId: ctx.myDeviceId,
    spaceId: space!.id,
    channelId,
    memberIds: [asker],
  });
  return 'answered';
}
