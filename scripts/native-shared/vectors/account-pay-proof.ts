/**
 * Pay state and proof state vectors (N2, cover 4455 piece d, card 2): the web
 * app's own code (`pay-status.ts`, `identity-proof-state.ts`) before it ran on
 * the core:
 *
 *   * the pay machine: its constants, the status (switched off today: always
 *     `active`), the day counts (no time, an empty text, a broken one, past,
 *     future, a bare date), the three status questions, a trial's end, a
 *     top-up from now and from a running expiry;
 *   * the proof state of the running line: logins with and without a proof,
 *     the same answer twice (no event), the cause changing, a reproof started
 *     (twice), refused within the minimum (the label stays, a timer), the
 *     timer firing, the 75 s running out, a proof ending a run, a reset, the
 *     retry on foreground, and the relogin delays over attempts.
 *
 * Timers are stand-ins (set, cleared, fired by the writer), the clock is
 * fixed per step. After every step: the answer, the events fired, the timer
 * standing and the state. Built in a process of its own (`isolated.ts`); the
 * core (`core/tests/vectors_account_pay_proof.rs`) gives the same.
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 12, 9, 0, 0);

export async function build() {
  const env = installEnv('account-pay-proof-vectors-4455d');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const g = globalThis as unknown as { setTimeout: unknown; clearTimeout: unknown };
  const realSet = g.setTimeout;
  const realClear = g.clearTimeout;
  type T = { id: number; ms: number; fn: () => void; source: boolean };
  let timers: T[] = [];
  let nextId = 1;
  try {
    const P = await import('../../../src/app/lib/pay-status');
    const S = await import('../../../src/app/lib/identity-proof-state');
    const events: string[] = [];
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = (e: { type: string }) => { events.push(e.type); return true; };
    if (typeof (globalThis as unknown as { Event?: unknown }).Event !== 'function') (globalThis as unknown as { Event: unknown }).Event = class { type: string; constructor(t: string) { this.type = t; } };
    // Only the proof state's own timers are stood in; the rest of the runtime keeps the real ones.
    g.setTimeout = (fn: () => void, ms: number) => {
      const stack = new Error().stack ?? '';
      if (!stack.includes('identity-proof-state')) return (realSet as (f: () => void, m: number) => unknown)(fn, ms);
      const t = { id: nextId++, ms, fn, source: true };
      timers.push(t);
      return t.id;
    };
    g.clearTimeout = (id: unknown) => {
      const before = timers.length;
      timers = timers.filter((t) => t.id !== id);
      if (before === timers.length) (realClear as (i: unknown) => void)(id);
    };

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });

    // ── The pay machine ─────────────────────────────────────────────────────
    st({ op: 'payConstants' }, () => ({ enabled: P.PAY_ENFORCEMENT_ENABLED, graceDays: P.PAY_GRACE_DAYS, suspendDays: P.PAY_SUSPEND_DAYS, deleteDay: P.PAY_DELETE_DAY, trialDays: P.PAY_TRIAL_DAYS, topUpDays: P.PAY_TOP_UP_DAYS, topUpPrice: P.PAY_TOP_UP_PRICE }));
    const D = 24 * 3_600_000;
    const at = (ms: number) => new RealDate(now + ms).toISOString();
    const isos: Array<string | null> = [null, '', 'kaputt', at(-40 * D), at(-10 * D), at(-3 * D), at(-1), at(1), at(2 * D + 5), at(30 * D), '2026-11-20'];
    for (const current of [null, 'trial', 'active', 'suspended'] as const) {
      for (const expiry of isos) st({ op: 'payStatus', current, expiry, now }, () => P.computePayStatusFromExpiry(current, expiry, now));
    }
    for (const expiry of isos) {
      st({ op: 'graceDays', expiry, now }, () => P.graceDaysRemaining(expiry, now));
      st({ op: 'deleteDays', expiry, now }, () => P.deleteDaysRemaining(expiry, now));
      st({ op: 'daysUntil', iso: expiry, now }, () => P.daysUntilIso(expiry, now));
      st({ op: 'extend', current: expiry, now }, () => P.extendPaidUntil(expiry, now));
    }
    for (const s of ['trial', 'active', 'grace', 'suspended', 'deleted_pending', 'other'] as const) {
      st({ op: 'payIs', status: s, what: 'unrestricted' }, () => P.isPayUnrestricted(s as never));
      st({ op: 'payIs', status: s, what: 'grace' }, () => P.isPayInGrace(s as never));
      st({ op: 'payIs', status: s, what: 'restricted' }, () => P.isPayRestricted(s as never));
    }
    st({ op: 'trial', now }, () => P.makeTrialPaidUntil(now));

    // ── The proof state ─────────────────────────────────────────────────────
    const note = (label: string, proven: boolean, cause?: 'touch' | 'other') =>
      st({ op: 'note', label, proven, ...(cause ? { cause } : {}) }, () => (cause ? S.noteAuthProven(proven, cause) : S.noteAuthProven(proven)));
    const request = (label: string) => st({ op: 'request', label }, () => S.requestIdentityReproof());
    const reset = (label: string) => st({ op: 'reset', label }, () => S.resetIdentityProofState());
    const fire = (label: string) => st({ op: 'fire', label }, () => {
      const t = timers.shift();
      if (!t) throw new Error('no timer');
      t.fn();
      return t.ms;
    });
    note('proven: nothing', true);
    note('without a proof: the notice', false);
    note('the same again: no event', false);
    note('another cause', false, 'other');
    note('the same cause: no event', false, 'other');
    note('back to touch', false, 'touch');
    request('a reproof starts');
    request('a second press while running: nothing');
    clock(400);
    note('refused within the minimum: the label stays', false);
    clock(1_100);
    fire('the minimum shown: the run ends as failed');
    request('again');
    clock(80_000);
    fire('75 s without an answer: failed at once');
    request('and again');
    clock(200);
    note('a proof ends the run', true);
    request('a run');
    clock(2_000);
    note('refused after the minimum: ends at once', false, 'other');
    reset('reset: the notice goes');
    reset('reset again: nothing');
    note('missing', false);
    request('running');
    reset('reset while running');
    st({ op: 'retryDue', label: 'not missing' }, () => S.proofRetryDueOnForeground());
    note('missing again', false);
    st({ op: 'retryDue', label: 'missing' }, () => S.proofRetryDueOnForeground());
    request('running');
    st({ op: 'retryDue', label: 'running' }, () => S.proofRetryDueOnForeground());
    reset('end');
    st({ op: 'delays' }, () => [...S.UNPROVEN_RELOGIN_DELAYS_MS]);
    for (const a of [
      { proven: false, sentProof: false, needsTouch: false, attempt: 0 }, { proven: false, sentProof: false, needsTouch: false, attempt: 1 },
      { proven: false, sentProof: false, needsTouch: false, attempt: 3 }, { proven: false, sentProof: false, needsTouch: false, attempt: 9 },
      { proven: false, sentProof: false, needsTouch: false, attempt: -2 }, { proven: false, sentProof: false, needsTouch: false, attempt: 1.5 },
      { proven: true, sentProof: false, needsTouch: false, attempt: 0 }, { proven: false, sentProof: true, needsTouch: false, attempt: 0 },
      { proven: false, sentProof: false, needsTouch: true, attempt: 0 },
    ]) st({ op: 'relogin', ...a }, () => S.unprovenReloginDelay(a));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      out.push({
        ...step, now, error, ret: Number.isNaN(ret) ? 'NaN' : ret, events: events.splice(0),
        timers: timers.map((t) => t.ms),
        state: { missing: S.isIdentityProofMissing(), cause: S.identityProofMissingCause(), running: S.isIdentityReproofRunning(), failed: S.didIdentityReproofFail() },
      });
    }
    return { about: 'the pay state machine and the line\'s identity proof state (card 2, cover 4455 piece d)', steps: out };
  } finally {
    g.setTimeout = realSet;
    g.clearTimeout = realClear;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; events: string[] }>;
  if (!steps.some((s) => s.op === 'payStatus' && s.ret === 'active')) problems.push('account-pay-proof: no status');
  if (!steps.some((s) => s.op === 'fire')) problems.push('account-pay-proof: no timer fired');
  if (!steps.some((s) => s.events.length === 2)) problems.push('account-pay-proof: no double notice');
  return problems;
}
