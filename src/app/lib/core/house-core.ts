/**
 * The web side of card 6 (Häuser) in the core (N2, 3642s / 3901b;
 * `core/src/cards/house/`): how the house adapters ask and act — the house
 * store and its migrations (`spaces-domain.ts`), the appearance, look and text
 * color (`space-look.ts`, `space-text-color.ts`), the list records
 * (`space-list-deleted.ts`, `space-list-known-by.ts`), the ids (`space-id.ts`),
 * the emojis (`space-custom-emojis.ts`) and the network helper's record
 * (`space-helper.ts`).
 *
 * Card 6 lives in the start module (card 0.134.5): the houses are read at
 * start. Records and values cross as JSON text (`houseText`), so a stored
 * record keeps its member order and its exact strings, and a value from the
 * line keeps its type. Where the web code threw a `TypeError` on a stored
 * value of the wrong shape, the core refuses and this file throws the
 * `TypeError`.
 */
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";

/** The parts of card 6 in the core. */
export type HousePart = "store" | "look" | "lists" | "ids" | "emojis" | "helper";

function rethrown(err: unknown): unknown {
  if (err instanceof CoreRefused && err.rule === "people-type-error") {
    return new TypeError("A stored house record has a shape the code cannot read");
  }
  return err;
}

export function houseAsk<T>(part: HousePart, question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.House, { [part]: question });
  } catch (err) {
    throw rethrown(err);
  }
}

export function houseAct<T>(part: HousePart, action: Record<string, unknown>): T {
  try {
    return actCard<T>(CoreCard.House, { [part]: action });
  } catch (err) {
    throw rethrown(err);
  }
}

/** A value as the core reads it: its JSON text, `undefined` left out. */
export function houseText(value: unknown): string | undefined {
  return value === undefined ? undefined : JSON.stringify(value);
}

/** A JSON-text answer back as a value (`null` answer = `undefined`). */
export function houseValue<T>(answer: string | null): T {
  return (answer === null ? undefined : JSON.parse(answer)) as T;
}

/** The mark of `undefined` in a list the core reads (`{"\u0000u":1}`). */
export const HOUSE_UNDEFINED = { "\u0000u": 1 } as const;
