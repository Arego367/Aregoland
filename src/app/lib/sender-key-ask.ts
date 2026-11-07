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
//     house sync (`sendSpaceSync`, libsignal 1:1 envelope). Fire-and-forget: an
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
//   * **S17** — who asks is the libsignal-authenticated sender of the envelope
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
import { loadSpaces, memberHasDevice, filterRoomsForRecipient, type Space } from './spaces-domain';
import { loadOwnSenderKey } from './sender-keys';
import { distributeOwnSenderKey, memberCanReadChannel, type SenderKeyChannel } from './sender-key-distribution';
import { isSpaceReportMessage } from './space-report-send';
import { isSpaceLeaveMessage } from './space-leave-sync';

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
const MAX_ID_CHARS = 200;
const ASK_FIELDS = new Set(['kind', 'v', 'space_id', 'channel_id']);

/** Discriminator only — the house-sync branch routes on it. */
export function isSenderKeyAskMessage(payload: unknown): boolean {
  return !!payload && typeof payload === 'object'
    && (payload as { kind?: unknown }).kind === SENDER_KEY_ASK_KIND;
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
  return isSpaceReportMessage(payload) || isSenderKeyAskMessage(payload) || isSpaceLeaveMessage(payload);
}

/** The shape check at the entry (S13). `null` = not an ask we read. */
export function parseSenderKeyAsk(payload: unknown): SenderKeyAskMessage | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const p = payload as Record<string, unknown>;
  if (p.kind !== SENDER_KEY_ASK_KIND || p.v !== 1) return null;
  for (const k of Object.keys(p)) if (!ASK_FIELDS.has(k)) return null;
  const okId = (x: unknown): x is string =>
    typeof x === 'string' && x.length > 0 && x.length <= MAX_ID_CHARS;
  if (!okId(p.space_id) || !okId(p.channel_id)) return null;
  return { kind: SENDER_KEY_ASK_KIND, v: 1, space_id: p.space_id, channel_id: p.channel_id };
}

// ── Asker ──────────────────────────────────────────────────────────────────

/** First re-ask after this long, doubling up to the cap. */
export const ASK_FIRST_GAP_MS = 15_000;
/** Longest a reader waits between two asks while the channel is open — and so
 *  the longest the key stays missing after the author came online. */
export const ASK_MAX_GAP_MS = 120_000;
/** Most pairs the pacer remembers; the oldest one gives way. */
const PACER_MAX_ENTRIES = 256;

/**
 * When to ask again. Keyed per channel and author device; the gap doubles from
 * `ASK_FIRST_GAP_MS` to `ASK_MAX_GAP_MS`, so an author that stays offline costs
 * one ask every two minutes and not a stream. Module-level on purpose: a
 * rebuilt channel line must not start the doubling over.
 */
export class SenderKeyAskPacer {
  private readonly entries = new Map<string, { at: number; gap: number }>();

  /** True = ask now (and the next ask is booked). */
  due(key: string, now: number): boolean {
    const e = this.entries.get(key);
    if (e && now < e.at) return false;
    const gap = e ? Math.min(e.gap * 2, ASK_MAX_GAP_MS) : ASK_FIRST_GAP_MS;
    this.entries.delete(key);
    this.entries.set(key, { at: now + gap, gap });
    while (this.entries.size > PACER_MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value as string;
      this.entries.delete(oldest);
    }
    return true;
  }

  /** Earliest moment one of `keys` is due again; `null` if none is booked. */
  nextDue(keys: readonly string[]): number | null {
    let min: number | null = null;
    for (const k of keys) {
      const e = this.entries.get(k);
      if (e && (min === null || e.at < min)) min = e.at;
    }
    return min;
  }

  /** The key arrived (or the author is gone): start over next time. */
  forget(key: string): void {
    this.entries.delete(key);
  }
}

const askPacer = new SenderKeyAskPacer();

export function askPacerKey(channelId: string, authorDeviceId: string): string {
  return `${channelId}\n${authorDeviceId}`;
}

/** Most authors one scan asks — a channel with more missing keys than this
 *  asks the rest on the next round. */
