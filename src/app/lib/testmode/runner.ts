/**
 * Runs the test-mode scenarios in an endless loop (3461e, plan 3461a point 4)
 * and hands each result on the moment it exists (point 5). Where the result
 * goes is the caller's `report`; the runner knows no network.
 */

import type { Scenario, ScenarioContext } from '@/app/lib/testmode/scenarios';

export interface ScenarioResult {
  scenario: string;
  category: string;
  /** The scenario's card sections (3461aa). */
  sections: readonly string[];
  ok: boolean;
  /** The step that threw (or ran out of time); null when ok. */
  failedStep: string | null;
  /** What went wrong, cut to `ERROR_MAX` characters; null when ok. */
  error: string | null;
  durationMs: number;
  /** Start of the run, ms since epoch. */
  at: number;
  /** 4433t: the figures the run gave (`ctx.figures`), sent as the row's `metrics`. */
  metrics?: Readonly<Record<string, number | null>>;
  /**
   * 4355o: every step of the scenario's list, in its order — `ran` when
   * `ctx.step` ran it (also the one that failed), else why not: the reason the
   * scenario gave (`ctx.skip`), or {@link NOT_REACHED}. Missing when the
   * scenario names no steps.
   */
  steps?: readonly StepOutcome[];
}

export interface StepOutcome {
  step: string;
  ran: boolean;
  /** Only when it did not run. */
  why?: string;
}

/** 4355o: a step neither run nor skipped by name — the run ended before it. */
export const NOT_REACHED = 'not reached';
export const WHY_MAX = 120;

export const DEFAULT_TIMEOUT_MS = 60_000;
/**
 * 7025: 2000, as the server keeps (`RESULT_ERROR_MAX`, signaling-server/testgeraete.js).
 * At 500 a red call lost what its partner saw: the caller's steps, the ICE
 * tallies and the list of what ran before filled the text, and every new fact
 * pushed another one out.
 */
export const ERROR_MAX = 2000;

class ScenarioTimeout extends Error {
  // 6150: a time-out between steps names the last step that ended — the bare
  // text left a hung load between „free" and „voice" with no place.
  constructor(ms: number, after?: string | null) {
    super(`timed out after ${ms} ms${after ? ` (after step ${after})` : ''}`);
  }
}

function errorText(e: unknown): string {
  const s = e instanceof Error ? `${e.name === 'Error' ? '' : `${e.name}: `}${e.message}` : String(e);
  return s.length > ERROR_MAX ? `${s.slice(0, ERROR_MAX - 1)}…` : s;
}

export async function runScenario(
  s: Scenario,
  opts: { role: string; now?: () => number; signal?: AbortSignal; onStep?: (step: string) => void },
): Promise<ScenarioResult> {
  const now = opts.now ?? Date.now;
  const timeoutMs = s.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const ctrl = new AbortController();
  const onOuterAbort = () => ctrl.abort();
  opts.signal?.addEventListener('abort', onOuterAbort);
  // The step running now, and the one blamed: fixed at the throw or at the
  // moment the time ran out — an aborted step may still settle after that.
  let current: string | null = null;
  let lastEnded: string | null = null;
  let blamed: string | null | undefined;
  let figures: Record<string, number | null> | null = null;
  const ran = new Set<string>();
  const skipped = new Map<string, string>();
  const outcomes = (): StepOutcome[] | null => {
    let list: readonly string[] | undefined;
    try { list = s.steps; } catch { return null; } // no core row: nothing to name
    if (!Array.isArray(list) || !list.length) return null;
    return list.map((step) => (ran.has(step)
      ? { step, ran: true }
      : { step, ran: false, why: (skipped.get(step) ?? NOT_REACHED).slice(0, WHY_MAX) }));
  };
  const withFigures = <R extends ScenarioResult>(r: R): R => {
    const steps = outcomes();
    return { ...r, ...(figures ? { metrics: figures } : {}), ...(steps ? { steps } : {}) };
  };
  const ctx: ScenarioContext = {
    role: opts.role,
    signal: ctrl.signal,
    figures(m) { figures = { ...(figures ?? {}), ...m }; },
    skip(name, why) { if (!ran.has(name)) skipped.set(name, String(why || 'skipped')); },
    async step(name, fn) {
      current = name;
      ran.add(name);
      skipped.delete(name);
      opts.onStep?.(name);
      blamed = undefined; // a step the scenario caught earlier is not this run's verdict
      try {
        return await fn();
      } catch (e) {
        if (blamed === undefined) blamed = name;
        throw e;
      } finally {
        current = null;
        lastEnded = name;
      }
    },
  };
  const at = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      s.run(ctx),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          if (blamed === undefined) blamed = current;
          ctrl.abort();
          reject(new ScenarioTimeout(timeoutMs, blamed ? null : lastEnded));
        }, timeoutMs);
      }),
    ]);
    return withFigures({ scenario: s.id, category: s.category, sections: s.sections, ok: true, failedStep: null, error: null, durationMs: now() - at, at });
  } catch (e) {
    return withFigures({
      scenario: s.id,
      category: s.category,
      sections: s.sections,
      ok: false,
      failedStep: blamed ?? null,
      error: errorText(e),
      durationMs: now() - at,
      at,
    });
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onOuterAbort);
  }
}

export interface TestLoopOptions {
  role: string;
  /** The scenarios of the next round, asked anew before every round. */
  scenarios: () => Promise<readonly Scenario[]> | readonly Scenario[];
  /** Gets every result as soon as it exists; a throw here never stops the loop. */
  report: (r: ScenarioResult) => void | Promise<void>;
  /** Pause between two scenarios and after an empty round. */
  pauseMs: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
  /** A scenario starts (the test-run screen's „Läuft jetzt"). */
  onScenarioStart?: (s: Scenario) => void;
  /** A step of the running scenario starts. */
  onStep?: (s: Scenario, step: string) => void;
}

export interface TestLoop {
  stop(): void;
  /** Settles once the loop has stopped. */
  done: Promise<void>;
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
  });
}

export function startTestLoop(o: TestLoopOptions): TestLoop {
  const ctrl = new AbortController();
  const sleep = o.sleep ?? abortableSleep;
  const done = (async () => {
    while (!ctrl.signal.aborted) {
      let round: readonly Scenario[] = [];
      try {
        round = await o.scenarios();
      } catch {
        round = [];
      }
      for (const s of round) {
        if (ctrl.signal.aborted) return;
        o.onScenarioStart?.(s);
        const r = await runScenario(s, { role: o.role, now: o.now, signal: ctrl.signal, onStep: (step) => o.onStep?.(s, step) });
        if (ctrl.signal.aborted) return;
        try {
          await o.report(r);
        } catch {
          // Reporting is the caller's; a lost report must not end the loop.
        }
        await sleep(o.pauseMs, ctrl.signal);
      }
      if (round.length === 0) await sleep(o.pauseMs, ctrl.signal);
    }
  })();
  return { stop: () => ctrl.abort(), done };
}
