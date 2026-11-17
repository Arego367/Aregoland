/**
 * The child lock, the rules left on the web (cover 4456, piece 4456au; card 2
 * 2.5 — 2942, 987, 552k, 4.81), written by the web app's own code before they
 * ran on the core:
 *
 *   * a child account: fail closed while the child status is unsaved, the own
 *     flag, or the server's last word (only an explicit yes);
 *   * the limits at a level: hard-locked at 0 and 6 (a child only), contacts
 *     only in person below 16, strangers screened below 12 (a child only),
 *     reachability unlocked only from 16 with a confirmed age (test phase);
 *   * what a locked child sees: houses, and the contacts its guardian approved.
 *
 * After every step: the answer or the error. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_child_lock_rules.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('child-lock-rules-vectors-4456au');
  try {
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    if (typeof (globalThis as unknown as { Event?: unknown }).Event !== 'function') (globalThis as unknown as { Event: unknown }).Event = class { type: string; constructor(t: string) { this.type = t; } };
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const L = await import('../../../src/app/lib/child-lock');
    localStorage.clear();
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });

    // ── A child account ──
    for (const unsaved of [false, true]) {
      for (const local of [false, true]) {
        for (const server of [undefined, null, false, true]) {
          const f = { unsaved, local, ...(server === undefined ? {} : { server }) };
          st({ op: 'child', label: JSON.stringify(f), f }, () => L.childAccountRule(f));
        }
      }
    }

    // ── The limits ──
    for (const what of ['locked', 'inPersonOnly', 'screened', 'selfUnlock'] as const) {
      for (const level of [0, 6, 11, 12, 15, 16, 18, 7, -1]) {
        for (const child of [false, true]) {
          for (const eudi of [false, true]) {
            const f = { child, level, eudi };
            st({ op: 'limit', label: `${what} ${JSON.stringify(f)}`, what, f }, () => L.childLimit(what, f));
          }
        }
      }
    }

    // ── What a locked child sees ──
    const entries = [{ id: 'C1', kind: 'contact' }, { id: 'R1', kind: 'room' }, { id: 'C2', kind: 'contact' }, { id: 'C3', kind: 'group' }, { id: 'C1', kind: 'room' }];
    for (const locked of [false, true]) st({ op: 'keep', label: `none approved, locked ${locked}`, locked, entries }, () => L.childLockKeep(locked, entries));
    st({ op: 'approve', id: 'C1' }, () => L.markVerwalterApproved('C1'));
    st({ op: 'approve', id: 'C3' }, () => L.markVerwalterApproved('C3'));
    for (const locked of [false, true]) st({ op: 'keep', label: `C1, C3 approved, locked ${locked}`, locked, entries }, () => L.childLockKeep(locked, entries));
    st({ op: 'keep', label: 'nothing', locked: true, entries: [] }, () => L.childLockKeep(true, []));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: "the child lock rules left on the web (cover 4456, 4456au)", steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; error: string | null }>;
  for (const op of ['child', 'limit']) {
    const r = steps.filter((s) => s.op === op).map((s) => s.ret);
    if (!r.includes(true) || !r.includes(false)) problems.push(`child-lock-rules: ${op} never went both ways`);
  }
  if (steps.some((s) => s.error)) problems.push('child-lock-rules: a step threw');
  return problems;
}
