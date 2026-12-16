/**
 * The catch-up rules (5987d, card 0 §0.134.8, card 11 11.69): which items a
 * member owes a newcomer who asks for what the group already holds
 * (`group-catch-up.ts`, 5192). `pickCatchUp` — the items as they stand (an
 * author that is no text or empty, an audience that is a list, empty or
 * none, a deleted mark that is `true` or merely truthy) and the authors of
 * this member's account; `catchUpReach` — my moments, appointments and lists
 * of a group: the asker among the members (by its device or its account),
 * whom else an item must reach (recipients, invitees, viewers, list
 * members — of the same account) to count as the whole group's, the deleted
 * marks (a removed moment; a shielded, past or series appointment; a
 * withdrawn list or one only seen), no asker, and how the newcomer joins.
 *
 * Every case names its function (`fn`), its arguments (`args`, JSON text)
 * and its answer (`ret`, JSON text).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('group-catch-up-rules-5987d');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const W = await import('../../../src/app/lib/group-catch-up-rules');
  const cases: Array<{ name: string; fn: string; args: string; ret: string | null }> = [];
  const add = (name: string, fn: string, args: unknown, run: () => unknown) => {
    let ret: string | null;
    try {
      ret = J(run());
    } catch (e) {
      ret = `throws ${(e as Error).name}`;
    }
    cases.push({ name, fn, args: JSON.stringify(args) ?? 'undefined', ret });
  };

  // ── pickCatchUp ──
  const ME = 'AC-DEV-A';
  const SIS = 'AC-DEV-A2';
  const mineOf = (id: string) => id === ME || id === SIS;
  type It = { id: string; author?: unknown; audience?: unknown; deleted?: unknown };
  const items: It[] = [
    { id: 'whole', author: ME },
    { id: 'sister', author: SIS },
    { id: 'other', author: 'AC-DEV-B' },
    { id: 'empty audience', author: ME, audience: [] },
    { id: 'audience', author: ME, audience: ['AC-DEV-B'] },
    { id: 'audience null', author: ME, audience: null },
    { id: 'audience text', author: ME, audience: 'AC-DEV-B' },
    { id: 'audience object', author: ME, audience: { length: 2 } },
    { id: 'deleted', author: ME, deleted: true },
    { id: 'deleted false', author: ME, deleted: false },
    { id: 'deleted truthy', author: ME, deleted: 1 },
    { id: 'deleted text', author: ME, deleted: 'yes' },
    { id: 'no author' },
    { id: 'empty author', author: '' },
    { id: 'author number', author: 7 },
    { id: 'author null', author: null },
  ];
  const pick = (name: string, list: It[], mine: (a: string) => boolean = mineOf) =>
    add(`pick: ${name}`, 'pickCatchUp', { items: list }, () => W.pickCatchUp(list as never[], (i: It) => i.author as string | undefined, mine).map((i: It) => i.id));
  pick('all', items);
  for (const it of items) pick(it.id, [it]);
  pick('none', []);
  pick('nobody mine', items, () => false);
  pick('everybody mine', items, () => true);

  // ── catchUpReach ──
  const members = ['AC-DEV-A', 'AC-DEV-A2', 'AC-DEV-B', 'AC-DEV-C', 'AC-DEV-N'];
  const accounts: Record<string, string> = { 'AC-DEV-A': 'a', 'AC-DEV-A2': 'a', 'AC-DEV-B': 'b', 'AC-DEV-B2': 'b', 'AC-DEV-C': 'c', 'AC-DEV-N': 'n', 'AC-DEV-N2': 'n' };
  // proven one way only: the second device proved the first's account.
  const proven = (x: string, y: string) => x !== y && accounts[x] !== undefined && accounts[x] === accounts[y] && x > y;
  const TODAY = '2026-12-16';
  type R = Parameters<typeof W.catchUpReach>[1]['items'][number];
  const base = (o: Partial<R> = {}): R => ({ author: ME, reached: ['AC-DEV-B', 'AC-DEV-C'], viewers: 0, ...o });
  const variants: Array<[string, R]> = [
    ['whole', base()],
    ['whole by sister devices', base({ reached: ['AC-DEV-B2', 'AC-DEV-C'] })],
    ['one missing', base({ reached: ['AC-DEV-B'] })],
    ['none reached', base({ reached: [] })],
    ['reaches newcomer', base({ reached: ['AC-DEV-B', 'AC-DEV-C', 'AC-DEV-N'] })],
    ['reaches newcomer sister', base({ reached: ['AC-DEV-B', 'AC-DEV-C', 'AC-DEV-N2'] })],
    ['with viewers', base({ viewers: 2 })],
    ['sister author', base({ author: SIS })],
    ['other author', base({ author: 'AC-DEV-B' })],
    ['no author', base({ author: undefined })],
    ['empty author', base({ author: '' })],
    ['removed', base({ removed: { by: 'AC-DEV-A' } })],
    ['removed empty', base({ removed: '' })],
    ['shielded', base({ shielded: true })],
    ['past', base({ date: '2026-12-01' })],
    ['past end later', base({ date: '2026-12-01', endDate: '2026-12-20' })],
    ['end today', base({ date: '2026-12-01', endDate: TODAY })],
    ['end null', base({ date: '2026-12-20', endDate: null })],
    ['past series', base({ date: '2026-12-01', rrule: 'FREQ=WEEKLY' })],
    ['no date', base({})],
    ['date number', base({ date: 5 })],
    ['revoked', base({ revoked: true })],
    ['viewer', base({ viewer: true })],
  ];
  for (const kind of ['moment', 'event', 'list'] as const) {
    for (const askerId of ['AC-DEV-N', 'AC-DEV-N2', 'AC-DEV-X']) {
      for (const [vname, it] of variants) {
        const a = { members, askerId, today: TODAY, items: [it], mine: mineOf, proven };
        add(`reach: ${kind} asker ${askerId} ${vname}`, 'catchUpReach', { kind, members, askerId, today: TODAY, items: [it] }, () => W.catchUpReach(kind, a));
      }
      const all = variants.map(([, it]) => it);
      add(`reach: ${kind} asker ${askerId} all`, 'catchUpReach', { kind, members, askerId, today: TODAY, items: all }, () => W.catchUpReach(kind, { members, askerId, today: TODAY, items: all, mine: mineOf, proven }));
    }
    add(`reach: ${kind} only me and asker`, 'catchUpReach', { kind, members: ['AC-DEV-A', 'AC-DEV-N'] }, () => W.catchUpReach(kind, { members: ['AC-DEV-A', 'AC-DEV-N'], askerId: 'AC-DEV-N', today: TODAY, items: [base({ reached: [] })], mine: mineOf, proven }));
    add(`reach: ${kind} asker twice`, 'catchUpReach', { kind, members: ['AC-DEV-A', 'AC-DEV-N', 'AC-DEV-N2', 'AC-DEV-B'] }, () => W.catchUpReach(kind, { members: ['AC-DEV-A', 'AC-DEV-N', 'AC-DEV-N2', 'AC-DEV-B'], askerId: 'AC-DEV-N2', today: TODAY, items: [base({ reached: ['AC-DEV-B'] }), base({ reached: ['AC-DEV-B', 'AC-DEV-N'] })], mine: mineOf, proven }));
    add(`reach: ${kind} no items`, 'catchUpReach', { kind }, () => W.catchUpReach(kind, { members, askerId: 'AC-DEV-N', today: TODAY, items: [], mine: mineOf, proven }));
  }

  return {
    note: 'Group catch-up rules (5987d): every case is one function of group-catch-up-rules.ts with its arguments (args, JSON text; the account facts: AC-DEV-A/A2 mine, a second device proves the first of its account) and its answer (ret, JSON text).',
    cases,
  };
}

type Doc = { cases: Array<{ name: string; ret: string | null }> };

export function check(doc: Doc): string[] {
  const bad: string[] = [];
  const ret = (name: string) => doc.cases.find((c) => c.name === name)?.ret;
  if (ret('pick: audience') !== '[]') bad.push('group-catch-up-rules: an item for chosen members goes to a newcomer');
  if (ret('reach: event asker AC-DEV-N one missing') !== '{"asker":4,"picks":[]}') bad.push('group-catch-up-rules: an appointment for chosen people goes to a newcomer');
  if (ret('reach: list asker AC-DEV-X whole') !== '{"asker":null,"picks":[]}') bad.push('group-catch-up-rules: a list goes to a device that is no member');
  return bad;
}
