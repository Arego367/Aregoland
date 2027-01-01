/**
 * The test run of this device (3461ac): the loop of runner.ts with this
 * device's capabilities and role, each result sent on (report.ts), and the
 * state the screen „Testlauf" and Band 0 read — what runs now, which step,
 * paused or not, and per category how it went.
 *
 * One run per page. `pause` stops the loop at once (the running scenario is
 * told through its signal); `resume` goes on with the scenario that was cut
 * off, then round on. Before each scenario it loads dev's newer build, if
 * there is one (new-code.ts), and picks the next one anew (3550, `orderRound`):
 * a change that just reached dev goes ahead of the turning rest. 6816c: a
 * standing role has no turning rest, it uses the app like people (everyday.ts).
 */

import { useSyncExternalStore } from 'react';
import { capabilitiesFrom, withPartner, type Capability } from '@/app/lib/testmode/capabilities';
import { probeDevice, type ProbeQuestion } from '@/app/lib/testmode/device-probe';
import { CATEGORIES, orderRound, roundQueue, runnableScenarios, type Category, type LastRun, type Scenario } from '@/app/lib/testmode/scenarios';
import { startTestLoop, type ScenarioResult, type TestLoop } from '@/app/lib/testmode/runner';
import { madeUpOrdersError, sweepMadeUpOrders, tidyTestHistories, tidyTestNotes } from '@/app/lib/testmode/note-tidy';
import { actPauseMs, owed, shuffledActs, STANDING_ROLES, UPKEEP, withTrail } from '@/app/lib/testmode/everyday';
import { SCENARIO_CATALOG } from '@/app/lib/testmode/catalog';
import { isScriptRole, SCRIPT_ROLE_SCENARIOS } from '@/app/lib/testmode/script-roles';
import { reportQueue, reportResult } from '@/app/lib/testmode/report';
import { loadTestCore } from '@/app/lib/testmode/testmode-core';
import { cardsReady, whenCards } from '@/app/lib/core/app-core';
import { startPageLoad } from '@/app/lib/testmode/page-load';
import { partnersNow, setPartnerPick } from '@/app/lib/testmode/peer';
import { earlyUpkeep } from '@/app/lib/testmode/upkeep-early';
import { heldForAwayPartner } from '@/app/lib/testmode/partner-away';
import { heldForNewCode, reloadAgedPage, reloadForNewCode } from '@/app/lib/testmode/new-code';
import { holdsReload, houseCallHeld, noteReload, partnerCallRuns, setPausedByPerson, setRoundBusy } from '@/app/lib/testmode/partner-half';
import { fetchOrder, fetchVorrang } from '@/app/lib/testmode/roles-api';
import { markOrderTaken, orderedScenario } from '@/app/lib/testmode/order';
import { dropLocal, localKey, localKeyFamily, readLocal, writeLocal } from '@/app/lib/local-store';
import { getSessionToken } from '@/app/auth/session-token';
import { noteScenarioEnd, noteScenarioStart, noteStep, pageEndedIn } from '@/app/lib/testmode/page-end';
import { endCameraRun, giveCameraLease, noteCameraRun, takeCameraLeaseFor, usesCamera } from '@/app/lib/testmode/camera-lease';

/**
 * 3483: when a scenario last ran on this device. Kept beyond the page: the
 * test run reloads for every new dev build (new-code.ts), and a time held only
 * in memory made every device run an `everyMs` one again after each deploy —
 * five devices behind one address filled the support form's hourly pot.
 * 3550: for every scenario, with the load time of the code that ran it
 * (`<at>:<loadedAt>`) — the turning order reads both. 6915: a red run adds
 * `:1` — a daily pause ends early for it when a change to its section is here.
 */
const lastRunKey = localKeyFamily('aregoland_testlauf_zuletzt_', {
  stays: 'marker',
  why: 'Wann ein Testszenario auf diesem Gerät zuletzt lief, wann der Code dazu geladen war und ob es rot war (3483, 3550, 6915) — Zeitstempel des Testlaufs, kein Datum eines Menschen.',
});

/**
 * 3576aa: „Anhalten" outlives the page. The test run reloads for every new dev
 * build (new-code.ts) and the app for its own updates; a pause held only in
 * memory came back as „Läuft jetzt" a few minutes later, in the middle of what
 * the person (or a device job) paused it for. Holds the time it was paused.
 */
