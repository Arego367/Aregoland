/**
 * The scenario catalog of the built-in test mode (3461e, plan 3461a point 4).
 *
 * A scenario is one thing a person does in the app ("send a chat", "cancel an
 * appointment"), run by the app itself on a test device — no control from
 * outside. All devices carry the same catalog; each runs what it can
 * (`needs`), sorted by category. Every new function brings its scenario
 * (plan point 6), and it runs from then on.
 *
 * `run` reports its steps through `ctx.step`, so a red result says which step
 * failed, not only that something did (plan point 5).
 */

import type { Capability } from '@/app/lib/testmode/capabilities';

/** Order of the categories in a round. */
export const CATEGORIES = [
  'connection',
  'chat',
  'media',
  'calendar',
  'house',
  'calls',
  'location',
] as const;

export type Category = (typeof CATEGORIES)[number];

export interface ScenarioContext {
  /** The role this device holds (e.g. `kind`, `elternteil`). */
  role: string;
  /** Aborted when the scenario's time is up or the loop stops. */
  signal: AbortSignal;
  /** Runs one named step; a throw inside names this step as the failed one. */
  step<T>(name: string, fn: () => Promise<T>): Promise<T>;
}

export interface Scenario {
  /** Stable id, `<category>.<name>` — the KZ keeps results under it. */
  id: string;
  category: Category;
  needs: readonly Capability[];
  /**
   * The step ids in their order — `ctx.step` names one of them. The test-run
   * screen shows „Schritt n von m" from this list and each step's text from
   * `testmode.scenario.<id>.steps.<step>` (3461ac); the KZ gets the id.
   */
  steps: readonly string[];
  /**
   * The card sections whose function this scenario runs (3461aa). A commit
   * touching only sections that green scenarios carry may go live without the
   * 7 days on dev; a section no scenario names keeps the 7 days.
   */
  sections: readonly string[];
  /** Upper bound for one run; the runner's default when missing. */
  timeoutMs?: number;
  /**
   * 3483: at most one run in this time on a device — for a scenario that
   * spends a pot the server keeps per address, which all test devices behind
   * one connection share. Runs every round when missing.
   */
  everyMs?: number;
  run(ctx: ScenarioContext): Promise<void>;
}

/** What the server says about the catalog: scenarios switched off for now. */
export interface ScenarioPlan {
  disabled?: readonly string[];
}

/**
 * The scenarios this device runs in one round: all it has the capabilities
 * for, minus those the plan switches off and those whose `everyMs` has not
 * passed since their last run here (`lastAt`, ms), in category order (catalog
 * order within a category).
 */
export function runnableScenarios(
  catalog: readonly Scenario[],
  caps: ReadonlySet<Capability>,
  plan: ScenarioPlan = {},
  lastAt: (id: string) => number | undefined = () => undefined,
  now = Date.now(),
): Scenario[] {
  const off = new Set(plan.disabled ?? []);
  const rank = (c: Category) => CATEGORIES.indexOf(c);
  const due = (s: Scenario) => {
    const at = s.everyMs ? lastAt(s.id) : undefined;
    return at === undefined || now - at >= s.everyMs!;
  };
  return catalog
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => !off.has(s.id) && s.needs.every((n) => caps.has(n)) && due(s))
    .sort((a, b) => rank(a.s.category) - rank(b.s.category) || a.i - b.i)
    .map(({ s }) => s);
}

/** When a scenario last ran here, and when the code that ran it was loaded (3550). */
export interface LastRun {
  at: number;
  loadedAt: number;
}

/** Does a touched card section (`6.73`, a whole card `6.*`) cover a scenario's section? */
export function sectionTouched(touched: string, section: string): boolean {
  if (touched.endsWith('.*')) {
    const card = touched.slice(0, -2);
    return section === card || section.startsWith(`${card}.`);
  }
  return section === touched || section.startsWith(`${touched}.`);
}

/**
 * 3550 (Aras): the round as a list that keeps turning. A scenario whose card
 * section a change touched since it last ran here jumps to the front — the
 * oldest such change first; once it ran it goes back down, and the next change
 * to the same section lifts it again. The rest follow, the longest unrun
 * first (never run before all of them, in the order they came).
 *
 * `touched` is section → when the change reached dev (the server's
 * `/testgeraete/vorrang`). A change counts as run only by a run whose code was
 * loaded after it reached dev (`loadedAt`): a run on the old code in between
 * proves nothing. One that reached dev after this page loaded is not here yet
 * (`pageLoadedAt`) — the reload for new code comes first (new-code.ts).
 */
