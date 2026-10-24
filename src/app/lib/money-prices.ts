/**
 * The price view in Geld (3527, card 9.9). EXAMPLE ONLY: nothing is bought,
 * nothing is charged, nothing leaves the device and nothing is stored — the
 * „Kaufen“ button opens the development window (9.7). The prices are
 * constants here; the per-month line and the discount badge are derived from
 * them, so a changed price can never show a stale saving.
 *
 * 3642v: the table and everything derived from it run in the core (card 9,
 * `core/src/cards/money/prices.rs`). The table fills itself from the core the
 * first time it is touched (nothing may call the core while modules load);
 * the two plan ids stay plain values here, held to the core's by
 * `vectors/money.json` and `core/tests/vectors_money.rs`.
 */
import { filledOnTouch } from "@/app/lib/core/lazy-table";
import { moneyAsk, numArg, numRet, readMoney } from "@/app/lib/money-core";

export type PricePlanId = "1" | "6" | "12";

export interface PricePlan {
  id: PricePlanId;
  months: number;
  /** The price for the whole period, in euro cents, paid once in advance. */
  cents: number;
}

export const PRICE_PLANS: readonly PricePlan[] = filledOnTouch([] as PricePlan[], (t) => {
  t.push(...readMoney().prices.plans);
});

/** The plan chosen when the card opens (Aras: the longest, cheapest one). */
export const DEFAULT_PRICE_PLAN: PricePlanId = "12";

/** The plan marked „Bestpreis“ — the lowest price per month (the core derives it from the table). */
export const BEST_PRICE_PLAN: PricePlanId = "12";

/** „1,00 €“ — euro amounts are always written in euro (P15). */
export function formatEuro(cents: number): string {
  return moneyAsk<string>("prices", { q: "formatEuro", cents: numArg(Number(cents)) });
}

/** The plan's members as JavaScript's arithmetic reads them. */
function planArgs(plan: PricePlan): { months: string; cents: string } {
  return { months: numArg(Number(plan.months)), cents: numArg(Number(plan.cents)) };
}

/** Price per month, rounded to the cent. */
export function centsPerMonth(plan: PricePlan): number {
  return numRet(moneyAsk<string>("prices", { q: "perMonth", ...planArgs(plan) }));
}

/** Whole percent saved against paying the one-month price every month; 0 for the base. */
export function discountPercent(plan: PricePlan): number {
  return numRet(moneyAsk<string>("prices", { q: "discount", ...planArgs(plan) }));
}
