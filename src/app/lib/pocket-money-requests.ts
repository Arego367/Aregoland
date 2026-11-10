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
import { localKeyFamily } from "@/app/lib/local-store";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { SendRoom } from "@/app/lib/send-room";
import { registerAskSource } from "@/app/lib/delivery-ask";
import {
  announceCirclePending, flushReceiptQueue, receiptQueue, stampReceipt, type ReceiptQueueOps, type WithReceipt,
} from "@/app/lib/circle-receipts";
import { circleQueueRooms, loadCircleQueue, mayDeliverCircleItem, moveLegacyCircleQueue, writeCircleQueue } from "@/app/lib/circle-pot";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { resendFromQueue } from "@/app/lib/delivery-resend";

/** The old key (until 4350d the core's queue per line) — read once at start to move it. */
const POCKET_MONEY_PENDING_PREFIX = "aregoland_pocket_money_pending_";
const POCKET_MONEY_PENDING_KEY = localKeyFamily(POCKET_MONEY_PENDING_PREFIX, {
  stays: "transport",
  why: "4350d: alte Warteschlange je Leitung für Taschengeld-Pakete — wird beim Start einmal in den reisenden Topf (`delivery_order`) gelegt und dann entfernt.",
});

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

// ── The queue per line (4350d: in the travelling pot) ───────────────────────
//
// 4350d: the queue lies in the travelling pot (family `house`, queue
// `pocket-money`, row `pocket-money`, `circle-pot.ts`): every own device may
// deliver an entry (it goes out in the name of the sending device, which the
// receiver binds to the guardian's or child's account), without a line it goes
// to the recipient's Nest, and towards a device that acknowledges pocket money
// (`pocketMoneyAckCapable`) only its receipt clears it; towards an older one the
// send success, as before. The slot rules stay the core's (one item per slot, at
// most 500 per line, leaving only with the stamp that was sent): the web hands
// it the line's list and lays the list it answers. Until 4350d the core kept
// `aregoland_pocket_money_pending_<room>`; read once at start to move it.

function lineQueue(roomId: string): unknown[] {
  return loadCircleQueue<unknown>(roomId, "pocket-money");
}

function writeLine(roomId: string, items: unknown[]): boolean {
  const stored = writeCircleQueue(roomId, "pocket-money", "pocket-money", items);
  announceCirclePending();
  return stored;
}

/** The waiting entries of one line, oldest first, with their marks. */
export function loadPocketMoneyPending(roomId: string): WithReceipt<PocketMoneyPending>[] {
  return JSON.parse(askCircle<string>("pocketMoney", false, { q: "pending", queue: JSON.stringify(lineQueue(roomId)) })) as WithReceipt<PocketMoneyPending>[];
}

/**
 * Einreihen — `ack`: the receipt id the door minted for this target. `false` =
 * die Sendung liegt NIRGENDS, ist also nicht eingereiht (1445/1889x, **P16**);
 * eine volle Leitung lehnt das neue Paket ab (2950f).
 */
export function addPocketMoneyPending(roomId: string, item: PocketMoneyPending, ack: AckId = null): boolean {
  const stamped = stampReceipt<PocketMoneyPending>(item, "pocket-money", ack);
  const out = askCircle<{ queue: string | null }>("pocketMoney", false, {
    q: "pendingParked", queue: JSON.stringify(lineQueue(roomId)), item: JSON.stringify(stamped),
  });
  return out.queue !== null && writeLine(roomId, JSON.parse(out.queue) as unknown[]);
}

/** Nur die Fassung, die WIRKLICH verschickt wurde, verlässt die Warteschlange (1889p/z). */
export function removePocketMoneyPending(roomId: string, item: PocketMoneyPending): boolean {
  const queue = lineQueue(roomId);
  const out = askCircle<{ queue: string }>("pocketMoney", false, { q: "pendingWithout", queue: JSON.stringify(queue), item: JSON.stringify(item) });
  const kept = JSON.parse(out.queue) as unknown[];
  return kept.length === queue.length || writeLine(roomId, kept);
}

/** Lay one line's whole list (the vectors' writer). `false`: nothing stored. */
export function writePocketMoneyPending(roomId: string, items: unknown[]): boolean {
  return writeLine(roomId, items);
}

