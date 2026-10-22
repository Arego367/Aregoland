/**
 * „Mahlzeiten teilen" (0.1.106): Settings › Kochen › Mahlzeiten › „Mit Familie
 * teilen" sends my meals with their times to Kreis groups and contacts. Each
 * receiver gets them as a suggestion for their time blocks in Alltag —
 * „Vorschlag von <Name>" — and decides for themselves: „Übernehmen" lays one
 * block „Essen" per meal, every day; „Lassen" puts the card away.
 *
 * One package per suggestion (`meal_suggestion_post`, row `meal-suggestion`),
 * device to device over the pair rooms, never via the server. The sender keeps
 * nothing of it but the outbox entry; the receiver keeps the suggestion and
 * its decision, which travel to the receiver's own devices (pot
 * `meal_suggestion`), so a card answered on the phone is gone on the computer
 * too. A newer suggestion of the same person replaces the older one.
 */
import { announceCirclePending, stampReceipt } from "@/app/lib/circle-receipts";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { listLocalKeys, readLocalList, placeLocal, placeLocalList, localKey, localKeyFamily, type LocalPlacement } from "@/app/lib/local-store";
import { isAcceptableAreaStamp, isAreaStampNewer } from "@/app/lib/area-stamp";
import { definePot, registerSyncPot, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
import { loadTimeBlocks, persistTimeBlockList } from "@/app/lib/time-blocks-store";
import { loadPersistedChats } from "@/app/lib/chats";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { loadContacts } from "@/app/auth/contacts";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import type { TimeBlock } from "@/app/types";

export interface SuggestedMeal {
  name: string;
  /** „HH:MM". */
  from: string;
  to: string;
}

export interface MealSuggestion {
  id: string;
  /** The sender's device id — the author. */
  fromDeviceId: string;
  /** The name the sender sends along (0.1.60) — shown when this device knows no other. */
  fromName?: ShareableName;
  meals: SuggestedMeal[];
  sentAt: string;
  /** The receiver's answer; travels to the receiver's own devices only. */
  decision?: "taken" | "left";
  decidedAt?: string;
}

export const MEAL_SUGGESTIONS_KEY = localKey("aregoland_meal_suggestions", { travels: "pot", pot: "meal_suggestion" });
/** Exported for `storage-watch-keys.ts` (0.48). */
export const MEAL_SUGGESTION_PENDING_PREFIX = "aregoland_meal_suggestion_pending_";
const pendingKey = localKeyFamily(MEAL_SUGGESTION_PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für geteilte Mahlzeiten an Kontakte und Gruppen-Mitglieder.",
});
const POT = definePot<MealSuggestion>("meal_suggestion");

export const MEAL_SUGGESTIONS_EVENT = "aregoland-meal-suggestions-changed";
export const MEAL_SUGGESTION_SEND_EVENT = "aregoland-send-meal-suggestion";

const CAP = 50;
const MEALS_MAX = 12;
const NAME_MAX = 60;
const ID_MAX = 128;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const BLOCK_PREFIX = "shared-meal-";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(MEAL_SUGGESTIONS_EVENT)); } catch { /* noop */ }
}

function readAll(): MealSuggestion[] {
  return readLocalList<MealSuggestion>(MEAL_SUGGESTIONS_KEY);
}

function held(placement: LocalPlacement): boolean {
  return placement !== "nowhere";
}

function writeAll(list: MealSuggestion[]): boolean {
  const sorted = [...list].sort((a, b) => (a.sentAt < b.sentAt ? -1 : 1));
  return held(placeLocal(MEAL_SUGGESTIONS_KEY, JSON.stringify(sorted.slice(-CAP))));
}

function sameAccount(a: string | undefined, b: string | undefined): boolean {
  return !!a && !!b && (a === b || isSenderAccountProven(a, b));
}

