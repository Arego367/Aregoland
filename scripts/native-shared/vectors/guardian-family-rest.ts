/**
 * The last guardian and family rules left on the web (cover 4456, piece
 * 4456bv; cards 2 and 11 — 1375h/r/aj, 1039b, family rewards), written by the
 * web app's own code before they ran on the core:
 *
 *   * family rewards: whether a reward is mine to mint, a local day as text,
 *     whom a reward goes to;
 *   * the family groups' move: the legacy keys it drops, the open shares of
 *     the old kind, the chat a moved group gets;
 *   * guardian history notes: the guard before a note, which held packages a
 *     farewell without a signature drops, what one rebind step comes to.
 *
 * After every step: the answer or the error. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_guardian_family_rest.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('guardian-family-rest-vectors-4456bv');
  try {
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const R = await import('../../../src/app/lib/family-rewards');
    const M = await import('../../../src/app/lib/family-group-migrate');
    const N = await import('../../../src/app/lib/guardian-audit-notify');
    localStorage.clear();
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });

    // ── Family rewards ──
    for (const [me, child, myChild] of [['G', 'K', true], ['', 'K', true], ['G', '', true], ['G', 'K', false]] as const) st({ op: 'mine', me, child, myChild }, () => R.rewardMine(me, child, myChild));
    for (const [y, m, d] of [[2026, 11, 17], [2026, 1, 5], [999, 12, 31], [12026, 10, 1]]) st({ op: 'day', y, m, d }, () => R.localDayText(y, m, d));
    for (const [label, round, isChild, guardians] of [
      ['a round', ['G1', 'G2'], false, ['X']], ['an empty round', [], true, ['X']], ['no round, a child', null, true, ['G3']], ['no round, no child', null, false, ['G3']],
    ] as const) st({ op: 'targets', label, child: 'K', round, isChild, guardians }, () => R.rewardTargetList('K', round as never, isChild, guardians as never));

    // ── The family groups' move ──
    for (const [label, keys] of [['none', []], ['mixed', ['aregoland_family_group_pending_a', 'aregoland_x', 'aregoland_family_group_pending_', 'Xaregoland_family_group_pending_b', 'aregoland_family_groups']]] as const) {
      st({ op: 'drops', label, keys }, () => M.legacyDrops(keys as never));
    }
    const shares = [{ id: 's1', kind: 'family_group' }, { id: 's2', kind: 'contact' }, { id: 's3', kind: 'family_group' }, { id: 's4' }];
    st({ op: 'shares', shares }, () => M.familyShareIds(shares as never));
    st({ op: 'chat', id: 'g1', name: 'Familie Müller', now: 1_794_902_400_000 }, () => M.movedGroupChat('g1', 'Familie Müller', 1_794_902_400_000));

    // ── Guardian history notes ──
    for (const [has, child, k, a] of [[true, 'K', 'fsk', 'update'], [false, 'K', 'fsk', 'update'], [true, '', 'fsk', 'update'], [true, 'K', '', 'update'], [true, 'K', 'fsk', '']] as const) {
      st({ op: 'note', has, child, k, a }, () => N.noteAdmits(has, child, k, a));
    }
    const items = [{ childId: 'K', key: 'a', type: 'guardian_audit_note' }, { childId: 'K', key: 'b', type: 'guardian_setting' }, { childId: 'X', key: 'c', type: 'guardian_setting' }, { childId: 'K', key: 'd' }];
    st({ op: 'farewell', child: 'K', items }, () => N.farewellDrops('K', items));
    for (const [label, next] of [['unknown, open', { entries: null, anyOpen: true }], ['unknown, none open', { entries: null, anyOpen: false }], ['unknown, no word', { entries: null }], ['nothing to serve', { entries: '[]' }], ['to sign', { entries: '[1]', data: 'x' }], ['empty data', { entries: '[1]', data: '' }]] as const) {
      st({ op: 'rebind', label, next }, () => N.rebindStep(next as never));
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: "the last guardian and family rules left on the web (cover 4456, 4456bv)", steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.steps as Array<{ op: string; ret: unknown; error: string | null }>;
  return steps.some((s) => s.error) ? ['guardian-family-rest: a step threw'] : [];
}