/** Every pair room — of THIS device — with waiting pocket money. */
export function listPocketMoneyPendingRooms(): string[] {
  return circleQueueRooms("pocket-money");
}

// Built on first use: the receipt rules ask the door's tables, and this module
// is loaded inside the door's import cycle.
let ops: ReceiptQueueOps<PocketMoneyPending> | null = null;
const realOps = () => (ops ??= receiptQueue<PocketMoneyPending>("pocket-money", {
  load: loadPocketMoneyPending,
  write: writeLine,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "pocket-money"),
}));
export const pocketMoneyReceipts: ReceiptQueueOps<PocketMoneyPending> = {
  kind: "pocket-money",
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "pocket-money"),
  removeByAckIds: (roomId, ackIds) => realOps().removeByAckIds(roomId, ackIds),
  bumpAttempts: (roomId, ackId) => realOps().bumpAttempts(roomId, ackId),
  endTrying: (roomId, ackId, until) => realOps().endTrying(roomId, ackId, until),
  ensureDeadlines: (roomId, now) => realOps().ensureDeadlines(roomId, now),
  ensureReceiptIds: (roomId) => realOps().ensureReceiptIds(roomId),
  load: (roomId) => realOps().load(roomId),
  askIds: (roomId) => realOps().askIds(roomId),
  reopenEnded: (roomId, pick, now) => realOps().reopenEnded(roomId, pick, now),
  reopenPicked: (roomId, pick, rules, now) => realOps().reopenPicked(roomId, pick, rules, now),
  scan: (items, rules) => realOps().scan(items, rules),
  sweep: (roomId, target, rules, now) => realOps().sweep(roomId, target, rules, now),
  sendingsAnsweredBy: (roomId, ackIds) => realOps().sendingsAnsweredBy(roomId, ackIds),
};

/** A receipt came back on this line — clear whichever pocket money waited for it. */
export function removePocketMoneyByAckIds(roomId: string, ackIds: readonly string[]): number {
  if (!ackIds.length || !targetOfRoom(roomId)) return 0;
  return pocketMoneyReceipts.removeByAckIds(roomId, ackIds);
}

registerAskSource("pocket-money", (roomId) =>
  targetOfRoom(roomId) ? pocketMoneyReceipts.askIds(roomId).map((id) => ({ kind: "pocket-money" as const, id })) : [],
);

/** Once, at start: the old device-local queue into the pot. Returns how many moved. */
export function migrateLegacyPocketMoneyPending(): number {
  return moveLegacyCircleQueue(POCKET_MONEY_PENDING_PREFIX, POCKET_MONEY_PENDING_KEY, "pocket-money", "pocket-money");
}

/** What a flush needs of the P2P manager. */
export interface PocketMoneySender {
  /** One entry on the wire, in the name of THIS device; `ob` its receipt id. */
  send(room: SendRoom, item: PocketMoneyPending, ob: string | null): Promise<boolean>;
  /** Does the device on this line acknowledge pocket money (`pocketMoneyAckCapable`)? */
  acknowledges(roomId: string): boolean;
}

const flushing = new Map<string, Promise<void>>();

/** Re-send this line's pocket money, in order, through the common queue run; one run per line at a time. */
export function flushPocketMoneyPendingQueue(sender: PocketMoneySender, roomId: string): Promise<void> {
  const running = flushing.get(roomId);
  if (running) return running;
  const run = (async () => {
    if (!lineQueue(roomId).length) return;
    pocketMoneyReceipts.ensureDeadlines(roomId);
    await flushReceiptQueue({
      roomId,
      ops: pocketMoneyReceipts,
      peerAcknowledges: sender.acknowledges(roomId),
      items: loadPocketMoneyPending(roomId),
      send: (item, ob, marks) => resendFromQueue(
        { kind: "pocket-money", roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: "queue" },
        (room) => sender.send(room, item, ob),
      ),
      clearOnSendOk: (item) => { removePocketMoneyPending(roomId, item); },
    });
  })().finally(() => { flushing.delete(roomId); });
  flushing.set(roomId, run);
  return run;
}
