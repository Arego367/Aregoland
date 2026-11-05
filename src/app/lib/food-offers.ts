/**
 * The group area „Essen" (0.1.107, card 11): meals offered in a Kreis group —
 * with or without a recipe, a day if given, who cooks and who eats along — and
 * recipes sent from Kochen („Rezept schicken", `kind: "recipe"`), which the
 * others read and take over.
 * Modelled on „Wer bringt was" (`bring-list.ts`, 11.19) and transported the
 * same way: one package carries the whole offer, it travels only P2P to the
 * group's member devices and through the distributor to my own devices, never
 * via the server.
 *
 * Merge per field and per person (LWW on each stamp):
 *  - title, day, recipe and deleting — only the author (`createdBy`, by
 *    account), stamped `contentUpdatedAt` / `deletedAt`;
 *  - „Wer kocht?" — anyone may take an open offer for THEMSELVES; releasing it
 *    („doch nicht") only the cook or the author; stamped `cookUpdatedAt`;
 *  - „Ich ess mit" — one mark per device, each only their own (`eaters`).
 * A member's package that tries anything else is dropped field by field, like
 * a claim on a bring item that is not the sender's.
 *
 * Card 11 (3956d): the record `aregoland_food_offers`, the readers, the own
 * writers, the cleaning of an offer from the wire, the merge with the author
 * rule and the receipt's questions run in the core (`core/src/cards/circle/
 * food.rs`, cards module); the functions here are adapters. The events, the
 * ids, `eatersOf` and `foodRecipeOf` (views over a record the screen holds,
 * Kochen's recipe in the offer's form), the distributor's pot with its stamp,
 * the outgoing wire form, who is a member of the group and the pending queues
 * per line stay here. Nothing here calls the core while modules load.
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { foodOfferWithOwnNameGated, groupAudience } from "@/app/lib/own-name-gate";
import { audienceRecipients } from "@/app/lib/item-audience";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
import { loadCircleQueue, writeCircleQueue, circleQueueRooms, moveLegacyCircleQueue } from "@/app/lib/circle-pot";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { circleAct, circleAsk, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";
import { servingsOf } from "@/app/lib/cooking";
import type { Recipe } from "@/app/types";

export interface FoodIngredient {
  name: string;
  amount?: string;
}

/** The recipe an offer carries, so the others can read it and take it into their Kochen. */
export interface FoodRecipe {
  ingredients: FoodIngredient[];
  steps: string[];
  servings?: number;
}

export interface FoodEater {
  deviceId: string;
  name?: ShareableName;
  /** `false` = took it back („Ich ess mit" off again). */
  on: boolean;
  updatedAt: string;
}

export interface FoodOffer {
  id: string;
  groupId: string;
  /**
   * `recipe` = „Rezept schicken": the recipe only, to read and take over — no
   * day, no cook, no eaters. Missing = an offer. Set once by the author.
   */
  kind?: "recipe";
  title: string;
  /** `YYYY-MM-DD`, or missing = „Ohne Tag". */
  day?: string;
  recipe?: FoodRecipe;
  /** Stamp of title, day and recipe — the author's fields. */
  contentUpdatedAt: string;
  cookDeviceId?: string;
  cookName?: ShareableName;
  cookUpdatedAt: string;
  eaters: FoodEater[];
  createdBy: string;
  createdByName?: ShareableName;
  createdAt: string;
  deleted?: boolean;
  deletedAt?: string;
  /**
   * The members ticked in „… zuweisen" (4115t, wire ids) — the only ones the
   * item travels to; missing = the whole group. Set once at creation: the
   * core keeps the one stored first (`area.rs`).
   */
  audience?: string[];
}

/**
 * The cap (200, removal marks trimmed first, an own offer above it refused),
 * the tombstone age and the wire limits are the core's (`food.rs`).
 */
