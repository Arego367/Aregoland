/**
 * The web side of card 6 (Häuser) in the core (N2, 3642s / 3901b;
 * `core/src/cards/house/`): how the house adapters ask and act — the house
 * store and its migrations (`spaces-domain.ts`), the appearance, look and text
 * color (`space-look.ts`, `space-text-color.ts`), the list records
 * (`space-list-deleted.ts`, `space-list-known-by.ts`), the ids (`space-id.ts`),
 * the emojis (`space-custom-emojis.ts`), the network helper's record
 * (`space-helper.ts`) and the small rules of members and rights (`space-acl.ts`,
 * `house-member-watch.ts`, `group-message-guard.ts`, `space-child-guardians.ts`,
 * `space-bans.ts`, `space-admission.ts`).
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
export type HousePart = "store" | "look" | "lists" | "ids" | "emojis" | "helper" | "sync" | "line" | "server" | "rights" | "roles" | "gate" | "wishes" | "intake";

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

/** One round of a part's batched questions: the answer, or what it needs. */
type NeedRound = (answers: Record<string, unknown>) => unknown;

function needs(done: unknown): HouseNeed[] | null {
  return done && typeof done === "object" && "need" in done ? (done as { need: HouseNeed[] }).need : null;
}

function ruleOf(n: HouseNeed, rules: HouseSyncRules): (...a: unknown[]) => unknown {
  const rule = (rules[n.fn] ?? SYNC_RULES[n.fn]) as ((...a: unknown[]) => unknown) | undefined;
  if (!rule) throw new Error(`house line: no answer for ${n.fn}`);
  return rule;
}

const argsOf = (n: HouseNeed) => n.args.map((a) => (a === null ? undefined : JSON.parse(a)));

function answeredSync<T>(round: NeedRound, rules: HouseSyncRules): T {
  const answers: Record<string, unknown> = {};
  for (;;) {
    const done = round(answers);
    const need = needs(done);
    if (!need) return done as T;
    // `undefined` does not cross as JSON: `null`.
    for (const n of need) answers[n.key] = ruleOf(n, rules)(...argsOf(n)) ?? null;
  }
}

/**
 * One question of the house sync's line (4008a, `core/src/cards/house/line/`):
 * its op is the web function's name, its arguments JSON text (`houseText`).
 * What only the web answers (`rules`: a caller's own rule, this device's id
 * in a house, `Date.parse` beyond ISO) is given and it is asked again.
 */
export function houseLine<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules = {}): T {
  return answeredSync<T>((answers) => houseAsk<unknown>("line", { q: op, ...args, answers }), rules);
}

/** The same for an action of the line: it writes only once nothing is missing. */
export function houseLineAct<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules = {}): T {
  return answeredSync<T>((answers) => houseAct<unknown>("line", { op, ...args, answers }), rules);
}

/**
 * A question of the line whose answers the web gives asynchronously (the
 * signature checks of `admitSpaceSync`). The core asks one at a time — each
 * costs signature work — so the rounds follow the web's own order.
 */
export async function houseLineAsync<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules = {}): Promise<T> {
  const answers: Record<string, unknown> = {};
  for (;;) {
    const done = houseAsk<unknown>("line", { q: op, ...args, answers });
    const need = needs(done);
    if (!need) return done as T;
    for (const n of need) answers[n.key] = (await ruleOf(n, rules)(...argsOf(n))) ?? null;
  }
}

/**
 * One of the house's own server calls (4009a, `core/src/cards/house/server/`):
 * its op is the `spaces-api.ts` function's name, its arguments JSON text
 * (`houseText`) with the moment `at` the call runs at. The core builds each
 * request and reads each answer; it asks the web one thing at a time —
 * `sign`, `fetch`, `dead` and the notices other files keep (`rules`) — and is
 * asked again until it answers. `write`: the op keeps a record, so the last
 * round runs as an action, which writes it.
 */
export async function houseServer<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules, write = false): Promise<T> {
  const answers: Record<string, unknown> = {};
  for (;;) {
    const done = houseAsk<unknown>("server", { q: op, ...args, answers });
    const need = needs(done);
    if (!need) {
      const last = write ? houseAct<unknown>("server", { op, ...args, answers }) : done;
      return houseValue<T>(last as string | null);
    }
    for (const n of need) answers[n.key] = (await ruleOf(n, rules)(...argsOf(n))) ?? null;
  }
}

/**
 * The same one round at a time without a promise, for a server op that asks
 * nothing of the network (`spaceBanSetCanonical`, `spaceBanNoticeFrom` — at
 * most `Date.parse`, 4010a) or only what the web answers at once (the own
 * join marks, a child's held answers, 4009b). `write`: as for `houseServer`,
 * the last round runs as an action with the same answers, which writes it.
 */
export function houseServerSync<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules = {}, write = false): T {
  if (!write) return houseValue<T>(answeredSync<string | null>((answers) => houseAsk<unknown>("server", { q: op, at: houseText(Date.now()), ...args, answers }), rules));
  const ask = { at: houseText(Date.now()), ...args };
  let last: Record<string, unknown> = {};
  answeredSync<unknown>((answers) => houseAsk<unknown>("server", { q: op, ...ask, answers: (last = answers) }), rules);
  return houseValue<T>(houseAct<string | null>("server", { op, ...ask, answers: last }));
}

