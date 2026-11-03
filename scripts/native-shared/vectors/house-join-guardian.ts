/**
 * House join gate vectors (N2, 4012c; card 6 part 5, slice c): written by
 * the web app's own functions in `space-join-guardian.ts` — how this account
 * comes into a house (`free` / `guardian` / `blocked`, 1129a/1346/2945ak), the
 * age wall at the house join (2956aq), when the house tile and the search are
 * hidden (1129b), the sentence for a `blocked`, and the child's own requests
 * to its guardians (`aregoland_child_space_join_wish`, 1515/2158t): asked,
 * taken back, withdrawn, removed, their state at the tile, the pruning from 12.
 *
 * `scenarios`, with the harness of `people.ts`: before each scenario the
 * store is empty, the clock moves one minute per step (or stands at `now`),
 * every step records its answer (`ret`, JSON text, or the error's name), the
 * events fired and the stored texts after (`after.store`, `after.shelf`).
 * Arguments are JSON text (absent = `undefined`). A rule that reads other
 * modules gets the step's `facts` (the FSK level, the guardians, whether one
 * is confirmed, a child account, an unverified account) and records which it
 * read, in order (`asked`).
 *
 * Since 4012c these functions are adapters over the core
 * (`core/src/cards/house/join_guardian.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_join_guardian.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, withRig, T0, DAY, MIN } from './people';

const WISH = 'aregoland_child_space_join_wish';
const SPACES = 'aregoland_spaces';
export const KEYS = [WISH, SPACES] as const;

interface Facts { fsk: number; guardians: string[]; confirmed: boolean; child: boolean; unverified: boolean }
const F = (o: Partial<Facts> = {}): Facts => ({ fsk: 6, guardians: ['g1'], confirmed: true, child: true, unverified: false, ...o });
const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const args = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, j(v)]));
const rule = (op: string, facts: Facts, extra: Record<string, unknown> = {}): Step => ({ op, facts: j(facts), ...args(extra) });

// ── the gate and what hangs on it ──────────────────────────────────────────

const FACTS: Facts[] = [
  F(), F({ fsk: 0 }), F({ fsk: 11 }), F({ fsk: 12 }), F({ fsk: 16 }), F({ fsk: 18, child: false }),
  F({ guardians: [] }), F({ confirmed: false }), F({ guardians: [], confirmed: false }), F({ guardians: ['g1', 'g2'], confirmed: false }),
  F({ fsk: 0, unverified: true }), F({ fsk: 0, unverified: true, child: false }), F({ fsk: 0, unverified: true, confirmed: false }),
  F({ fsk: 0, unverified: true, guardians: [] }), F({ fsk: 12, unverified: true }), F({ fsk: 12, unverified: true, guardians: [] }),
];

const GATE: Scenario = {
  name: 'the gate',
  steps: FACTS.flatMap((f) => [
    rule('gate', f), rule('above', f), rule('walled', f), rule('blockedKey', f),
    rule('search', f, { off: false }), rule('search', f, { off: true }),
  ]),
};

const TILE: Scenario = {
  name: 'the tile',
  steps: [
    ...[F(), F({ guardians: [] }), F({ fsk: 12, guardians: [] })].map((f) => rule('tile', f)),
    ...['', 'kaputt', '[]', '[null]', j([{ id: 'h1' }]), '{}', '"x"', 'null', '5'].flatMap((v) => [raw(SPACES, v), rule('tile', F({ guardians: [] })), rule('tile', F())]),
    raw(SPACES, null),
    rule('search', F(), { off: 1 }),
    rule('search', F(), { off: 'x' }),
    rule('search', F({ guardians: [] }), { off: 0 }),
    rule('search', F(), { off: null }),
  ],
};

// ── the child's own requests ───────────────────────────────────────────────

const add = (spaceId: unknown, opts?: unknown): Step => ({ op: 'add', ...args({ spaceId, opts }) });
const restore = (spaceId: unknown, previous?: unknown): Step => ({ op: 'restore', ...args({ spaceId, previous }) });
const one = (op: string, spaceId: unknown): Step => ({ op, ...args({ spaceId }) });
const load: Step = { op: 'load' };
const state = (wishes: unknown, spaceId: unknown, now?: number): Step => ({ op: 'state', ...args({ wishes, spaceId }), ...(now === undefined ? {} : { now }) });

const WISHES: Scenario = {
  name: 'the wishes',
  steps: [
    load,
    add('h1'),
    load,
    add('h2', { aboveLevel: true }),
    add('h3', { aboveLevel: false }),
    add('h4', { aboveLevel: 1 }),
    add(''),
    add(undefined),
    load,
    // Asking again resets the clock and lifts a withdrawal.
    one('withdraw', 'h1'),
    one('withdraw', 'h1'),
    one('withdraw', 'nope'),
    load,
    add('h1'),
    load,
    one('has', 'h1'), one('has', 'nope'), one('has', ''),
    one('hasAbove', 'h2'), one('hasAbove', 'h1'), one('hasAbove', 'h4'),
    one('remove', 'h3'),
    one('remove', 'h3'),
    one('remove', 'nope'),
    load,
    // Taken back after a request that did not get out.
    restore('h1', { spaceId: 'h1', askedAt: T0 - DAY, withdrawn: true }),
    load,
    restore('h2'),
    restore('nope'),
    load,
    restore('h5', { spaceId: 'h5', askedAt: null, extra: 1 }),
    load,
    // The prune from 12: only the above-level ones stay.
    add('h6', { aboveLevel: true }),
    rule('prune', F()),
    load,
    rule('prune', F({ fsk: 12 })),
    load,
    rule('prune', F({ fsk: 12 })),
    one('remove', 'h6'),
    one('remove', 'h2'),
    load,
    // A full device: the shelf holds it, the answer says it is held.
    { op: 'full', on: true },
    add('f1'),
    load,
    one('withdraw', 'f1'),
    load,
    { op: 'full', on: false },
    // What a store can hold: the old bare id, junk, doubles.
    ...['kaputt', '', 'null', '{}', '"h1"', '[]',
      j(['h1', '', 5, null, [], { spaceId: 'h2', askedAt: 5 }, { spaceId: 'h1', askedAt: 9 }, { spaceId: '', askedAt: 1 }, { spaceId: 7 },
        { spaceId: 'h3', askedAt: '5', withdrawn: 'true', aboveLevel: 1 }, { spaceId: 'h4', askedAt: 1e999, withdrawn: true, aboveLevel: true, extra: 2 },
        { askedAt: 3, spaceId: 'h5' }, { spaceId: 'h6', askedAt: -1 }, { spaceId: 'h7', askedAt: null }, { spaceId: '__proto__' }]),
    ].flatMap((v) => [
      raw(WISH, v), load, one('has', 'h1'), one('hasAbove', 'h4'),
      raw(WISH, v), add('h3'),
      raw(WISH, v), one('withdraw', 'h2'),
      raw(WISH, v), one('remove', 'h1'),
      raw(WISH, v), rule('prune', F({ fsk: 12 })),
    ]),
  ],
};

// ── the state at the tile ──────────────────────────────────────────────────

const W = (o: Record<string, unknown>) => ({ spaceId: 'h1', askedAt: T0 - MIN, ...o });

const STATE: Scenario = {
  name: 'the state at the tile',
  steps: [
    state([], 'h1', T0),
    state([W({})], 'h1', T0),
    state([W({})], 'h2', T0),
    state([W({ withdrawn: true })], 'h1', T0),
    state([W({ askedAt: null })], 'h1', T0),
    state([W({ askedAt: T0 + MIN })], 'h1', T0),
    state([W({ askedAt: T0 })], 'h1', T0),
    state([W({ askedAt: T0 - 3 * DAY })], 'h1', T0),
    state([W({ askedAt: T0 - 3 * DAY + 1 })], 'h1', T0),
    state([W({ spaceId: 'h1', askedAt: T0 - 4 * DAY }), W({ askedAt: T0 })], 'h1', T0),
    state([W({ withdrawn: 1 })], 'h1', T0),
    state([W({ askedAt: '5' })], 'h1', T0),
    state([W({ askedAt: undefined })], 'h1', T0),
    state([null], 'h1', T0),
    state('h1', 'h1', T0),
    state(null, 'h1', T0),
    state({}, 'h1', T0),
    state([W({ spaceId: 5 })], 5, T0),
  ],
};

export const SCENARIOS = [GATE, TILE, WISHES, STATE];

/** The JSON text a step hands in as a value, parsed (absent = `undefined`). */
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  const G = await import('../../../src/app/lib/space-join-guardian');
  return async (st: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = st as Record<string, unknown>;
    const asked: string[] = [];
    const facts = () => {
      const f = val(a.facts) as Facts;
      return {
        fsk: () => { asked.push('fsk'); return f.fsk; },
        guardians: () => { asked.push('guardians'); return f.guardians; },
        confirmed: () => { asked.push('confirmed'); return f.confirmed; },
        child: () => { asked.push('child'); return f.child; },
        unverified: () => { asked.push('unverified'); return f.unverified; },
      };
    };
    const ruled = (ret: unknown) => ({ ret: text(ret), extra: { asked } });
    switch (st.op) {
      case 'gate': return ruled(G.spaceJoinGateFrom(facts()));
      case 'above': return ruled(G.spaceJoinGateAboveLevelFrom(facts()));
      case 'walled': return ruled(G.houseJoinWalledFrom(facts()));
      case 'blockedKey': return ruled(G.spaceJoinBlockedKeyFrom(facts()));
      case 'search': return ruled(G.isSpaceSearchHiddenFrom(val(a.off) as boolean, facts()));
      case 'tile': return ruled(G.isSpacesTileHiddenFrom(facts()));
      case 'prune': G.pruneSpaceJoinWishesIfSelfDeterminedFrom(facts()); return { ret: null, extra: { asked } };
      case 'load': return { ret: text(G.loadSpaceJoinWishes()) };
      case 'add': return { ret: text(G.addSpaceJoinWish(val(a.spaceId) as string, val(a.opts) as never)) };
      case 'restore': return { ret: text(G.restoreSpaceJoinWish(val(a.spaceId) as string, val(a.previous) as never)) };
      case 'remove': G.removeSpaceJoinWish(val(a.spaceId) as string); return { ret: null };
      case 'withdraw': return { ret: text(G.withdrawSpaceJoinWish(val(a.spaceId) as string)) };
      case 'has': return { ret: text(G.hasSpaceJoinWish(val(a.spaceId) as string)) };
      case 'hasAbove': return { ret: text(G.hasAboveLevelSpaceJoinWish(val(a.spaceId) as string)) };
      case 'state': return { ret: text(G.spaceJoinWishState(val(a.wishes) as never, val(a.spaceId) as string)) };
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  const scenarios = await withRig('house-join-guardian-4012c', KEYS, async (rig) => {
    const op = await rigOps();
    const common = commonOps(rig, () => ({}));
    return play(rig, SCENARIOS, common, op);
  });
  return {
    note: 'Card 6 house join gate (4012c, card 6 part 5c). scenarios: each starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined), its answer ret (JSON text, or the error it threw), the events and the stored texts after (store = committed, shelf = waiting writes). facts = what a rule reads of other modules; asked = which of them it read, in order.',
    sources: ['src/app/lib/space-join-guardian.ts'],
    scenarios,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc as never, 'house-join-guardian', [
    ['a free gate', (s) => s.op === 'gate' && s.ret === '"free"'],
    ['a guardian gate', (s) => s.op === 'gate' && s.ret === '"guardian"'],
    ['a blocked gate', (s) => s.op === 'gate' && s.ret === '"blocked"'],
    ['a walled house join', (s) => s.op === 'walled' && s.ret === 'true'],
    ['a hidden tile', (s) => s.op === 'tile' && s.ret === 'true'],
    ['a wish waiting', (s) => s.op === 'state' && s.ret === '"waiting"'],
    ['a wish unanswered', (s) => s.op === 'state' && s.ret === '"unanswered"'],
    ['a wish held on a full device', (s) => s.op === 'add' && s.ret === 'true' && Object.keys((s as never as { after: { shelf: object } }).after.shelf).length > 0],
  ]);
}
