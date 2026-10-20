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
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { foodOfferWithOwnNameGated, groupAudience } from "@/app/lib/own-name-gate";
import { listLocalKeys, readLocalList, placeLocal, placeLocalList, localKey, localKeyFamily, type LocalPlacement } from "@/app/lib/local-store";
import { areaStampMs, isAcceptableAreaStamp, isAreaStampNewer } from "@/app/lib/area-stamp";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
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
}

export const FOOD_KEY = localKey("aregoland_food_offers", { travels: "pot", pot: "food_offer" });
const FOOD_CAP = 200;
const TOMBSTONE_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
const TITLE_MAX = 200;
const NAME_MAX = 200;
const ID_MAX = 128;
const LINE_MAX = 500;
const LIST_MAX = 100;
const EATERS_MAX = 200;
/** Exported for `storage-watch-keys.ts` (0.48). */
export const FOOD_PENDING_PREFIX = "aregoland_food_pending_";
const PENDING_PREFIX = FOOD_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für „Essen“-Angebote an Mitglieder.",
});
const POT_FOOD = definePot<FoodOffer>("food_offer");

export const FOOD_EVENT = "aregoland-food-changed";
export const FOOD_SEND_EVENT = "aregoland-send-food-offer";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(FOOD_EVENT)); } catch { /* noop */ }
}

function readAll(): FoodOffer[] {
  return readLocalList<FoodOffer>(FOOD_KEY);
}

function heldOnDevice(placement: LocalPlacement): boolean {
  return placement !== "nowhere";
}

function trimToCap(offers: FoodOffer[]): FoodOffer[] {
  const cutoff = Date.now() - TOMBSTONE_KEEP_MS;
  let rest = offers.filter((o) => !(o?.deleted && areaStampMs(o.deletedAt) < cutoff));
  if (rest.length <= FOOD_CAP) return rest;
  const marks = rest.filter((o) => o?.deleted).sort((a, b) => areaStampMs(a.deletedAt) - areaStampMs(b.deletedAt));
  const drop = new Set(marks.slice(0, rest.length - FOOD_CAP));
  rest = rest.filter((o) => !drop.has(o));
  return rest.slice(-FOOD_CAP);
}

function writeAll(offers: FoodOffer[]): boolean {
  return heldOnDevice(placeLocal(FOOD_KEY, JSON.stringify(trimToCap(offers))));
}

function sameAccount(a: string | undefined, b: string | undefined): boolean {
  return !!a && !!b && (a === b || isSenderAccountProven(a, b));
}