export const FOOD_KEY = localKey("aregoland_food_offers", { travels: "pot", pot: "food_offer" });
/** Exported for `storage-watch-keys.ts` (0.48). */
export const FOOD_PENDING_PREFIX = "aregoland_food_pending_";
const PENDING_PREFIX = FOOD_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Bis 4348 die Warteschlange je Leitung für „Essen“-Angebote an Mitglieder — seitdem liegt sie im reisenden Topf (`circle-pot.ts`); der alte Schlüssel wird beim Start einmal dorthin gehoben und gelöscht.",
});
const POT_FOOD = definePot<FoodOffer>("food_offer");

export const FOOD_EVENT = "aregoland-food-changed";
export const FOOD_SEND_EVENT = "aregoland-send-food-offer";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(FOOD_EVENT)); } catch { /* noop */ }
}

function readAll(): FoodOffer[] {
  return JSON.parse(circleRead<string>("food", { q: "list" })) as FoodOffer[];
}

function rid(): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `food-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Visible offers of a group: not deleted, by day („Ohne Tag" last), then newest first. */
export function loadFoodOffers(groupId: string): FoodOffer[] {
  return JSON.parse(circleRead<string>("food", { q: "load", groupId })) as FoodOffer[];
}

/** For the area's activity signal. */
export function foodOfferCount(groupId: string): number {
  return circleRead<number>("food", { q: "count", groupId });
}

/** Who eats along right now. */
export function eatersOf(offer: FoodOffer): FoodEater[] {
  return offer.eaters.filter((e) => e.on);
}

/** Stored first, then announced (1409g): the caller fans the return out to the group. */
function written(made: string | null): FoodOffer | null {
  if (made === null) return null;
  notify();
  return JSON.parse(made) as FoodOffer;
}

/** The input and `me` as the core takes them (each member as JSON text). */
function inputOf(input: FoodOfferInput, me: { deviceId: string; name: ShareableName }) {
  return {
    title: input.title, day: jsonOrNull(input.day), recipe: jsonOrNull(input.recipe), iCook: !!input.iCook,
    kind: jsonOrNull(input.kind), deviceId: jsonOrNull(me.deviceId), name: jsonOrNull(me.name),
  };
}

export interface FoodOfferInput {
  title: string;
  day?: string;
  recipe?: FoodRecipe;
  /** „Ich koche" (true) or „Noch offen — wer mag?" (false). */
  iCook: boolean;
  /** „Rezept schicken" — see {@link FoodOffer.kind}. */
  kind?: "recipe";
  /** {@link FoodOffer.audience} — read at creation only; a change keeps the first. */
  audience?: string[];
}

/** „Essen anbieten" — returns the wire form for the fan-out, `null` when not stored. */
export function createFoodOffer(groupId: string, input: FoodOfferInput, me: { deviceId: string; name: ShareableName }): FoodOffer | null {
  // The id is drawn where the code drew it: after the title and the recipe check.
  if (!input.title.trim()) return null;
  if (input.kind === "recipe" && !input.recipe) return null;
  return written(circleAct<string | null>("food", {
    op: "create", groupId, id: rid(), ...inputOf(input, me),
    ...(input.audience === undefined ? {} : { audience: jsonOrNull(input.audience) }),
  }));
}

/** „Angebot ändern" — the author's fields; „Ich koche" sets or releases the author as cook. */
export function updateFoodOffer(id: string, input: FoodOfferInput, me: { deviceId: string; name: ShareableName }): FoodOffer | null {
  return written(circleAct<string | null>("food", { op: "update", id, ...inputOf(input, me) }));
}

/** „Ich koch's" (cook = me) or „doch nicht" (null). */
export function setFoodCook(id: string, cook: { deviceId: string; name: ShareableName } | null): FoodOffer | null {
  return written(circleAct<string | null>("food", {
    op: "cook", id, cook: cook === null ? null : { deviceId: jsonOrNull(cook.deviceId), name: jsonOrNull(cook.name) },
  }));
}

/** „Ich ess mit" on or off — my own mark only. */
export function setFoodEating(id: string, me: { deviceId: string; name: ShareableName }, on: boolean): FoodOffer | null {
  return written(circleAct<string | null>("food", { op: "eat", id, deviceId: jsonOrNull(me.deviceId), name: jsonOrNull(me.name), on }));
}

/** „Löschen" — the author withdraws the offer (deleted-LWW mark). */
export function removeFoodOffer(id: string): FoodOffer | null {
  return written(circleAct<string | null>("food", { op: "remove", id }));
}

/**
 * The pure merge, shared by the way from a member and the way from my own
 * device — in the core (`food.rs`): per field and per eater by LWW, from a
 * member only what the author rule gives it.
 */
function merge(incoming: FoodOffer, sender?: string): { ok: boolean; placed: string | null } {
  const done = circleAct<{ ok: boolean; placed: string | null }>("food", {
    op: "merge", incoming: jsonOrNull(incoming), ...(sender === undefined ? {} : { sender }),
  });
  if (done.ok) notify();
  return done;
}

/** A known id from another group — sending it again changes nothing. */
export function isFoodOfferRefused(incoming: FoodOffer, sender: string): boolean {
  void sender;
  return circleRead<boolean>("food", { q: "refused", incoming: jsonOrNull(incoming) });
}

/** An offer this device does not hold yet, from someone who is not its author: waits, not refused. */
export function foodOfferWaitsForAuthor(incoming: FoodOffer, sender: string): boolean {
  return circleAsk<boolean>("food", { q: "waits", incoming: jsonOrNull(incoming), sender });
}

/** An offer from a MEMBER (sender bound by the caller, use-p2p-handlers). */
export function applyReceivedFoodOffer(incoming: FoodOffer, senderDeviceId: string): boolean {
  if (!senderDeviceId) return false;
  const done = merge(incoming, senderDeviceId);
  if (!done.ok) return false;
  mirrorFoodOffer(done.placed === null ? null : (JSON.parse(done.placed) as FoodOffer));
  return true;
}

/** From one of MY devices through the distributor. */
export function applySyncedFoodOffer(incoming: FoodOffer): boolean {
  return merge(incoming).ok;
}

function mirrorFoodOffer(offer: FoodOffer | null | undefined): void {
  if (!offer) return;
  syncUpsert(POT_FOOD, offer);
}

/** Fan an offer out to the group's member devices (the outbox catches the event); my devices via the distributor. */
export function announceFoodOffer(offer: FoodOffer | null, recipientDeviceIds: string[]): void {
  if (!offer) return;
  mirrorFoodOffer(offer);
  if (typeof window === "undefined") return;
  try {
    // 4115t: an assigned item goes only to its audience — first send and every later one.
    const to = audienceRecipients(recipientDeviceIds, offer.audience);
    // 3005ai: the offer goes on from member to member — the whole-list rule.
    const wire = foodOfferWithOwnNameGated(offer, groupAudience(loadGroupMembers(offer.groupId).map((m) => m.deviceId), to, offer.audience));
    window.dispatchEvent(new CustomEvent(FOOD_SEND_EVENT, { detail: { offer: wire, recipientDeviceIds: to } }));
  } catch { /* noop */ }
}

// ── Pending outbox (member offline) ──────────────────────────────────────────

export function loadFoodPending(roomId: string): FoodOffer[] {
  return loadCircleQueue<FoodOffer>(roomId, "food");
}

export function writeFoodPending(roomId: string, items: FoodOffer[]): boolean {
  const stored = writeCircleQueue(roomId, "food", "group-area", items);
  announceCirclePending();
  return stored;
}

export function addFoodPending(roomId: string, offer: FoodOffer, ack: AckId = null): boolean {
  const rest = loadFoodPending(roomId).filter((o) => o.id !== offer.id);
  const stamped = stampReceipt(offer, "group-area", ack, circleSending("food", offer.id));
  const stored = writeFoodPending(roomId, [...rest, stamped]);
  if (stored) noteCircleParked(roomId, stamped);
  return stored;
}

export function removeFoodPending(roomId: string, offerId: string): void {
  writeFoodPending(roomId, loadFoodPending(roomId).filter((o) => o.id !== offerId));
}

export function listFoodPendingRooms(): string[] {
  return circleQueueRooms("food");
}

/** 4348: the old device-local queue (`PENDING_PREFIX<room>`) into the pot — once, at start (`circle-receipt-queues.ts`). */
export function moveLegacyFoodPending(): number {
  return moveLegacyCircleQueue(PENDING_PREFIX, pendingKey, "food", "group-area");
}

export function isFoodSenderMember(groupId: string, senderDeviceId: string): boolean {
  return loadGroupMembers(groupId).some(
    (m) => m.deviceId === senderDeviceId || isSenderAccountProven(m.deviceId, senderDeviceId),
  );
}

/** Leaving a group (11.26): drop its offers here, no fan-out, no deleted mark. */
export function removeGroupFoodOffersLocal(groupId: string): void {
  // The record half is the core's (cards module): before it stands, it
  // follows once it does, in call order (see `removeGroupPinboardLocal`); the
  // queues are cleared now.
  if (cardsReady()) removeGroupRecordsLocal(groupId);
  else void whenCards().then(() => removeGroupRecordsLocal(groupId)).catch((err: unknown) => console.warn("[food] group clean-up failed", err));
  for (const roomId of listFoodPendingRooms()) {
    const items = loadFoodPending(roomId);
    const keep = items.filter((o) => o.groupId !== groupId);
    if (keep.length !== items.length) writeFoodPending(roomId, keep);
  }
}

function removeGroupRecordsLocal(groupId: string): void {
  // Not stored ⇒ the offers still stand: no removal note — the core answers none gone then.
  const gone = JSON.parse(circleAct<{ gone: string }>("food", { op: "removeGroup", groupId }).gone) as FoodOffer[];
  if (gone.length === 0) return;
  notify();
  if (!applyingSynced) for (const o of gone) syncRemove(POT_FOOD, o.id);
}

/** A group's move to a new id (1414). Before the cards module stands, it follows once it does; the count is then 0. */
export function moveGroupFoodOffersLocal(from: string, to: string): number {
  if (!cardsReady()) {
    void whenCards().then(() => { moveGroupRecordsLocal(from, to); }).catch((err: unknown) => console.warn("[food] group move failed", err));
    return 0;
  }
  return moveGroupRecordsLocal(from, to);
}

function moveGroupRecordsLocal(from: string, to: string): number {
  const done = circleAct<{ n: number; moved: string }>("food", { op: "move", from, to });
  if (done.n === 0) return 0;
  notify();
  if (!applyingSynced) for (const o of JSON.parse(done.moved) as FoodOffer[]) mirrorFoodOffer(o);
  return done.n;
}

// ── Distributor (own devices) ────────────────────────────────────────────────

let applyingSynced = false;

function dropFoodOfferLocal(id: string): boolean {
  if (!circleAct<boolean>("food", { op: "drop", id: jsonOrNull(id) })) return false;
  notify();
  return true;
}

/** The newest stamp an offer carries. */
function foodStamp(o: FoodOffer): string {
  let at = o?.contentUpdatedAt ?? "";
  for (const s of [o?.cookUpdatedAt, o?.deletedAt, ...(o?.eaters ?? []).map((e) => e.updatedAt)]) if ((s ?? "") > at) at = s ?? "";
  return at || o?.createdAt || "";
}

let foodSyncWired = false;

/** The records are the core's (cards module): the pot is registered once it stands. */
export function initFoodOfferSync(): void {
  if (foodSyncWired) return;
  foodSyncWired = true;
  void whenCards().then(wireFoodOfferSync);
}

function wireFoodOfferSync(): void {
  registerSyncPot<FoodOffer>({
    pot: POT_FOOD,
    idOf: (o) => o?.id ?? "",
    updatedAtOf: (o) => foodStamp(o),
    applyUpsert: (o) => applySyncedFoodOffer(o),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return dropFoodOfferLocal(id); } finally { applyingSynced = false; }
    },
    readState: () => readAll(),
  });
  syncBackfillOnce(POT_FOOD, () => readAll());
}

/** A recipe of my Kochen as the offer carries it. */
export function foodRecipeOf(recipe: Recipe): FoodRecipe {
  return {
    ingredients: (recipe.ingredients ?? []).map((i) => ({ name: i.name, ...(i.amount ? { amount: i.amount } : {}) })),
    steps: recipe.steps ?? [],
    servings: servingsOf(recipe),
  };
}
