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
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

const LEDGER_KEY = localKey("aregoland_sending_ledger", {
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
  return `chat:${msgId}`;
}

/** The invitation of an appointment — the version currently on its way. */
export function invitationSending(eventId: string): string {
  return `invite:${eventId}`;
}

/** My answer to an invitation. */
export function answerSending(eventId: string): string {
  return `answer:${eventId}`;
}

/**
 * The FIRST invitation of an appointment, per invitee (2076, 0.1.68). Parked
 * once per target and never re-parked by a later change, so it remembers whether
 * that invitee has ever been reached — which the invitation record cannot: a
 * change re-parks it with a new receipt and the old „reached" goes stale. Read
 * only to choose the word of the line, „Einladung" or „Änderung".
 */
export function firstInvitationSending(eventId: string): string {
  return `invite-first:${eventId}`;
}

/** What a withdrawal withdraws — an appointment, a task, a task list. */
export type WithdrawalObject = "event" | "task" | "task-list";

/**
 * A withdrawal of mine (2076, 0.1.68): cancelling an appointment or removing
 * invitees from it, withdrawing a task or a task list. One record per object;
 * every target it was ever sent to is in it.
 */
export function withdrawalSending(object: WithdrawalObject, id: string): string {
  return `withdraw:${object}:${id}`;
}

/** What a task line folds — a task or a task list (2755, 0.1.68). */
export type TaskObject = "task" | "task-list";

/**
 * The invitation of a task or a task list — the version currently on its way
 * (2755, 0.1.68). A change re-parks it with a new receipt, like the
 * appointment's ({@link invitationSending}).
 */
export function taskInvitationSending(object: TaskObject, id: string): string {
  return object === "task" ? `task-invite:${id}` : `list-invite:${id}`;
}

/**
 * The FIRST invitation of a task or a task list, per member (2755) — the same
 * job as {@link firstInvitationSending}: it decides „Einladung" or „Änderung".
 */
export function firstTaskInvitationSending(object: TaskObject, id: string): string {
  return object === "task" ? `task-invite-first:${id}` : `list-invite-first:${id}`;
}

/** The state a task sends on — „erledigt", „wieder offen" (2755). */
export function taskStatusSending(taskId: string): string {
  return `task-status:${taskId}`;
}

/**
 * The state of one entry of a task list, sent on (2755). One record per entry:
 * two entries checked off one after the other are two Sendungen, and the second
 * must not make the first one's receipt stale.
 */
export function listItemStatusSending(listId: string, taskId: string): string {
  return `${listItemStatusPrefix(listId)}${taskId}`;
}

/** The common start of every entry record of one list — see {@link readSendingsWithPrefix}. */
export function listItemStatusPrefix(listId: string): string {
  return `list-item-status:${listId}:`;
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
  return `circle:${object}:${id}`;
}

function emitChanged(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(SENDING_LEDGER_CHANGED)); } catch { /* no window */ }
}

// A render reads the ledger once per message on screen; parsing the list each
// time would cost a parse per bubble. The cache is keyed by the stored TEXT,
// not by „this module wrote last": a restore or another tab writes the key
// directly, and a cache that trusted itself would show the old state.
let cache: { raw: string; map: Map<string, SendingRecord> } | null = null;

function isRecord(r: unknown): r is SendingRecord {
  const x = r as SendingRecord | null;
  return !!x && typeof x.id === "string" && !!x.parked && typeof x.parked === "object"
    && !!x.reached && typeof x.reached === "object";
}

function readAll(): Map<string, SendingRecord> {
  const raw = readLocal(LEDGER_KEY) ?? "";
  // 3718 pattern: a store changed from outside while a write waits (account
  // wiped, a restore, another tab) wins — the waiting stand goes.
  if (waiting && raw !== waiting.base) dropWaiting();
  if (waiting) return waiting.map;
  if (cache && cache.raw === raw) return cache.map;
  const map = new Map<string, SendingRecord>();
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) for (const r of parsed) if (isRecord(r)) map.set(r.id, r);
  } catch { /* unreadable — an empty ledger, which shows no state rather than a wrong one */ }
  cache = { raw, map };
  return map;
}

/**
 * 3858: the ledger is written a moment later, once for every change that came
 * meanwhile — not once per change. The page-load measuring named it on kind
 * (Android) in the start minute: 575 writes a minute, each the whole ledger
 * (~120k characters) anew and each parsed again by the next read — the page
 * blocked a fifth of the time. While a write waits, the map in memory is the
 * ledger: every read here gets it at once. A page that ends inside the wait
 * loses the notes of those seconds — the window the device sync outbox has
 * (`device-sync-outbox.ts`, 3718); the records went to the sister devices
 * live already, and a lost „reached" shows no check, never a false one
 * (**P16**). The page going away writes at once.
 */
