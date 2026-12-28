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
 *
 * 3642bl: the scenario table (id, category, needs, sections, steps,
 * `everyMs`) and the rules of the selection and the round's order are the
 * core's (`core/src/testmode/`, the test module) — one for every platform's
 * test app. A scenario here is the core's row with this platform's body
 * (`scenarioOf`); the functions below are adapters. `CATEGORIES` stays as the
 * type's vocabulary (the core's read model carries the same list:
 * change both together).
 */

import type { Capability } from '@/app/lib/testmode/capabilities';
import { askTestCore, loadTestCore, num, testCoreTable, type TestCoreRow } from '@/app/lib/testmode/testmode-core';

/** Order of the categories in a round. */
export const CATEGORIES = [
  'connection',
  'chat',
  'media',
  'calendar',
  'house',
  'calls',
  'location',
  // 3964i: its one scenario (family.child-setup) runs only on the tester's order.
  'family',
] as const;

export type Category = (typeof CATEGORIES)[number];

export interface ScenarioContext {
  /** The role this device holds (e.g. `kind`, `elternteil`). */
  role: string;
  /** Aborted when the scenario's time is up or the loop stops. */
  signal: AbortSignal;
  /** Runs one named step; a throw inside names this step as the failed one. */
  step<T>(name: string, fn: () => Promise<T>): Promise<T>;
  /**
   * 4433t: figures this run measured (flat numbers, null for „not measured"),
   * sent with its result as `metrics` — the result door keeps them per row.
   */
  figures?(m: Readonly<Record<string, number | null>>): void;
  /**
   * 4355o: a step this run leaves out on purpose, with the reason (one short
   * English sentence, e.g. „no own Nest entered"). The result names every
   * step as ran or skipped (`ScenarioResult.steps`), so a green row says what
   * it proved — a green with only its first step run is not a full green.
   */
  skip(name: string, why: string): void;
}

export interface Scenario {
  /** Stable id, `<category>.<name>` — the KZ keeps results under it. */
  id: string;
  category: Category;
  needs: readonly Capability[];
  /**
   * The step ids in their order — `ctx.step` names one of them. The test-run
   * screen shows „Schritt n von m" from this list and each step's text from
   * `texts` (3461ac); the KZ gets the id.
   */
  steps: readonly string[];
  /** What the test-run screen calls it (German); the ids where missing. */
  texts?: ScenarioTexts;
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
  /**
   * 3964: never in the round — it runs only when the tester orders it for
   * this device's role (order.ts), and holds what it set up until the tester
   * ends it.
   */
  onOrder?: boolean;
  run(ctx: ScenarioContext): Promise<void>;
}

/** A scenario's title and its steps' texts by step id. They stand with the scenario, not in the language files (7171): only the test app carries them. */
export interface ScenarioTexts {
  title: string;
  steps: Readonly<Record<string, string>>;
}

/** What a platform's catalog gives of a scenario: its id (the core's row), its texts and what it does. */
export interface ScenarioBody {
  id: string;
  texts?: ScenarioTexts;
  /** Upper bound for one run; the runner's default when missing. */
  timeoutMs?: number;
  /** 3964: runs only on the tester's order (`Scenario.onOrder`). */
  onOrder?: boolean;
  run(ctx: ScenarioContext): Promise<void>;
}

function rowOf(id: string): TestCoreRow {
  const row = testCoreTable().scenarios.find((r) => r.id === id);
  if (!row) throw new Error(`test mode: scenario ${id} has no row in the core's table (core/src/testmode/rows/${id}.rs)`);
  return row;
}

/**
 * A scenario: the core's row for `body.id` with this platform's body. The row
 * is read on first touch (no call into the core while modules load); the run
 * awaits the test module first, so a scenario run by itself (a spec) finds it.
 */
