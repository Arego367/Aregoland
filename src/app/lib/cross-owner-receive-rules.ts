// 5987c: the receiver's rules of a copy sealed for one member — what
// `cross-owner-delivery.ts` still decided by itself on the receiving side:
// which message is one and may be looked at, who may answer my own sending,
// who may send me a copy (`senderSharesSpace`), whose chunks count and when
// a copy is whole, the checks before filing and what the sender is answered,
// and a carried copy's gates and outcome. The device channel, the timers,
// the bytes, the keys and the cloud upload stay in that file; the rules are
// the core's (card 10 part `crossOwnerOutbox`,
// `core/src/cards/cloud/cross_owner_receive.rs`).

import { queryCard, CoreCard } from '@/app/lib/core/app-core';

export type XoFileCheck = 'go' | 'no_identity' | 'silent' | 'size_mismatch' | 'bad_blob';
export type XoCarried = 'filed' | 'no_cloud' | 'refused' | 'not-filed';

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { crossOwnerOutbox: q });
const text = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v) ?? null);

/** May a cross-owner message that came in be looked at? */
export function xoIncomingGate(a: { sender: string; me: string; meIn: string; msg: { deliveryId?: unknown; space_id?: unknown }; envelopeSpace?: string }): boolean {
  return ask({
    q: 'incomingGate', sender: a.sender, me: a.me, meIn: a.meIn,
    msg: a.msg ? text({ deliveryId: a.msg.deliveryId, space_id: a.msg.space_id }) : null,
    envelopeSpace: a.envelopeSpace ?? null,
  });
}

/** An answer while my own sending of the copy runs (to `running`): handed to it, dropped, or received as an offer to me. */
export function xoReplyRoute(a: { op: string; running: string | null; sender: string }): 'deliver' | 'drop' | 'receive' {
  return ask({ q: 'replyRoute', op: a.op, running: a.running, sender: a.sender });
}

/** May `sender` send me a copy from the house? Both members, the sender not removed (the roster facts are card 6's). */
export function xoShares(a: { spaceId: string; sender: string; me: string; meMember: boolean; senderMember: boolean; senderRemoved: boolean }): boolean {
  return ask({ q: 'shares', ...a });
}

/** Is the running transfer (its sender `running`) this sender's? */
export function xoTransferFrom(running: string | null, sender: string): boolean {
  return ask({ q: 'transferFrom', running, sender });
}

/** Every chunk up to the last one is there. */
export function xoChunksWhole(lastSeq: number | null, count: number): boolean {
  return ask({ q: 'chunksWhole', lastSeq, count });
}

/** The checks before a copy is filed, in their order (`silent`: no answer at all). */
export function xoFileCheck(a: { identity: boolean; shares: boolean; len: number; total: number; pwcv1: boolean }): XoFileCheck {
  return ask({ q: 'fileCheck', identity: a.identity, shares: a.shares, len: a.len, total: a.total, pwcv1: a.pwcv1 });
}

/** Sealed again for the page's identity when the house knows this device by another. */
export function xoReseal(house: string, me: string): boolean {
  return ask({ q: 'reseal', house, me });
}

/** Stored in the own cloud (`ack`), or the cloud is gone (`no_cloud`). */
export function xoFiled(stored: boolean): 'ack' | 'no_cloud' {
  return ask({ q: 'filed', stored });
}

/** What the sender is answered once the copy is whole: `ack`, a `fail` with the error, or nothing. */
export function xoFinalAnswer(out: string | null): 'ack' | 'fail' | 'none' {
  return ask({ q: 'finalAnswer', out });
}

/** A copy the sender's Nest carried: its gates before the offer is judged. */
export function xoCarriedGate(a: { me: string; sender: string; meIn: string; offer: unknown; size: number }): boolean {
  return ask({ q: 'carriedGate', me: a.me, sender: a.sender, meIn: a.meIn, offer: text(a.offer), size: a.size });
}

/** What a carried copy comes to after the offer's answer (`file`: file it now) and after the filing. */
export function xoCarriedAnswer(stage: 'offer' | 'file', answer: string | null): XoCarried | 'file' {
  return ask({ q: 'carriedAnswer', stage, answer });
}
