/**
 * MLS-Welcome-Outbox pro Peer-Room (380a).
 *
 * Pattern wie `absence-pending.ts`/`booking-pending.ts`: seit dem Teardown des
 * Server-Relays `/mls/welcome-relay` läuft die Welcome-Zustellung (Modul 6.27)
 * rein P2P über den DataChannel. Ist das Ziel-Gerät offline, landet das
 * `MlsWelcomeInner` in dieser Outbox und wird beim nächsten gemeinsamen
 * Online-Fenster nachgereicht (Flush beim `connected`-Status, siehe
 * use-p2p-handlers.ts; ein inhaltsfreier Weck-Ruf bringt den Empfänger online).
 *
 * Der Catch-up bleibt zusätzlich über den periodischen Mitgliedschafts-Abgleich
 * des Gründers abgesichert (`reconcileMlsMembershipForSpace`, 340c): ein Gerät
 * ohne Group-State wird beim nächsten Tick erneut per Welcome bedacht.
 */

import type { MlsWelcomeInner } from './welcome';
import { writeLocal, localKeyFamily, listLocalKeys } from "@/app/lib/local-store";
import { loadIdentity } from "@/app/auth/identity";
import { deriveRoomId } from "@/app/auth/share";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { enqueueOrder, loadOrders, removeOrders } from "@/app/lib/delivery-queue";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";
/*
 * 4018a: the outbox's stored text — one Welcome per house, a fresher one replacing the older — is the core's
 * (`core/src/cards/house/mls_group.rs`, card 6 6.141 part 11); the store and its key stay here.
 */

const PENDING_PREFIX = 'aregoland_mls_welcome_pending_';
// 4351e: the waiting welcomes travel to the own devices (pot
// `mls_welcome_pending`, {@link initWelcomePendingSync}) — any founder device
// delivers one while the device that made it is off.
const pendingKey = localKeyFamily(PENDING_PREFIX, { travels: "pot", pot: "mls_welcome_pending" });

export interface PendingWelcomeItem {
  /** Stabiler Dedupe-/Entfern-Schlüssel (ein Welcome je Raum). */
  key: string;
  inner: MlsWelcomeInner;
}

const stored = (roomId: string) => T(localStorage.getItem(PENDING_PREFIX + roomId) ?? undefined);

export function loadWelcomePending(roomId: string): PendingWelcomeItem[] {
  return houseRoles<PendingWelcomeItem[]>('welcomePendingLoad', { text: stored(roomId) });
}

/** Ein Welcome je Raum (`welcome:<spaceId>`): ein frischeres (neue Epoch) ersetzt das ältere. */
export function addWelcomePending(roomId: string, inner: MlsWelcomeInner): void {
  writeLocal(pendingKey(roomId), houseRoles<string>('welcomePendingAdd', { text: stored(roomId), inner: T(inner) }));
  mirrorWelcomes();
}

export function removeWelcomePending(roomId: string, key: string): void {
  const remaining = houseRoles<string | null>('welcomePendingRemove', { text: stored(roomId), key: T(key) });
  if (remaining === null) localStorage.removeItem(PENDING_PREFIX + roomId);
  else writeLocal(pendingKey(roomId), remaining);
  mirrorWelcomes();
}

// ── 4351e: the waiting welcomes on the own devices ─────────────────────────
//
// A welcome is the finished MLS message for ONE new device: it is sealed to
// that device's key package, so its bytes are the same whoever hands them
// over. A pair room carries my own device id and cannot travel, so each entry
// names its TARGET device instead; a sister device keeps it under its own room
// with that device (`deriveRoomId(me, target)`), joins that room, and the flush
// on `connected` (use-p2p-handlers.ts) sends it verbatim. The new device takes
// a welcome from the founder's device or a sibling in the founder's member
// entry (`judgeWelcomeSender`, 3510ac), so a sister founder device is a sender
// it already accepts. A welcome sent as a further identity (a founder who is in
// the house as a profile, 3301) stays on its device — that identity's room
// lives there only.

/** One waiting welcome as it travels. `at` = when this device first saw this state of it. */
export interface TravellingWelcome { target: string; key: string; inner: MlsWelcomeInner; at: string }
/** Fired when a sister's welcome was taken in: the room to join so the flush can send it. */
export const WELCOME_ADOPTED_EVENT = "aregoland-mls-welcome-adopted";

