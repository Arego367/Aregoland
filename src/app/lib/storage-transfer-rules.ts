/**
 * 5988e (card 0 §0.134.8): what `incoming-transfers.ts`, `storage-limit.ts`
 * and `transfer-gate.ts` still decided by themselves — asked of the core
 * (card App, START module):
 * - `incomingHead` (part `incoming`, question `head`) — a head for a file that
 *   already stands under another line of the same chat takes that bubble's
 *   place; the bubble keeps its place in the order;
 * - `keyStoreFull` (part `storagelimit`, `full`) — only a write refused as
 *   full counts, a closed store (private window) does not;
 * - `storageToast` (part `storagelimit`, `toast`) — the two toasts' texts
 *   and how long they stay;
 * - `transferKinds` (part `transfergate`, `kinds`) — the kinds in the
 *   settings page's order.
 * What stays with the callers: the list of bubbles, the local store, the
 * toasts themselves and the words.
 */
import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import type { TransferKind } from "@/app/lib/transfer-gate";

function ask<T>(part: string, q: string, a: unknown): T {
  return queryCard<T>(CoreCard.App, { [part]: { q, a: JSON.stringify(a) } });
}

/** One line of the bubble list as the merge reads it. */
export interface HeadEntry {
  lineKey: string;
  chatRoomId: string;
  msgId: string;
}

/**
 * A head arrived on `head.lineKey`: `same` is the index in `others` (the
 * list's order) of the same file under another line, `keep` whose place in
 * the order the bubble keeps.
 */
export function incomingHead(head: HeadEntry, had: boolean, others: readonly HeadEntry[]): { same: number | null; keep: "had" | "same" | "new" } {
  const r = ask<{ same: number | null; keep: "had" | "same" | "new" }>("incoming", "head", {
    lineKey: head.lineKey,
    chatRoomId: head.chatRoomId,
    msgId: head.msgId,
    had: !!had,
    others: others.map((o) => [o.lineKey, o.chatRoomId, o.msgId]),
  });
  return { same: r.same, keep: r.keep };
}

/** Does the local store's last refusal say it is full? */
export function keyStoreFull(failure: string | null | undefined): boolean {
  return ask("storagelimit", "full", { failure: failure ?? null });
}

/** The toast's text key and how long it stays. */
export function storageToast(which: "warn" | "notice", cloudOff = false): { text: string; durationMs: number } {
  const t = ask<{ text: string; durationMs: string }>("storagelimit", "toast", { which, cloudOff: !!cloudOff });
  return { text: t.text, durationMs: Number(t.durationMs) };
}

let kinds: readonly TransferKind[] | null = null;

/** The kinds of transfer, in the settings page's order. */
export function transferKinds(): readonly TransferKind[] {
  if (!kinds) kinds = Object.freeze(ask<TransferKind[]>("transfergate", "kinds", {}));
  return kinds;
}
