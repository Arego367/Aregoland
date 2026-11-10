/**
 * The pocket money requests (11.14) and the queue per line as card 11's part
 * `pocketMoney` in the core (`core/src/cards/circle/pocket_money.rs`, cards
 * module; cover 4456, piece 4456t): a child's wishes and cash requests over
 * its ids, adding one, resolving one, a received request and one from a peer
 * (only the child opens, only a guardian resolves), and the queue of a line
 * (one item per slot, at most 500, leaving only with the stamp that was sent).
 * An adapter: it hands in the child's ids (card 2) and the time, draws an id
 * when the core asks for one, mirrors what the core wrote to the own devices
 * and tells the screens. `pocket-money.ts` re-exports it.
 */
import { syncUpsert, definePot } from "@/app/lib/sync-engine";
import { childAliasSet } from "@/app/lib/child-device-aliases";
import { askCircle } from "@/app/lib/core/pocket-money-core";
import type { PocketMoneyPending, PocketMoneyRequest, PocketMoneyRequestKind } from "@/app/lib/pocket-money";

const POT_REQUEST = definePot<PocketMoneyRequest>("pocket_money_request");
/** Same text as `POCKET_MONEY_EVENT` in `pocket-money.ts` (no load-time import across the pair). */
const EVENT = "aregoland-pocket-money-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(EVENT)); } catch { /* noop */ }
}

function requestOf(text: string | null): PocketMoneyRequest | null {
  return text === null ? null : (JSON.parse(text) as PocketMoneyRequest);
}

/** The requests pot's state: the stored requests as they lie. */
export function loadAllPocketMoneyRequests(): PocketMoneyRequest[] {
  return JSON.parse(askCircle<string>("pocketMoney", false, { q: "allRequests" })) as PocketMoneyRequest[];
}

export function loadPocketMoneyRequests(childId: string): PocketMoneyRequest[] {
  return JSON.parse(askCircle<string>("pocketMoney", false, { q: "requests", child: String(childId), aliases: [...childAliasSet(childId)] })) as PocketMoneyRequest[];
}

/** Kind legt einen Wunsch oder eine Bargeld-Anfrage an. */
export function addPocketMoneyRequest(args: {
  childId: string;
  kind: PocketMoneyRequestKind;
  text?: string;
  amountCents?: number;
  createdBy: string;
}): PocketMoneyRequest | null {
  const request = requestOf(askCircle<{ request: string | null }>("pocketMoney", true, { op: "request", args: JSON.stringify(args), at: new Date().toISOString() }).request);
  if (!request) return null;
  syncUpsert(POT_REQUEST, request);
  notify();
  return request;
}

/** Status-Übergang (Verwalter erledigt/lehnt ab) — LWW-gestempelt. */
export function resolvePocketMoneyRequest(id: string, status: "done" | "declined", resolvedBy: string): PocketMoneyRequest | null {
  const updated = requestOf(askCircle<{ request: string | null }>("pocketMoney", true, { op: "resolve", id: String(id), status, by: String(resolvedBy), at: new Date().toISOString() }).request);
  if (!updated) return null;
  syncUpsert(POT_REQUEST, updated);
  notify();
  return updated;
}

export function applyIncomingPocketMoneyRequest(raw: unknown): boolean {
  const applied = askCircle<{ applied: boolean }>("pocketMoney", true, { op: "requestIn", raw: JSON.stringify(raw ?? null) }).applied;
  if (applied) notify();
  return applied;
}

export function applyPocketMoneyRequestFromPeer(raw: unknown, senderIsChild: boolean): boolean {
  const applied = askCircle<{ applied: boolean }>("pocketMoney", true, { op: "requestPeer", raw: JSON.stringify(raw ?? null), child: senderIsChild }).applied;
  if (applied) notify();
  return applied;
}

export function loadPocketMoneyPending(roomId: string): PocketMoneyPending[] {
  return JSON.parse(askCircle<string>("pocketMoney", false, { q: "pending", room: String(roomId) })) as PocketMoneyPending[];
}

/**
 * Einreihen — `false` = die Sendung liegt NIRGENDS, ist also nicht eingereiht
 * (1445/1889x, **P16**); eine volle Leitung lehnt das neue Paket ab (2950f).
 */
export function addPocketMoneyPending(roomId: string, item: PocketMoneyPending): boolean {
  return askCircle<{ stored: boolean }>("pocketMoney", true, { op: "pendingAdd", room: String(roomId), item: JSON.stringify(item) }).stored;
}

/** Nur die Fassung, die WIRKLICH verschickt wurde, verlässt die Warteschlange (1889p/z). */
export function removePocketMoneyPending(roomId: string, item: PocketMoneyPending): boolean {
  return askCircle<{ stored: boolean }>("pocketMoney", true, { op: "pendingRemove", room: String(roomId), item: JSON.stringify(item) }).stored;
}