const MAX_ASKS_PER_SCAN = 16;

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
  const targets = Array.from(new Set(args.authorDeviceIds)).filter(id =>
    !!id && id !== args.myDeviceId && id !== 'aregoland'
    && (args.space.members ?? []).some(m => memberHasDevice(m, id)));
  const keys: string[] = [];
  let asked = 0;
  for (const target of targets) {
    const key = askPacerKey(args.channelId, target);
    keys.push(key);
    if (asked >= MAX_ASKS_PER_SCAN) continue;
    if (!askPacer.due(key, now)) continue;
    asked++;
    const msg: SenderKeyAskMessage = {
      kind: SENDER_KEY_ASK_KIND, v: 1, space_id: args.space.id, channel_id: args.channelId,
    };
    try { await send(target, msg); } catch { /* offline — the pacer asks again */ }
  }
  // 3510ee: the house's node, on the same pacer (one ask per node and channel).
  if (targets.length) {
    const nodeKey = askPacerKey(args.channelId, `node:${args.space.id}`);
    keys.push(nodeKey);
    if (askPacer.due(nodeKey, now)) {
      try { await (args.askNodes ?? askHouseNodesForSenderKeys)(args.space.id, args.channelId, targets.slice(0, MAX_ASKS_PER_SCAN), args.myDeviceId); } catch { /* the pacer asks again */ }
    }
  }
  return askPacer.nextDue(keys);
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
const ANSWER_MEMORY_MAX = 512;

/** RAM-only bounds of the answer side. Exported for the check run. */
export class SenderKeyAnswerLimiter {
  private readonly last = new Map<string, number>();
  private window: number[] = [];

  allow(askerDeviceId: string, channelId: string, now: number): boolean {
    this.window = this.window.filter(t => now - t < 60_000);
    if (this.window.length >= ANSWER_MAX_PER_MINUTE) return false;
    const key = `${askerDeviceId}\n${channelId}`;
    const prev = this.last.get(key);
    if (prev !== undefined && now - prev < ANSWER_MIN_GAP_MS) return false;
    this.last.delete(key);
    this.last.set(key, now);
    while (this.last.size > ANSWER_MEMORY_MAX) {
      const oldest = this.last.keys().next().value as string;
      this.last.delete(oldest);
    }
    this.window.push(now);
    return true;
  }
}

const answerLimiter = new SenderKeyAnswerLimiter();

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

/** Every channel of the house as the asking device may see it: the house's
 *  own channels, and the channels of the rooms that device may see. */
function channelVisibleTo(space: Space, askerDeviceId: string, channelId: string): SenderKeyChannel | null {
  const house = (space.channels ?? []).find(ch => ch.id === channelId);
  if (house) return house;
  // A room channel additionally needs the room: the org tree's visibility, the
  // same filter the house sync applies before a room reaches that device.
  for (const room of filterRoomsForRecipient(space.rooms, askerDeviceId, space.members, space.founderId)) {
    const ch = (room.channels ?? []).find(c => c.id === channelId);
    if (ch) return ch;
  }
  return null;
}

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
  const ask = parseSenderKeyAsk(payload);
  if (!ask) return 'malformed';
  if (ask.space_id !== ctx.envelopeSpaceId) return 'wrong-space';
  const asker = ctx.askerDeviceId;
  if (!asker || asker === ctx.myDeviceId || asker === 'aregoland') return 'not-member';
  const findSpace = deps.findSpace ?? ((id: string) => loadSpaces().find(s => s.id === id));
  const space = findSpace(ctx.envelopeSpaceId);
  if (!space) return 'no-space';
  const askerMember = (space.members ?? []).find(m => memberHasDevice(m, asker));
  if (!askerMember) return 'not-member';
  const me = (space.members ?? []).find(m => memberHasDevice(m, ctx.myDeviceId));
  const channel = channelVisibleTo(space, asker, ask.channel_id);
  if (!channel) return 'no-channel';
  if (!memberCanReadChannel(askerMember, channel)) return 'not-reader';
  // Whoever may not read a channel holds no key for it (the reconcile skips it).
  if (!me || !memberCanReadChannel(me, channel)) return 'not-mine';
  const hasOwnKey = deps.hasOwnKey ?? ((id: string) => !!loadOwnSenderKey(id));
  if (!hasOwnKey(channel.id)) return 'no-own-key';
  const limiter = deps.limiter ?? answerLimiter;
  if (!limiter.allow(asker, channel.id, ctx.now ?? Date.now())) return 'throttled';
  const distribute = deps.distribute ?? distributeOwnSenderKey;
  await distribute({
    myDeviceId: ctx.myDeviceId,
    spaceId: space.id,
    channelId: channel.id,
    memberIds: [asker],
  });
  return 'answered';
}
