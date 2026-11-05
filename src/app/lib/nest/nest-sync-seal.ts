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
 *                 item = { v: 2, s: sealed {pot, id, origin, item} }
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
 * Why merge stays on the Nest (card 10): moving it to the devices would make
 * every device pull every version of every entry; the stamp alone tells the
 * Nest which write is newer, and a stamp says no more than „something
 * changed then" — which the host sees anyway from when bytes arrive.
 */

import type { NestChangeEntry } from "@/app/lib/sync-engine";
import {
  nestRestSyncPot, nestRestSyncId, nestRestSyncSeal, nestRestSyncOpen, type NestRestKeys,
} from "@/app/lib/nest/nest-rest-crypto";

/** The pot the Nest reads by name (its carrier). */
export const CARRIER_POT = "delivery_order";
const CARRIER_FIELDS = ["target", "carry", "triesUntil", "attemptsBy"] as const;

interface SealedItem { v: 2; s: string; carrier?: Record<string, unknown> }
interface Inner { pot: string; id: string; origin?: string; item?: unknown }

/** Is this change's item sealed on a device (`{ v: 2, s }`)? */
export function isSealedSyncItem(item: unknown): item is SealedItem {
  return !!item && typeof item === "object" && (item as SealedItem).v === 2 && typeof (item as SealedItem).s === "string";
}

async function fields(keys: NestRestKeys, pot: string, id: string): Promise<{ potF: string; idF: string }> {
  return {
    potF: pot === CARRIER_POT ? CARRIER_POT : await nestRestSyncPot(keys, pot),
    idF: await nestRestSyncId(keys, pot, id),
  };
}

/** One local change as the Nest keeps it. */
export async function sealSyncChange(keys: NestRestKeys, c: NestChangeEntry): Promise<NestChangeEntry> {
  const { potF, idF } = await fields(keys, c.pot, c.id);
  const inner: Inner = c.op === "remove"
    ? { pot: c.pot, id: c.id }
    : { pot: c.pot, id: c.id, ...(c.origin ? { origin: c.origin } : {}), item: c.item };
  const item: SealedItem = { v: 2, s: await nestRestSyncSeal(keys, potF, idF, inner) };
  if (c.op === "upsert" && c.pot === CARRIER_POT && c.item && typeof c.item === "object") {
    const o = c.item as Record<string, unknown>;
    const carrier: Record<string, unknown> = {};
    for (const f of CARRIER_FIELDS) if (o[f] !== undefined) carrier[f] = o[f];
    item.carrier = carrier;
  }
  return {
    pot: potF, id: idF, op: c.op, updatedAt: c.updatedAt,
    ...(c.deletedAt !== undefined ? { deletedAt: c.deletedAt } : {}),
    item,
  };
}

/** Each slot's higher try count (the carrier counts in its own slot on the Nest). */
function mergeAttempts(a: unknown, b: unknown): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  for (const src of [a, b]) {
    if (!src || typeof src !== "object") continue;
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) out[k] = Math.max(out[k] ?? 0, v);
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * One change as the Nest answered it, opened: the real pot, id, origin and
 * entry. null when it does not open (another Nest's keys, moved to another
 * row, changed) — it is left out. A row from before (`legacy: true`) comes
 * back as it is.
 */
export async function openSyncChange(keys: NestRestKeys, c: NestChangeEntry): Promise<(NestChangeEntry & { legacy?: boolean }) | null> {
  if (!c || typeof c.pot !== "string" || typeof c.id !== "string") return null;
  if (!isSealedSyncItem(c.item)) {
    // A row from before 4307j (plain on the Nest): its pot is a real name, never a tag.
    if (/^[0-9a-f]{64}$/.test(c.pot)) return null;
    return { ...c, legacy: true };
  }
  const inner = await nestRestSyncOpen<Inner>(keys, c.pot, c.id, c.item.s);
  if (!inner || typeof inner.pot !== "string" || typeof inner.id !== "string") return null;
  // The row must be the one of this entry (the AAD binds it; this says so in names).
  const { potF, idF } = await fields(keys, inner.pot, inner.id);
  if (potF !== c.pot || idF !== c.id) return null;
  if (c.op === "remove") {
    return { pot: inner.pot, id: inner.id, op: "remove", updatedAt: c.updatedAt, ...(c.deletedAt !== undefined ? { deletedAt: c.deletedAt } : {}) };
  }
  let item = inner.item;
  if (inner.pot === CARRIER_POT && item && typeof item === "object" && c.item.carrier) {
    const attempts = mergeAttempts((item as Record<string, unknown>).attemptsBy, c.item.carrier.attemptsBy);
    if (attempts) item = { ...(item as Record<string, unknown>), attemptsBy: attempts };
  }
  return { pot: inner.pot, id: inner.id, op: "upsert", updatedAt: c.updatedAt, ...(inner.origin ? { origin: inner.origin } : {}), item };
}
