/**
 * The sending ledger — the one place that knows a sending of mine ARRIVED
 * (Card 0.89, Deckblatt 1834).
 *
 * WHY IT EXISTS. The delivery queue cannot say „delivered": a receipt REMOVES
 * the order, and so do six other things (the own send success of a row without
 * a receipt, the hold at the first proof, a re-queue, removing a person,
 * clearing a chat, the „sent = gone" fallback of the flush). An empty queue is
 * „nothing lies here", never „it arrived". And `StoredMessage.status:
 * 'delivered'` cannot say it either — it is written at three places WITHOUT any
 * receipt. A check built on either would be the false Yes **P16** forbids.
 *
 * WHAT IT HOLDS. One record per sending: which target devices were parked, each
 * with the receipt of the order parked for it, and which of them came back
 * acknowledged, with the receipt that came back. A target counts as reached
 * only while both receipts are the same — a re-park with a new receipt (an
 * edited appointment, a changed answer) makes the old one stale by itself.
 *
 * WHO WRITES. `noteSendingParked` — the park grips of the queues, nothing else.
 * `noteSendingReached` — the two receipt handlers, nothing else
 * (`tests/sending-state.smoke.mjs` derives the call sites from the source).
 *
 * WHAT IT NEVER HOLDS. A reason, a time of reading, anything about the other
 * person beyond „this device of theirs acknowledged this receipt" — which the
 * queue knew anyway (**P9**).
 */

import { definePot, registerSyncPot, syncRemoveMany, syncUpsert, type SyncPotSpec } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { deliveryAct, deliveryActText, deliveryAsk } from "@/app/lib/core/delivery-core";
import { sendingId, sweepPick } from "@/app/lib/sending-rules";
import { deliveryNumbers } from "@/app/lib/delivery-rest-rules";

/** The ledger's key — the core reads and writes it through the store door (4454p). */
export const LEDGER_KEY = localKey("aregoland_sending_ledger", {
  travels: "pot",
  pot: "sending_ledger",
});

const POT_SENDING_LEDGER = definePot<SendingRecord>("sending_ledger");

/** Fires after every change — local or arrived over the sync. */
export const SENDING_LEDGER_CHANGED = "aregoland-sending-ledger-changed";

/**
 * One sending, as its sender's devices know it.
 *
 * The field list is closed on purpose: a reason field here would be a reason a
 * surface could later show after all (**P9**). The run holds the list.
 */
export interface SendingRecord {
  /** The sending — see {@link chatSending}, {@link invitationSending}, {@link answerSending}. */
  id: string;
  /** Target device → the receipt of the order parked for it. */
  parked: Record<string, string>;
  /** Target device → the receipt that came back from it. */
  reached: Record<string, string>;
  /**
   * Every person of a CHAT sending has been reached. Final, because a chat
   * sending's receipt is its `msgId` and never changes — so the record can
   * drop its device maps (see {@link sweepSendingLedger}). Never set on an
   * invitation or an answer: an edit re-parks them with a new receipt.
   */
  done?: true;
  /**
   * 3644 (ceo 3644t): target device → the receipt of its order whose trying
   * ENDED and which then left the queue (7 days after it ended, 24 h in the
   * test world — {@link noteSendingEnded}). The „nicht zugestellt“ of the
   * sending stands here from then on instead of in the queue. Like `reached`,
   * it counts only while it names the parked receipt: a re-park makes it stale.
   * No reason, no time — only that the order of this target ended (**P9**).
   */
  ended?: Record<string, string>;
  updatedAt: string;
}

/** A chat sending — text or file, 1:1 or circle. Its receipt is the `msgId`. */
export function chatSending(msgId: string): string {
  return sendingId("chat", msgId);
}

/** The invitation of an appointment — the version currently on its way. */
export function invitationSending(eventId: string): string {
  return sendingId("invite", eventId);
}

/** My answer to an invitation. */
export function answerSending(eventId: string): string {
  return sendingId("answer", eventId);
}

/**
 * The FIRST invitation of an appointment, per invitee (2076, 0.1.68). Parked
 * once per target and never re-parked by a later change, so it remembers whether
 * that invitee has ever been reached — which the invitation record cannot: a
 * change re-parks it with a new receipt and the old „reached" goes stale. Read
 * only to choose the word of the line, „Einladung" or „Änderung".
 */
export function firstInvitationSending(eventId: string): string {
  return sendingId("inviteFirst", eventId);
}

/** What a withdrawal withdraws — an appointment, a task, a task list. */
export type WithdrawalObject = "event" | "task" | "task-list";

/**
 * A withdrawal of mine (2076, 0.1.68): cancelling an appointment or removing
 * invitees from it, withdrawing a task or a task list. One record per object;
 * every target it was ever sent to is in it.
 */
