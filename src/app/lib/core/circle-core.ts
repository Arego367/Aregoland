/**
 * The web side of card 11's area parts in the core (`core/src/cards/circle/`:
 * `pinboard`, `bring`, `poll`): how the area adapters (`pinboard.ts`,
 * `bring-list.ts`, `poll.ts`) ask and act.
 *
 * Records cross as JSON text — the stored records keep the member order and
 * the exact strings the members sent. While a part runs it may need answers
 * that are not the core's own (`ask.rs`): whether two device ids are one
 * account (`isSenderAccountProven`, card 4) and what `Date.parse` makes of a
 * stamp that is not in the `toISOString` form. It then answers `{need}`; the
 * answers are given here and it is asked again. Where the web code threw a
 * `TypeError` (a `null` in a stored list), the core refuses and this file
 * throws the `TypeError`.
 */
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";
import { isSenderAccountProven } from "@/app/lib/task-invitations";

/** The area parts of card 11 in the core, and the moments' records of this device (4000a). */
export type CircleAreaPart = "pinboard" | "bring" | "poll" | "momentView" | "momentLabels" | "momentKeep";

/** A rule the core needs answered, with its arguments as JSON text (`null` = `undefined`). */
interface CircleNeed {
  key: string;
  fn: string;
  args: (string | null)[];
}

/** The answers the web gives (see the head). */
const RULES: Record<string, (...args: unknown[]) => unknown> = {
  accountProven: (a, b) => isSenderAccountProven(a as string, b as string),
  // NaN does not cross as JSON: `null`.
  dateParse: (s) => {
    const ms = Date.parse(s as string);
    return Number.isNaN(ms) ? null : ms;
  },
};

function rethrown(err: unknown): unknown {
  if (err instanceof CoreRefused && err.rule === "cooking-type-error") {
    return new TypeError("Cannot read properties of null (a stored Kreis area record)");
  }
  // `toISOString()` of an invalid date (an album's day, `moment-labels.ts`).
  if (err instanceof CoreRefused && err.rule === "moment-range-error") {
    return new RangeError("Invalid time value");
  }
  return err;
}

function asking<T>(run: (answers: Record<string, unknown>) => T | { need: CircleNeed[] }): T {
  const answers: Record<string, unknown> = {};
  for (;;) {
    let done: T | { need: CircleNeed[] };
    try {
      done = run(answers);
    } catch (err) {
      throw rethrown(err);
    }
    if (!done || typeof done !== "object" || !("need" in done)) return done as T;
    for (const n of done.need) {
      answers[n.key] = RULES[n.fn](...n.args.map((a) => (a === null ? undefined : JSON.parse(a))));
    }
  }
}

/** A question of an area part (answered at once, or after the web's answers). */
export function circleAsk<T>(part: CircleAreaPart, question: Record<string, unknown>): T {
  return asking<T>((answers) => queryCard(CoreCard.Circle, { [part]: { ...question, answers } }));
}

/** A question that takes no answers (the plain readers). */
export function circleRead<T>(part: CircleAreaPart, question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Circle, { [part]: question });
  } catch (err) {
    throw rethrown(err);
  }
}

/** An action of an area part (answered at once, or after the web's answers). */
export function circleAct<T>(part: CircleAreaPart, action: Record<string, unknown>): T {
  return asking<T>((answers) => actCard(CoreCard.Circle, { [part]: { ...action, answers } }));
}

/** `JSON.stringify(v) ?? null` — a value as the core takes it (`null` = `undefined`). */
export function jsonOrNull(v: unknown): string | null {
  return JSON.stringify(v) ?? null;
}