const pausedKey = localKey('aregoland_testlauf_angehalten', {
  stays: 'marker',
  why: 'Dass der Testlauf auf diesem Gerät von Hand angehalten ist, und seit wann (3576aa) — Zustand des Testlaufs, nichts von einem Menschen.',
});

/** When this page's code was loaded — a run here ran this code. */
const PAGE_LOADED_AT = Date.now();

export function lastRun(id: string): LastRun | undefined {
  const own = state.results[id]?.last;
  if (own) return { at: own.at, loadedAt: PAGE_LOADED_AT, red: !own.ok };
  const [at, loadedAt, red] = (readLocal(lastRunKey(id)) ?? '').split(':').map(Number);
  if (!Number.isFinite(at) || at <= 0) return undefined;
  // A time from before 3550 has no load time: count it as run on code older than any change.
  return { at, loadedAt: Number.isFinite(loadedAt) && loadedAt > 0 ? loadedAt : 0, red: red === 1 };
}

export function lastRunAt(id: string): number | undefined {
  return lastRun(id)?.at;
}


/** Pause between two scenarios. */
export const PAUSE_MS = 20_000;

/**
 * 5236: „Anhalten" ends by itself after this long. Three times a test device
 * stood „Angehalten" for hours (5118, 5179, 5232): a hand session or a step
 * file paused it, and nothing pressed „Weiter" when that work ended. Since the
 * pause outlives restarts (3576aa), its many app restarts did not clear it either.
 * A device job runs far shorter than this limit. Whoever still drives the device
 * after the limit presses „Anhalten" again.
 */
export const PAUSE_LIMIT_MS = 60 * 60_000;
let pauseLimit: ReturnType<typeof setTimeout> | null = null;

function clearPauseLimit(): void {
  if (pauseLimit !== null) clearTimeout(pauseLimit);
  pauseLimit = null;
}

/** The pause's own end: „Weiter" at `pausedAt + PAUSE_LIMIT_MS` (never later than the limit from now). */
function armPauseLimit(pausedAt: number, now = Date.now()): void {
  clearPauseLimit();
  const wait = Math.min(PAUSE_LIMIT_MS, Math.max(0, pausedAt + PAUSE_LIMIT_MS - now));
  pauseLimit = setTimeout(() => {
    pauseLimit = null;
    resumeTestRun();
  }, wait);
}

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
/** 3621: what the device probe left unanswered (device-probe.ts) — asked again before each scenario. */
let unanswered: readonly ProbeQuestion[] = [];

/**
 * 3621: where this page's start stands. The iPhone's page reloaded for a new
 * dev build stood at „Angehalten“ without a role for hours and sent nothing —
 * a silent role nobody could read from a distance. `watchStart` names the
 * stage when the run has not come up `START_WATCH_MS` after the page loaded
 * (red `connection.run-start`), and the start that came up says so (green), so
 * the KZ's red closes again.
 */
export type StartStage = 'account' | 'role-check' | 'probe' | 'started';
let startStage: StartStage = 'account';
/** The start's own error, when it threw. */
let startFailure: string | null = null;
export const START_WATCH_MS = 120_000;
const START_STAGE_TEXT: Record<StartStage, string> = {
  account: 'wartet auf das Konto (Anmeldung, Willkommen)',
  'role-check': 'fragt den Testserver nach der Rolle',
  probe: 'misst das Gerät (Kamera und Mikrofon, Benachrichtigungen)',
  started: 'läuft',
};

export function setStartStage(stage: StartStage): void {
  if (startStage !== 'started') startStage = stage;
}

export function getStartStage(): StartStage {
  return startStage;
}

/** 3644: the red says when the page had no session yet — it waited in report.ts and arrives late. */
const NO_SESSION_TEXT = '; dabei noch ohne Sitzung am Server (Anmeldung der Leitung nicht nachgewiesen)';

