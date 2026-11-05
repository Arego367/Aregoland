/**
 * House room-task reward vectors (N2, 4013c; card 6 part 6, slice c): written
 * by the web app's own functions in the reward part of `room-tasks.ts` — the
 * star conversion, whether rewards are on in a house ON THIS DEVICE, a
 * member's balance derived from its ledger (`rewardAwards` on the member
 * entry in `aregoland_spaces`, plus a legacy balance not yet lifted), a
 * child's balance over several houses, and booking an occurrence's points
 * (only for whom this device knows as a child, once per occurrence, the
 * legacy balance lifted into the ledger, the house version raised).
 *
 * `scenarios`, with the harness of `people.ts`: before each scenario the
 * store is empty, the clock moves one minute per step (or stands at `now`),
 * every step records its answer (`ret`, JSON text, or the error's name), the
 * events fired and the stored texts after. Arguments are JSON text (absent =
 * `undefined`). `in` is what the adapter hands the core from the web: this
 * device's id in the house (`me`), whether it is a child account (`child`)
 * and today's local date (`today`); `asked` are the web's answers the rules
 * need — whether an id is my child (`isMyChild`) and a day's local midnight
 * (`dayMs`, `new Date(day + 'T00:00:00')`). Days are local: the file is
 * written in Europe/Berlin (a streak across the change from summer time).
 *
 * Since 4013c these functions are adapters over the core
 * (`core/src/cards/house/room_rewards.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_house_room_rewards.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, withRig } from './people';

const S = 'space-family';
const S2 = 'space-club';
const S3 = 'space-work';
const F = 'f1f1f1f1f1f1f1f1f1f1f1f1';
const K = 'e5e5e5e5e5e5e5e5e5e5e5e5';
const K2 = 'e6e6e6e6e6e6e6e6e6e6e6e6';
const B = 'b7b7b7b7b7b7b7b7b7b7b7b7';
const G = 'd4d4d4d4d4d4d4d4d4d4d4d4';
const X = '9a9a9a9a9a9a9a9a9a9a9a9a';

const SPACES = 'aregoland_spaces';
const VERSIONS = 'aregoland_space_versions';
const IDENTITY = 'aregoland_identity';
const LINKED = 'aregoland_linked_children';
export const KEYS = [SPACES, VERSIONS] as const;

const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const args = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, j(v)]));
const st = (op: string, o: Record<string, unknown> = {}): Step => ({ op, ...args(o) });

/** This device: a guardian of K (and B), the child K itself, or a stranger. */
const asGuardian: Step[] = [raw(IDENTITY, { deviceId: F }), raw(LINKED, [{ childId: K, displayName: 'Kim' }, { childId: B, displayName: 'Ben' }])];
const asChild: Step[] = [raw(IDENTITY, { deviceId: K, is_child: true }), raw(LINKED, null)];
const asStranger: Step[] = [raw(IDENTITY, { deviceId: X }), raw(LINKED, null)];

const member = (o: Record<string, unknown>) => ({ role: 'guest', ...o });
const HOUSES = (kid: Record<string, unknown> = {}) => [
  { id: S, template: 'family', founderId: F, members: [member({ deviceId: F, role: 'founder' }), member({ deviceId: K, memberDevices: { devices: [{ deviceId: K2 }] }, ...kid }), member({ deviceId: B }), member({ deviceId: G })] },
  { id: S2, template: 'club', founderId: G, members: [member({ deviceId: G, role: 'founder' }), member({ deviceId: K, ...kid })] },
  { id: S3, template: 'work', founderId: G, members: [member({ deviceId: G, role: 'founder' }), member({ deviceId: X })] },
];
const houses = (h: unknown = HOUSES()): Step => raw(SPACES, h);
const award = (spaceId: string, assigneeIds: unknown, rewardPoints: unknown, occurrenceId: unknown) => st('award', { spaceId, assigneeIds, rewardPoints, occurrenceId });
const bal = (spaceId: string, memberId: unknown) => st('balance', { spaceId, memberId });
const agg = (childId: unknown, spaceIds: unknown) => st('aggregate', { childId, spaceIds });
const balances = (): Step[] => [bal(S, K), bal(S, K2), bal(S2, K), bal(S, B), bal(S, G), agg(K, [S, S2, S3, 'none'])];