export function withdrawalSending(object: WithdrawalObject, id: string): string {
  return sendingId("withdraw", object, id);
}

/** What a task line folds — a task or a task list (2755, 0.1.68). */
export type TaskObject = "task" | "task-list";

/**
 * The invitation of a task or a task list — the version currently on its way
 * (2755, 0.1.68). A change re-parks it with a new receipt, like the
 * appointment's ({@link invitationSending}).
 */
export function taskInvitationSending(object: TaskObject, id: string): string {
  return sendingId("taskInvite", object, id);
}

/**
 * The FIRST invitation of a task or a task list, per member (2755) — the same
 * job as {@link firstInvitationSending}: it decides „Einladung" or „Änderung".
 */
export function firstTaskInvitationSending(object: TaskObject, id: string): string {
  return sendingId("taskInviteFirst", object, id);
}

/** The state a task sends on — „erledigt", „wieder offen" (2755). */
export function taskStatusSending(taskId: string): string {
  return sendingId("taskStatus", taskId);
}

/**
 * The state of one entry of a task list, sent on (2755). One record per entry:
 * two entries checked off one after the other are two Sendungen, and the second
 * must not make the first one's receipt stale.
 */
export function listItemStatusSending(listId: string, taskId: string): string {
  return sendingId("listItemStatus", listId, taskId);
}

/** The common start of every entry record of one list — see {@link readSendingsWithPrefix}. */
export function listItemStatusPrefix(listId: string): string {
  return sendingId("listItemPrefix", listId);
}

/**
 * The circle objects that have a place of their own for their state (2754,
 * 0.1.68): a moment I posted, and the six areas — pinboard entry, bring list,
 * poll, timetable, expense, budget line. The circle timeline has none (its
 * only place is the row above the group list, which reads the queues).
 */
export type CircleObject = "moment" | "pinboard" | "bring" | "food" | "poll" | "timetable" | "cost" | "budget";

/**
 * The version of a circle object I sent last, per member device (2754). Every
 * later send re-parks it with a new receipt, like an appointment's invitation.
 */
export function circleSending(object: CircleObject, id: string): string {
  return sendingId("circle", object, id);
}

function emitChanged(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(SENDING_LEDGER_CHANGED)); } catch { /* no window */ }
}

/*
 * 4454p — the ledger is the core's (card 0 part `delivery`,
 * `transport::delivery::ledger`): the records and their reading, every
 * writer, the merge, the travel rule, the pot's receiving side, the sweep's
 * write and the write-behind (3858: the first write onto a stored ledger
 * keeps the new list waiting with the text it was read from; reads answer
 * the waiting list while the store holds that text; the flush stores it —
 * unless the stored text moved on, which drops it). This file keeps the
 * timer of that flush, the page events that flush early, the change event
 * and the device sync's calls the core asks for.
 */

// 5987i: `LEDGER_SAVE_DELAY_MS` is the core's (`ledger::LEDGER_SAVE_DELAY_MS`; `deliveryNumbers()`).

let saveTimer: ReturnType<typeof setTimeout> | null = null;

interface LedgerDone<T> {
  ret: T;
  changed: boolean;
  schedule: boolean;
  dropped: boolean;
  sync: Array<{ op: "upsert"; value: SendingRecord } | { op: "remove"; id: string }>;
}

/** One ledger write on the core, and what it asks of the platform. */
function ledgerAct<T>(action: Record<string, unknown>): T {
  return ledgerDone(deliveryAct<LedgerDone<T>>(action));
}

function ledgerDone<T>(done: LedgerDone<T>): T {
  if (done.dropped && saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (done.schedule && !saveTimer) {
    saveTimer = setTimeout(flushSendingLedger, deliveryNumbers().ledgerSaveDelayMs);
    (saveTimer as { unref?: () => void }).unref?.();
  }
  if (done.changed) emitChanged();
  const removes: string[] = [];
  for (const o of done.sync) {
    if (o.op === "upsert") syncUpsert(POT_SENDING_LEDGER, o.value);
    else removes.push(o.id);
  }
  if (removes.length > 0) syncRemoveMany(POT_SENDING_LEDGER, removes);
  return done.ret;
}

/** Store the waiting list now (page hidden or gone; `LEDGER_SAVE_DELAY_MS` passed). */
export function flushSendingLedger(): void {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  ledgerAct<null>({ op: "flush" });
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", flushSendingLedger);
  window.addEventListener("visibilitychange", () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") flushSendingLedger();
  });
}

/** The record of one sending, or `null`. */
export function readSending(id: string): SendingRecord | null {
  return ledgerAct<SendingRecord | null>({ op: "ledgerGet", id });
}

/** 3858: the whole ledger parsed once per text the core answered — an unchanged ledger is not parsed again. */
let allCache: { text: string; map: Map<string, SendingRecord> } | null = null;

