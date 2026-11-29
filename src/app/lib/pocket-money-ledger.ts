/**
 * The pocket money ledger (11.14) as card 11's part `pocketMoney` in the core
 * (`core/src/cards/circle/pocket_money.rs`, cards module; cover 4456, piece
 * 4456s): a child's ledger with the schedule's credits, its rows with the
 * latest correction and its balance, a received record and one from a peer,
 * an expense, a deposit (5489), a correction, paid out and confirmed. An adapter: it hands in
 * the child's ids (card 2), today and the time, draws an id when the core
 * asks for one, mirrors what the core wrote to the own devices and tells the
 * screens. Resolving a cash request is `pocket-money-requests.ts`'.
 * `pocket-money.ts` re-exports it.
 */
import { syncUpsert, definePot } from "@/app/lib/sync-engine";
import { childAliasSet } from "@/app/lib/child-device-aliases";
import { askCircle } from "@/app/lib/core/pocket-money-core";
import { resolvePocketMoneyRequest } from "@/app/lib/pocket-money-requests";
import type { PocketMoneyEntry, PocketMoneyLedgerRow, PocketMoneyRequest } from "@/app/lib/pocket-money";

const POT_ENTRY = definePot<PocketMoneyEntry>("pocket_money_entry");
/** Same text as `POCKET_MONEY_EVENT` in `pocket-money.ts` (no load-time import across the pair). */
const EVENT = "aregoland-pocket-money-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(EVENT)); } catch { /* noop */ }
}

/** The local day `YYYY-MM-DD` (the platform's clock and zone). */
function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function read<T>(q: string, childId: string, today: string): T {
  return askCircle<T>("pocketMoney", false, { q, child: String(childId), aliases: [...childAliasSet(childId)], today });
}

function entryOf(text: string | null): PocketMoneyEntry | null {
  return text === null ? null : (JSON.parse(text) as PocketMoneyEntry);
}

/** The ledger pot's state: the stored records as they lie. */
export function loadPocketMoneyEntries(): PocketMoneyEntry[] {
  return JSON.parse(askCircle<string>("pocketMoney", false, { q: "entries" })) as PocketMoneyEntry[];
}

export function loadPocketMoneyLedger(childId: string, today = todayLocal()): PocketMoneyEntry[] {
  return JSON.parse(read<string>("ledger", childId, today)) as PocketMoneyEntry[];
}

export function loadPocketMoneyRows(childId: string, today = todayLocal()): PocketMoneyLedgerRow[] {
  return JSON.parse(read<string>("rows", childId, today)) as PocketMoneyLedgerRow[];
}

export function pocketMoneyBalanceCents(childId: string, today = todayLocal()): number {
  return read<number>("balance", childId, today);
}

export function applyIncomingPocketMoneyEntry(raw: unknown): boolean {
  const applied = askCircle<{ applied: boolean }>("pocketMoney", true, { op: "entry", raw: JSON.stringify(raw ?? null) }).applied;
  if (applied) notify();
  return applied;
}

export function applyPocketMoneyEntryFromPeer(raw: unknown, senderIsChild: boolean): boolean {
  const applied = askCircle<{ applied: boolean }>("pocketMoney", true, { op: "peer", raw: JSON.stringify(raw ?? null), child: senderIsChild }).applied;
  if (applied) notify();
  return applied;
}

type BookingArgs = {
  childId: string;
  amountCents: number;
  note: string;
  createdBy: string;
};

/** A guardian's booking that is in the balance at once: `expense` lowers it, `deposit` raises it. */
function addBooking(op: "expense" | "deposit", args: BookingArgs): PocketMoneyEntry | null {
  const entry = entryOf(askCircle<{ entry: string | null }>("pocketMoney", true, { op, args: JSON.stringify(args), today: todayLocal(), at: new Date().toISOString() }).entry);
  if (!entry) return null;
  syncUpsert(POT_ENTRY, entry);
  notify();
  return entry;
}

export function addPocketMoneyExpense(args: BookingArgs): PocketMoneyEntry | null {
  return addBooking("expense", args);
}

/** 5489: a guardian books money the child got (kind `deposit`, raises the balance). */
export function addPocketMoneyDeposit(args: BookingArgs): PocketMoneyEntry | null {
  return addBooking("deposit", args);
}

export function addPocketMoneyCorrection(args: {
  childId: string;
  refId: string;
  /** Der richtige Betrag in Cent; 0 = Buchung gestrichen. */
  amountCents: number;
  note?: string;
  createdBy: string;
}): PocketMoneyEntry | null {
  const entry = entryOf(askCircle<{ entry: string | null }>("pocketMoney", true, {
    op: "correction", args: JSON.stringify(args), aliases: [...childAliasSet(args.childId)], today: todayLocal(), at: new Date().toISOString(),
  }).entry);
  if (!entry) return null;
  notify();
  syncUpsert(POT_ENTRY, entry);
  return entry;
}

export function markPocketMoneyPaid(request: PocketMoneyRequest, paidBy: string): PocketMoneyEntry | null {
  const out = askCircle<{ entry: string | null; earlier: string | null }>("pocketMoney", true, {
    op: "paid", request: JSON.stringify(request), by: String(paidBy), today: todayLocal(), at: new Date().toISOString(),
  });
  if (out.earlier !== null) return resolvePocketMoneyRequest(request.id, "done", paidBy) ? (JSON.parse(out.earlier) as PocketMoneyEntry) : null;
  const entry = entryOf(out.entry);
  if (!entry) return null;
  notify();
  syncUpsert(POT_ENTRY, entry);
  resolvePocketMoneyRequest(request.id, "done", paidBy);
  return entry;
}

export function confirmPocketMoneyReceived(entryId: string): PocketMoneyEntry | null {
  const entry = entryOf(askCircle<{ entry: string | null }>("pocketMoney", true, { op: "confirm", id: String(entryId), at: new Date().toISOString() }).entry);
  if (!entry) return null;
  syncUpsert(POT_ENTRY, entry);
  notify();
  return entry;
}
