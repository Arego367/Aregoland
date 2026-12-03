/**
 * The web side of card 14 (Kochen) in the core (N2, 3642aa;
 * `core/src/cards/cooking/`): how the cooking adapters (`recipes.ts`,
 * `meal-plan.ts`, `cooking-settings.ts`, `meal-suggestions.ts`,
 * `cooking-blocks.ts`, `allergens.ts`, `recipe-from-text.ts`,
 * `ingredient-line.ts`, `cooking.ts` and `recipe-import.ts`) ask and act.
 *
 * Values cross as JSON text — the stored records keep the member order and
 * the exact strings the caller gave. A caller's object crosses as its own
 * members ({@link entriesOf}), because a member set to `undefined` keeps its
 * place in `{...input, id}` but is not stored. Where the code threw a
 * `TypeError` (a `null` in a stored list), the core refuses and this file
 * throws the `TypeError`.
 */
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";

/** The parts of card 14. */
export type CookingPart = "recipes" | "mealPlan" | "settings" | "suggestions" | "blocks" | "text" | "rules" | "import";

function rethrown(err: unknown): unknown {
  if (err instanceof CoreRefused && err.rule === "cooking-type-error") {
    return new TypeError("Cannot read properties of null (a stored cooking record)");
  }
  if (err instanceof CoreRefused && err.rule === "cooking-range-error") {
    return new RangeError("Invalid code point (a recipe page's entity)");
  }
  if (err instanceof CoreRefused && err.rule === "cooking-uri-error") {
    return new URIError("URI malformed (a recipe page's title)");
  }
  return err;
}

export function cookingAsk<T>(part: CookingPart, question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Cooking, { [part]: question });
  } catch (err) {
    throw rethrown(err);
  }
}

export function cookingAct<T>(part: CookingPart, action: Record<string, unknown>): T {
  try {
    return actCard<T>(CoreCard.Cooking, { [part]: action });
  } catch (err) {
    throw rethrown(err);
  }
}

/**
 * `{...o}` as the core needs it: `Object.keys(o)`, each value as JSON text;
 * `null` stands for `undefined` (and for what JSON leaves out, a function).
 */
export function entriesOf(o: unknown): [string, string | null][] {
  if (o === null || o === undefined) return [];
  return Object.keys(o).map((k) => [k, JSON.stringify((o as Record<string, unknown>)[k]) ?? null]);
}

/** What a writer of a list answers: the save ran (`wrote`), it was stored (`ok`), the record. */
export interface CookingWritten {
  wrote: boolean;
  ok: boolean;
  record?: string | null;
}

/** A question the core needs answered (`{need}`) — another card's rule, or `Date.parse` — with its arguments as JSON text. */
export interface CookingNeed {
  key: string;
  fn: string;
  args: (string | null)[];
}

/**
 * An action the core may answer with `{need}` first: the web's answers to
 * other cards' rules (`rules[fn](...args)`), then it is asked again.
 */
export function cookingActAsking<T extends object>(
  part: CookingPart,
  action: Record<string, unknown>,
  rules: Record<string, (...args: unknown[]) => boolean | number>,
): T {
  // A number that JSON cannot carry (`Date.parse`'s NaN) travels as `null`, which the core reads as NaN.
  const answers: Record<string, boolean | number> = {};
  for (;;) {
    const done = cookingAct<T | { need: CookingNeed[] }>(part, { ...action, answers });
    if (!("need" in done)) return done;
    for (const n of done.need) {
      answers[n.key] = rules[n.fn](...n.args.map((a) => (a === null ? undefined : JSON.parse(a))));
    }
  }
}
