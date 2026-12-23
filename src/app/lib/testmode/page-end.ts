/**
 * A scenario that ends the page it runs in (6890). iOS ended the iPhone's page
 * for memory in the middle of `calls.unreachable`: no result went out, so the
 * next page took the same scenario first and ended the same way, every 100 s,
 * and nothing named it. The run now notes what is running; a note still there
 * at the next start means the page ended without a word. Once can be the
 * device's own doing (a kill, a restart); from the second time in a row the
 * scenario is red with its step, and its turn is over.
 */
import type { ScenarioResult } from '@/app/lib/testmode/runner';
import { dropLocal, localKey, readLocal, writeLocal } from '@/app/lib/local-store';

const runningKey = localKey('aregoland_testlauf_laeuft', {
  stays: 'marker',
  why: 'Welches Testszenario gerade läuft, in welchem Schritt und wie oft die Seite darin schon endete (6890) — Zustand des Testlaufs, nichts von einem Menschen.',
});

/** Page ends in a row in one scenario before it is red. */
const ENDS_BEFORE_RED = 2;

interface Note {
  scenario: string;
  step: string | null;
  at: number;
  /** How often in a row the page had ended in this scenario before this start. */
  ends: number;
}

/** From the page before this one, until the scenario it names runs again or another one ends. */
let before: Note | null = null;
let now: Note | null = null;

function read(): Note | null {
  try {
    const n = JSON.parse(readLocal(runningKey) ?? 'null') as Partial<Note> | null;
    if (!n || typeof n.scenario !== 'string' || !Number.isFinite(n.at)) return null;
    return { scenario: n.scenario, step: typeof n.step === 'string' ? n.step : null, at: Number(n.at), ends: Number(n.ends) || 0 };
  } catch {
    return null;
  }
}

export function noteScenarioStart(scenario: string): void {
  now = { scenario, step: null, at: Date.now(), ends: before?.scenario === scenario ? before.ends : 0 };
  writeLocal(runningKey, JSON.stringify(now));
}

export function noteStep(step: string): void {
  if (!now) return;
  now = { ...now, step };
  writeLocal(runningKey, JSON.stringify(now));
}

/** The scenario ended, was stopped, or the page goes in good order (a reload). */
export function noteScenarioEnd(): void {
  now = null;
  before = null;
  dropLocal(runningKey);
}

/**
 * Asked once at the run's start: the red of a scenario that ended the page
 * `ENDS_BEFORE_RED` times in a row, else null.
 */
export function pageEndedIn(find: (id: string) => { category: string; sections: readonly string[] } | undefined): ScenarioResult | null {
  addEventListener('pagehide', noteScenarioEnd);
  const left = read();
  dropLocal(runningKey);
  if (!left) return null;
  const ends = left.ends + 1;
  const s = find(left.scenario);
  if (!s) return null;
  if (ends < ENDS_BEFORE_RED) {
    before = { ...left, ends };
    return null;
  }
  return {
    scenario: left.scenario,
    category: s.category,
    sections: s.sections,
    ok: false,
    failedStep: left.step,
    error: `Die Seite endete ${ends}-mal hintereinander mitten in diesem Szenario, ohne ein Ergebnis (vom System beendet oder abgestürzt)`,
    durationMs: 0,
    at: left.at,
  };
}
