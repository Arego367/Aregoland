/**
 * 3642v: card 9 Money runs in the core (`core/src/cards/money/`): the donation
 * account, the transfer code (EPC-QR) both ways and the example prices.
 * `donation.ts`, `epc-code.ts` and `money-prices.ts` are adapters; this is
 * their one way into the core.
 *
 * Strings cross as JSON TEXT: a JavaScript string may hold half a surrogate
 * pair, which `JSON.stringify` writes as `\udxxx` and the core keeps as that
 * unit. Numbers cross as `String(n)` with `-0` as "-0", so `NaN`, the
 * infinities and `-0` come back as JavaScript computed them.
 */
import { queryCard, readCard, CoreCard } from "@/app/lib/core/app-core";

/** One question to the card's `epc` or `prices` part. */
export function moneyAsk<T>(part: "epc" | "prices", question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Money, { [part]: question });
}

/** What the card shows that is not a locale text. */
export interface MoneyRead {
  donation: { iban: string; recipient: string };
  prices: { plans: { id: "1" | "6" | "12"; months: number; cents: number }[]; default: string; best: string };
}

export function readMoney(): MoneyRead {
  return readCard<MoneyRead>(CoreCard.Money);
}

/** A value as JSON text; `undefined` (and what JSON has no text for) is `null`. */
export function textArg(v: unknown): string | null {
  return JSON.stringify(v) ?? null;
}

/** A number as text, `-0` kept. */
export function numArg(n: number): string {
  return Object.is(n, -0) ? "-0" : String(n);
}

/** A number the core answered as text. */
export function numRet(text: string): number {
  return Number(text);
}
