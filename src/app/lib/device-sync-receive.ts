/**
 * What the own-device sync takes from the line, and how it answers with a
 * receipt (5985e, card 0 §0.134.8): the admission rules of
 * `DeviceSyncManager.handleIncomingFrame` and `sendAck`, cut out of
 * `device-sync.ts` (483g, 1530, 2943, 3642l).
 *
 * `frameAdmit` — one frame from the line's peer `from`:
 * * not JSON, not an object → dropped;
 * * `{_dsrot}` → the account-secret rotation's own module (685);
 * * the sealed receipt `{_dsack2: 1}` → opened (by the caller) only when its
 *   `sender` is the line's peer and not this device, with `iv` and
 *   `ciphertext` as text, and a sync key here (1530 S17, 2943);
 * * the clear receipt `{_dsack}` of a sibling from before 2943 → taken only
 *   from the line's peer, and only while that peer has never shown the
 *   sealed form (downgrade guard, 2943);
 * * an envelope → only with `id`, `iv`, `ciphertext` and `sender`, from the
 *   line's peer, not this device. An id already opened is a repeat: it gets
 *   the receipt again only for the `ob` the first copy was bound to, in that
 *   copy's form (2943). Else it is opened — with a key, and not while the
 *   same id is still being opened (`inflight`).
 *
 * `receiptPlan` — the receipt for `ob` (483g): none without this device's id
 * or a line; the clear form to a sender that did not bind its envelope; the
 * sealed form otherwise, or „no sync key" said instead (3642l).
 *
 * Since 5985e the rules are the core's (account card part `sync`, questions
 * `frameAdmit` / `receiptPlan` over `transport::sync::receive`; the replay
 * memory and the sealed peers are read there); this file only asks.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

export type Admit =
  | { take: "drop" }
  | { take: "rotation" }
  | { take: "sealedAck" }
  | { take: "clearAck"; ob: string }
  | { take: "repeat"; ack: { ob: string; sealed: boolean } | null }
  | { take: "open"; id: string };

export type ReceiptPlan =
  | { how: "none" }
  | { how: "clear"; wire: string }
  | { how: "seal" }
  | { how: "unsent"; why: string };

function syncAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { sync: question });
}

export function frameAdmit(raw: string, from: string, own: string | null, hasKey: boolean, inflight: string[]): Admit {
  const r = syncAsk<Admit>({ q: "frameAdmit", raw, from, own, hasKey, inflight });
  switch (r.take) {
    case "clearAck": return { take: r.take, ob: r.ob };
    case "repeat": return { take: r.take, ack: r.ack ? { ob: r.ack.ob, sealed: r.ack.sealed } : null };
    case "open": return { take: r.take, id: r.id };
    default: return { take: r.take };
  }
}

export function receiptPlan(own: string | null, line: boolean, ob: string, sealed: boolean, hasKey: boolean): ReceiptPlan {
  const r = syncAsk<ReceiptPlan>({ q: "receiptPlan", own, line, ob, sealed, hasKey });
  switch (r.how) {
    case "clear": return { how: r.how, wire: r.wire };
    case "unsent": return { how: r.how, why: r.why };
    default: return { how: r.how };
  }
}
