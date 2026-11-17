/**
 * The self-determination level, the last rule the web compared itself (cover
 * 4456, piece 4456bw; card 2 2.5 — 987, Aras' principle from 921): the level
 * from which an account decides itself, and whether one level does. Written
 * by the web app's own code before it asked the core.
 *
 * After every step: the answer or the error. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_guardian_self_level.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('guardian-self-level-vectors-4456bw');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const L = await import('../../../src/app/lib/child-lock');
    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    st({ op: 'level' }, () => L.selfDeterminationLevel());
    for (const level of [-1, 0, 6, 11, 11.99, 12, 12.5, 16, 18, 100]) st({ op: 'decides', level }, () => L.isSelfDeterminedLevel(level));
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret });
    }
    return { about: "the self-determination level the web compared itself (cover 4456, 4456bw)", steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const r = (doc.steps as Array<{ op: string; ret: unknown }>).filter((s) => s.op === 'decides').map((s) => s.ret);
  return r.includes(true) && r.includes(false) ? [] : ['guardian-self-level: never both ways'];
}
