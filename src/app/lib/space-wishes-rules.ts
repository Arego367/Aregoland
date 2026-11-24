/**
 * Aregoland — the house's rules for Wünsche moderation (2702, Aras 2702an:
 * „das hier sollte je Haus Gründer selber entschieden“). Pure: no store, no
 * sending — the rules travel as the founder's `rules` record in
 * `space-wishes.ts`.
 *
 * WHAT THEY SAY:
 *  - how many points a confirmed report gives — Spam, Beleidigung;
 *  - how long a point counts (each point expires on its own, `windowDays`
 *    after the decision);
 *  - the ladder: from N points a lock of D days (below the first step a
 *    decision is a notice only);
 *  - from how many points KZ/the moderator is shown „Hausverbot erwägen“
 *    (only a suggestion — the house ban stays its own decision, 6.71);
 *  - the categories a wish can carry (2702bd: a fixed list per house that the
 *    founder edits).
 *
 * Threats and criminal content give no points: they go to the house ban.
 *
 * STEPS CANNOT OVERTAKE EACH OTHER: thresholds rise strictly, durations never
 * fall. A ladder where 4 points lock longer than 6 would punish the smaller
 * offence harder — refused, not repaired.
 *
 * A CHANGE APPLIES TO NEW LOCKS ONLY: a lock carries its own end date, a point
 * its own expiry; nothing here reaches back.
 */

/*
 * 4016a: the rules run on the core (`core/src/cards/house/wishes_rules.rs`,
 * card 6 6.141 part 9a, start module); the defaults and limits stay here as
 * the values the settings screen shows; since 5202e the core answers them
 * too (`wishRuleValues`).
 */

import { houseRoles, houseText as T } from "@/app/lib/core/house-core";

export interface WishLadderStep {
  /** From this many points … */
  from: number;
  /** … a lock of this many days. */
  days: number;
}

export interface WishRuleValues {
  spamPoints: number;
  insultPoints: number;
  windowDays: number;
  ladder: WishLadderStep[];
  /** From this many points „Hausverbot erwägen“ is shown; null = never. */
  banSuggestAt: number | null;
  /** The categories a new wish can carry, in the house's order. */
  categories: string[];
}

// 5202e: the defaults and the limits are the core's (`wishes_flow.rs`,
// `wishRuleValues`); read on first use, never at load (the core may not stand yet).
let ruleValues: { defaults: WishRuleValues; limits: WishRuleLimits } | null = null;
const coreRuleValues = () => (ruleValues ??= houseRoles<{ defaults: WishRuleValues; limits: WishRuleLimits }>('wishRuleValues', {}));

/** A read-only view of a value the core answers, read when first touched. */
function fromCore<T extends object>(pick: () => T): Readonly<T> {
  return new Proxy({} as T, {
    get: (_t, k) => Reflect.get(pick(), k),
    has: (_t, k) => Reflect.has(pick(), k),
    ownKeys: () => Reflect.ownKeys(pick()),
    getOwnPropertyDescriptor: (_t, k) => {
      const d = Reflect.getOwnPropertyDescriptor(pick(), k);
      return d ? { ...d, writable: false, configurable: true } : undefined;
    },
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
  });
}

export interface WishRuleLimits {
  maxPointsPerReport: number;
  maxWindowDays: number;
  maxLockDays: number;
  maxSteps: number;
  maxThreshold: number;
  maxCategories: number;
  maxCategoryLength: number;
}

/** Our proposal (2702h), the prefilled values of every house. */
export const WISH_RULE_DEFAULTS: Readonly<WishRuleValues> = fromCore(() => coreRuleValues().defaults);

export const WISH_RULE_LIMITS: Readonly<WishRuleLimits> = fromCore(() => coreRuleValues().limits);

/** Do these values form a valid set of house rules? */
export function wishRulesAreValid(v: unknown): v is WishRuleValues {
  return houseRoles<boolean>('wishRulesAreValid', { v: T(v) });
}

/** Do two rule sets say the same (for „Zurücksetzen“ only when something differs)? */
export function sameWishRules(a: WishRuleValues, b: WishRuleValues): boolean {
  return houseRoles<boolean>('sameWishRules', { a: T(a), b: T(b) });
}

export type WishOffence = "spam" | "insult";

/** Points a confirmed report of this kind gives under these rules. */
export function pointsFor(offence: WishOffence, rules: WishRuleValues): number {
  return houseRoles<number>('pointsFor', { offence: T(offence), rules: T(rules) });
}

/** Lock days for a point total: the highest step reached, 0 = notice only. */
export function lockDaysFor(points: number, rules: WishRuleValues): number {
  return houseRoles<number>('lockDaysFor', { points: T(points), rules: T(rules) });
}

/** Is „Hausverbot erwägen“ shown at this point total? */
export function banSuggested(points: number, rules: WishRuleValues): boolean {
  return houseRoles<boolean>('banSuggested', { points: T(points), rules: T(rules) });
}