/** The whole ledger, id → record — one read for a fold over many sendings (3948). */
export function readSendingLedger(): ReadonlyMap<string, SendingRecord> {
  const text = deliveryActText({ op: "ledgerAll" });
  if (allCache && allCache.text === text) return allCache.map;
  const list = ledgerDone(JSON.parse(text) as LedgerDone<SendingRecord[]>);
  const map = new Map(list.map((r) => [r.id, r]));
  allCache = { text, map };
  return map;
}

/** Every record whose id starts with `prefix` (e.g. one list's item states). */
export function readSendingsWithPrefix(prefix: string): SendingRecord[] {
  return ledgerAct<SendingRecord[]>({ op: "ledgerPrefix", prefix });
}

/**
 * A queue parked `receipt` for `target` under sending `id`. A new park of a
 * target takes its „ended" mark away (3644).
 */
export function noteSendingParked(id: string, target: string, receipt: string): void {
  ledgerAct<null>({ op: "parked", id, target, receipt, now: Date.now() });
}

/**
 * 3301 (H4c): a further identity's ledger moves in under this device — its
 * targets tagged `<target>@<identity>` (they never travel), merged.
 */
export function adoptIdentityLedger(raw: unknown, identityDeviceId: string): boolean {
  return ledgerAct<boolean>({ op: "adopt", raw: JSON.stringify(raw === undefined ? null : raw), identity: identityDeviceId });
}

/** The receipt of `target` removed the order `receipt` of sending `id`. */
export function noteSendingReached(id: string, target: string, receipt: string): void {
  ledgerAct<null>({ op: "reached", id, target, receipt, now: Date.now() });
}

/**
 * 3644: the ended order of `target`/`receipt` leaves its queue — every record
 * that parked exactly it and was not reached keeps „nicht zugestellt".
 * Returns the sendings marked.
 */
export function noteSendingEnded(target: string, receipt: string): string[] {
  return ledgerAct<string[]>({ op: "ended", target, receipt, now: Date.now() });
}

/** 3644v „Nicht mehr senden": the records go; those that travel go on the other own devices too. */
export function dropSendingRecords(ids: readonly string[]): number {
  return ledgerAct<number>({ op: "drop", ids: [...ids] });
}

/** The targets whose order ended and left the queue (3644). */
export function endedTargetsOf(record: SendingRecord | null): string[] {
  return deliveryAsk<string[]>({ q: "endedTargets", record: record === null || record === undefined ? null : JSON.stringify(record) });
}

/** Merge two forms of one record: parked the union (newer wins), reached only where it matches, `done` wins. */
export function mergeSendingRecords(mine: SendingRecord, theirs: SendingRecord): SendingRecord {
  return deliveryAsk<SendingRecord>({ q: "merge", mine: JSON.stringify(mine), theirs: JSON.stringify(theirs) });
}

/**
 * The start sweep: records no longer shown go (locally, no deletion note); a
 * chat record that reached everyone folds to `done`. What counts as shown is
 * the caller's (`sending-sweep.ts`: the ids and prefixes the core named); which
 * records are shown and which shown chat sendings are still to fold is the
 * core's (5987h `sweepPick`); whether those reached everyone the caller asks
 * (`allReached`, handed the candidates, answering their ids).
 */
export function sweepSendingLedger(
  shown: readonly string[],
  prefixes: readonly string[],
  allReached: (candidates: SendingRecord[]) => string[],
): { removed: number; folded: number } {
  const ledger = readSendingLedger();
  const pick = sweepPick([...ledger.values()], shown, prefixes);
  const candidates = pick.candidates.map((id) => ledger.get(id)).filter((r): r is SendingRecord => !!r);
  const reachedIds = candidates.length > 0 ? allReached(candidates) : [];
  return ledgerAct<{ removed: number; folded: number }>({ op: "sweep", shown: pick.shown, allReached: reachedIds });
}

/** Register the pot with the device sync (App.tsx, the registration chain). */
export function initSendingLedgerSync(): void {
  registerSyncPot<SendingRecord>(sendingLedgerPot);
}

/** The pot `sending_ledger`: only records that travel (3301 H4c), merged on arrival, never replaced. */
export const sendingLedgerPot: SyncPotSpec<SendingRecord> = {
  pot: POT_SENDING_LEDGER,
  idOf: (r) => r.id,
  updatedAtOf: (r) => r.updatedAt ?? "",
  readState: () => ledgerAct<SendingRecord[]>({ op: "ledgerPot" }),
  applyUpsert(incoming) {
    if (incoming === null || typeof incoming !== "object") return false;
    return ledgerAct<boolean>({ op: "upsert", item: JSON.stringify(incoming) });
  },
  applyRemove(id) {
    return ledgerAct<boolean>({ op: "remove", id });
  },
};
