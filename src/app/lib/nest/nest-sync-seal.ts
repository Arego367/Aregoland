/**
 * The Nest's sync store, sealed at rest (4307j; card 10 „Nest — content
 * sealed at rest", format `core/src/formats/nest_rest.rs` „sync store").
 *
 * The Nest may run on a rented server: it must learn nothing of the pots the
 * account's devices share through it (calendar, contacts, lists, …). So every
 * entry leaves this device sealed with a key from the Nest's rest secret R
 * (`nest-rest-secret.ts` — not the account secret, which rotates):
 *
 *   on the Nest   pot = tag of the pot's name, id = tag of (pot, id),
 *                 item = { v: 2, s: sealed {v: 3, pot, id, op, at, origin, item} }
 *                 (5128b: op and stamp `at` inside too — the host cannot
 *                 turn an upsert into a removal or move a stamp)
 *   clear         updatedAt (and deletedAt) — the Nest still merges
 *                 last-write-wins and keeps the deletion notes; a remove's
 *                 `s` seals {pot, id}, so a device pulling it knows which
 *                 entry went
 *
 * The one pot the Nest itself reads, `delivery_order` (its carrier,
 * `daemon/nest/nest-carrier.js`), keeps its name and a clear `carrier` part:
 * target, carry (already sealed to the target device), triesUntil,
 * attemptsBy. The carrier counts its tries there; this device takes the
 * higher count of each slot.
 *
 * 5706: at a CHILD'S PLACE on a guardian's Nest (the guardian is root on the
 * host) every row but the carrier's stands under the one pot field `child`,
 * so the rows cannot be grouped by pot, and the clear stamps keep only the
 * hour; the exact stamp is the sealed `at`, and an opened entry carries it.
 * The Nest says so (`child: true` in its sync answers). 5718: there the
 * sealed entry is also padded (a last field `pad` of spaces) to 1, 4, 16 or
 * 64 KiB, larger to the next 64 KiB — as the Nest's kept mail (5672) — so a
 * row's length does not tell a contact from a calendar row; opening drops it.
 *
 * Why merge stays on the Nest (card 10): moving it to the devices would make
 * every device pull every version of every entry; the stamp alone tells the
 * Nest which write is newer, and a stamp says no more than „something
 * changed then" — which the host sees anyway from when bytes arrive.
 */

import type { NestChangeEntry } from "@/app/lib/sync-engine";
import { CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";
import {
  nestRestSyncPot, nestRestSyncId, nestRestSyncSeal, nestRestSyncOpen, type NestRestKeys,
} from "@/app/lib/nest/nest-rest-crypto";

// 4459h: the rules are card 10's part `nestSeal` (cards module); this file
// keeps the seals and tags (`nest-rest-crypto.ts`).
const ask = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestSeal: { q, ...args } });
const jt = (v: unknown): string => JSON.stringify(v ?? null);

/** The pot the Nest reads by name (its carrier). */
export const CARRIER_POT = "delivery_order";

interface SealedItem { v: 2; s: string; carrier?: Record<string, unknown> }
interface Inner { pot: string; id: string; origin?: string; item?: unknown }

/** Is this change's item sealed on a device (`{ v: 2, s }`)? Asked once the cards module stands (after the Nest's keys). */
export function isSealedSyncItem(item: unknown): item is SealedItem {
  return ask<boolean>("sealed", { item: jt(item) });
}

/** 5706: the one pot field of every row at a child's place (core `CHILD_POT`). */
export const CHILD_POT = "child";

async function fields(keys: NestRestKeys, pot: string, id: string, child = false): Promise<{ potF: string; idF: string }> {
  // 5706: at a child's place the core names the field (`child`, the carrier's pot by name).
  const named = child
    ? ask<string | null>("potField", { pot: String(pot), child })
    : ask<boolean>("potPlain", { pot: String(pot) }) ? CARRIER_POT : null;
  return {
    potF: named ?? await nestRestSyncPot(keys, pot),
    idF: await nestRestSyncId(keys, pot, id),
  };
}

/**
 * 5719: at a child's place the number of rows under `child` stands at a
 * multiple of 256 (`daemon/nest/sync-store.js` CHILD_ROW_BUCKET); the Nest
 * says how many are missing (`fill`) and a device of the child makes them up
 * with filler rows: an entry of this pot under a random id, sealed and padded
 * like any other (the Nest cannot tell them apart), dropped again on open.
 */
export const FILLER_POT = "nest_filler";
/** At most this many fillers in one go (one bucket: a fresh place misses all of it). */
export const FILLER_MAX = 256;

/** `n` filler entries (at most FILLER_MAX), to be sealed in the child's form. */
export function fillerChanges(n: number): NestChangeEntry[] {
  const count = Number.isSafeInteger(n) ? Math.min(Math.max(n, 0), FILLER_MAX) : 0;
  const at = new Date().toISOString();
  const out: NestChangeEntry[] = [];
  for (let i = 0; i < count; i++) out.push({ pot: FILLER_POT, id: crypto.randomUUID(), op: "upsert", updatedAt: at, item: {} } as NestChangeEntry);
  return out;
}

/** One local change as the Nest keeps it (5706: `child` — in the form of a child's place). */
export async function sealSyncChange(keys: NestRestKeys, c: NestChangeEntry, opts: { child?: boolean } = {}): Promise<NestChangeEntry> {
  await whenCards();
  const { potF, idF } = await fields(keys, c.pot, c.id, opts.child === true);
  // 5718: at a child's place the core pads the entry to its size bucket.
  const inner = JSON.parse(ask<string>("sealInner", opts.child === true ? { c: jt(c), child: true } : { c: jt(c) })) as Inner;
  const sealed = await nestRestSyncSeal(keys, potF, idF, inner);
  return JSON.parse(ask<string>("sealOut", { c: jt(c), potF, idF, s: sealed })) as NestChangeEntry;
}

/**
 * One change as the Nest answered it, opened: the real pot, id, origin and
 * entry. null when it does not open (another Nest's keys, moved to another
 * row, changed) — it is left out. 5128: so is a plain row — nothing says an
 * account device wrote it; the rows from before 4307j come only through the
 * one reseal (`resealPlain` in `nest-sync-bridge.ts`), sealed.
 *
 * 5128b: an entry seals its op and stamp too (inner `v: 3`); one whose clear
 * op or stamp is not what it sealed is left out. An entry sealed before that
 * binds nothing: its removal is left out, its upsert opens only with
 * `oldOk` (until this device's rebind pass for this Nest ran) and says
 * `old: true`.
 */
export async function openSyncChange(keys: NestRestKeys, c: NestChangeEntry, opts: { oldOk?: boolean } = {}): Promise<(NestChangeEntry & { old?: true }) | null> {
  await whenCards();
  const plan = JSON.parse(ask<string>("openPlan", { c: jt(c) })) as { do: "drop" | "open" };
  if (plan.do !== "open") return null;
  const inner = await nestRestSyncOpen<Inner>(keys, c.pot, c.id, (c.item as SealedItem).s);
  if (!ask<boolean>("innerOk", { inner: jt(inner) })) return null;
  // The row must be the one of this entry (the AAD binds it; this says so in names).
  const { potF, idF } = await fields(keys, (inner as Inner).pot, (inner as Inner).id, c.pot === CHILD_POT);
  const out = ask<string | null>("openOut", { c: jt(c), inner: jt(inner), potF, idF, oldOk: opts.oldOk === true });
  return out === null ? null : (JSON.parse(out) as NestChangeEntry & { old?: true });
}