export function scenarioOf(body: ScenarioBody): Scenario {
  let row: TestCoreRow | null = null;
  const meta = () => (row ??= rowOf(body.id));
  return {
    id: body.id,
    get category() { return meta().category as Category; },
    get needs() { return meta().needs as Capability[]; },
    get steps() { return meta().steps; },
    get sections() { return meta().sections; },
    get everyMs() { return meta().everyMs; },
    ...(body.texts ? { texts: body.texts } : {}),
    ...(body.timeoutMs !== undefined ? { timeoutMs: body.timeoutMs } : {}),
    ...(body.onOrder ? { onOrder: true } : {}),
    async run(ctx) {
      await loadTestCore();
      return body.run(ctx);
    },
  };
}

/** What the server says about the catalog: scenarios switched off for now. */
export interface ScenarioPlan {
  disabled?: readonly string[];
}

/**
 * The scenarios this device runs in one round: all it has the capabilities
 * for, minus those the plan switches off and those whose `everyMs` has not
 * passed since their last run here, in category order (catalog order within a
 * category). 6915: a daily pause does not hold a scenario that was red here
 * once a change to one of its sections (`touched`) came with this page
 * (`pageLoadedAt`) and not with the red run's.
 */
export function runnableScenarios(
  catalog: readonly Scenario[],
  caps: ReadonlySet<Capability>,
  plan: ScenarioPlan = {},
  lastRun: (id: string) => LastRun | undefined = () => undefined,
  touched: Readonly<Record<string, number>> = {},
  pageLoadedAt = 0,
  now = Date.now(),
): Scenario[] {
  const list = catalog.map((s) => {
    const last = lastRun(s.id);
    return {
      id: s.id,
      category: s.category,
      needs: [...s.needs],
      sections: [...s.sections],
      ...(s.everyMs !== undefined ? { everyMs: num(s.everyMs) } : {}),
      ...(last ? { last: lastFact(last) } : {}),
    };
  });
  const picked = askTestCore<number[]>({
    q: 'runnable',
    list,
    caps: [...caps],
    disabled: [...(plan.disabled ?? [])],
    touched: Object.entries(touched).map(([t, at]) => [t, num(at)]),
    pageLoadedAt: num(pageLoadedAt),
    now: num(now),
  });
  return picked.map((i) => catalog[i]);
}

/** When a scenario last ran here, when the code that ran it was loaded (3550), and whether it was red (6915). */
export interface LastRun {
  at: number;
  loadedAt: number;
  red?: boolean;
}

/** A last run as the core reads it. */
function lastFact(last: LastRun): { at: number | string; loadedAt: number | string; red: boolean } {
  return { at: num(last.at), loadedAt: num(last.loadedAt), red: last.red === true };
}

/** Does a touched card section (`6.73`, a whole card `6.*`) cover a scenario's section? */
export function sectionTouched(touched: string, section: string): boolean {
  return askTestCore({ q: 'sectionTouched', touched, section });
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
  const rows = list.map((s) => {
    const last = lastRun(s.id);
    return { sections: [...s.sections], ...(last ? { last: lastFact(last) } : {}) };
  });
  const entries = Object.entries(touched).map(([t, at]) => [t, num(at)]);
  const order = askTestCore<number[]>({ q: 'orderRound', list: rows, touched: entries, pageLoadedAt: num(pageLoadedAt) });
  return order.map((i) => list[i]);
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
  return askTestCore({
    q: 'liftOf',
    sections: [...s.sections],
    touched: entries.map(([t, at]) => [t, num(at)]),
    ...(last ? { last: lastFact(last) } : {}),
    pageLoadedAt: num(pageLoadedAt),
  });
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
  const rows = catalog.map((s) => {
    const last = lastRun(s.id);
    return {
      id: s.id,
      category: s.category,
      needs: [...s.needs],
      sections: [...s.sections],
      ...(s.everyMs !== undefined ? { everyMs: num(s.everyMs) } : {}),
      ...(last ? { last: lastFact(last) } : {}),
    };
  });
  const entries = Object.entries(touched).map(([t, at]) => [t, num(at)]);
  return askTestCore({ q: 'roundQueue', catalog: rows, caps: [...caps], touched: entries, pageLoadedAt: num(pageLoadedAt), now: num(now) });
}
