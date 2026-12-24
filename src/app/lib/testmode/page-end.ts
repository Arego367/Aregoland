/**
 * A scenario that ends the page it runs in (6890). iOS ended the iPhone's page
 * for memory in the middle of `calls.unreachable`: no result went out, so the
 * next page took the same scenario first and ended the same way, every 100 s,
 * and nothing named it. The run now notes what is running; a note still there
 * at the next start means the page ended without a word. Once can be the
 * device's own doing (a kill, a restart); from the second time within a day the
 * scenario is red with its step, and its turn is over. Not only twice in a row:
 * the iPhone's page ended in the same scenario at 06:09 and at 17:21, green in
 * between, and nobody would have seen it.
 */
import type { ScenarioResult } from '@/app/lib/testmode/runner';
import { dropLocal, localKey, readLocal, writeLocal } from '@/app/lib/local-store';

const runningKey = localKey('aregoland_testlauf_laeuft', {
  stays: 'marker',
  why: 'Welches Testszenario gerade läuft und in welchem Schritt (6890) — Zustand des Testlaufs, nichts von einem Menschen.',
});
const endsKey = localKey('aregoland_testlauf_seitenenden', {
  stays: 'marker',
  why: 'In welchen Testszenarien die Seite im letzten Tag ohne Ergebnis endete, und wann (6890) — Zustand des Testlaufs, nichts von einem Menschen.',
});

/** Page ends in one scenario within {@link ENDS_WITHIN_MS} before it is red. */
const ENDS_BEFORE_RED = 2;
const ENDS_WITHIN_MS = 24 * 60 * 60_000;

interface Note {
  scenario: string;
  step: string | null;
  at: number;
}

let now: Note | null = null;

const isNote = (n: unknown): n is Note => !!n && typeof (n as Note).scenario === 'string' && Number.isFinite((n as Note).at);

function read(key: typeof runningKey): unknown {
  try {
    return JSON.parse(readLocal(key) ?? 'null');
  } catch {
    return null;
  }
}

export function noteScenarioStart(scenario: string): void {
  now = { scenario, step: null, at: Date.now() };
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
  dropLocal(runningKey);
}

/**
 * Asked once at the run's start: the red of a scenario the page ended in
 * `ENDS_BEFORE_RED` times within a day, else null. A red starts the count anew.
 */
export function pageEndedIn(find: (id: string) => { category: string; sections: readonly string[] } | undefined): ScenarioResult | null {
  addEventListener('pagehide', noteScenarioEnd);
  const left = read(runningKey);
  dropLocal(runningKey);
  if (!isNote(left)) return null;
  const s = find(left.scenario);
  if (!s) return null;
  const kept = read(endsKey);
  const ends = [...(Array.isArray(kept) ? kept.filter(isNote) : []).filter((n) => Date.now() - n.at < ENDS_WITHIN_MS), left];
  const here = ends.filter((n) => n.scenario === left.scenario);
  const red = here.length >= ENDS_BEFORE_RED;
  writeLocal(endsKey, JSON.stringify(red ? ends.filter((n) => n.scenario !== left.scenario) : ends));
  if (!red) return null;
  const places = here.map((n) => `${new Date(n.at).toISOString().slice(0, 16)}Z ${n.step ?? 'vor dem ersten Schritt'}`).join(', ');
  return {
    scenario: left.scenario,
    category: s.category,
    sections: s.sections,
    ok: false,
    failedStep: left.step,
    error: `Die Seite endete ${here.length}-mal innerhalb eines Tages mitten in diesem Szenario, ohne ein Ergebnis (vom System beendet oder abgestürzt): ${places}`,
    durationMs: 0,
    at: left.at,
  };
}