function startResult(ok: boolean, at: number): ScenarioResult {
  return {
    scenario: 'connection.run-start',
    category: 'connection',
    sections: ['0.130'],
    ok,
    failedStep: ok ? null : startStage,
    error: ok ? null : `Der Testlauf ist ${Math.round(START_WATCH_MS / 1000)} s nach dem Laden nicht gestartet — er steht bei: ${START_STAGE_TEXT[startStage]}${startFailure ? ` (Fehler: ${startFailure})` : ''}${getSessionToken() ? '' : NO_SESSION_TEXT}`,
    durationMs: Math.max(0, Date.now() - at),
    at,
  };
}

/**
 * Starts the watch over this page's start; the returned function ends it.
 * 3644: with it the page measures what keeps it busy (page-load.ts) — the
 * iPhone's page was ended every few minutes, before any scenario finished.
 * Time paused is not measured there (3657): a device job drives the device.
 * Nor is a script role's page measured at all (3950): server-sender.mjs drives
 * it from its first second — reloads, clicks, a noise video recorded in the
 * page — so its busy start minute is the script's, not the app's.
 */
export function watchStart(
  send: (r: ScenarioResult) => Promise<unknown> = reportResult,
  role: string | null = null,
  load: typeof startPageLoad = startPageLoad,
): () => void {
  const at = Date.now();
  const timer = setTimeout(() => {
    if (startStage !== 'started') void send(startResult(false, at));
  }, START_WATCH_MS);
  const stopLoad = isScriptRole(role) ? () => {} : load(send, Date.now, () => state.pausedAt !== null);
  return () => { clearTimeout(timer); stopLoad(); };
}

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
  writeLocal(lastRunKey(r.scenario), `${r.at}:${PAGE_LOADED_AT}${r.ok ? '' : ':1'}`);
  const before = state.results[r.scenario];
  const redSince = r.ok ? null : before && !before.last.ok ? before.redSince : r.at;
  set({ results: { ...state.results, [r.scenario]: { last: r, redSince } } });
}

/**
 * How many partners there are, for the capability — asked once, never waited
 * on (4873bt): a run must not wait for what its scenario does not need.
 */
async function partnerCount(): Promise<number | null> {
  try {
    return (await partnersNow())?.length ?? null;
  } catch {
    return null;
  }
}

/**
 * 5365l: this page's round holds its computer's camera lease for the scenario
 * running now (camera-lease.ts); given back when its result is in, or at a pause.
 */
let roundLease = false;

function endRoundLease(): void {
  if (!roundLease) return;
  roundLease = false;
  giveCameraLease();
}

/** 6932: scenarios put off until a partner is back on the server (partner-away.ts) — id → when they may run again. */
const putOff = new Map<string, number>();

/** The scenario running now on the tester's order: its red always counts. */
let orderedNow: string | null = null;

/**
 * 6816d: the red scenario that runs again next, once. A fault counts for the KZ
 * only when it is red twice in a row; a red with a green right after is stored
 * there as unsteady. Without this the second run came a whole round later.
 */
let repeatNext: string | null = null;
/** The scenario running now is that repeat — its red is not repeated again. */
let repeating: string | null = null;

function noteForRepeat(r: ScenarioResult): void {
  // A run on the tester's order is the order's answer; the waiting repeat stays.
  if (orderedNow === r.scenario) return;
  const wasRepeat = repeating === r.scenario;
  repeating = null;
  repeatNext = !r.ok && !wasRepeat ? r.scenario : null;
}

/**
 * 6816c: the everyday act done last, and until when the device rests after it.
 * What a change lifts, an order and a red's repeat do not wait for the rest.
 */
let actDone: string | null = null;
let actNow: string | null = null;
let restUntil = 0;

function putOffNow(now = Date.now()): string[] {
  for (const [id, until] of putOff) if (until <= now) putOff.delete(id);
  return [...putOff.keys()];
}

/** A scenario that opens the camera runs only with the lease; `false` = a sibling role on this computer has it. */
async function mayRun(s: Scenario): Promise<boolean> {
  if (!usesCamera(s)) return true;
  if (roundLease) return true;
  const r = await takeCameraLeaseFor(s);
  if (r.state === 'held') return false;
  roundLease = true;
  return true;
}

/**
 * The first of `ordered` that may run now: a camera scenario whose camera a
 * sibling role holds steps back — the next one without the camera runs, and
 * the camera ones come back in a later round (5365l).
 */
