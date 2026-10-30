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
import { normalizeAlId } from "@/app/auth/identity";

/** The parts of card 6 in the core. */
export type HousePart = "store" | "look" | "lists" | "ids" | "emojis" | "helper" | "sync";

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

/** A rule the house sync needs answered, with its arguments as JSON text (`null` = `undefined`). */
interface HouseNeed {
  key: string;
  fn: string;
  args: (string | null)[];
}

/** The web's answers to the house sync (4007a, `core/src/cards/house/sync/ask.rs`). */
export type HouseSyncRules = Record<string, (...args: never[]) => unknown>;

const SYNC_RULES: HouseSyncRules = {
  // NaN does not cross as JSON: `null`.
  dateParse: (s: string) => {
    const ms = Date.parse(s);
    return Number.isNaN(ms) ? null : ms;
  },
  // `localeCompare` is the platform's (ICU): the rank of each text in
  // `[...texts].sort((a, b) => a.localeCompare(b))`, one rank for texts it calls equal.
  collate: (texts: string[]) => {
    const rank = new Map<string, number>();
    let r = -1;
    let prev: string | undefined;
    for (const t of [...texts].sort((a, b) => a.localeCompare(b))) {
      if (prev === undefined || prev.localeCompare(t) !== 0) r++;
      rank.set(t, r);
      prev = t;
    }
    return texts.map((t) => rank.get(t));
  },
  alId: (s: string) => normalizeAlId(s),
};

/**
 * One question of the house sync (4007a): its op is the web function's name,
 * its arguments JSON text (`houseText`). While the core needs an answer only
 * the web has (`Date.parse` beyond ISO, `localeCompare`, `normalizeAlId`, a
 * child's guardians, the payload's other stores) it answers `{need}`; the
 * answers are given and it is asked again. `rules` adds or overrides answers
 * for this call (a caller's own `guardiansOf`).
 */
export function houseSync<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules = {}): T {
  const answers: Record<string, unknown> = {};
  for (;;) {
    const done = houseAsk<unknown>("sync", { q: op, ...args, answers });
    if (!done || typeof done !== "object" || !("need" in done)) return done as T;
    for (const n of (done as { need: HouseNeed[] }).need) {
      const rule = (rules[n.fn] ?? SYNC_RULES[n.fn]) as ((...a: unknown[]) => unknown) | undefined;
      if (!rule) throw new Error(`house sync: no answer for ${n.fn}`);
      answers[n.key] = rule(...n.args.map((a) => (a === null ? undefined : JSON.parse(a))));
    }
  }
}

/** A house sync answer that is JSON text, as a value (`null` = `undefined`). */
export function houseSyncValue<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules = {}): T {
  return houseValue<T>(houseSync<string | null>(op, args, rules));
}
