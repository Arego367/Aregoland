// 5986d: the rules of the Welcome outbox around its stored text
// (`welcome-pending.ts`, 4351e/4354m): which waiting Welcomes travel to the
// own devices and under which pot id, what the mirror upserts and removes,
// when a sister's Welcome is taken in (the later epoch wins), and the Nest
// order that carries a Welcome (its receipt `mls:<house>:<epoch>`, the older
// epochs it replaces). The stores, the identity and the pot stay in
// `welcome-pending.ts`; the decisions are the core's
// (`core/src/cards/house/mls_welcome_travel.rs`, asked as house roles).

import { houseRoles, houseText as T } from '@/app/lib/core/house-core';

/** The other device of a pair room `a:b` that holds `me` — the Welcome's target; `null` = the room does not travel. */
export function welcomeTravelTarget(roomId: string, me: string): string | null {
  return houseRoles<string | null>('welcomeTravelTarget', { roomId: T(roomId), me: T(me) }) ?? null;
}

/** The pot id of a waiting Welcome: `<target>|<key>`. */
export function welcomePotId(target: string, key: string): string {
  return houseRoles<string>('welcomePotId', { target: T(target), key: T(key) });
}

/** A pot id back as its target and key; `null` = none (no own device id, no target). */
export function welcomePotSplit(potId: string, me: string): { target: string; key: string } | null {
  return houseRoles<{ target: string; key: string } | null>('welcomePotSplit', { potId: T(potId), me: T(me) }) ?? null;
}

/** What the mirror sends: the ids whose Welcome is new or changed (`upsert`), the ids gone (`remove`). */
export function welcomeMirrorDiff(now: Array<[string, string]>, mirrored: Array<[string, string]>): { upsert: string[]; remove: string[] } {
  return houseRoles<{ upsert: string[]; remove: string[] }>('welcomeMirrorDiff', { now: T(now), mirrored: T(mirrored) });
}

/** A sister's Welcome in a form this device takes: a target that is not me, a key, a Welcome text. */
export function welcomeAdoptShape(me: string, w: unknown): boolean {
  return houseRoles<boolean>('welcomeAdoptShape', { me: T(me), w: T(w) });
}

/** Whether a sister's Welcome of `epoch` is taken in over what is held here: none held, or a later epoch. */
export function welcomeAdoptNewer(items: Array<{ key: string; inner?: { epoch?: unknown } }>, key: string, epoch: unknown): boolean {
  return houseRoles<boolean>('welcomeAdoptNewer', { items: T(items), key: T(key), epoch: T(epoch) });
}

/** Whether the outbox holds the Welcome `key` — of that `epoch`, when one is named. */
export function welcomeHeld(items: Array<{ key: string; inner?: { epoch?: unknown } }>, key: string, epoch?: { epoch: unknown }): boolean {
  return houseRoles<boolean>('welcomeHeld', { items: T(items), key: T(key), epoch: T(epoch) });
}

/** The receipt of the Nest order that carries a Welcome: `mls:<house>:<epoch>`. */
export function welcomeReceipt(inner: { spaceId: string; epoch?: unknown }): string {
  return houseRoles<string>('welcomeReceipt', { inner: T({ spaceId: inner.spaceId, epoch: inner.epoch }) });
}

/**
 * The Nest order of a Welcome to `target`, against the receipts of the
 * target's orders: its receipt, whether it is held, the older epochs of the
 * same house it replaces, and the tombstone id of the order once the Nest
 * delivered it. `null` = no order (no target, no house).
 */
export function welcomeOrder(target: string, inner: { spaceId?: string; epoch?: unknown } | null | undefined, receipts: string[]): {
  receipt: string;
  held: boolean;
  older: string[];
  tombstone: string;
} | null {
  return houseRoles<{ receipt: string; held: boolean; older: string[]; tombstone: string } | null>('welcomeOrder', { target: T(target), inner: T(inner && { spaceId: inner.spaceId, epoch: inner.epoch }), receipts: T(receipts) }) ?? null;
}