async function firstRunnable(ordered: readonly Scenario[]): Promise<Scenario[]> {
  let cameraRefused = false;
  for (const s of ordered) {
    if (usesCamera(s)) {
      if (cameraRefused) continue;
      if (await mayRun(s)) return [s];
      cameraRefused = true;
      continue;
    }
    return [s];
  }
  return [];
}

/**
 * One scenario per „round" (3550): the next is picked after each one, so a
 * change that reached dev meanwhile goes first, not after the whole list.
 */
function round(probed: ReadonlySet<Capability>, startWith: Scenario | null, role: string): () => Promise<readonly Scenario[]> {
  let first = true;
  // 3522bs: a script role's page runs the contacts scenario only (script-roles.ts).
  const all = isScriptRole(role) ? SCENARIO_CATALOG.filter((s) => SCRIPT_ROLE_SCENARIOS.includes(s.id)) : SCENARIO_CATALOG;
  // 3964: a scenario on the tester's order is never in the round (order.ts).
  const catalog = all.filter((s) => !s.onOrder);
  let measured = probed;
  // 6816c: a standing role uses the app like people once no change waits (everyday.ts).
  const everyday = (STANDING_ROLES as readonly string[]).includes(role);
  return async () => {
    actNow = null;
    setPartnerPick('first');
    // 3483: dev has a newer build → load it before the next scenario, not after days.
    // 3489: not while a partner's call is due or runs here.
    // 7025: nor while the caller of a call lost here still waits for it.
    if (await reloadForNewCode(holdsReload)) { noteReload('neuer Stand wird geladen'); return []; }
    // 6694: no build for hours — the Apple page still needs its fresh process.
    if (await reloadAgedPage(holdsReload)) { noteReload('gealterte Seite wird erneuert'); return []; }
    // 3964: this device holds a partner's house call for the tester — nothing of its own runs.
    if (houseCallHeld()) return [];
    // 3621: what the device left unanswered at the start is asked again here.
    if (unanswered.length) {
      const again = await probeDevice();
      measured = capabilitiesFrom(again.probe);
      unanswered = again.unanswered;
    }
    const caps = withPartner(measured, await partnerCount());
    set({ caps: [...caps] });
    // 3964: the tester's order goes before everything else, once — also
    // without a capability it needs: its red then names what is missing.
    orderedNow = null;
    const order = await fetchOrder();
    const ordered = orderedScenario(order, all, lastRunAt);
    if (order && ordered) {
      // 5365l: the order waits for a sibling's camera scenario — asked again after the pause.
      if (!(await mayRun(ordered))) return [];
      markOrderTaken(order);
      orderedNow = ordered.id;
      return [ordered];
    }
    // 6816d: a red just now runs once more before anything else.
    repeating = null;
    const again = repeatNext;
    repeatNext = null;
    if (again) {
      const s = catalog.find((x) => x.id === again);
      if (s && s.needs.every((n) => caps.has(n)) && await mayRun(s)) {
        repeating = s.id;
        // The same partner again, or the second run would answer another question.
        if (everyday) setPartnerPick('same');
        return [s];
      }
    }
    // Without the server's answer the rest still turns — nothing jumps ahead then.
    const touched = (await fetchVorrang()) ?? {};
    const list = runnableScenarios(catalog, caps, { disabled: putOffNow() }, lastRun, touched, PAGE_LOADED_AT);
    if (first && startWith) {
      first = false;
      const resumed = list.find((s) => s.id === startWith.id);
      if (resumed && await mayRun(resumed)) return [resumed];
    }
    first = false;
    const queue = roundQueue(catalog, caps, touched, lastRun, PAGE_LOADED_AT);
    const turning = orderRound(list, touched, lastRun, PAGE_LOADED_AT);
    if (!everyday) {
      // 3815: the whole queue from now to the KZ — its head is the one starting now.
      void reportQueue(queue);
      return firstRunnable(turning);
    }
    const now = Date.now();
    const lifted = new Set(queue.filter((e) => e.st === 'vorn').map((e) => e.id));
    // A daily one that is red waits RED_AGAIN_MS, not its day (`runnable` holds it back, so it is added here).
    const off = putOffNow(now);
    const redAgain = catalog.filter((s) => !list.includes(s) && (s.everyMs ?? 0) >= 24 * 60 * 60_000 && lastRun(s.id)?.red === true
      && owed(s.id, lastRun(s.id), now) && s.needs.every((n) => caps.has(n)) && !off.includes(s.id));
    // 6527j: a role set up anew lacks its place in the Testhaus or its guardian — that upkeep does not wait for its day.
    const early = await earlyUpkeep(role, lastRun, now);
    const earlyRun = catalog.filter((s) => s.id === early && !turning.includes(s) && s.needs.every((n) => caps.has(n)) && !off.includes(s.id));
    const due = [...turning, ...redAgain, ...earlyRun].filter((s) => s.id === early || lifted.has(s.id) || owed(s.id, lastRun(s.id), now));
    // Upkeep first: a fresh device needs its contacts and its house before the rest means anything.
    const waiting = [...due.filter((s) => s.id in UPKEEP), ...due.filter((s) => !(s.id in UPKEEP))];
    const acts = shuffledActs(list, actDone);
    const resting = !waiting.length && now < restUntil;
    if (!resting) {
      // The queue names what this device will run: what waits, then the acts.
      const shown = new Set([...waiting, ...acts].map((s) => s.id));
      void reportQueue(queue.filter((e) => e.st !== 'reihe' || shown.has(e.id)));
    }
    const next = await firstRunnable(waiting);
    if (next.length || resting) return next;
    setPartnerPick('random');
    const act = await firstRunnable(acts);
    actNow = act[0]?.id ?? null;
    return act;
  };
}

