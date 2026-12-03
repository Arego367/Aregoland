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
 *
 * 3642aa: the receiver's stored list, the merge, the decision, the clean-up
 * of the meals and the block plan run in the core (card 14,
 * `core/src/cards/cooking/suggestions.rs`); the functions here are adapters.
 * Sending (the outbox event, the recipients, the pending queue per line),
 * who may send, the id of a new suggestion, the events, the sync registration
 * and the time-block store stay here; the rules of other cards the merge
 * needs (account proof) and `Date.parse` of a stamp in a form the core does
 * not read itself are answered here when the core asks; whether a stamp is
 * acceptable or newer is the core's (`cards::circle::stamp`, 4928d).
 * Nothing here calls the core while modules load. 4460ci: whom a suggestion
 * goes to, who may send one, what a sent one leaves of a line's queue and a
 * stored one's last-write anchor are the core's too; the delivery index, the
 * contacts, the chats and their members come in, card 4's account proof is
 * asked back (`{need}`).
 */
import { announceCirclePending, stampReceipt } from "@/app/lib/circle-receipts";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
import { loadCircleQueue, writeCircleQueue, circleQueueRooms, moveLegacyCircleQueue } from "@/app/lib/circle-pot";
import { cookingAct, cookingActAsking, cookingAsk, type CookingNeed } from "@/app/lib/core/cooking-core";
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
  why: "Bis 4348 die Warteschlange je Leitung für geteilte Mahlzeiten an Kontakte und Gruppen-Mitglieder — seitdem liegt sie im reisenden Topf (`circle-pot.ts`); der alte Schlüssel wird beim Start einmal dorthin gehoben und gelöscht.",
});
const POT = definePot<MealSuggestion>("meal_suggestion");

export const MEAL_SUGGESTIONS_EVENT = "aregoland-meal-suggestions-changed";
export const MEAL_SUGGESTION_SEND_EVENT = "aregoland-send-meal-suggestion";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(MEAL_SUGGESTIONS_EVENT)); } catch { /* noop */ }
}

function readAll(): MealSuggestion[] {
  return JSON.parse(cookingAsk<string>("suggestions", { q: "list" })) as MealSuggestion[];
}

