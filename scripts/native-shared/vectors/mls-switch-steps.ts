/**
 * The rules of a switch run (5986b, card 0 §0.134.8): what `mls/auto-switch.ts`
 * still decided itself beside the core —
 *
 *   * the gates before the MLS work: the founder's acting device only, the
 *     switch's own condition for the bootstrap, the reconcile only on an MLS
 *     house and never twice at once on one house;
 *   * whether this device holds the house's group (the bootstrap stops when
 *     it does, the reconcile when it does not), and that no own key package
 *     means no bootstrap;
 *   * the reconcile's work from its plan: nothing to do, else first the
 *     removes, then the adds;
 *   * how a run's outcome is named (`bootstrap_only`, `devices_added`, …);
 *   * the founder's hand-over (5986c): which step follows which, and which
 *     rollback follows a step that did not go out;
 *   * how many key packages the device makes at once.
 *
 * Every case names its function (`fn`), its argument (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('mls-switch-steps-5986b');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/mls/switch-steps');
  const K = await import('../../../src/app/lib/mls/key-package');
  const cases: Array<{ name: string; fn: string; args: string; ret: string | null }> = [];
  const add = (name: string, fn: string, args: unknown, run: () => unknown) => {
    let ret: string | null;
    try {
      ret = J(run());
    } catch (e) {
      ret = `throws ${(e as Error).name}`;
    }
    cases.push({ name, fn, args: JSON.stringify(args), ret });
  };

  // ── the gates ──────────────────────────────────────────────────────────
  for (const acting of [true, false]) {
    for (const eligible of [true, false, undefined]) {
      const a = { run: 'bootstrap' as const, acting, eligible };
      add(`bootstrap gate: acting ${acting}, eligible ${eligible}`, 'mlsSwitchGate', a, () => W.mlsSwitchGate(a));
    }
  }
  for (const acting of [true, false]) {
    for (const encryptionProtocol of ['mls', 'sender-keys', undefined, '', 'MLS', 1]) {
      for (const inFlight of [false, true]) {
        const a = { run: 'reconcile' as const, acting, encryptionProtocol, inFlight };
        add(`reconcile gate: acting ${acting}, protocol ${JSON.stringify(encryptionProtocol)}, in flight ${inFlight}`, 'mlsSwitchGate', a, () => W.mlsSwitchGate(a));
      }
    }
  }
  {
    const a = { run: 'reconcile' as const, acting: true, encryptionProtocol: 'mls', eligible: false };
    add('reconcile gate: the switch condition is not asked', 'mlsSwitchGate', a, () => W.mlsSwitchGate(a));
  }

  // ── the group, the own key package ──────────────────────────────────────
  for (const run of ['bootstrap', 'reconcile'] as const) {
    for (const hasGroup of [true, false]) {
      add(`group: ${run}, held ${hasGroup}`, 'mlsSwitchGroup', { run, hasGroup }, () => W.mlsSwitchGroup(run, hasGroup));
    }
  }
  for (const own of ['AAED', '', 'x']) {
    add(`own key package: ${JSON.stringify(own)}`, 'mlsBootstrapOwnKey', { ownPublic: own }, () => W.mlsBootstrapOwnKey(own));
  }

  // ── the bootstrap's answer ─────────────────────────────────────────────
  for (const [label, a] of [
    ['nobody to add', { adds: 0, pending: 0 }],
    ['nobody to add, two pending', { adds: 0, pending: 2 }],
    ['three added', { adds: 3, newEpoch: 1, pending: 0 }],
    ['one added, one pending', { adds: 1, newEpoch: 7, pending: 1 }],
  ] as Array<[string, { adds: number; newEpoch?: number; pending: number }]>) {
    add(`bootstrap done: ${label}`, 'mlsBootstrapDone', a, () => W.mlsBootstrapDone(a));
  }

  // ── the reconcile's work ───────────────────────────────────────────────
  for (const [label, a] of [
    ['nothing', { missing: [], stale: [], pending: 0 }],
    ['nothing, one pending', { missing: [], stale: [], pending: 1 }],
    ['only missing', { missing: ['a2a2', 'a3a3'], stale: [], pending: 0 }],
    ['only stale', { missing: [], stale: ['b9b9'], pending: 0 }],
    ['both', { missing: ['a2a2'], stale: ['b9b9', 'node-K-1'], pending: 2 }],
  ] as Array<[string, { missing: string[]; stale: string[]; pending: number }]>) {
    add(`reconcile work: ${label}`, 'mlsReconcileWork', a, () => W.mlsReconcileWork(a));
  }

  // ── the reconcile's answer ─────────────────────────────────────────────
  for (const [label, a] of [
    ['no key packages', { added: 0, removed: 0, pending: 0 }],
    ['no key packages, one pending', { added: 0, removed: 0, pending: 1 }],
    ['added', { added: 2, removed: 0, newEpoch: 4, pending: 0 }],
    ['removed', { added: 0, removed: 1, newEpoch: 5, pending: 0 }],
    ['both', { added: 1, removed: 2, newEpoch: 9, pending: 3 }],
  ] as Array<[string, { added: number; removed: number; newEpoch?: number; pending: number }]>) {
    add(`reconcile done: ${label}`, 'mlsReconcileDone', a, () => W.mlsReconcileDone(a));
  }

  // ── the founder's hand-over (5986c) ─────────────────────────────────────
  const steps = ['lock', 'load', 'key', 'commit', 'publish', 'join', 'removeSuccessor', 'removeOld', 'dropOld', 'restoreBefore', 'restorePublished'] as const;
  for (const way of ['add', 'remove'] as const) {
    for (const at of steps) {
      for (const outcome of [true, false, 'none'] as const) {
        const a = { way, at, outcome };
        add(`hand-over ${way}: after ${at} ${String(outcome)}`, 'mlsHandoverNext', a, () => W.mlsHandoverNext(a));
      }
    }
  }

  return {
    note: 'Switch run rules (5986b, 5986c): every case is one function of mls/switch-steps.ts with its argument (args, JSON text) and its answer (ret, JSON text; null = go on).',
    keyPackageBatch: K.keyPackageBatchSize(),
    cases,
  };
}

type Doc = { keyPackageBatch: number; cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (doc.keyPackageBatch !== 20) bad.push('mls-switch-steps: the key package batch moved');
  if (!ret('reconcile work: both')?.startsWith('{"stop":null,"work":[{"do":"remove"')) bad.push('mls-switch-steps: the reconcile adds before it removes');
  if (ret('hand-over add: after join false') !== '{"then":"removeSuccessor","answer":false}') bad.push('mls-switch-steps: a successor that could not join keeps its leaf');
  if (ret('reconcile gate: acting true, protocol "mls", in flight true') !== '{"triggered":false,"reason":"in_flight"}') bad.push('mls-switch-steps: a second reconcile on one house runs');
  return bad;
}