/**
 * 5744: every order the scenario left for a made-up device goes, and a
 * scenario that left one is red (see {@link sweepMadeUpOrders}). A sweep that
 * cannot run leaves the result as it was.
 */
async function withMadeUpOrders(r: ScenarioResult): Promise<ScenarioResult> {
  let error: string | null = null;
  try {
    error = madeUpOrdersError(await sweepMadeUpOrders(r.at));
  } catch {
    return r;
  }
  if (!error) return r;
  return { ...r, ok: false, failedStep: r.ok ? null : r.failedStep, error: r.ok ? error : `${r.error ?? ''}; ${error}` };
}

function go(role: string, caps: ReadonlySet<Capability>, startWith: Scenario | null): void {
  clearPauseLimit();
  loop?.stop();
  setRoundBusy(false);
  setPausedByPerson(false);
  set({ role, running: true, pausedAt: null, next: null });
  if (startStage !== 'started') {
    startStage = 'started';
    void reportResult(startResult(true, PAGE_LOADED_AT));
    // 6890: a scenario the page ended in twice within a day is red, and its turn is over.
    const ended = pageEndedIn((id) => SCENARIO_CATALOG.find((s) => s.id === id));
    if (ended) {
      record(ended);
      void reportResult(ended);
    }
  }
  const everyday = (STANDING_ROLES as readonly string[]).includes(role);
  loop = startTestLoop({
    role,
    pauseMs: PAUSE_MS,
    scenarios: round(caps, startWith, role),
    onScenarioStart: (s) => { noteScenarioStart(s.id); noteCameraRun(partnerCallRuns); setRoundBusy(true); set({ current: { scenario: s, step: null } }); },
    onStep: (s, step) => { noteStep(step); set({ current: { scenario: s, step } }); },
    report: async (result) => {
      noteScenarioEnd();
      setRoundBusy(false);
      endCameraRun(result.ok);
      endRoundLease();
      // 3755: the build is gone from dev — the next round reloads and runs it there.
      if (await heldForNewCode(result)) {
        set({ current: null });
        return;
      }
      const r = await withMadeUpOrders(result);
      // 6932: the partner it asked was off the server for another device's check — it runs again after the return.
      const until = r === result && orderedNow !== result.scenario ? await heldForAwayPartner(result) : null;
      if (until !== null) {
        putOff.set(result.scenario, until);
        set({ current: null });
        return;
      }
      record(r);
      noteForRepeat(r);
      if (actNow === result.scenario) { actDone = actNow; restUntil = Date.now() + actPauseMs(); }
      set({ current: null });
      // 5341b: the scenarios' deletion notes do not pile up for 180 days.
      await tidyTestNotes();
      await tidyHistoriesHourly();
      await reportResult(everyday ? withTrail(r) : r);
    },
  });
}