// ── stars ───────────────────────────────────────────────────────────────────
const STARS: Scenario = {
  name: 'points to stars',
  steps: [0, -5, 9, 10, 25, 99.9, 1e21, null, '25', 'x', true, [30], undefined].map((p) => st('stars', { points: p })),
};

// ── whether rewards are on, on this device ──────────────────────────────────
const ACTIVE: Scenario = {
  name: 'whether rewards are on here',
  steps: [
    st('active', { spaceId: S }),
    houses(),
    ...[asGuardian, asChild, asStranger].flatMap((who) => [...who, ...[S, S2, S3, 'none'].map((s) => st('active', { spaceId: s }))]),
    houses([{ id: S2, members: [null, { deviceId: 5 }, { deviceId: K }] }]),
    ...asGuardian, st('active', { spaceId: S2 }),
    houses([{ id: S2, members: { a: 1 } }]), st('active', { spaceId: S2 }),
    houses([{ id: S2, members: 'kk' }]), st('active', { spaceId: S2 }),
    houses('kaputt'), st('active', { spaceId: S }),
  ],
};

// ── booking an occurrence ───────────────────────────────────────────────────
const AWARD: Scenario = {
  name: 'booking an occurrence',
  steps: [
    ...asGuardian,
    award(S, [K], 5, 'o-1'),
    houses(),
    award(S, [K], 5, 'o-1'), ...balances(),
    // The same occurrence again, through a sibling device: booked once.
    award(S, [K2], 5, 'o-1'), award(S, [K], 5, 'o-1'),
    award(S, [K, B, G, X], 3, 'o-2'), ...balances(),
    award(S, [K], 2.7, 'o-3'), award(S, [K], 0, 'o-4'), award(S, [K], -1, 'o-5'), award(S, [K], '5', 'o-6'), award(S, [K], null, 'o-7'),
    award(S, [], 5, 'o-8'), award(S, [K], 5, ''), award(S, [K], 5, null), award(S, 'e5', 5, 'o-9'),
    award(S3, [X], 5, 'o-10'), award('none', [K], 5, 'o-11'),
    award(S2, [K], 4, 'o-12'), ...balances(),
    // The child's own device books for itself, not for another member.
    ...asChild,
    award(S2, [K, G], 6, 'o-13'), award(S3, [X], 6, 'o-14'), ...balances(),
    ...asStranger,
    award(S, [K], 6, 'o-15'),
    // A full device: the booking did not happen.
    ...asGuardian,
    { op: 'full', on: true }, award(S, [K], 9, 'o-16'), { op: 'full', on: false }, ...balances(),
    // Throws as the web threw.
    award(S, null, 5, 'o-17'), award(S, [K], 5, 'o-18'),
  ],
};

// ── a legacy balance lifted into the ledger ─────────────────────────────────
const LEGACY: Scenario = {
  name: 'a legacy balance',
  steps: [
    ...asGuardian,
    houses(HOUSES({ points: 12, streak: 4, lastTaskDoneDay: '2026-10-19' })), ...balances(),
    award(S, [K], 3, 'o-1'), ...balances(),
    houses(HOUSES({ points: 12, lastTaskDoneDay: 5, rewardAwards: [{ id: `legacy:${F}`, points: 12, day: '2026-10-01' }] })),
    award(S, [K], 3, 'o-2'), ...balances(),
    houses(HOUSES({ points: -3, streak: 9 })), award(S, [K], 3, 'o-3'), ...balances(),
    houses(HOUSES({ points: '7' })), award(S, [K], 3, 'o-4'), ...balances(),
    houses(HOUSES({ points: 8 })), award(S, [K], 3, 'o-5'), ...balances(),
  ],
};