export const LEDGER_SAVE_DELAY_MS = 2000;
/** The ledger in memory, with the stored text it was derived from. */
let waiting: { base: string; map: Map<string, SendingRecord> } | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function dropWaiting(): void {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  waiting = null;
}

/** Store `map` now; the parse cache keeps it, so the next read parses nothing. */
function storeNow(map: Map<string, SendingRecord>): boolean {
  const raw = JSON.stringify([...map.values()]);
  const written = writeLocal(LEDGER_KEY, raw);
  // A refused write lies on the shelf (`local-store.ts`) and reads back the same.
  cache = readLocal(LEDGER_KEY) === raw ? { raw, map } : null;
  return written;
}

function writeAll(map: Map<string, SendingRecord>): boolean {
  if (!waiting) {
    const base = readLocal(LEDGER_KEY);
    // An empty ledger takes its first change at once: a wait needs a stored
    // stand to compare with — an emptied store (account wiped) reads the same
    // as a ledger that was empty, and the old records must never come back.
    if (base === null) {
      const written = storeNow(map);
      emitChanged();
      return written;
    }
    waiting = { base, map };
  } else waiting.map = map;
  if (!saveTimer) {
    saveTimer = setTimeout(flushSendingLedger, LEDGER_SAVE_DELAY_MS);
    (saveTimer as { unref?: () => void }).unref?.();
  }
  emitChanged();
  return true;
}

/** 3858: write the waiting ledger now (page going away; runs). */
export function flushSendingLedger(): void {
  const w = waiting;
  dropWaiting();
  if (!w) return;
  // Changed from outside inside the wait — a newer stand, or the store emptied: that wins.
  if (readLocal(LEDGER_KEY) !== w.base) return;
  storeNow(w.map);
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", flushSendingLedger);
  window.addEventListener("visibilitychange", () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") flushSendingLedger();
  });
}

function nowIso(): string {
  return new Date().toISOString();
}

/** The record of one sending, or `null` when this device knows nothing of it. */
export function readSending(id: string): SendingRecord | null {
  return readAll().get(id) ?? null;
}

/**
 * 3948: the whole ledger from ONE read — for a fold over many sendings. Each
 * {@link readSending} takes the stored text again to see whether it changed
 * from outside; a fold over every ended sending of the Menschen list did that
 * once per sending and refresh. Hold it for one fold, never change it.
 */
export function readSendingLedger(): ReadonlyMap<string, SendingRecord> {
  return readAll();
}

/** Every record whose id starts with `prefix` — the entries of one list (2755). */
export function readSendingsWithPrefix(prefix: string): SendingRecord[] {
  if (!prefix) return [];
  return [...readAll().values()].filter((r) => r.id.startsWith(prefix));
}

/**
 * Note that a target was parked for this sending, with the receipt of its order.
 *
 * Called by the park grips of the queues — the door's first pass parks every
 * target before the first byte goes out (0.57), so the set is complete even for
 * a target whose order the own send success removes a moment later. That
 * target stays „unknown" in the fold and holds the sign back, instead of
 * letting a false check through.
 */
export function noteSendingParked(id: string, target: string, receipt: string): void {
  if (!id || !target || !receipt) return;
  const all = readAll();
  const before = all.get(id);
  if (before?.done) return; // a chat sending that reached everyone stays reached
  // 3644: a new park of this target (also „Erneut senden“ with the same
  // receipt) takes its ended mark away — its order tries again.
  const endedHere = before?.ended?.[target] !== undefined;
  if (before?.parked[target] === receipt && !endedHere) return;
  const reached = { ...(before?.reached ?? {}) };
  if (reached[target] !== undefined && reached[target] !== receipt) delete reached[target];
  const ended = { ...(before?.ended ?? {}) };
  delete ended[target];
  const next: SendingRecord = {
    id,
    parked: { ...(before?.parked ?? {}), [target]: receipt },
    reached,
    ...(Object.keys(ended).length ? { ended } : {}),
    updatedAt: nowIso(),
  };
  const copy = new Map(all);
  copy.set(id, next);
  if (!writeAll(copy)) return; // nothing stored ⇒ nothing announced (1409f)
  if (recordTravels(next)) syncUpsert(POT_SENDING_LEDGER, next);
}

/**
 * 3301 (H5): the ledger of a profile's put-away stand — its targets addressed
 * `<peer>@<identity device>` like its orders; kept on this device.
 */
