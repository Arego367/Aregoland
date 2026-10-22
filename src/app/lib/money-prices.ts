/**
 * The price view in Geld (3527, card 9.9). EXAMPLE ONLY: nothing is bought,
 * nothing is charged, nothing leaves the device and nothing is stored — the
 * „Kaufen“ button opens the development window (9.7). The prices are
 * constants here; the per-month line and the discount badge are derived from
 * them, so a changed price can never show a stale saving.
 */

export type PricePlanId = "1" | "6" | "12";

export interface PricePlan {
  id: PricePlanId;
  months: number;
  /** The price for the whole period, in euro cents, paid once in advance. */
  cents: number;
}

export const PRICE_PLANS: readonly PricePlan[] = [
  { id: "1", months: 1, cents: 100 },
  { id: "6", months: 6, cents: 450 },
  { id: "12", months: 12, cents: 800 },
];

/** The plan chosen when the card opens (Aras: the longest, cheapest one). */
export const DEFAULT_PRICE_PLAN: PricePlanId = "12";

/** The plan marked „Bestpreis“ — the lowest price per month. */
export const BEST_PRICE_PLAN: PricePlanId = PRICE_PLANS.reduce((best, p) =>
  p.cents / p.months < best.cents / best.months ? p : best,
).id;

const BASE = PRICE_PLANS[0];

/** „1,00 €“ — euro amounts are always written in euro (P15). */
export function formatEuro(cents: number): string {
  return new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(cents / 100);
}

/** Price per month, rounded to the cent. */
export function centsPerMonth(plan: PricePlan): number {
  return Math.round(plan.cents / plan.months);
}

/** Whole percent saved against paying the one-month price every month; 0 for the base. */
export function discountPercent(plan: PricePlan): number {
  const full = (BASE.cents / BASE.months) * plan.months;
  return Math.floor(((full - plan.cents) / full) * 100 + 1e-9);
}
