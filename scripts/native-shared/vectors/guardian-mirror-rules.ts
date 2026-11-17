/**
 * The guardian mirror and the child's safe defaults, the rules left on the
 * web (cover 4456, piece 4456bp; card 2 2.5 — 1561e, 4351c, 552k), written by
 * the web app's own code before they ran on the core:
 *
 *   * the categories the mirror holds and which name is one;
 *   * the guards before each mirror call (a child id, a mirrored category, a
 *     moment, a list of houses or none, a text payload);
 *   * the ids whose mirrors stay when children were unlinked, and nothing
 *     dropped while the server has children this device does not list yet;
 *   * the pot ids, times and shape checks of `child_guardian_setting` and
 *     `child_visible_spaces`;
 *   * what „safest settings" means for a child and the reset's order per age.
 *
 * After every step: the answer or the error. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_guardian_mirror_rules.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('guardian-mirror-rules-vectors-4456bp');
  try {
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const M = await import('../../../src/app/lib/guardian-mirror');
    const S = await import('../../../src/app/lib/child-safe-defaults');
    localStorage.clear();
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });

    // ── The mirrored categories ──
    st({ op: 'keys' }, () => M.guardianMirrorKeys());
    for (const k of ['language', 'fsk', 'rewards', 'visible_spaces', 'nope', '', '__proto__', 'Language']) st({ op: 'isKey', key: k }, () => M.isGuardianMirrorKey(k));

    // ── The guards ──
    const guards: Array<[string, string, Record<string, unknown>]> = [
      ['a child', 'write', { childId: 'K1' }], ['no child', 'write', { childId: '' }], ['a null child', 'write', { childId: null }],
      ['adopt', 'adopt', { childId: 'K1', key: 'language', at: 'T' }], ['adopt, no moment', 'adopt', { childId: 'K1', key: 'language', at: '' }],
      ['adopt, no mirrored key', 'adopt', { childId: 'K1', key: 'visible_spaces', at: 'T' }], ['adopt, no child', 'adopt', { childId: '', key: 'fsk', at: 'T' }],
      ['spaces, a list', 'writeSpaces', { childId: 'K1', ids: ['H1'] }], ['spaces, none', 'writeSpaces', { childId: 'K1', ids: null }],
      ['spaces, no list', 'writeSpaces', { childId: 'K1', ids: 'H1' }], ['spaces, nothing', 'writeSpaces', { childId: 'K1' }], ['spaces, no child', 'writeSpaces', { childId: '', ids: [] }],
      ['adopt spaces', 'adoptSpaces', { childId: 'K1', ids: [], at: 'T' }], ['adopt spaces, no moment', 'adoptSpaces', { childId: 'K1', ids: null, at: '' }],
      ['adopt spaces, an object', 'adoptSpaces', { childId: 'K1', ids: { a: 1 }, at: 'T' }],
      ['reported text', 'reported', { payload: 'de' }], ['reported empty', 'reported', { payload: '' }], ['reported number', 'reported', { payload: 5 }], ['reported nothing', 'reported', {}],
    ];
    for (const [label, what, a] of guards) st({ op: 'admits', label, what, args: a }, () => M.mirrorAdmits(what as never, a));

    // ── The ids that stay ──
    const keeps: Array<[string, unknown[], number]> = [
      ['no rows, no server children', [], 0], ['no rows, the server has two', [], 2],
      ['two children', [{ groupId: 'G1', aliases: ['K1', 'K2'] }, { groupId: null, aliases: ['K3'] }], 2],
      ['an alias twice, a group that is an alias', [{ groupId: 'K1', aliases: ['K1', 'K2'] }, { groupId: 'G2', aliases: ['K2'] }], 0],
      ['an empty group', [{ groupId: '', aliases: [] }], 1],
    ];
    for (const [label, rows, n] of keeps) st({ op: 'keep', label, rows, serverChildCount: n }, () => M.mirrorKeepIds(rows as never, n));

    // ── The pots ──
    const items: Array<[string, unknown]> = [
      ['a setting', { childId: 'K1', key: 'language', value: 'de', at: 'T1' }], ['a spaces entry', { childId: 'K1', ids: ['H1'], at: 'T2' }],
      ['spaces none', { childId: 'K1', ids: null, at: 'T3' }], ['null', null], ['no child', { key: 'fsk', at: 'T' }], ['no key', { childId: 'K1', ids: 'x' }],
      ['an unknown key', { childId: 'K1', key: 'nope' }], ['a number key', { childId: 'K1', key: 5, at: 7 }], ['an empty object', {}],
      ['no at', { childId: 'K1', key: 'fsk', at: null }],
    ];
    for (const [label, item] of items) {
      for (const pot of ['setting', 'spaces'] as const) {
        st({ op: 'potId', label, pot, item }, () => M.mirrorPotId(pot, item));
        st({ op: 'shapeOk', label, pot, item }, () => M.mirrorShapeOk(pot, item));
      }
      st({ op: 'potAt', label, item }, () => M.mirrorPotAt(item));
    }

    // ── The safe defaults ──
    st({ op: 'safe' }, () => S.safeChildDefaults());
    for (const level of [0, 6, 11, 12, 16, 18]) st({ op: 'order', level }, () => S.safeResetOrder(level));

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: "the guardian mirror and safe defaults rules left on the web (cover 4456, 4456bp)", steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; ret: unknown; error: string | null }>;
  const keeps = steps.filter((s) => s.op === 'keep').map((s) => s.ret);
  if (!keeps.includes(null) || !keeps.some((k) => Array.isArray(k) && k.length > 0)) problems.push('guardian-mirror-rules: the cleanup never both held back and kept ids');
  if (steps.some((s) => s.error)) problems.push('guardian-mirror-rules: a step threw');
  return problems;
}
