/**
 * Small guardian rules left on the web (cover 4456, piece 4456bt; card 2 2.5 —
 * 1628, 2943l, 1979, 4351c), written by the web app's own code before they ran
 * on the core:
 *
 *   * which guardian ids this device witnessed for a child (itself, its own
 *     devices, the family round's and the consented ones under the child and
 *     its proven aliases only);
 *   * the stored houses that have an id;
 *   * the first alias under which a value stands;
 *   * the string a guardian signs for the child's switches and the body of
 *     `POST /child-settings`;
 *   * the claimed guardians worth asking about;
 *   * a cloud notice's id.
 *
 * After every step: the answer or the error. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_guardian_small_rest.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('guardian-small-rest-vectors-4456bt');
  try {
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const W = await import('../../../src/app/lib/guardian-witness');
    const C = await import('../../../src/app/lib/guardian-calendar-scope');
    const A = await import('../../../src/app/lib/child-device-aliases');
    const S = await import('../../../src/app/lib/child-switches-send');
    const D = await import('../../../src/app/lib/guardian-drop-note');
    const L = await import('../../../src/app/lib/child-cloud-log');
    localStorage.clear();
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });

    // ── The witnessed guardians ──
    const k = (id: string, proven: boolean, round: string[], consents: string[]) => ({ id, proven, round, consents });
    const facts: Array<[string, unknown]> = [
      ['no child', { child: '', me: 'ME', own: ['O1'], keys: [k('', true, ['G1'], [])] }],
      ['only me', { child: 'K1', me: 'ME', own: [], keys: [k('K1', true, [], [])] }],
      ['me, my devices, the round', { child: 'K1', me: 'ME', own: ['O1', 'O2', ''], keys: [k('K1', true, ['G1', 'G2'], ['C1'])] }],
      ['a proven alias counts', { child: 'K1', me: null, own: [], keys: [k('K1', true, ['G1'], []), k('K2', true, ['G3'], ['C2'])] }],
      ['an unproven alias does not', { child: 'K1', me: 'ME', own: [], keys: [k('K1', true, [], []), k('K2', false, ['G3'], ['C2'])] }],
      ['the child again as alias', { child: 'K1', me: 'ME', own: [], keys: [k('K1', true, ['G1'], []), k('K1', true, ['G9'], [])] }],
      ['an empty alias', { child: 'K1', me: 'ME', own: [], keys: [k('K1', true, [], []), k('', true, ['G9'], [])] }],
      ['empty ids dropped, doubles once', { child: 'K1', me: 'G1', own: ['G1'], keys: [k('K1', true, ['', 'G1', 'G2'], ['G2', ''])] }],
    ];
    for (const [label, f] of facts) st({ op: 'witnessed', label, f }, () => W.witnessedIdsOf(f as never));

    // ── The houses with an id ──
    for (const [label, raw] of [['none stored', null], ['empty', '[]'], ['mixed', JSON.stringify([{ id: 'H1', name: 'Haus' }, null, { name: 'ohne' }, { id: 5 }, 'x', { id: '', members: [] }, { id: 'H2', members: [{ deviceId: 'G1' }] }])], ['no list', '{"id":"H1"}'], ['broken', '[{']] as const) {
      st({ op: 'spaces', label, raw }, () => C.scopeSpacesOf(raw));
    }

    // ── The first alias with a value ──
    for (const [label, aliases, held] of [['the first', ['A', 'B'], ['B', 'A']], ['the second', ['A', 'B'], ['B']], ['none', ['A'], ['C']], ['no aliases', [], ['A']], ['an empty alias', ['', 'A'], ['', 'A']]] as const) {
      st({ op: 'pick', label, aliases, held }, () => A.firstAliasWithValue(aliases, held));
    }

    // ── The child's switches ──
    const vals: Array<[string, Record<string, unknown>]> = [['both', { nickname_self_edit: true, max_call_participants: 4 }], ['one', { max_call_participants: 2 }], ['none', {}], ['the other order', { max_call_participants: 3, nickname_self_edit: false }]];
    for (const [label, v] of vals) {
      st({ op: 'signed', label, child: 'K1', values: v, ts: '2026-11-17T08:00:00.000Z' }, () => S.childSwitchesSigned('K1', v, '2026-11-17T08:00:00.000Z'));
      st({ op: 'body', label, child: 'K1', parent: 'G1', values: v, valuesText: JSON.stringify(v), sig: 'sig', ts: '2026-11-17T08:00:00.000Z' }, () => S.childSwitchesBody('K1', 'G1', v, 'sig', '2026-11-17T08:00:00.000Z'));
    }

    // ── The claimed guardians ──
    st({ op: 'claims', claimed: ['G1', '', null, 5, 'G2', { id: 'G3' }, 'G1'] }, () => D.claimCandidates(['G1', '', null, 5, 'G2', { id: 'G3' }, 'G1']));
    st({ op: 'claims', claimed: [] }, () => D.claimCandidates([]));

    // ── A cloud notice's id ──
    for (const [label, given, now, rand] of [['drawn', undefined, 1_794_902_400_000, 'abc123'], ['given', 'n1', 5, 'x'], ['given empty', '', 5, 'x'], ['null', null, 36, 'zz'], ['zero', undefined, 0, '']] as const) {
      st({ op: 'cloudId', label, ...(given === undefined ? {} : { given }), now, rand }, () => L.cloudNoticeId(given as never, now, rand));
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: "small guardian rules left on the web (cover 4456, 4456bt)", steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.steps as Array<{ op: string; ret: unknown; error: string | null }>;
  return steps.some((s) => s.error) ? ['guardian-small-rest: a step threw'] : [];
}