// ── a balance derived from what the ledger holds ────────────────────────────
const ledger = (awards: unknown, extra: Record<string, unknown> = {}) => houses(HOUSES({ rewardAwards: awards, ...extra }));
const day = (d: string, points: unknown = 2, id = d) => ({ id, points, day: d });
const LEDGER: Scenario = {
  name: 'a balance from the ledger',
  steps: [
    ...asGuardian,
    ...balances(),
    houses(),
    ...balances(),
    // A chain up to today, up to yesterday, broken by a gap; a day in the future.
    ledger([day('2026-10-19'), day('2026-10-20'), day('2026-10-21')]), ...balances(),
    ledger([day('2026-10-18'), day('2026-10-19'), day('2026-10-20')]), ...balances(),
    ledger([day('2026-10-17'), day('2026-10-19')]), ...balances(),
    ledger([day('2026-10-20'), day('2026-10-21'), day('2026-10-25'), day('2026-10-24', 3, 'x')]), ...balances(),
    ledger([day('2026-10-21'), day('2026-10-21', 4, 'b'), day('2026-10-20', 1, 'c')]), ...balances(),
    // Entries the ledger cannot count.
    ledger([null, 5, 'x', { points: -2, day: '2026-10-21' }, { points: 'x', day: '2026-10-21' }, { points: 3 }, { points: 4, day: 7 }, { id: 'z', points: 1e308, day: '2026-10-20' }, { points: 2, day: '2026-10-21' }]), ...balances(),
    ledger('nope'), ...balances(),
    ledger([day('kaputt'), day('2026-13-01'), day('2026-02-30'), day('2026-10-21T08'), day(''), day('20261021'), day('2026-10-21 ')]), ...balances(),
    ledger([day('2026-10-20')], { lastTaskDoneDay: '2026-10-21', points: 5 }), ...balances(),
    ledger([], { lastTaskDoneDay: 7 }), ...balances(),
    // Across the change from summer time (25.10.2026), today the 27th.
    ledger(['2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27'].map((d) => day(d))),
    { ...bal(S, K), now: Date.UTC(2026, 9, 27, 12) }, { ...agg(K, [S, S2]), now: Date.UTC(2026, 9, 27, 12) },
    // Half past midnight in Berlin is still yesterday in UTC: today is local.
    ledger([day('2026-10-21'), day('2026-10-22')]),
    { ...bal(S, K), now: Date.UTC(2026, 9, 21, 22, 30) }, { ...award(S, [K], 4, 'late'), now: Date.UTC(2026, 9, 21, 22, 30) }, { ...bal(S, K), now: Date.UTC(2026, 9, 21, 22, 31) },
    // Who the balance is asked of.
    ledger([day('2026-10-21')]),
    bal(S, ''), bal(S, X), bal('none', K), agg(K, []), agg(K, 'xy'), agg('', [S]),
    houses([{ id: S, members: [null, { deviceId: K }] }]), bal(S, K),
    houses([{ id: S, members: [{ deviceId: K, memberDevices: { devices: 'x' } }] }]), bal(S, K2),
  ],
};

export const SCENARIOS = [STARS, ACTIVE, AWARD, LEGACY, LEDGER];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