const POT_WELCOME = definePot<TravellingWelcome>("mls_welcome_pending");
const mirroredWelcomes = new Map<string, { text: string; at: string }>();
let welcomePotWired = false;
let adoptingWelcome = false;

/** The pot id of a waiting welcome. */
export function welcomePotId(w: Pick<TravellingWelcome, "target" | "key">): string {
  return `${w.target}|${w.key}`;
}

/** The waiting welcomes of the page's own rooms, by target (a profile's room stays out). */
function ownWelcomes(): Omit<TravellingWelcome, "at">[] {
  const me = loadIdentity()?.deviceId ?? "";
  if (!me) return [];
  const out: Omit<TravellingWelcome, "at">[] = [];
  for (const name of listLocalKeys(PENDING_PREFIX)) {
    const roomId = name.slice(PENDING_PREFIX.length);
    const parts = roomId.split(":");
    if (parts.length !== 2 || !parts.includes(me)) continue;
    const target = parts[0] === me ? parts[1] : parts[0];
    if (!target || target === me) continue;
    try {
      for (const item of loadWelcomePending(roomId)) out.push({ target, key: item.key, inner: item.inner });
    } catch { /* an unreadable room stays where it is */ }
  }
  return out;
}

/** The welcomes that travel, as they travel. */
export function travellingWelcomes(): TravellingWelcome[] {
  const now = new Date().toISOString();
  return ownWelcomes().map((w) => ({ ...w, at: mirroredWelcomes.get(welcomePotId(w))?.at ?? now }));
}

function mirrorWelcomes(): void {
  if (!welcomePotWired) return;
  const now = new Map(ownWelcomes().map((w) => [welcomePotId(w), w]));
  for (const [id, w] of now) {
    const text = JSON.stringify(w.inner);
    if (mirroredWelcomes.get(id)?.text === text) continue;
    const at = new Date().toISOString();
    mirroredWelcomes.set(id, { text, at });
    if (!adoptingWelcome) syncUpsert(POT_WELCOME, { ...w, at });
  }
  for (const id of [...mirroredWelcomes.keys()]) {
    if (now.has(id)) continue;
    mirroredWelcomes.delete(id);
    if (!adoptingWelcome) syncRemove(POT_WELCOME, id);
  }
}

/**
 * 4351e: a welcome a sister device holds. A welcome already held here for
 * the same target and house stays unless the sister's is of a later epoch
 * (the core keeps one per house, the fresher replacing the older). `true` =
 * taken in; then {@link WELCOME_ADOPTED_EVENT} names the room to join.
 */
export function adoptSiblingWelcome(w: TravellingWelcome): boolean {
  const me = loadIdentity()?.deviceId ?? "";
  if (!me || !w || typeof w.target !== "string" || !w.target || w.target === me || typeof w.key !== "string" || !w.key) return false;
  if (!w.inner || typeof w.inner !== "object" || typeof w.inner.welcome !== "string" || !w.inner.welcome) return false;
  const roomId = deriveRoomId(me, w.target);
  const here = loadWelcomePending(roomId).find((i) => i.key === w.key);
  if (here && Number(here.inner?.epoch) >= Number(w.inner.epoch)) return false;
  adoptingWelcome = true;
  try {
    addWelcomePending(roomId, w.inner);
    mirroredWelcomes.set(welcomePotId(w), { text: JSON.stringify(w.inner), at: typeof w.at === "string" && w.at ? w.at : new Date().toISOString() });
  } finally {
    adoptingWelcome = false;
  }
  const taken = loadWelcomePending(roomId).some((i) => i.key === w.key && Number(i.inner?.epoch) === Number(w.inner.epoch));
  if (taken && typeof window !== "undefined") {
    try { window.dispatchEvent(new CustomEvent(WELCOME_ADOPTED_EVENT, { detail: { roomId } })); } catch { /* noop */ }
  }
  return taken;
}

