/**
 * Card 0's part `delivery` (4454d, card 0 0.134.8): the delivery store's
 * face on the core (`core/src/cards/app/delivery.rs` over
 * `transport::delivery`). Every answer is JSON text, as `JSON.stringify`
 * writes it. The send records are actions that announce no change of card 0.
 */
import { actCard, actCardText, CoreCard, queryCard } from "@/app/lib/core/app-core";
import { noteDeliveryAct } from "@/app/lib/core/delivery-act-watch";

/** One question to the part; the answer parsed. */
export function deliveryAsk<T>(question: Record<string, unknown>): T {
  return JSON.parse(queryCard<string>(CoreCard.App, { delivery: question })) as T;
}

/** One action on the part's send records; the answer parsed. */
export function deliveryAct<T>(action: Record<string, unknown>): T {
  noteDeliveryAct(action.op);
  return JSON.parse(actCard<string>(CoreCard.App, { delivery: action })) as T;
}

/** One action on the part, its answer as the core wrote it (for a caller that caches by text). */
export function deliveryActText(action: Record<string, unknown>): string {
  noteDeliveryAct(action.op);
  return actCardText(CoreCard.App, { delivery: action });
}

/** A JavaScript number for the border: JSON has no Infinity or NaN, so those travel as their names. */
export function deliveryNum(n: number): number | string {
  return Number.isFinite(n) ? n : String(n);
}