/**
 * One of card 6's small rules of members and rights (4010a,
 * `core/src/cards/house/rights.rs`): its op is the rule, its arguments JSON
 * text (`houseText`). What only other files know (`rules`: the role matrix's
 * admin switch, a caller's own `matches`, the facts of a child) is asked one
 * thing at a time and it is asked again.
 */
export function houseRights<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules = {}): T {
  return houseValue<T>(answeredSync<string | null>((answers) => houseAsk<unknown>("rights", { q: op, ...args, answers }), rules));
}

/**
 * One of card 6's signed-role rules (4010c, `core/src/cards/house/roles.rs`):
 * its op is the `space-role-signature.ts` / `space-role-matrix-signature.ts`
 * function's name, its arguments JSON text with the moment `clock`. A rule that
 * reads nothing outside card 6 (at most `Date.parse`) runs here at once.
 */
export function houseRoles<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules = {}): T {
  return houseValue<T>(answeredSync<string | null>((answers) => houseAsk<unknown>("roles", { q: op, clock: houseText(Date.now()), ...args, answers }), rules));
}

/**
 * 4016b: the action of part `wishes` — the Wünsche store's one writer; asked
 * like `houseRoles` (`Date.parse` beyond ISO), it writes only once nothing is
 * missing.
 */
export function houseWishesAct<T>(op: string, args: Record<string, string | undefined>): T {
  const clock = houseText(Date.now());
  return houseValue<T>(answeredSync<string | null>((answers) => houseAct<unknown>("wishes", { op, clock, ...args, answers }), {}));
}

/**
 * 4016c: the same for a writer of part `wishes` that asks card 2's chain
 * (`applyWishRecord`): asked round by round with `rules`, then acted once.
 * `after` runs in the same turn as the write, before the caller resumes.
 */
export async function houseWishesAsync<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules, after?: (value: T) => void): Promise<T> {
  const answers: Record<string, unknown> = {};
  const clock = houseText(Date.now());
  for (;;) {
    const done = houseAsk<unknown>("roles", { q: op, clock, ...args, answers });
    const need = needs(done);
    if (!need) {
      const value = houseValue<T>(houseAct<unknown>("wishes", { op, clock, ...args, answers }) as string | null);
      after?.(value);
      return value;
    }
    for (const n of need) answers[n.key] = (await ruleOf(n, rules)(...argsOf(n))) ?? null;
  }
}

/**
 * The same for the checks and the records this device signs: the signature
 * checks of card 2 (`chain`, `retired`, `approval`) are asked in batches, the
 * signing steps (`signer`, `founder`, `sibling`, `cert`, `sign`) one at a time.
 */
export async function houseRolesAsync<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules, write = false, after?: (value: T) => void): Promise<T> {
  const answers: Record<string, unknown> = {};
  const clock = houseText(Date.now());
  for (;;) {
    const done = houseAsk<unknown>("roles", { q: op, clock, ...args, answers });
    const need = needs(done);
    if (!need) {
      // 4010d: an op that keeps records runs its last round as an action, which writes.
      const last = write ? houseAct<unknown>("roles", { op, clock, ...args, answers }) : done;
      const value = houseValue<T>(last as string | null);
      // 4011f: what has to happen in the same turn as the write (the events
      // the web fired right after it), before the caller's `await` resumes.
      after?.(value);
      return value;
    }
    for (const n of need) answers[n.key] = (await ruleOf(n, rules)(...argsOf(n))) ?? null;
  }
}

/**
 * 4012g: the same, but a rule that answers at once is not waited for — only a
 * real promise yields. The web functions a core op replaces ran synchronously
 * up to their first real `await`; awaiting every answer let other work run in
 * between where the web never did. The group move's start run read the member
 * list only after a concurrent follow had already taken the group away, and
 * reported no move at all (`group-move.smoke.mjs`, the overtaken move).
 */
export async function houseRolesInOrder<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules): Promise<T> {
  const answers: Record<string, unknown> = {};
  const clock = houseText(Date.now());
  for (;;) {
    const done = houseAsk<unknown>("roles", { q: op, clock, ...args, answers });
    const need = needs(done);
    if (!need) return houseValue<T>(done as string | null);
    for (const n of need) {
      const v = ruleOf(n, rules)(...argsOf(n));
      answers[n.key] = (v instanceof Promise ? await v : v) ?? null;
    }
  }
}

/**
 * The same for an op that writes the house store while its caller waits for
 * nothing (4010e, `core/src/cards/house/member_records.rs`): every round is an
 * action, and the core keeps its write only in the round in which nothing is
 * missing any more.
 */
export function houseRolesAct<T>(op: string, args: Record<string, string | undefined>, rules: HouseSyncRules = {}): T {
  const clock = houseText(Date.now());
  return houseValue<T>(answeredSync<string | null>((answers) => houseAct<unknown>("roles", { op, clock, ...args, answers }), rules));
}

/**
 * The one door „is this device still a member of this house?" (4010d,
 * `core/src/cards/house/gate.rs`): answered from the stored house state, read
 * fresh each time; nothing is asked.
 */
export function houseGate<T>(op: string, args: Record<string, string | undefined>): T {
  return houseValue<T>(houseAsk<string | null>("gate", { q: op, ...args }));
}