/** 4351e: a sister device delivered this welcome (or ended it). */
export function forgetSiblingWelcome(potId: string): boolean {
  const me = loadIdentity()?.deviceId ?? "";
  const cut = String(potId ?? "").indexOf("|");
  if (!me || cut <= 0) return false;
  const target = potId.slice(0, cut);
  const key = potId.slice(cut + 1);
  const roomId = deriveRoomId(me, target);
  if (!loadWelcomePending(roomId).some((i) => i.key === key)) return false;
  adoptingWelcome = true;
  try {
    removeWelcomePending(roomId, key);
  } finally {
    adoptingWelcome = false;
  }
  return !loadWelcomePending(roomId).some((i) => i.key === key);
}

/** 4351e: the waiting welcomes' pot at the device sync. Idempotent; called once at app start. */
export function initWelcomePendingSync(): void {
  if (welcomePotWired) return;
  welcomePotWired = true;
  const at = new Date().toISOString();
  for (const w of ownWelcomes()) mirroredWelcomes.set(welcomePotId(w), { text: JSON.stringify(w.inner), at });
  registerSyncPot<TravellingWelcome>({
    pot: POT_WELCOME,
    idOf: (w) => (w && typeof w.target === "string" && typeof w.key === "string" ? welcomePotId(w) : ""),
    updatedAtOf: (w) => (typeof w?.at === "string" ? w.at : ""),
    readState: () => travellingWelcomes(),
    applyUpsert: (w) => adoptSiblingWelcome(w),
    applyRemove: (id) => forgetSiblingWelcome(id),
  });
}

// ── 4354m: the MLS welcome my Nest carries ──────────────────────────────────
/**
 * 4354m — the MLS welcome my Nest carries (card 10 „The Nest sends for its
 * owner", card 6 6.27).
 *
 * A waiting welcome lives in its own outbox (`welcome-pending.ts`, pot
 * `mls_welcome_pending`), sealed whole on the Nest — the Nest cannot read it.
 * For the Nest to hand it on while all my devices are off, the welcome ALSO
 * stands as one order in the travelling pot `delivery_order`, family `relay`,
 * receipt `mls:<house>:<epoch>`: the order holds no welcome itself, only the
 * carry (`P2PManager.carryWelcomeForOwnNest`) — the welcome sealed to the
 * target device and signed by my device.
 *
 * The two stay in step:
 *  - parked when the welcome found no line; a fresher welcome for the same
 *    house replaces the order of the older epoch;
 *  - a direct send takes the order away (`dropWelcomeOrder`);
 *  - the Nest's receipt removes the order; the outbox then drops the welcome
 *    before its next send (`welcomeGoneViaNest`), so it is not sent twice.
 */
const WELCOME_ORDER_POT = "delivery_order";
const prefixOf = (spaceId: string) => `mls:${spaceId}:`;

/** The receipt of the order that carries this welcome. */
export function welcomeReceipt(inner: Pick<MlsWelcomeInner, "spaceId" | "epoch">): string {
  return `${prefixOf(inner.spaceId)}${Number(inner.epoch) || 0}`;
}

/** Park the order for this welcome (older epochs of the house go). Its receipt, or null. */
export function parkWelcomeOrder(target: string, inner: MlsWelcomeInner): string | null {
  if (!target || !inner?.spaceId) return null;
  const receipt = welcomeReceipt(inner);
  const older = loadOrders(target).filter((o) => o.receipt.startsWith(prefixOf(inner.spaceId)) && o.receipt !== receipt).map((o) => o.receipt);
  if (older.length) removeOrders(target, older);
  return enqueueOrder("relay", null, target, receipt, { source: "mls-welcome", spaceId: inner.spaceId, epoch: inner.epoch }) ? receipt : null;
}

/** The welcome went directly: its order goes. */
export function dropWelcomeOrder(target: string, inner: MlsWelcomeInner): void {
  if (!target || !inner?.spaceId) return;
  const receipt = welcomeReceipt(inner);
  if (loadOrders(target).some((o) => o.receipt === receipt)) removeOrders(target, [receipt]);
}

/** Did my Nest deliver this welcome (its order left with a receipt)? */
export function welcomeGoneViaNest(target: string, inner: MlsWelcomeInner): boolean {
  if (!target || !inner?.spaceId) return false;
  const receipt = welcomeReceipt(inner);
  if (loadOrders(target).some((o) => o.receipt === receipt)) return false;
  return tombstonedAt(WELCOME_ORDER_POT, `${target}|${receipt}`) > 0;
}