function rid(): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `meals-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** The meals as they travel: named, with a time span; the rest is left out. */
export function cleanMeals(v: unknown): SuggestedMeal[] {
  if (!Array.isArray(v)) return [];
  const out: SuggestedMeal[] = [];
  for (const m of v) {
    if (!m || typeof m !== "object") continue;
    const r = m as Record<string, unknown>;
    const name = typeof r.name === "string" ? r.name.trim().slice(0, NAME_MAX) : "";
    const from = typeof r.from === "string" ? r.from : "";
    const to = typeof r.to === "string" ? r.to : "";
    if (!name || !TIME.test(from) || !TIME.test(to) || from >= to) continue;
    out.push({ name, from, to });
    if (out.length >= MEALS_MAX) break;
  }
  return out;
}

/** The suggestion I send — `null` when no meal has a time. */
export function buildMealSuggestion(meals: { name: string; from?: string; to?: string }[], me: { deviceId: string; name: ShareableName }): MealSuggestion | null {
  const clean = cleanMeals(meals);
  if (clean.length === 0) return null;
  return { id: rid(), fromDeviceId: me.deviceId, fromName: me.name, meals: clean, sentAt: new Date().toISOString() };
}

/** Hand the suggestion to the outbox (the event); the devices are the receivers', never mine. */
export function announceMealSuggestion(suggestion: MealSuggestion, recipientDeviceIds: string[]): void {
  if (typeof window === "undefined" || recipientDeviceIds.length === 0) return;
  const wire: MealSuggestion = { id: suggestion.id, fromDeviceId: suggestion.fromDeviceId, fromName: suggestion.fromName, meals: suggestion.meals, sentAt: suggestion.sentAt };
  try {
    window.dispatchEvent(new CustomEvent(MEAL_SUGGESTION_SEND_EVENT, { detail: { suggestion: wire, recipientDeviceIds } }));
  } catch { /* noop */ }
}

/**
 * The devices a suggestion goes to: every device of every member of the picked
 * groups and of the picked contacts — never my own.
 */
export function mealSuggestionRecipients(groupIds: readonly string[], contactIds: readonly string[], ownDeviceIds: ReadonlySet<string>): { devices: string[]; persons: number } {
  const index = buildDeliveryIndex();
  // A person is the set of their devices — two ids of one person count once.
  const people = new Set<string>();
  const devices = new Set<string>();
  const add = (id: string) => {
    if (!id || ownDeviceIds.has(id)) return;
    const all = index.devicesOf(id).filter((d) => !ownDeviceIds.has(d));
    if (all.length === 0) return;
    people.add([...all].sort().join(","));
    for (const d of all) devices.add(d);
  };
  for (const g of groupIds) for (const m of loadGroupMembers(g)) add(m.deviceId);
  for (const c of contactIds) add(c);
  return { devices: [...devices], persons: people.size };
}

/** Open cards: not answered yet, the newest per person. */
export function openMealSuggestions(): MealSuggestion[] {
  return readAll().filter((s) => !s.decision).sort((a, b) => (a.sentAt < b.sentAt ? 1 : -1));
}

/**
 * The pure merge, from a sender (`sender` given) or from my own device. A
 * suggestion only from its author; its content never changes; the decision is
 * LWW and only from my own devices. A newer suggestion of the same person
 * replaces their older ones.
 */
function merge(incoming: MealSuggestion, sender?: string): boolean {
  if (!incoming || typeof incoming.id !== "string" || !incoming.id || incoming.id.length > ID_MAX) return false;
  if (typeof incoming.fromDeviceId !== "string" || !incoming.fromDeviceId) return false;
  if (!isAcceptableAreaStamp(incoming.sentAt)) return false;
  const fromSender = sender !== undefined;
  if (fromSender && !sameAccount(incoming.fromDeviceId, sender)) return false;
  const meals = cleanMeals(incoming.meals);
  if (meals.length === 0) return false;
  const all = readAll();
  const idx = all.findIndex((s) => s.id === incoming.id);
  if (idx >= 0) {
    if (fromSender) return true;
    const local = all[idx];
    if (!incoming.decision || !isAreaStampNewer(incoming.decidedAt, local.decidedAt)) return true;
    all[idx] = { ...local, decision: incoming.decision === "taken" ? "taken" : "left", decidedAt: incoming.decidedAt };
    if (!writeAll(all)) return false;
    notify();
    return true;
  }
  const clean: MealSuggestion = {
    id: incoming.id,
    fromDeviceId: incoming.fromDeviceId,
    ...(typeof incoming.fromName === "string" ? { fromName: wireName(incoming.fromName.slice(0, NAME_MAX)) } : {}),
    meals,
    sentAt: incoming.sentAt,
    ...(!fromSender && (incoming.decision === "taken" || incoming.decision === "left") && isAcceptableAreaStamp(incoming.decidedAt)
      ? { decision: incoming.decision, decidedAt: incoming.decidedAt } : {}),
  };
  // An older one of the same person stays answered as it was; an open older one gives way.
  const older = all.filter((s) => sameAccount(s.fromDeviceId, clean.fromDeviceId) && s.sentAt < clean.sentAt && !s.decision);
  const newerOpen = all.some((s) => sameAccount(s.fromDeviceId, clean.fromDeviceId) && s.sentAt > clean.sentAt && !s.decision);
  const next = all.filter((s) => !older.includes(s));
  next.push(newerOpen && !clean.decision ? { ...clean, decision: "left", decidedAt: clean.sentAt } : clean);
  if (!writeAll(next)) return false;
  notify();
  return true;
}

/** Shared meals are taken only from a contact or from someone in a group with me. */
export function isMealSuggestionSenderKnown(senderDeviceId: string): boolean {
  if (!senderDeviceId) return false;
  if (loadContacts().some((c) => sameAccount(c.deviceId, senderDeviceId))) return true;
  return loadPersistedChats().some((chat) => chat.isGroup
    && loadGroupMembers(chat.id).some((m) => sameAccount(m.deviceId, senderDeviceId)));
}

/** From a contact or co-member (sender proven to the line by the caller, use-p2p-handlers). */
export function applyReceivedMealSuggestion(incoming: MealSuggestion, senderDeviceId: string): boolean {
  if (!senderDeviceId) return false;
  if (!merge(incoming, senderDeviceId)) return false;
  // My other devices get it through the distributor too — one that was off when it came.
  const placed = readAll().find((s) => s.id === incoming?.id);
  if (placed) syncUpsert(POT, placed);
  return true;
}

/** From one of MY devices through the distributor. */
export function applySyncedMealSuggestion(incoming: MealSuggestion): boolean {
  return merge(incoming);
}

/** The blocks a taken suggestion lays — one per meal, every day; per sender one set. */
export function suggestionBlocksPlan(current: TimeBlock[], suggestion: MealSuggestion): TimeBlock[] {
  const prefix = `${BLOCK_PREFIX}${suggestion.fromDeviceId}-`;
  const own = current.filter((b) => !b.id.startsWith(prefix));
  const same = (m: SuggestedMeal) => own.some((b) => b.name === m.name && b.startTime === m.from && b.endTime === m.to);
  const added = suggestion.meals
    .filter((m) => !same(m))
    .map((m, i): TimeBlock => ({
      id: `${prefix}${i}`,
      name: m.name,
      daysOfWeek: EVERY_DAY,
      startTime: m.from,
      endTime: m.to,
      isInterruptible: true,
      priority: 0,
      blockType: "meal",
    }));
  return [...own, ...added];
}

/** „Übernehmen" (blocks laid) or „Lassen". `false` = nothing stored. */
export function decideMealSuggestion(id: string, decision: "taken" | "left"): boolean {
  const all = readAll();
  const idx = all.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  if (decision === "taken") persistTimeBlockList(suggestionBlocksPlan(loadTimeBlocks(), all[idx]));
  const next = { ...all[idx], decision, decidedAt: new Date().toISOString() };
  all[idx] = next;
  if (!writeAll(all)) return false;
  notify();
  syncUpsert(POT, next);
  return true;
}

// ── Pending outbox (receiver offline) ────────────────────────────────────────

export function loadMealSuggestionPending(roomId: string): MealSuggestion[] {
  return readLocalList<MealSuggestion>(MEAL_SUGGESTION_PENDING_PREFIX + roomId);
}

export function writeMealSuggestionPending(roomId: string, items: MealSuggestion[]): boolean {
  const stored = held(placeLocalList(pendingKey(roomId), items));
  announceCirclePending();
  return stored;
}

/** One suggestion per line — the newest replaces what still waits. */
export function addMealSuggestionPending(roomId: string, suggestion: MealSuggestion, ack: AckId = null): boolean {
  return writeMealSuggestionPending(roomId, [stampReceipt(suggestion, "meal-suggestion", ack)]);
}

export function removeMealSuggestionPending(roomId: string, id: string): void {
  const items = loadMealSuggestionPending(roomId);
  const rest = items.filter((s) => s.id !== id);
  if (rest.length !== items.length) writeMealSuggestionPending(roomId, rest);
}

export function listMealSuggestionPendingRooms(): string[] {
  return listLocalKeys(MEAL_SUGGESTION_PENDING_PREFIX).map((key) => key.slice(MEAL_SUGGESTION_PENDING_PREFIX.length));
}

// ── Distributor (own devices) ────────────────────────────────────────────────

let wired = false;

export function initMealSuggestionSync(): void {
  if (wired) return;
  wired = true;
  registerSyncPot<MealSuggestion>({
    pot: POT,
    idOf: (s) => s?.id ?? "",
    updatedAtOf: (s) => s?.decidedAt || s?.sentAt || "",
    applyUpsert: (s) => applySyncedMealSuggestion(s),
    applyRemove: () => false,
    readState: () => readAll(),
  });
  syncBackfillOnce(POT, () => readAll());
}
