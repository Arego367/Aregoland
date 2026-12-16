/**
 * The rules of taking an MLS Welcome (5986e, card 0 §0.134.8): what
 * `mls/welcome.ts` still decided itself —
 *
 *   * how long (10 min) and how many (20) Welcomes are held until their house
 *     is known; a new one replaces the one of the same house and sender, the
 *     oldest go beyond the cap; a held one whose time ran out goes unjudged;
 *   * what the sender's verdict leads to, freshly and when held;
 *   * which Welcome is looked at at all (its form and a sender over a pair
 *     room, the house it was sent for from the house's node);
 *   * the gates before the join: only the identity this device is in that
 *     house, never over a group state already held.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text). Times are offsets from a fixed moment.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const NOW = 1_800_000_000_000;

export async function build() {
  const env = installEnv('mls-welcome-hold-5986e');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/mls/welcome-hold');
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

  add('limits', 'welcomeHoldLimits', {}, () => W.welcomeHoldLimits());

  // ── holding ────────────────────────────────────────────────────────────
  const list = (n: number): Array<[string, string]> => Array.from({ length: n }, (_, i) => [`space-${i}`, `dev-${i % 3}`]);
  for (const [label, held, space, sender] of [
    ['empty', [], 'space-a', 'dev-0'],
    ['a new house', list(3), 'space-a', 'dev-0'],
    ['same house and sender', list(3), 'space-1', 'dev-1'],
    ['same house, other sender', list(3), 'space-1', 'dev-2'],
    ['19 held', list(19), 'space-a', 'dev-0'],
    ['20 held', list(20), 'space-a', 'dev-0'],
    ['20 held, one replaced', list(20), 'space-5', 'dev-2'],
    ['25 held', list(25), 'space-a', 'dev-0'],
    ['twice the same pair', [['space-1', 'dev-1'], ['space-1', 'dev-1']], 'space-1', 'dev-1'],
  ] as Array<[string, Array<[string, string]>, string, string]>) {
    add(`hold: ${label}`, 'welcomeHoldAdd', { held, spaceId: space, sender, now: 0 }, () => {
      const r = W.welcomeHoldAdd(held, space, sender, NOW);
      return { ...r, until: r.until - NOW };
    });
  }
  for (const until of [-1, 0, 1, 600_000]) {
    add(`expired: until ${until}`, 'welcomeHoldExpired', { until, now: 0 }, () => W.welcomeHoldExpired(NOW + until, NOW));
  }

  // ── the verdict ────────────────────────────────────────────────────────
  for (const verdict of ['founder', 'not-founder', 'unknown-space', 'other', '']) {
    for (const held of [false, true]) {
      add(`verdict: ${verdict || '(empty)'}${held ? ' held' : ''}`, 'welcomeVerdictAct', { verdict, held }, () => W.welcomeVerdictAct(verdict, held));
    }
  }

  // ── which Welcome is looked at ─────────────────────────────────────────
  for (const [label, a] of [
    ['pair, whole', { shapeOk: true, from: 'pair', senderDeviceId: 'dev-0' }],
    ['pair, no sender', { shapeOk: true, from: 'pair', senderDeviceId: '' }],
    ['pair, sender missing', { shapeOk: true, from: 'pair' }],
    ['pair, bad form', { shapeOk: false, from: 'pair', senderDeviceId: 'dev-0' }],
    ['node, its house', { shapeOk: true, from: 'node', innerSpaceId: 'space-1', spaceId: 'space-1' }],
    ['node, another house', { shapeOk: true, from: 'node', innerSpaceId: 'space-2', spaceId: 'space-1' }],
    ['node, bad form', { shapeOk: false, from: 'node', innerSpaceId: 'space-1', spaceId: 'space-1' }],
    ['node, house as number', { shapeOk: true, from: 'node', innerSpaceId: '1', spaceId: 1 }],
  ] as Array<[string, Parameters<typeof W.welcomeTakeGate>[0]]>) {
    add(`take: ${label}`, 'welcomeTakeGate', a, () => W.welcomeTakeGate(a));
  }

  // ── the join's gates ───────────────────────────────────────────────────
  for (const [label, a] of [
    ['this identity', { at: 'identity', myDeviceId: 'dev-0', houseDeviceId: 'dev-0' }],
    ['another identity', { at: 'identity', myDeviceId: 'dev-0', houseDeviceId: 'dev-9' }],
    ['no identity in the house', { at: 'identity', myDeviceId: 'dev-0', houseDeviceId: null }],
    ['group held', { at: 'group', hasGroup: true }],
    ['no group', { at: 'group', hasGroup: false }],
  ] as Array<[string, Parameters<typeof W.welcomeJoinGate>[0]]>) {
    add(`join: ${label}`, 'welcomeJoinGate', a, () => W.welcomeJoinGate(a));
  }

  return {
    note: 'Welcome hold rules (5986e): every case is one function of mls/welcome-hold.ts with its arguments (args, JSON text) and its answer (ret, JSON text); times as offsets from the call\'s now.',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('limits') !== '{"ms":600000,"max":20}') bad.push('mls-welcome-hold: the hold\'s time or size moved');
  if (ret('join: group held') !== '"held"') bad.push('mls-welcome-hold: a Welcome replaces a group state');
  if (ret('verdict: not-founder') !== '"ignore"') bad.push('mls-welcome-hold: a non-founder\'s Welcome is taken');
  return bad;
}
