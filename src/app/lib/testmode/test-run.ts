/**
 * The test run of this device (3461ac): the loop of runner.ts with this
 * device's capabilities and role, each result sent on (report.ts), and the
 * state the screen „Testlauf" and Band 0 read — what runs now, which step,
 * paused or not, and per category how it went.
 *
 * One run per page. `pause` stops the loop at once (the running scenario is
 * told through its signal); `resume` goes on with the scenario that was cut
 * off, then round on. Before a round it loads dev's newer build, if there is
 * one (new-code.ts).
 */

import { useSyncExternalStore } from 'react';
import { capabilitiesFrom, withPartner, type Capability } from '@/app/lib/testmode/capabilities';
import { probeDevice } from '@/app/lib/testmode/device-probe';
import { CATEGORIES, runnableScenarios, type Category, type Scenario } from '@/app/lib/testmode/scenarios';
import { startTestLoop, type ScenarioResult, type TestLoop } from '@/app/lib/testmode/runner';
import { SCENARIO_CATALOG } from '@/app/lib/testmode/catalog';
import { reportResult } from '@/app/lib/testmode/report';
import { partners } from '@/app/lib/testmode/peer';
import { reloadForNewCode } from '@/app/lib/testmode/new-code';
import { servingPartnerCall } from '@/app/lib/testmode/partner-half';
import { localKeyFamily, readLocal, writeLocal } from '@/app/lib/local-store';

/**
 * 3483: when a scenario with `everyMs` last ran on this device. Kept beyond
 * the page: the test run reloads for every new dev build (new-code.ts), and a
 * time held only in memory made every device run it again after each deploy —
 * five devices behind one address filled the support form's hourly pot.
 */
const lastRunKey = localKeyFamily('aregoland_testlauf_zuletzt_', {
  stays: 'marker',
  why: 'Wann ein Testszenario mit Mindestabstand auf diesem Gerät zuletzt lief (3483) — ein Zeitstempel des Testlaufs, kein Datum eines Menschen.',
});

export function lastRunAt(id: string): number | undefined {
  const own = state.results[id]?.last.at;
  if (own !== undefined) return own;
  const kept = Number(readLocal(lastRunKey(id)));
  return Number.isFinite(kept) && kept > 0 ? kept : undefined;
}


/** Pause between two scenarios. */
export const PAUSE_MS = 20_000;

export interface RunState {
  role: string | null;
  running: boolean;
  pausedAt: number | null;
  current: { scenario: Scenario; step: string | null } | null;
  /** The scenario a resume starts with. */
  next: Scenario | null;
  caps: readonly Capability[] | null;
  /** Newest result per scenario, and since when it is red (first red after a green). */
  results: Readonly<Record<string, { last: ScenarioResult; redSince: number | null }>>;
}

let state: RunState = { role: null, running: false, pausedAt: null, current: null, next: null, caps: null, results: {} };
const listeners = new Set<() => void>();
let loop: TestLoop | null = null;

function set(patch: Partial<RunState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export function getRunState(): RunState {
  return state;
}

export function useTestRun(): RunState {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => state,
    () => state,
  );
}

function record(r: ScenarioResult): void {
  if (SCENARIO_CATALOG.some((s) => s.id === r.scenario && s.everyMs)) writeLocal(lastRunKey(r.scenario), String(r.at));
  const before = state.results[r.scenario];
  const redSince = r.ok ? null : before && !before.last.ok ? before.redSince : r.at;
  set({ results: { ...state.results, [r.scenario]: { last: r, redSince } } });
}

async function partnerCount(): Promise<number | null> {
  try {
    return (await partners()).length;
  } catch {
    return null;
  }
}

function round(probed: ReadonlySet<Capability>, startWith: Scenario | null): () => Promise<readonly Scenario[]> {
  let first = true;
  return async () => {
    // 3483: dev has a newer build → load it before the round, not after days.
    // 3489: not while a partner's call is due or runs here.
    if (await reloadForNewCode(servingPartnerCall)) return [];
    const caps = withPartner(probed, await partnerCount());
    set({ caps: [...caps] });
    const list = runnableScenarios(SCENARIO_CATALOG, caps, {}, lastRunAt);
    if (!first || !startWith) return list;
    first = false;
    const i = list.findIndex((s) => s.id === startWith.id);
    return i > 0 ? [...list.slice(i), ...list.slice(0, i)] : list;
  };
}

function go(role: string, caps: ReadonlySet<Capability>, startWith: Scenario | null): void {
  loop?.stop();
  set({ role, running: true, pausedAt: null, next: null });
  loop = startTestLoop({
    role,
    pauseMs: PAUSE_MS,
    scenarios: round(caps, startWith),
    onScenarioStart: (s) => set({ current: { scenario: s, step: null } }),
    onStep: (s, step) => set({ current: { scenario: s, step } }),
    report: async (r) => {
      record(r);
      set({ current: null });
      await reportResult(r);
    },
  });
}

/** Starts this device's run (once; a second call while it runs does nothing). */
export async function startTestRun(role: string): Promise<void> {
  if (state.running && state.role === role) return;
  const caps = capabilitiesFrom(await probeDevice());
  set({ caps: [...caps] });
  go(role, caps, null);
}

export function pauseTestRun(now = Date.now()): void {
  if (!state.running) return;
  const next = state.current?.scenario ?? null;
  loop?.stop();
  loop = null;
  set({ running: false, pausedAt: now, current: null, next });
}

export function resumeTestRun(): void {
  if (state.running || !state.role || !state.caps) return;
  go(state.role, new Set(state.caps), state.next);
}

export function stopTestRun(): void {
  loop?.stop();
  loop = null;
  set({ running: false, current: null });
}

export interface CategoryRow {
  category: Category;
  state: 'ok' | 'failed' | 'absent';
  /** ok: time of the newest green; failed: red since. */
  at: number | null;
  /** The red scenario (failed). */
  failed: ScenarioResult | null;
  /** What this device lacks (absent). */
  needs: readonly Capability[];
}

/**
 * One row per category that has something to say: red when one of its
 * scenarios is red (since the earliest red), green when all that ran are
 * green, absent when none of its scenarios fits this device. A category whose
 * scenarios have not run yet has no row.
 */
export function categoryRows(
  catalog: readonly Scenario[],
  caps: ReadonlySet<Capability>,
  results: RunState['results'],
): CategoryRow[] {
  const rows: CategoryRow[] = [];
  for (const category of CATEGORIES) {
    const all = catalog.filter((s) => s.category === category);
    if (!all.length) continue;
    const fits = all.filter((s) => s.needs.every((n) => caps.has(n)));
    if (!fits.length) {
      const needs = [...new Set(all.flatMap((s) => s.needs.filter((n) => !caps.has(n))))];
      rows.push({ category, state: 'absent', at: null, failed: null, needs });
      continue;
    }
    const seen = fits.map((s) => results[s.id]).filter(Boolean);
    if (!seen.length) continue;
    const red = seen.filter((x) => !x.last.ok).sort((a, b) => (a.redSince ?? 0) - (b.redSince ?? 0));
    if (red.length) {
      rows.push({ category, state: 'failed', at: red[0].redSince, failed: red[0].last, needs: [] });
    } else {
      rows.push({ category, state: 'ok', at: Math.max(...seen.map((x) => x.last.at + x.last.durationMs)), failed: null, needs: [] });
    }
  }
  return rows;
}
