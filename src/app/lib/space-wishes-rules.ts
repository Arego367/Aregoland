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

/** Our proposal (2702h), the prefilled values of every house. */
export const WISH_RULE_DEFAULTS: Readonly<WishRuleValues> = Object.freeze({
  spamPoints: 1,
  insultPoints: 2,
  windowDays: 90,
  ladder: [{ from: 2, days: 1 }, { from: 4, days: 7 }, { from: 6, days: 30 }],
  banSuggestAt: 10,
  categories: ["Allgemein", "Idee", "Fehler", "Sonstiges"],
});

export const WISH_RULE_LIMITS = Object.freeze({
  maxPointsPerReport: 20,
  maxWindowDays: 3650,
  maxLockDays: 3650,
  maxSteps: 10,
  maxThreshold: 1000,
  maxCategories: 20,
  maxCategoryLength: 40,
});

const int = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** Do these values form a valid set of house rules? */
export function wishRulesAreValid(v: unknown): v is WishRuleValues {
  if (!v || typeof v !== "object") return false;
  const r = v as Record<string, unknown>;
  const L = WISH_RULE_LIMITS;
  if (!int(r.spamPoints, 0, L.maxPointsPerReport) || !int(r.insultPoints, 0, L.maxPointsPerReport)) return false;
  if (!int(r.windowDays, 1, L.maxWindowDays)) return false;
  if (!(r.banSuggestAt === null || int(r.banSuggestAt, 1, L.maxThreshold))) return false;
  if (!Array.isArray(r.categories) || r.categories.length < 1 || r.categories.length > L.maxCategories) return false;
  const seen = new Set<string>();
  for (const c of r.categories as unknown[]) {
    if (typeof c !== "string" || c.trim() !== c || c.length < 1 || c.length > L.maxCategoryLength) return false;
    const key = c.toLocaleLowerCase("de");
    if (seen.has(key)) return false;
    seen.add(key);
  }
  if (!Array.isArray(r.ladder) || r.ladder.length > L.maxSteps) return false;
  let prev: WishLadderStep | null = null;
  for (const s of r.ladder as unknown[]) {
    if (!s || typeof s !== "object") return false;
    const step = s as Record<string, unknown>;
    if (!int(step.from, 1, L.maxThreshold) || !int(step.days, 1, L.maxLockDays)) return false;
    if (prev && (step.from <= prev.from || step.days < prev.days)) return false;
    prev = { from: step.from, days: step.days };
  }
  return true;
}

/** Do two rule sets say the same (for „Zurücksetzen“ only when something differs)? */
export function sameWishRules(a: WishRuleValues, b: WishRuleValues): boolean {
  return a.spamPoints === b.spamPoints && a.insultPoints === b.insultPoints && a.windowDays === b.windowDays
    && a.banSuggestAt === b.banSuggestAt && a.ladder.length === b.ladder.length
    && a.ladder.every((s, i) => s.from === b.ladder[i].from && s.days === b.ladder[i].days)
    && a.categories.length === b.categories.length && a.categories.every((c, i) => c === b.categories[i]);
}

export type WishOffence = "spam" | "insult";

/** Points a confirmed report of this kind gives under these rules. */
export function pointsFor(offence: WishOffence, rules: WishRuleValues): number {
  return offence === "spam" ? rules.spamPoints : rules.insultPoints;
}

/** Lock days for a point total: the highest step reached, 0 = notice only. */
export function lockDaysFor(points: number, rules: WishRuleValues): number {
  let days = 0;
  for (const s of rules.ladder) if (points >= s.from) days = s.days;
  return days;
}

/** Is „Hausverbot erwägen“ shown at this point total? */
export function banSuggested(points: number, rules: WishRuleValues): boolean {
  return rules.banSuggestAt !== null && points >= rules.banSuggestAt;
}
