/**
 * Card 0's part `line` (4454b, card 0 0.134.8): the live line's beat — the
 * reconnect wait, the connect stagger, the renegotiate ladder and its notes,
 * the inbox line's watch list. The rules are the core's
 * (`core/src/cards/app/line.rs`, start module); every answer comes back as
 * JSON text, written as `JSON.stringify` writes it.
 */
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/** One question to the part; the answer parsed. */
export function lineAsk<T>(question: Record<string, unknown>): T {
  return JSON.parse(queryCard<string>(CoreCard.App, { line: question })) as T;
}

/** A JavaScript number for the border: JSON has no Infinity or NaN, so those travel as their names. */
export function lineNum(n: number): number | string {
  return Number.isFinite(n) ? n : String(n);
}