export function adoptIdentityLedger(raw: unknown, identityDeviceId: string): boolean {
  if (!identityDeviceId || !Array.isArray(raw)) return !!identityDeviceId;
  const tag = (m: Record<string, string>) =>
    Object.fromEntries(Object.entries(m ?? {}).map(([t, r]) => [t.includes("@") ? t : `${t}@${identityDeviceId}`, r]));
  const all = new Map(readAll());
  for (const r of raw) {
    if (!isRecord(r)) continue;
    const mine = all.get(r.id);
    const next: SendingRecord = { ...r, parked: tag(r.parked), reached: tag(r.reached), ...(r.ended ? { ended: tag(r.ended) } : {}) };
    all.set(r.id, mine ? mergeSendingRecords(mine, next) : next);
  }
  return writeAll(all);
}

/**
 * 3301 (H4c): a sending of a further own identity (its targets read
 * `<peer>@<own id>`, `delivery-queue.ts`) stays on this device — its
 * conversation does, and a hidden identity's never travels by itself (2.7.4).
 */
function recordTravels(record: SendingRecord): boolean {
  const isIdentityTarget = (t: string) => t.includes("@");
  return !Object.keys(record.parked).some(isIdentityTarget) && !Object.keys(record.reached).some(isIdentityTarget);
}

/**
 * Note that a target acknowledged this sending — THE fact a check stands on.
 *
 * **Only the two receipt handlers call this**, and only for orders the receipt
 * really removed. Anything else that writes here — a send success, an empty
 * queue, `status: 'delivered'` — would put a check on something nobody
 * acknowledged (**P16**). The run derives the call sites from the source.
 */
export function noteSendingReached(id: string, target: string, receipt: string): void {
  if (!id || !target || !receipt) return;
  const all = readAll();
  const before = all.get(id);
  if (before?.done) return;
  if (before?.reached[target] === receipt) return;
  const ended = { ...(before?.ended ?? {}) };
  delete ended[target];
  const next: SendingRecord = {
    id,
    parked: { ...(before?.parked ?? {}) },
    reached: { ...(before?.reached ?? {}), [target]: receipt },
    ...(Object.keys(ended).length ? { ended } : {}),
    updatedAt: nowIso(),
  };
  const copy = new Map(all);
  copy.set(id, next);
  if (!writeAll(copy)) return;
  if (recordTravels(next)) syncUpsert(POT_SENDING_LEDGER, next);
}

/**
 * 3644 (ceo 3644t): the order of `target` with this `receipt` ended and now
 * leaves the queue — every record that parked exactly this receipt for the
 * target keeps „nicht zugestellt“ from here on. Only the queue's leave of an
 * ENDED order calls this (`sending-sweep.ts`); a target already reached, or
 * parked again with another receipt, is left alone. Returns the sendings marked.
 */
export function noteSendingEnded(target: string, receipt: string): string[] {
  if (!target || !receipt) return [];
  const all = readAll();
  const marked: SendingRecord[] = [];
  for (const record of all.values()) {
    if (record.done || record.parked[target] !== receipt || record.reached[target] === receipt) continue;
    if (record.ended?.[target] === receipt) continue;
    marked.push({ ...record, ended: { ...(record.ended ?? {}), [target]: receipt }, updatedAt: nowIso() });
  }
  if (marked.length === 0) return [];
  const copy = new Map(all);
  for (const r of marked) copy.set(r.id, r);
  if (!writeAll(copy)) return [];
  for (const r of marked) if (recordTravels(r)) syncUpsert(POT_SENDING_LEDGER, r);
  return marked.map((r) => r.id);
}

/**
 * 4219 (0.1.68 „Nicht mehr senden"): the person gave these Sendungen up — their
 * records go, here and on my other devices (a record that travels takes its
 * removal along, or a sister device would hand the X back). Only the caller
 * that dropped their last waiting entry calls this (`giveUpCircleGroup`).
 * Returns how many went.
 */
export function dropSendingRecords(ids: readonly string[]): number {
  if (ids.length === 0) return 0;
  const all = readAll();
  const gone = ids.map((id) => all.get(id)).filter((r): r is SendingRecord => !!r);
  if (gone.length === 0) return 0;
  const copy = new Map(all);
  for (const r of gone) copy.delete(r.id);
  if (!writeAll(copy)) return 0;
  const travelling = gone.filter(recordTravels).map((r) => r.id);
  if (travelling.length > 0) syncRemoveMany(POT_SENDING_LEDGER, travelling);
  return gone.length;
}

/** 3644: the targets whose order of this sending ended and left the queue (see {@link SendingRecord.ended}). */
export function endedTargetsOf(record: SendingRecord | null): string[] {
  if (!record?.ended) return [];
  return Object.entries(record.ended)
    .filter(([t, r]) => record.parked[t] === r && record.reached[t] !== r)
    .map(([t]) => t);
}

/**
 * Merge two copies of one record — the receiving side of the sync.
 *
 * `parked` is the union; where both name a different receipt for the same
 * target, the newer record wins (that is a re-park). `reached` is the union,
 * kept only where it matches the merged `parked` — a receipt noted on the other
 * device is never lost behind a local write, and a stale one never counts.
 * `done` wins: it is only ever set on a chat sending, whose receipt never
 * changes.
 */
