/**
 * 5987h (card 0 §0.134.8): the sending rules that were still the web's beside
 * the core's ledger and verdict — asked of the core (card 0 part `delivery`,
 * `core/src/cards/app/delivery_sending.rs`, START module):
 * - `sendingId` / `chatSendingIds` — a sending's ledger id (the core's
 *   `ledger::*_sending`; the web kept a copy of every format);
 * - `sweepPick` / `sweepReached` — the start sweep: which records still count
 *   as shown, which shown chat sendings it may fold, and which of those
 *   reached everyone;
 * - `ordersNaming` — the orders of a family that name an event, task or list;
 * - `recordDevices` — the devices a ledger record names;
 * - `reparkShape` — what a left chat message is for the re-park;
 * - `kreisWhatKey` / `kreisNamesKey` / `kreisLineNames` — which text a circle
 *   sending line uses and the names it lists.
 * What stays with the callers: the stores, card 4's same-person answer, the
 * local day of a stamp, the lookups and the translation.
 */
import { deliveryAsk } from "@/app/lib/core/delivery-core";
import type { SendingRecord } from "@/app/lib/sending-ledger";

export type SendingIdKind =
  | "chat" | "invite" | "answer" | "inviteFirst" | "withdraw" | "taskInvite" | "taskInviteFirst"
  | "taskStatus" | "listItemStatus" | "listItemPrefix" | "circle";

/** A sending's id in the ledger; `b` is the second part where the kind has one. */
export function sendingId(kind: SendingIdKind, a: string, b?: string): string {
  return deliveryAsk<string>({ q: "sendingId", kind, a: String(a), b: b === undefined ? null : String(b) });
}

/** The chat sendings of these messages, in order. */
export function chatSendingIds(msgIds: readonly string[]): string[] {
  return deliveryAsk<string[]>({ q: "chatSendingIds", ids: msgIds.map((m) => String(m)) });
}

/** The start sweep: the records that still count as shown, and the shown chat sendings not yet folded. */
export function sweepPick(
  records: ReadonlyArray<{ id: string; done?: boolean }>, shown: readonly string[], prefixes: readonly string[],
): { shown: string[]; candidates: string[] } {
  return deliveryAsk({ q: "sweepPick", records: records.map((r) => [r.id, !!r.done]), shown: [...shown], prefixes: [...prefixes] });
}

/** Of these records, the ones every parked person acknowledged (`same`: the ordered pairs that are one person). */
export function sweepReached(records: readonly SendingRecord[], same: ReadonlyArray<readonly string[]>, now: number): string[] {
  if (records.length === 0) return [];
  return deliveryAsk<string[]>({ q: "sweepReached", records: records.map((r) => JSON.stringify(r)), same: same.map((p) => [...p]), now });
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** The indices of the order payloads that name this event, task or list. */
export function ordersNaming(orders: readonly unknown[], id: string): number[] {
  return deliveryAsk<number[]>({
    q: "ordersNaming", id,
    orders: orders.map((o) => {
      const q = (o ?? {}) as Record<string, unknown>;
      return [str(q.eventId), str(q.taskId), str(q.listId)];
    }),
  });
}

/** The devices the records name: parked, (reached,) ended — in order, with repeats. */
export function recordDevices(records: ReadonlyArray<SendingRecord | null | undefined>, reached: boolean): string[] {
  return deliveryAsk<string[]>({ q: "recordDevices", records: records.map((r) => (r ? JSON.stringify(r) : null)), reached });
}

/** What a chat message is for the re-park: mine, plain text, or a file whose bytes are wanted. */
export function reparkShape(m: { type?: unknown; mediaId?: unknown; fileData?: unknown; sender?: unknown }): { mine: boolean; plainText: boolean; wantsBytes: boolean } {
  return deliveryAsk({ q: "reparkShape", text: m.type === "text", media: !!m.mediaId, file: !!m.fileData, mine: m.sender === "me" });
}

export type KreisKey = { key: string; vars?: Record<string, string | number> };

/** The text of a circle sending line by its queue; `title` and `day` as the platform found them. Null: no such queue. */
export function kreisWhatKey(queue: string, title: string | null, day: string | null): KreisKey | null {
  return deliveryAsk<KreisKey | null>({ q: "kreisWhatKey", queue: String(queue), title: title || null, day: day || null });
}

/** How a line lists its names: one name as it is, two, three, or two and a count. */
export function kreisNamesKey(names: readonly string[]): { text: string } | KreisKey {
  return deliveryAsk({ q: "kreisNamesKey", names: [...names] });
}

/** A line's names: an unknown one as `fallback`, each name once. */
export function kreisLineNames(names: ReadonlyArray<string | null>, fallback: string): string[] {
  return deliveryAsk<string[]>({ q: "kreisLineNames", names: [...names], fallback });
}