/** `todayDayString()`: the local date. */
function localDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function rigOps() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards?.();
  const T = await import('../../../src/app/lib/room-tasks');
  const { isChildAccount } = await import('../../../src/app/lib/child-lock');
  const { isMyChild } = await import('../../../src/app/lib/space-child-guardians');
  // What the core will ask the web, answered by the web's own functions.
  const asked = (a: Record<string, unknown>) => {
    const out: Array<{ fn: string; args: Array<string | null>; answer: unknown }> = [];
    const put = (fn: string, x: unknown, answer: unknown) => {
      const arg = [x === undefined ? null : JSON.stringify(x)];
      if (!out.some((o) => o.fn === fn && o.args[0] === arg[0])) out.push({ fn, args: arg, answer: answer === undefined ? null : answer });
    };
    const ids = new Set<unknown>();
    const days = new Set<string>([localDay()]);
    let spaces: unknown = [];
    try { spaces = JSON.parse(localStorage.getItem(SPACES) ?? '[]'); } catch { /* none */ }
    for (const s of Array.isArray(spaces) ? spaces : []) {
      const ms = s && typeof s === 'object' ? (s as { members?: unknown }).members : undefined;
      for (const m of Array.isArray(ms) ? ms : []) {
        if (!m || typeof m !== 'object') continue;
        const mm = m as Record<string, unknown>;
        ids.add(mm.deviceId);
        if (typeof mm.lastTaskDoneDay === 'string') days.add(mm.lastTaskDoneDay);
        for (const aw of Array.isArray(mm.rewardAwards) ? mm.rewardAwards : []) {
          const d = aw && typeof aw === 'object' ? (aw as { day?: unknown }).day : undefined;
          if (typeof d === 'string') days.add(d);
        }
      }
    }
    const listed = val(a.assigneeIds);
    for (const x of Array.isArray(listed) ? listed : typeof listed === 'string' ? [...listed] : []) ids.add(x);
    for (const x of [val(a.memberId), val(a.childId)]) ids.add(x);
    for (const id of ids) if (typeof id === 'string') put('isMyChild', id, isMyChild(id));
    for (const d of days) { const ms = new Date(`${d}T00:00:00`).getTime(); put('dayMs', d, Number.isNaN(ms) ? null : ms); }
    return out;
  };
  return async (s: Step): Promise<{ ret: unknown; in?: unknown; extra?: Record<string, unknown> }> => {
    const a = s as Record<string, unknown>;
    const v = (k: string) => val(a[k]) as never;
    const given = { me: T.loadMyDeviceId(), child: isChildAccount(), today: localDay() };
    const ask = asked(a);
    let ret: unknown;
    try {
      switch (s.op) {
        case 'stars': ret = text(T.pointsToStars(v('points'))); break;
        case 'active': ret = text(T.isRewardActiveForSpace(v('spaceId'))); break;
        case 'balance': ret = text(T.getRewardBalance(v('spaceId'), v('memberId'))); break;
        case 'aggregate': ret = text(T.aggregateRewardBalanceForChild(v('childId'), v('spaceIds'))); break;
        case 'award': ret = text(T.awardRoomTaskCompletion(v('spaceId'), v('assigneeIds'), v('rewardPoints'), v('occurrenceId'))); break;
        default: throw new Error(`room rewards vectors: no op ${s.op}`);
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('room rewards vectors:')) throw e;
      ret = { throws: (e as Error).name };
    }
    return { ret, in: given, extra: { asked: ask } };
  };
}

export async function build() {
  // Days are local: one zone for every writer and every reader of this file.
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  try {
    const scenarios = await withRig('house-room-rewards-4013c', KEYS, async (rig) => {
      const op = await rigOps();
      const common = commonOps(rig, () => ({}));
      return play(rig, SCENARIOS, common, op);
    });
    return {
      note: 'Card 6 room-task rewards (4013c, card 6 part 6c). scenarios: each starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined), its answer ret (JSON text, or the error it threw), what the adapter hands in (in: me, child, today), the web\'s answers it needed (asked: isMyChild, dayMs), the events and the stored texts after (store = committed, shelf = waiting writes). Written in Europe/Berlin.',
      sources: ['src/app/lib/room-tasks.ts'],
      scenarios,
    };
  } finally {
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const problems = problemsOf(doc as never, 'house-room-rewards', [
    ['a booking', (s) => s.op === 'award' && typeof s.ret === 'string' && s.ret.includes(K)],
    ['a booking refused', (s) => s.op === 'award' && s.ret === '[]'],
    ['rewards on', (s) => s.op === 'active' && s.ret === 'true'],
    ['rewards off', (s) => s.op === 'active' && s.ret === 'false'],
    ['a throw', (s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in (s.ret as object)],
  ]);
  if (!steps.some((s) => s.op === 'balance' && typeof s.ret === 'string' && /"streak":[3-9]/.test(s.ret))) problems.push('house-room-rewards: no streak of three or more');
  if (!steps.some((s) => s.op === 'award' && Array.isArray(s.events) && (s.events as string[]).length > 0)) problems.push('house-room-rewards: no spaces event');
  return problems;
}