function rid(): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `meals-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** What the core asks while it merges (see suggestions.rs): another card's rule, and the platform's `Date.parse`. */
const RULES: Record<string, (...args: unknown[]) => boolean | number> = {
  accountProven: (a, b) => isSenderAccountProven(a as string, b as string),
  dateParse: (s) => Date.parse(s as string),
};

/** The meals as they travel: named, with a time span; the rest is left out. */
export function cleanMeals(v: unknown): SuggestedMeal[] {
  return JSON.parse(cookingAsk<string>("suggestions", { q: "clean", meals: JSON.stringify(v) })) as SuggestedMeal[];
}

/** The suggestion I send — `null` when no meal has a time. */
export function buildMealSuggestion(meals: { name: string; from?: string; to?: string }[], me: { deviceId: string; name: ShareableName }): MealSuggestion | null {
  // No id is drawn when no meal has a time (the draw is a visible effect).
  if (cleanMeals(meals).length === 0) return null;
  const id = rid();
  const made = cookingAsk<string | null>("suggestions", {
    q: "build", meals: JSON.stringify(meals), id, deviceId: JSON.stringify(me.deviceId), name: JSON.stringify(me.name),
  });
  return made === null ? null : (JSON.parse(made) as MealSuggestion);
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
  const ids = [...groupIds.flatMap((g) => loadGroupMembers(g).map((m) => m.deviceId)), ...contactIds];
  return JSON.parse(cookingAsk<string>("suggestions", {
    q: "recipients", ids: JSON.stringify(ids), own: JSON.stringify([...ownDeviceIds]), of: JSON.stringify(ids.map((id) => index.devicesOf(id))),
  })) as { devices: string[]; persons: number };
}

/** Open cards: not answered yet, the newest per person. */
export function openMealSuggestions(): MealSuggestion[] {
  return JSON.parse(cookingAsk<string>("suggestions", { q: "open" })) as MealSuggestion[];
}

interface Merged { ok: boolean; event: boolean; placed: string | null }

/**
 * The merge runs in the core, from a sender or from my own device: a
 * suggestion only from its author; its content never changes; the decision
 * is LWW and only from my own devices; a newer suggestion of the same person
 * replaces their older ones.
 */
function merge(action: Record<string, unknown>): Merged {
  const done = cookingActAsking<Merged>("suggestions", action, RULES);
  if (done.event) notify();
  return done;
}

/** Shared meals are taken only from a contact or from someone in a group with me. */
export function isMealSuggestionSenderKnown(senderDeviceId: string): boolean {
  const question = {
    q: "senderKnown", sender: JSON.stringify(senderDeviceId),
    contacts: JSON.stringify(loadContacts().map((c) => c.deviceId)),
    chats: JSON.stringify(loadPersistedChats().map((chat) => ({ isGroup: chat.isGroup, members: loadGroupMembers(chat.id).map((m) => m.deviceId) }))),
  };
  const answers: Record<string, boolean | number> = {};
  for (;;) {
    const done = cookingAsk<{ known: boolean } | { need: CookingNeed[] }>("suggestions", { ...question, answers });
    if (!("need" in done)) return done.known;
    for (const n of done.need) answers[n.key] = RULES[n.fn](...n.args.map((a) => (a === null ? undefined : JSON.parse(a))));
  }
}

/** From a contact or co-member (sender proven to the line by the caller, use-p2p-handlers). */
export function applyReceivedMealSuggestion(incoming: MealSuggestion, senderDeviceId: string): boolean {
  const done = merge({ op: "received", incoming: JSON.stringify(incoming), sender: JSON.stringify(senderDeviceId) });
  if (!done.ok) return false;
  // My other devices get it through the distributor too — one that was off when it came.
  if (done.placed !== null) syncUpsert(POT, JSON.parse(done.placed) as MealSuggestion);
  return true;
}

/** From one of MY devices through the distributor. */
export function applySyncedMealSuggestion(incoming: MealSuggestion): boolean {
  return merge({ op: "synced", incoming: JSON.stringify(incoming) }).ok;
}

/** The blocks a taken suggestion lays — one per meal, every day; per sender one set. */
export function suggestionBlocksPlan(current: TimeBlock[], suggestion: MealSuggestion): TimeBlock[] {
  return JSON.parse(cookingAsk<string>("suggestions", { q: "plan", current: JSON.stringify(current), suggestion: JSON.stringify(suggestion) })) as TimeBlock[];
}

/** „Übernehmen" (blocks laid) or „Lassen". `false` = nothing stored. */
export function decideMealSuggestion(id: string, decision: "taken" | "left"): boolean {
  const found = cookingAsk<string | null>("suggestions", { q: "get", id: JSON.stringify(id) });
  if (found === null) return false;
  if (decision === "taken") persistTimeBlockList(suggestionBlocksPlan(loadTimeBlocks(), JSON.parse(found) as MealSuggestion));
  const done = cookingAct<{ ok: boolean; record: string | null }>("suggestions", { op: "decide", id: JSON.stringify(id), decision: JSON.stringify(decision) });
  if (!done.ok || done.record === null) return false;
  notify();
  syncUpsert(POT, JSON.parse(done.record) as MealSuggestion);
  return true;
}

// ── Pending outbox (receiver offline) ────────────────────────────────────────

export function loadMealSuggestionPending(roomId: string): MealSuggestion[] {
  return loadCircleQueue<MealSuggestion>(roomId, "meal");
}

export function writeMealSuggestionPending(roomId: string, items: MealSuggestion[]): boolean {
  const stored = writeCircleQueue(roomId, "meal", "meal-suggestion", items);
  announceCirclePending();
  return stored;
}

/** One suggestion per line — the newest replaces what still waits. */
export function addMealSuggestionPending(roomId: string, suggestion: MealSuggestion, ack: AckId = null): boolean {
  return writeMealSuggestionPending(roomId, [stampReceipt(suggestion, "meal-suggestion", ack)]);
}

export function removeMealSuggestionPending(roomId: string, id: string): void {
  const rest = cookingAsk<string | null>("suggestions", { q: "pendingRest", items: JSON.stringify(loadMealSuggestionPending(roomId)), id: JSON.stringify(id) });
  if (rest !== null) writeMealSuggestionPending(roomId, JSON.parse(rest) as MealSuggestion[]);
}

export function listMealSuggestionPendingRooms(): string[] {
  return circleQueueRooms("meal");
}

/** 4348: the old device-local queue (`MEAL_SUGGESTION_PENDING_PREFIX<room>`) into the pot — once, at start (`circle-receipt-queues.ts`). */
export function moveLegacyMealSuggestionPending(): number {
  return moveLegacyCircleQueue(MEAL_SUGGESTION_PENDING_PREFIX, pendingKey, "meal", "meal-suggestion");
}

// ── Distributor (own devices) ────────────────────────────────────────────────

let wired = false;

export function initMealSuggestionSync(): void {
  if (wired) return;
  wired = true;
  registerSyncPot<MealSuggestion>({
    pot: POT,
    idOf: (s) => s?.id ?? "",
    updatedAtOf: (s) => JSON.parse(cookingAsk<string>("suggestions", { q: "anchor", suggestion: JSON.stringify(s) })) as string,
    applyUpsert: (s) => applySyncedMealSuggestion(s),
    applyRemove: () => false,
    readState: () => readAll(),
  });
  syncBackfillOnce(POT, () => readAll());
}