/** 6943: reading every history is work, so once an hour (and at the first scenario of a page). */
const HISTORY_TIDY_EVERY_MS = 60 * 60_000;
let historiesTidiedAt = 0;

/** Cuts the test conversations; a fault here never costs the scenario its result. */
async function tidyHistoriesHourly(): Promise<void> {
  if (Date.now() - historiesTidiedAt < HISTORY_TIDY_EVERY_MS) return;
  historiesTidiedAt = Date.now();
  await tidyTestHistories().catch((err) => console.warn('[testmode] histories not cut', err));
}

/** 6092: how long a fresh start waits for the cards module before the first scenario (ms). */
const CARDS_WAIT_MS = 60_000;

/** Waits for the cards module, at most `ms`; never throws. */
async function cardsOrTimeout(ms: number): Promise<void> {
  if (cardsReady()) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    whenCards().catch(() => {}),
    new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); }),
  ]);
  clearTimeout(timer);
}

/** Starts this device's run (once; a second call while it runs does nothing). */
export async function startTestRun(role: string): Promise<void> {
  if (state.running && state.role === role) return;
  setStartStage('probe');
  try {
    // 3642bl: the run's rules are the core's test module — loaded at the test
    // mode's start; asked again here, so a start whose load failed tries once
    // more, and a module that still does not come names itself in the start
    // watch's red.
    await loadTestCore();
    // 6092: the scenarios start only once the cards module stands — a fresh
    // page (a new build) ran its first scenario 1.6 s after the start, before
    // the module was loaded, and a card-5 call threw CoreNotReady. Bounded:
    // a module that never comes leaves the scenarios to name it in their reds.
    await cardsOrTimeout(CARDS_WAIT_MS);
    const first = await probeDevice();
    unanswered = first.unanswered;
    const caps = capabilitiesFrom(first.probe);
    set({ caps: [...caps] });
    const pausedAt = Number(readLocal(pausedKey));
    // 5236: a pause older than its limit is over — this page runs.
    if (Number.isFinite(pausedAt) && pausedAt > 0 && Date.now() - pausedAt >= PAUSE_LIMIT_MS) dropLocal(pausedKey);
    else if (Number.isFinite(pausedAt) && pausedAt > 0) {
      // Paused before this page: it comes up paused until the pause's limit.
      // The start itself went through, and the start watch is told so.
      setPausedByPerson(true);
      set({ role, running: false, pausedAt, current: null, next: null });
      armPauseLimit(pausedAt);
      startStage = 'started';
      void reportResult(startResult(true, PAGE_LOADED_AT));
      return;
    }
    go(role, caps, null);
  } catch (err) {
    startFailure = err instanceof Error ? err.message : String(err);
    throw err;
  }
}

export function pauseTestRun(now = Date.now()): void {
  if (!state.running) return;
  noteScenarioEnd();
  const next = state.current?.scenario ?? null;
  loop?.stop();
  loop = null;
  setRoundBusy(false);
  endCameraRun(false);
  endRoundLease();
  setPausedByPerson(true);
  writeLocal(pausedKey, String(now));
  set({ running: false, pausedAt: now, current: null, next });
  armPauseLimit(now);
}

export function resumeTestRun(): void {
  clearPauseLimit();
  if (state.running || !state.role || !state.caps) return;
  dropLocal(pausedKey);
  setPausedByPerson(false);
  go(state.role, new Set(state.caps), state.next);
}

export function stopTestRun(): void {
  noteScenarioEnd();
  clearPauseLimit();
  loop?.stop();
  loop = null;
  setRoundBusy(false);
  endCameraRun(false);
  endRoundLease();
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
 * scenarios have not run yet has no row. A scenario that runs only on the
 * tester's order (`onOrder`, 3964) never holds a row (6598aa): it runs again
 * only on a new order, so its last red stood in the row long after the order
 * ended (house.testhaus-unpair's „kein aktiver Knoten" once the node was
 * gone); its result is the order's answer, read by the tester.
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
    const seen = fits.filter((s) => !s.onOrder).map((s) => results[s.id]).filter(Boolean);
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