function rid(): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `food-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Visible offers of a group: not deleted, by day („Ohne Tag" last), then newest first. */
export function loadFoodOffers(groupId: string): FoodOffer[] {
  return readAll()
    .filter((o) => o.groupId === groupId && !o.deleted)
    .sort((a, b) => {
      const da = a.day ?? "9999", db = b.day ?? "9999";
      if (da !== db) return da < db ? -1 : 1;
      return a.createdAt < b.createdAt ? 1 : -1;
    });
}

/** For the area's activity signal. */
export function foodOfferCount(groupId: string): number {
  return readAll().filter((o) => o.groupId === groupId && !o.deleted).length;
}

/** Who eats along right now. */
export function eatersOf(offer: FoodOffer): FoodEater[] {
  return offer.eaters.filter((e) => e.on);
}

function mutate(id: string, fn: (o: FoodOffer) => FoodOffer): FoodOffer | null {
  const all = readAll();
  const idx = all.findIndex((o) => o.id === id);
  if (idx < 0) return null;
  const next = fn(all[idx]);
  all[idx] = next;
  if (!writeAll(all)) return null;
  notify();
  return next;
}

export interface FoodOfferInput {
  title: string;
  day?: string;
  recipe?: FoodRecipe;
  /** „Ich koche" (true) or „Noch offen — wer mag?" (false). */
  iCook: boolean;
  /** „Rezept schicken" — see {@link FoodOffer.kind}. */
  kind?: "recipe";
}

/** „Essen anbieten" — returns the wire form for the fan-out, `null` when not stored. */
export function createFoodOffer(groupId: string, input: FoodOfferInput, me: { deviceId: string; name: ShareableName }): FoodOffer | null {
  const title = input.title.trim();
  if (!title) return null;
  const sent = input.kind === "recipe";
  if (sent && !input.recipe) return null;
  const now = new Date().toISOString();
  const offer: FoodOffer = {
    id: rid(),
    groupId,
    ...(sent ? { kind: "recipe" as const } : {}),
    title: title.slice(0, TITLE_MAX),
    ...(input.day && !sent ? { day: input.day } : {}),
    ...(input.recipe ? { recipe: input.recipe } : {}),
    contentUpdatedAt: now,
    ...(input.iCook && !sent ? { cookDeviceId: me.deviceId, cookName: me.name } : {}),
    cookUpdatedAt: now,
    eaters: [],
    createdBy: me.deviceId,
    createdByName: me.name,
    createdAt: now,
  };
  const all = readAll();
  if (all.filter((o) => !o?.deleted).length >= FOOD_CAP) return null;
  all.push(offer);
  if (!writeAll(all)) return null;
  notify();
  return offer;
}

/** „Angebot ändern" — the author's fields; „Ich koche" sets or releases the author as cook. */
export function updateFoodOffer(id: string, input: FoodOfferInput, me: { deviceId: string; name: ShareableName }): FoodOffer | null {
  const title = input.title.trim();
  if (!title) return null;
  const now = new Date().toISOString();
  return mutate(id, (o) => {
    const cookChange = input.iCook
      ? (o.cookDeviceId === me.deviceId ? {} : { cookDeviceId: me.deviceId, cookName: me.name, cookUpdatedAt: now })
      : (o.cookDeviceId === me.deviceId ? { cookDeviceId: undefined, cookName: undefined, cookUpdatedAt: now } : {});
    const next: FoodOffer = { ...o, title: title.slice(0, TITLE_MAX), contentUpdatedAt: now, ...cookChange };
    if (input.day) next.day = input.day; else delete next.day;
    if (input.recipe) next.recipe = input.recipe; else delete next.recipe;
    return next;
  });
}

/** „Ich koch's" (cook = me) or „doch nicht" (null). */
export function setFoodCook(id: string, cook: { deviceId: string; name: ShareableName } | null): FoodOffer | null {
  const now = new Date().toISOString();
  return mutate(id, (o) => ({ ...o, cookDeviceId: cook?.deviceId, cookName: cook?.name, cookUpdatedAt: now }));
}

/** „Ich ess mit" on or off — my own mark only. */
export function setFoodEating(id: string, me: { deviceId: string; name: ShareableName }, on: boolean): FoodOffer | null {
  const now = new Date().toISOString();
  return mutate(id, (o) => ({
    ...o,
    eaters: [...o.eaters.filter((e) => e.deviceId !== me.deviceId), { deviceId: me.deviceId, name: me.name, on, updatedAt: now }],
  }));
}

/** „Löschen" — the author withdraws the offer (deleted-LWW mark). */
export function removeFoodOffer(id: string): FoodOffer | null {
  return mutate(id, (o) => ({ ...o, deleted: true, deletedAt: new Date().toISOString() }));
}

function cleanText(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

function cleanRecipe(v: unknown): FoodRecipe | undefined {
  if (!v || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  const ingredients = (Array.isArray(r.ingredients) ? r.ingredients : [])
    .filter((i): i is Record<string, unknown> => !!i && typeof i === "object" && typeof (i as Record<string, unknown>).name === "string")
    .slice(0, LIST_MAX)
    .map((i) => ({ name: cleanText(i.name, LINE_MAX), ...(typeof i.amount === "string" && i.amount ? { amount: cleanText(i.amount, LINE_MAX) } : {}) }))
    .filter((i) => i.name);
  const steps = (Array.isArray(r.steps) ? r.steps : []).filter((s): s is string => typeof s === "string").slice(0, LIST_MAX).map((s) => s.slice(0, LINE_MAX));
  const servings = typeof r.servings === "number" && r.servings >= 1 && r.servings <= 99 ? Math.round(r.servings) : undefined;
  if (ingredients.length === 0 && steps.length === 0) return undefined;
  return { ingredients, steps, ...(servings ? { servings } : {}) };
}

function cleanEaters(v: unknown): FoodEater[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: FoodEater[] = [];
  for (const e of v) {
    if (!e || typeof e.deviceId !== "string" || !e.deviceId || e.deviceId.length > ID_MAX || seen.has(e.deviceId)) continue;
    if (!isAcceptableAreaStamp(e.updatedAt)) continue;
    seen.add(e.deviceId);
    out.push({
      deviceId: e.deviceId,
      ...(typeof e.name === "string" ? { name: e.name.slice(0, NAME_MAX) as ShareableName } : {}),
      on: e.on === true,
      updatedAt: e.updatedAt,
    });
    if (out.length >= EATERS_MAX) break;
  }
  return out;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The pure merge, shared by the way from a member and the way from my own device. */
function mergeIncomingFoodOffer(incoming: FoodOffer, sender?: string): boolean {
  if (!incoming || typeof incoming.id !== "string" || typeof incoming.groupId !== "string") return false;
  if (!incoming.id || incoming.id.length > ID_MAX || !incoming.groupId) return false;
  const cookId = typeof incoming.cookDeviceId === "string" && incoming.cookDeviceId ? incoming.cookDeviceId : undefined;
  const clean: FoodOffer = {
    id: incoming.id,
    groupId: incoming.groupId,
    ...(incoming.kind === "recipe" ? { kind: "recipe" as const } : {}),
    title: cleanText(incoming.title, TITLE_MAX) || "—",
    ...(typeof incoming.day === "string" && DAY.test(incoming.day) ? { day: incoming.day } : {}),
    ...(cleanRecipe(incoming.recipe) ? { recipe: cleanRecipe(incoming.recipe) } : {}),
    contentUpdatedAt: isAcceptableAreaStamp(incoming.contentUpdatedAt) ? incoming.contentUpdatedAt : "",
    ...(cookId ? { cookDeviceId: cookId } : {}),
    ...(cookId && typeof incoming.cookName === "string" ? { cookName: incoming.cookName.slice(0, NAME_MAX) as ShareableName } : {}),
    cookUpdatedAt: isAcceptableAreaStamp(incoming.cookUpdatedAt) ? incoming.cookUpdatedAt : "",
    eaters: cleanEaters(incoming.eaters),
    createdBy: typeof incoming.createdBy === "string" ? incoming.createdBy : "",
    ...(typeof incoming.createdByName === "string" ? { createdByName: incoming.createdByName.slice(0, NAME_MAX) as ShareableName } : {}),
    createdAt: isAcceptableAreaStamp(incoming.createdAt) ? incoming.createdAt : new Date().toISOString(),
    ...(incoming.deleted === true && isAcceptableAreaStamp(incoming.deletedAt) ? { deleted: true, deletedAt: incoming.deletedAt } : {}),
  };
  const fromMember = sender !== undefined;
  const all = readAll();
  const idx = all.findIndex((o) => o.id === clean.id);
  if (idx < 0) {
    // A new offer only from its author; the author can only bring their own eat mark along.
    if (fromMember && !sameAccount(clean.createdBy, sender)) return false;
    const eaters = fromMember ? clean.eaters.filter((e) => sameAccount(e.deviceId, sender)) : clean.eaters;
    const cookOk = !fromMember || !clean.cookDeviceId || sameAccount(clean.cookDeviceId, sender);
    all.push({ ...clean, eaters, ...(cookOk ? {} : { cookDeviceId: undefined, cookName: undefined }) });
    if (!writeAll(all)) return false;
    notify();
    return true;
  }
  const local = all[idx];
  if (fromMember && local.groupId !== clean.groupId) return false;
  const byAuthor = !fromMember || (sameAccount(local.createdBy, sender) && sameAccount(local.createdBy, clean.createdBy));
  let next: FoodOffer = { ...local };
  if (byAuthor && isAreaStampNewer(clean.contentUpdatedAt, local.contentUpdatedAt)) {
    next = { ...next, title: clean.title, contentUpdatedAt: clean.contentUpdatedAt };
    if (clean.day) next.day = clean.day; else delete next.day;
    if (clean.recipe) next.recipe = clean.recipe; else delete next.recipe;
  }
  if (byAuthor && isAreaStampNewer(clean.deletedAt, local.deletedAt)) {
    next = { ...next, deleted: clean.deleted, deletedAt: clean.deletedAt };
  }
  if (isAreaStampNewer(clean.cookUpdatedAt, local.cookUpdatedAt)) {
    const was = local.cookDeviceId;
    const now = clean.cookDeviceId;
    // Take it only for yourself; release only your own cooking — or as the author.
    const allowed = !fromMember || now === was
      || (now ? sameAccount(now, sender) : byAuthor || sameAccount(was, sender));
    if (allowed) next = { ...next, cookDeviceId: now, cookName: clean.cookName, cookUpdatedAt: clean.cookUpdatedAt };
  }
  const eaters = new Map(local.eaters.map((e) => [e.deviceId, e] as const));
  for (const e of clean.eaters) {
    const cur = eaters.get(e.deviceId);
    if (cur && !isAreaStampNewer(e.updatedAt, cur.updatedAt)) continue;
    if (fromMember && !sameAccount(e.deviceId, sender)) continue;
    eaters.set(e.deviceId, e);
  }
  next.eaters = [...eaters.values()];
  all[idx] = next;
  if (!writeAll(all)) return false;
  notify();
  return true;
}

/** A known id from another group — sending it again changes nothing. */
export function isFoodOfferRefused(incoming: FoodOffer, sender: string): boolean {
  void sender;
  const local = readAll().find((o) => o.id === incoming?.id);
  return !!local && local.groupId !== incoming.groupId;
}

/** An offer this device does not hold yet, from someone who is not its author: waits, not refused. */
export function foodOfferWaitsForAuthor(incoming: FoodOffer, sender: string): boolean {
  if (readAll().some((o) => o.id === incoming?.id)) return false;
  return !sameAccount(typeof incoming?.createdBy === "string" ? incoming.createdBy : "", sender);
}

/** An offer from a MEMBER (sender bound by the caller, use-p2p-handlers). */
export function applyReceivedFoodOffer(incoming: FoodOffer, senderDeviceId: string): boolean {
  if (!senderDeviceId) return false;
  if (!mergeIncomingFoodOffer(incoming, senderDeviceId)) return false;
  mirrorFoodOffer(readAll().find((o) => o.id === incoming?.id) ?? null);
  return true;
}

/** From one of MY devices through the distributor. */
export function applySyncedFoodOffer(incoming: FoodOffer): boolean {
  return mergeIncomingFoodOffer(incoming);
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
    // 3005ai: the offer goes on from member to member — the whole-list rule.
    const wire = foodOfferWithOwnNameGated(offer, groupAudience(loadGroupMembers(offer.groupId).map((m) => m.deviceId), recipientDeviceIds));
    window.dispatchEvent(new CustomEvent(FOOD_SEND_EVENT, { detail: { offer: wire, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Pending outbox (member offline) ──────────────────────────────────────────

export function loadFoodPending(roomId: string): FoodOffer[] {
  return readLocalList<FoodOffer>(PENDING_PREFIX + roomId);
}

export function writeFoodPending(roomId: string, items: FoodOffer[]): boolean {
  const stored = heldOnDevice(placeLocalList(pendingKey(roomId), items));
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
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
}

export function isFoodSenderMember(groupId: string, senderDeviceId: string): boolean {
  return loadGroupMembers(groupId).some(
    (m) => m.deviceId === senderDeviceId || isSenderAccountProven(m.deviceId, senderDeviceId),
  );
}

/** Leaving a group (11.26): drop its offers here, no fan-out, no deleted mark. */
export function removeGroupFoodOffersLocal(groupId: string): void {
  const all = readAll();
  const gone = all.filter((o) => o.groupId === groupId);
  const rest = all.filter((o) => o.groupId !== groupId);
  if (rest.length !== all.length && writeAll(rest)) {
    notify();
    if (!applyingSynced) for (const o of gone) syncRemove(POT_FOOD, o.id);
  }
  for (const roomId of listFoodPendingRooms()) {
    const items = loadFoodPending(roomId);
    const keep = items.filter((o) => o.groupId !== groupId);
    if (keep.length !== items.length) writeFoodPending(roomId, keep);
  }
}

/** A group's move to a new id (1414). */
export function moveGroupFoodOffersLocal(from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  const all = readAll();
  let n = 0;
  const next = all.map((o) => (o?.groupId === from ? (n++, { ...o, groupId: to }) : o));
  if (n === 0) return 0;
  if (!writeAll(next)) return 0;
  notify();
  if (!applyingSynced) for (const o of next) { if (o?.groupId === to) mirrorFoodOffer(o); }
  return n;
}

// ── Distributor (own devices) ────────────────────────────────────────────────

let applyingSynced = false;

function dropFoodOfferLocal(id: string): boolean {
  const all = readAll();
  const rest = all.filter((o) => o.id !== id);
  if (rest.length === all.length) return false;
  if (!writeAll(rest)) return false;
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

export function initFoodOfferSync(): void {
  if (foodSyncWired) return;
  foodSyncWired = true;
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