export function mergeSendingRecords(mine: SendingRecord, theirs: SendingRecord): SendingRecord {
  if (mine.done || theirs.done) {
    const newer = Date.parse(theirs.updatedAt ?? "") > Date.parse(mine.updatedAt ?? "") ? theirs : mine;
    return { id: mine.id, parked: {}, reached: {}, done: true, updatedAt: newer.updatedAt };
  }
  const theirsNewer = Date.parse(theirs.updatedAt ?? "") > Date.parse(mine.updatedAt ?? "");
  const [newer, older] = theirsNewer ? [theirs, mine] : [mine, theirs];
  const parked: Record<string, string> = { ...older.parked, ...newer.parked };
  const reached: Record<string, string> = {};
  for (const source of [older.reached, newer.reached]) {
    for (const [target, receipt] of Object.entries(source)) {
      if (parked[target] === undefined || parked[target] === receipt) reached[target] = receipt;
    }
  }
  // 3644: an ended mark counts while it names the merged parked receipt and
  // nothing reached it. The newer record decides: if it parked the target
  // again without the mark, the target tries again.
  const ended: Record<string, string> = {};
  for (const [target, receipt] of Object.entries(newer.ended ?? {})) {
    if (parked[target] === receipt && reached[target] !== receipt) ended[target] = receipt;
  }
  for (const [target, receipt] of Object.entries(older.ended ?? {})) {
    if (target in ended || newer.parked[target] !== undefined) continue;
    if (parked[target] === receipt && reached[target] !== receipt) ended[target] = receipt;
  }
  return { id: mine.id, parked, reached, ...(Object.keys(ended).length ? { ended } : {}), updatedAt: newer.updatedAt };
}

/**
 * Remove every record whose sending is not shown on this device any more —
 * a message deleted, cleared or trimmed off the end of its history, an
 * appointment deleted, an invitation gone (**R6**). And fold a chat record
 * whose every person was reached down to its fact alone.
 *
 * **Locally only, no deletion note.** A sister device may still show the same
 * message, and a deletion note would take its check away. A record another
 * device sends back is swept again at the next start. Runs once at start.
 *
 * `allReached` answers whether a chat record reached every person — the caller
 * brings it, because it needs the person index this module must not know.
 */
export function sweepSendingLedger(
  shown: (id: string) => boolean,
  allReached: (record: SendingRecord) => boolean,
): { removed: number; folded: number } {
  const all = readAll();
  const next = new Map<string, SendingRecord>();
  let removed = 0;
  let folded = 0;
  for (const [id, record] of all) {
    if (!shown(id)) { removed++; continue; }
    if (!record.done && id.startsWith("chat:") && allReached(record)) {
      next.set(id, { id, parked: {}, reached: {}, done: true, updatedAt: record.updatedAt });
      folded++;
      continue;
    }
    next.set(id, record);
  }
  if (removed > 0 || folded > 0) writeAll(next);
  return { removed, folded };
}

/** Register the pot. Idempotent; called once at app start. */
export function initSendingLedgerSync(): void {
  registerSyncPot<SendingRecord>(sendingLedgerPot);
}

/**
 * The pot as it registers itself — named so a run can drive the receiving side
 * directly. Not `registerJsonArrayPot`: that one replaces an entry wholesale,
 * and a receipt noted on a sister device has to MERGE ({@link mergeSendingRecords}).
 */
export const sendingLedgerPot: SyncPotSpec<SendingRecord> = {
  pot: POT_SENDING_LEDGER,
  idOf: (r) => r.id,
  updatedAtOf: (r) => r.updatedAt ?? "",
  readState: () => [...readAll().values()].filter(recordTravels),
  applyUpsert(incoming) {
    if (!isRecord(incoming)) return false;
    if (!recordTravels(incoming)) return false; // 3301 (H4c)
    const clean: SendingRecord = {
      id: incoming.id,
      parked: { ...incoming.parked },
      reached: { ...incoming.reached },
      ...(incoming.ended && typeof incoming.ended === "object" ? { ended: { ...incoming.ended } } : {}),
      ...(incoming.done ? { done: true as const } : {}),
      updatedAt: incoming.updatedAt ?? "",
    };
    const all = readAll();
    const mine = all.get(clean.id);
    const merged = mine ? mergeSendingRecords(mine, clean) : clean;
    if (mine && JSON.stringify(mine) === JSON.stringify(merged)) return false;
    const copy = new Map(all);
    copy.set(clean.id, merged);
    return writeAll(copy);
  },
  applyRemove(id) {
    const all = readAll();
    if (!all.has(id)) return false;
    const copy = new Map(all);
    copy.delete(id);
    return writeAll(copy);
  },
};
