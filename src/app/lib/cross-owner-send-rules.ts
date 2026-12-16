// 5987b: the sender's rules of a copy sealed for one member — what
// `cross-owner-delivery.ts` decided by itself until then: when a try starts,
// where its bytes come from, which answers end a wait and what each comes to,
// whether a copy travels to the own devices and the own Nest carries it (its
// receipt, deadline and second put), when a carried copy counts as delivered,
// and what a flush takes. The device channel, the timers, the bytes and the
// stores stay in that file; the rules are the core's (card 10 part
// `crossOwnerOutbox`, `core/src/cards/cloud/cross_owner_send.rs`).

import { queryCard, CoreCard } from '@/app/lib/core/app-core';

export type XoStage = 'offer' | 'stream';
export type XoResult = 'sent' | 'queued_offline' | 'no_cloud';
export type XoReply = { op: string; reason?: unknown; error?: unknown } | null;
/** What an answer comes to: stream the chunks, or done with a result and what happens to the parked copy. */
export interface XoVerdict { next: 'stream' | 'done'; result: XoResult | null; outbox: 'remove' | 'noCloud' | 'keep' }

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { crossOwnerOutbox: q });
const text = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v) ?? null);

/** May a try start? Never to an empty target, this device under either id, or while one runs for the copy. */
export function xoMayAttempt(a: { target: string; me: string; meIn: string; running: boolean }): boolean {
  return ask({ q: 'mayAttempt', target: a.target, me: a.me, meIn: a.meIn, running: a.running });
}

/** Does the parked copy name bytes on this device (IndexedDB or inline)? */
export function xoHoldsBytes(item: { blobInIdb?: unknown; blobB64?: unknown }): boolean {
  return ask({ q: 'holdsBytes', item: text({ blobInIdb: item.blobInIdb, blobB64: item.blobB64 }) });
}

/** The own bytes; else a copy from an own device (no bytes named) is rebuilt; else its bytes are missing. */
export function xoBytesWay(a: { own: boolean; holds: boolean }): 'own' | 'rebuild' | 'missing' {
  return ask({ q: 'bytesWay', own: a.own, holds: a.holds });
}

/** A rebuilt copy is used only at the parked length. */
export function xoRebuiltFits(len: number, total: number): boolean {
  return ask({ q: 'rebuiltFits', len, total });
}

/** Does this answer end the wait for the offer (accept, reject, ack) or for the chunks (ack, fail, cancel)? */
export function xoReplySettles(stage: XoStage, op: string): boolean {
  return ask({ q: 'replySettles', stage, op });
}

/** What an answer (or none) comes to. */
export function xoReplyVerdict(stage: XoStage, reply: XoReply): XoVerdict {
  const v = ask<XoVerdict>({ q: 'replyVerdict', stage, reply: reply ? text({ op: reply.op, reason: reply.reason, error: reply.error }) : null });
  return { next: v.next, result: v.result, outbox: v.outbox };
}

export function xoChunkLast(seq: number, chunks: number): boolean {
  return ask({ q: 'chunkLast', seq, chunks });
}

/** May a parked copy travel to the own devices? Not one of a house joined as a further identity. */
export function xoTravels(a: { spaceId: string; me: string; meIn: string }): boolean {
  return ask({ q: 'travels', spaceId: a.spaceId, me: a.me, meIn: a.meIn });
}

/** May my Nest carry this copy? A travelling, pending copy for another device. */
export function xoCarryMay(a: { travels: boolean; status: string; target: string; me: string }): boolean {
  return ask({ q: 'carryMay', travels: a.travels, status: a.status, target: a.target, me: a.me });
}

/** The receipt of the order that carries a copy. */
export function xoCarryReceipt(deliveryId: string): string {
  return ask({ q: 'carryReceipt', id: deliveryId });
}

/** The carried order's deadline: the outbox's 30 days from the parking. */
export function xoCarryDeadline(queuedAt: unknown, now: number): number {
  return ask({ q: 'carryDeadline', queuedAt: text(queuedAt), now });
}

/** When the first put of a carried copy's bytes failed, the second follows after this. */
export function xoCarryRetryMs(): number {
  return ask({ q: 'carryRetryMs' });
}

/** My Nest delivered the copy: its order gone and tombstoned. */
export function xoCarryDone(a: { recipient: string; hasOrder: boolean; tombstonedAt: number }): boolean {
  return ask({ q: 'carryDone', recipient: a.recipient, hasOrder: a.hasOrder, tombstonedAt: a.tombstonedAt });
}

/** Does a flush for the device `online` (none: every copy) take this recipient's copy? */
export function xoFlushTakes(recipient: string, online?: string): boolean {
  return ask({ q: 'flushTakes', recipient, online: online ?? null });
}

/** Does a flush lay missing carries? Only the whole one. */
export function xoFlushCarries(online?: string): boolean {
  return ask({ q: 'flushCarries', online: online ?? null });
}