export function orderRound(
  list: readonly Scenario[],
  touched: Readonly<Record<string, number>>,
  lastRun: (id: string) => LastRun | undefined,
  pageLoadedAt: number,
): Scenario[] {
  const entries = Object.entries(touched);
  const rows = list.map((s, i) => {
    const last = lastRun(s.id);
    return { s, i, due: liftOf(s, entries, last, pageLoadedAt)?.at ?? null, at: last?.at ?? -1 };
  });
  rows.sort((a, b) => {
    if ((a.due === null) !== (b.due === null)) return a.due === null ? 1 : -1;
    if (a.due !== null && b.due !== null && a.due !== b.due) return a.due - b.due;
    return a.at - b.at || a.i - b.i;
  });
  return rows.map((r) => r.s);
}

/**
 * The change that lifts `s` to the front (`orderRound`'s rule): the oldest
 * touched section of it that reached dev before this page loaded and after
 * the code of its last run here was loaded; null when none does.
 */
export function liftOf(
  s: Scenario,
  entries: readonly (readonly [string, number])[],
  last: LastRun | undefined,
  pageLoadedAt: number,
): { section: string; at: number } | null {
  let lift: { section: string; at: number } | null = null;
  for (const [t, at] of entries) {
    if (at > pageLoadedAt || (last && last.loadedAt >= at)) continue;
    if (!s.sections.some((sec) => sectionTouched(t, sec))) continue;
    if (lift === null || at < lift.at) lift = { section: t, at };
  }
  return lift;
}

/** Where a scenario stands in the device's queue (3815). */
export type QueueState = 'vorn' | 'reihe' | 'pause' | 'nicht';

/**
 * One entry of the queue: `s`/`t` the section and time of the change that
 * lifted it (`vorn`), `due` when its `everyMs` is over (`pause`), `needs` the
 * capabilities this device lacks for it (`nicht`).
 */
export interface QueueEntry {
  id: string;
  st: QueueState;
  s?: string;
  t?: number;
  due?: number;
  needs?: Capability[];
}

/**
 * 3815 (Aras: „die Liste von Szenarien, die genau in der Reihenfolge gemacht
 * werden") — the whole queue from now, for the KZ's tab „Testgeräte“: first
 * what `orderRound` over `runnableScenarios` runs, in that order — lifted
 * (`vorn`), then the turning rest (`reihe`) —, then the ones waiting for their
 * `everyMs` (`pause`, the soonest first), then the ones this device lacks a
 * capability for (`nicht`, catalog order). The same functions the loop runs,
 * so the list is the device's own order, not a copy of it.
 */
export function roundQueue(
  catalog: readonly Scenario[],
  caps: ReadonlySet<Capability>,
  touched: Readonly<Record<string, number>>,
  lastRun: (id: string) => LastRun | undefined,
  pageLoadedAt: number,
  now = Date.now(),
): QueueEntry[] {
  const entries = Object.entries(touched);
  const runnable = runnableScenarios(catalog, caps, {}, (id) => lastRun(id)?.at, now);
  const ran = new Set(runnable.map((s) => s.id));
  const out: QueueEntry[] = orderRound(runnable, touched, lastRun, pageLoadedAt).map((s) => {
    const lift = liftOf(s, entries, lastRun(s.id), pageLoadedAt);
    return lift ? { id: s.id, st: 'vorn', s: lift.section, t: lift.at } : { id: s.id, st: 'reihe' };
  });
  const able = catalog.filter((s) => !ran.has(s.id) && s.needs.every((n) => caps.has(n)));
  out.push(
    ...able
      .map((s) => ({ id: s.id, st: 'pause' as const, due: (lastRun(s.id)?.at ?? now) + (s.everyMs ?? 0) }))
      .sort((a, b) => a.due - b.due),
  );
  for (const s of catalog) {
    const missing = s.needs.filter((n) => !caps.has(n));
    if (missing.length) out.push({ id: s.id, st: 'nicht', needs: [...missing] });
  }
  return out;
}
