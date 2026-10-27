/**
 * Circle family vectors (N2, 3893b; card 11): the family points and the old
 * family group's move, as the web app keeps them, written by the web app's own
 * functions —
 *
 *   * `circle-family-rewards.json` — the family points ledger
 *     `aregoland_family_rewards` (`family-rewards.ts`, 11.24/809h/2943 D10/
 *     D14): the loader over every stored shape, the receive hardening (id bound
 *     to the child, the day's form, a point is always 1, the title cut), the
 *     union insert (first awarder and child win, a newer stamp replaces, a stamp
 *     from the future is clamped), the minting on a confirmed task (only for my
 *     child, once per task, occurrence and child), the balance and the day
 *     streak over a child's aliases;
 *   * `circle-family-move.json` — the old family group's move into a normal
 *     group (`family-group-migrate.ts`, 1039b/1380/2950h): the legacy records
 *     made into groups (owner the creator, names as sent, the level's „not
 *     yet" deferring), the family mark taken off the stored cards, the
 *     once-only marker.
 *
 * Each step records what the adapter hands the core from other cards and the
 * web (`in`): my device id, whether a child is mine, a child's alias list, the
 * names as sent, whether a level lets a group come into being here, the chat
 * rows that stand. Same harness as `people.ts`. Since 3893b these functions are
 * adapters over the core, so writing this file runs the core — the committed
 * file is the web app's behaviour from before the switch.
 */
import {
  C1, C2, C4, ME, T0, DAY, type Scenario, type Step,
  commonOps, give, iso, j, play, problemsOf, text, withRig,
} from './people';

const K1 = 'c8c8c8c8c8c8c8c8c8c8c8c8';
const K2 = 'b9b9b9b9b9b9b9b9b9b9b9b9';
const G1 = 'fg-0a0b0c0d0e0f';
const G2 = 'fg-1a1b1c1d1e1f';
const G3 = 'fg-2a2b2c2d2e2f';

const award = (task: string, child: string, over: Record<string, unknown> = {}) => ({
  id: `${task}:${child}`, childDeviceId: child, points: 1, day: '2026-10-20', awardedBy: ME, taskTitle: 'Zimmer', updatedAt: iso(T0 - DAY), ...over,
});

const REWARD_KEYS = ['aregoland_family_rewards'] as const;
const CHILDREN = j([{ childId: K1, displayName: 'Kind', groupId: K1, alId: 'AL-1' }, { childId: K2, displayName: 'Zwei', groupId: K1, alId: 'AL-1' }]);

const REWARDS: Scenario[] = [
  {
    name: 'stored shapes',
    steps: [
      { op: 'load' },
      ...['kaputt', '', 'null', '{}', '5', '"x"', j([null, 5, 'x', award('t1', K1), award('t2', K1, { points: 7, taskTitle: 'T'.repeat(250) }), award('t3', K1, { id: 't3:other' }), award('t4', K1, { day: '2026-1-2' }), award('t5', K1, { updatedAt: '' }), [1]])]
        .flatMap((value) => [
          { op: 'raw', key: 'aregoland_family_rewards', value },
          { op: 'load' },
          { op: 'upsert', raw: j(award('t9', K1)) },
        ]),
    ],
  },
  {
    name: 'receive hardening and union',
    steps: [
      ...[null, 5, 'x', [], {}, award('a', K1, { points: 0 }), award('a', K1, { points: '1' }), award('a', K1, { points: Number.MAX_VALUE }), award('a', K1, { id: 'a:' + K2 }),
        award('a', K1, { day: '2026-10-20\n' }), award('a', K1, { awardedBy: '' }), award('a', K1, { childDeviceId: 5 }), award('a', K1, { taskTitle: 7 }), award('b', K1, { taskTitle: '😀'.repeat(150) })]
        .map((a) => ({ op: 'upsert', raw: j(a) })),
      { op: 'upsert', raw: j(award('c', K1)) },
      { op: 'upsert', raw: j(award('c', K1)) },
      { op: 'upsert', raw: j(award('c', K1, { updatedAt: iso(T0 - 2 * DAY), taskTitle: 'Alt' })) },
      { op: 'upsert', raw: j(award('c', K1, { updatedAt: iso(T0), taskTitle: 'Neu' })) },
      { op: 'upsert', raw: j(award('c', K1, { updatedAt: iso(T0 + DAY), awardedBy: C1 })) },
      { op: 'upsert', raw: j(award('d', K1, { updatedAt: iso(T0 + DAY) })) },
      { op: 'upsert', raw: j(award('d', K1, { updatedAt: iso(T0 + 2 * DAY) })) },
      { op: 'upsert', raw: j(award('e', K1, { updatedAt: 'kaputt' })) },
      { op: 'upsert', raw: j(award('e', K1, { updatedAt: iso(T0 - 9 * DAY) })) },
      { op: 'upsert', raw: j(award('f', K1, { updatedAt: '2026-10-19' })) },
      { op: 'raw', key: 'aregoland_family_rewards', value: j([award('g', K1, { updatedAt: 'kaputt' }), null]) },
      { op: 'upsert', raw: j(award('g', K1, { updatedAt: iso(T0 - DAY) })) },
      { op: 'upsert', raw: j(award('h', K1)) },
      { op: 'raw', key: 'aregoland_family_rewards', value: j([award('i', K1)]) },
      { op: 'full', on: true },
      { op: 'upsert', raw: j(award('j', K1)) },
      { op: 'load' },
    ],
  },
  {
    name: 'minting',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'mint', child: K1, task: j({ id: 't1', title: 'Zimmer' }), today: '2026-10-21' },
      { op: 'raw', key: 'aregoland_linked_children', value: CHILDREN },
      { op: 'mint', child: K1, task: j({ id: 't1', title: 'Zimmer' }), today: '2026-10-21' },
      { op: 'mint', child: K1, task: j({ id: 't1', title: 'Zimmer' }), today: '2026-10-22' },
      { op: 'mint', child: K2, task: j({ id: 't1', title: '' }), today: '2026-10-21' },
      { op: 'mint', child: K1, task: j({ id: 't2', title: 'Müll' }), today: '2026-10-21', occ: '2026-10-19' },
      { op: 'mint', child: K1, task: j({ id: 't2', title: 'Müll' }), today: '2026-10-21', occ: '2026-10-20' },
      { op: 'mint', child: K1, task: j({ id: 't3', title: 'x'.repeat(300) }), today: '2026-10-21', occ: 'kein-tag' },
      { op: 'mint', child: K1, task: j({ id: '', title: 'x' }), today: '2026-10-21' },
      { op: 'mint', child: '', task: j({ id: 't4' }), today: '2026-10-21' },
      { op: 'mint', child: C4, task: j({ id: 't4' }), today: '2026-10-21' },
      { op: 'identity', deviceId: null },
      { op: 'mint', child: K1, task: j({ id: 't5' }), today: '2026-10-21' },
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_family_rewards', value: j([null]) },
      { op: 'mint', child: K1, task: j({ id: 't6' }), today: '2026-10-21' },
      { op: 'raw', key: 'aregoland_family_rewards', value: j([award('t7', K1, { day: 'x' })]) },
      { op: 'mint', child: K1, task: j({ id: 't7' }), today: '2026-10-21' },
      { op: 'full', on: true },
      { op: 'mint', child: K1, task: j({ id: 't8' }), today: '2026-10-21' },
    ],
  },
  {
    name: 'balance and streak',
    steps: [
      { op: 'raw', key: 'aregoland_linked_children', value: CHILDREN },
      { op: 'raw', key: 'aregoland_family_rewards', value: j([
        award('a', K1, { day: '2026-10-21' }), award('b', K1, { day: '2026-10-20' }), award('c', K2, { day: '2026-10-19' }),
        award('d', K1, { day: '2026-10-17' }), award('e', K1, { day: '2026-10-25' }), award('f', C2, { day: '2026-10-21' }),
        award('g', K1, { day: '2026-10-20' }),
      ]) },
      { op: 'balance', child: K1, today: '2026-10-21' },
      { op: 'balance', child: K1, today: '2026-10-22' },
      { op: 'balance', child: K1, today: '2026-10-23' },
      { op: 'balance', child: K2, today: '2026-10-21' },
      { op: 'balance', child: C2, today: '2026-10-21' },
      { op: 'balance', child: 'nobody', today: '2026-10-21' },
      ...[
        [['2026-10-21', '2026-10-20'], '2026-10-21'], [['2026-10-20'], '2026-10-21'], [['2026-10-19'], '2026-10-21'],
        [['2026-03-01', '2026-02-28'], '2026-03-01'], [['2024-03-01', '2024-02-29', '2024-02-28'], '2024-03-01'],
        [['2026-01-01', '2025-12-31'], '2026-01-01'], [['2026-02-30', '2026-03-02', '2026-03-01'], '2026-02-30'],
        [['0050-01-01', '1949-12-31'], '0050-01-01'], [['2026-13-01', '2026-12-31'], '2026-13-01'], [['x', '2026-10-21'], '2026-10-21'],
        [[], '2026-10-21'], [['2026-10-22'], '2026-10-21'],
      ].map(([days, today]) => ({ op: 'streak', days, today })),
    ],
  },
];

// ── circle-family-move.json ─────────────────────────────────────────────────

const MOVE_KEYS = ['aregoland_group_members', 'aregoland_group_meta', 'aregoland_family_groups_migrated_v1', 'aregoland_family_groups'] as const;

const legacy = (id: string, creator: string, members: [string, 'guardian' | 'child'][], over: Record<string, unknown> = {}) => ({
  id, creatorId: creator, members: members.map(([deviceId, role]) => ({ deviceId, role })), updatedAt: iso(T0 - 3 * DAY), ...over,
});

const MOVE: Scenario[] = [
  {
    name: 'legacy records into groups',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_fsk', value: j({ verified: true, level: 18 }) },
      { op: 'raw', key: 'aregoland_family_groups', value: j({
        [G1]: legacy(G1, ME, [[ME, 'guardian'], [K1, 'child'], [C1, 'guardian']]),
        [G2]: legacy(G2, C1, [[C1, 'guardian'], [ME, 'guardian'], [K2, 'child']], { name: 'Unsere Familie', updatedAt: '' }),
        [G3]: legacy(G3, C2, [[C2, 'guardian'], [K2, 'child']]),
        x: null, y: { id: 5, members: [] }, z: { id: 'fg-z', members: 'x' },
      }) },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ 'fg-old': { id: 'fg-old', name: 'Alt', createdAt: iso(T0 - 9 * DAY), system: { kind: 'family', childId: K1 } }, 'g-s': { id: 'g-s', name: 'S', createdAt: iso(T0), system: { kind: 'safe-space', childId: K1 } } }) },
      { op: 'migrate' },
      { op: 'migrate' },
    ],
  },
  {
    name: 'existing cards and members',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_fsk', value: j({ verified: true, level: 18 }) },
      { op: 'raw', key: 'aregoland_family_groups', value: j({ [G1]: legacy(G1, C1, [[C1, 'guardian'], [ME, 'child'], [null as unknown as string, 'child']]), [G2]: legacy(G2, ME, [[ME, 'guardian']]) }) },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: { id: G1, name: 'Schon da', createdAt: iso(T0 - 9 * DAY), system: { kind: 'family' } } }) },
      { op: 'raw', key: 'aregoland_group_members', value: j({ [G2]: [{ deviceId: ME, role: 'owner' }] }) },
      { op: 'migrate' },
    ],
  },
  {
    name: 'the level defers',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_family_groups', value: j({ [G1]: legacy(G1, C1, [[C1, 'guardian'], [ME, 'child']]), [G2]: legacy(G2, C1, [[C1, 'guardian'], [ME, 'child']]) }) },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G2]: { id: G2, name: 'Da', createdAt: iso(T0) } }) },
      { op: 'migrate' },
      { op: 'raw', key: 'aregoland_fsk', value: j({ verified: true, level: 18 }) },
      { op: 'migrate' },
      { op: 'migrate' },
    ],
  },
  {
    name: 'shapes and no identity',
    steps: [
      { op: 'migrate' },
      { op: 'identity', deviceId: ME },
      ...['kaputt', '[1]', 'null', '5'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_family_groups', value },
        { op: 'raw', key: 'aregoland_family_groups_migrated_v1', value: null },
        { op: 'migrate' },
      ]),
      { op: 'raw', key: 'aregoland_family_groups_migrated_v1', value: null },
      { op: 'raw', key: 'aregoland_group_meta', value: 'kaputt' },
      { op: 'migrate' },
      { op: 'raw', key: 'aregoland_family_groups_migrated_v1', value: null },
      { op: 'raw', key: 'aregoland_group_meta', value: j([{ id: 'fg-a', name: 'A', system: { kind: 'family' } }]) },
      { op: 'migrate' },
    ],
  },
];

type FStep = Step & { raw?: string; child?: string; task?: string; today?: string; occ?: string; days?: string[] };

const nameOf = (id: string) => `Name ${String(id).slice(0, 4)}`;
const familyName = (n: string) => `Familie von ${n}`;

export const familyRewards = {
  async build() {
    return withRig('circle-family-rewards-3893b', [...REWARD_KEYS], async (rig) => {
      const r = await import('../../../src/app/lib/family-rewards');
      const children = await import('../../../src/app/lib/guardian-children');
      const aliases = await import('../../../src/app/lib/child-device-aliases');
      const { loadIdentity } = await import('../../../src/app/auth/identity');
      const scenarios = await play(rig, REWARDS, commonOps(rig, () => ({})), async (raw) => {
        const step = raw as FStep;
        switch (step.op) {
          case 'load': return { ret: text(r.loadFamilyAwards()) };
          case 'upsert': return { ret: text(r.upsertFamilyAward(JSON.parse(step.raw as string))) };
          case 'mint': {
            const inn = give({ me: loadIdentity()?.deviceId ?? '', mine: step.child ? children.isMyChild(step.child) : false });
            return { in: inn, ret: text(r.mintFamilyRewardOnConfirm(step.child as string, JSON.parse(step.task as string), step.today as string, step.occ)) };
          }
          case 'balance': {
            const inn = give({ aliases: [...aliases.childAliasSet(step.child as string)] });
            return { in: inn, ret: text(r.familyRewardBalance(step.child as string, step.today as string)) };
          }
          case 'streak': return { ret: text(r.deriveRewardStreak(step.days as string[], step.today as string)) };
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'Circle: the family points ledger aregoland_family_rewards (3893b)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof familyRewards.build>>): Promise<string[]> {
    return problemsOf(doc, 'circle-family-rewards', [
      ['no award was minted', (s) => s.op === 'mint' && s.ret !== 'null'],
      ['no award was refused', (s) => s.op === 'upsert' && s.ret === 'false'],
    ]);
  },
};

export const familyMove = {
  async build() {
    return withRig('circle-family-move-3893b', [...MOVE_KEYS], async (rig) => {
      const m = await import('../../../src/app/lib/family-group-migrate');
      const { loadIdentity } = await import('../../../src/app/auth/identity');
      const { mayJoinGroup } = await import('../../../src/app/lib/group-guardian-admission');
      const { loadPersistedChats } = await import('../../../src/app/lib/chats');
      const scenarios = await play(rig, MOVE, commonOps(rig, () => ({})), async (step) => {
        switch (step.op) {
          case 'migrate': {
            // What the adapter will gather: the legacy record's ids, their level
            // answers, the names as sent, the chat rows standing.
            let ids: string[] = [];
            try {
              const raw = JSON.parse(localStorage.getItem('aregoland_family_groups') ?? '{}');
              ids = raw && typeof raw === 'object' && !Array.isArray(raw)
                ? Object.values(raw as Record<string, { id?: unknown }>).flatMap((g) => (g && typeof g.id === 'string' ? [g.id] : []))
                : [];
            } catch { ids = []; }
            const inn = give({
              me: loadIdentity()?.deviceId ?? '',
              mayJoin: ids.filter((id) => mayJoinGroup(id)),
              chats: loadPersistedChats().map((c) => c.id),
            });
            const ret = m.migrateFamilyGroupsToNormalGroups(inn.me, nameOf as never, 'Ich' as never, familyName);
            return { in: inn, ret: text(ret) };
          }
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: "Circle: the old family group's move into a normal group (3893b)", scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof familyMove.build>>): Promise<string[]> {
    return problemsOf(doc, 'circle-family-move', [['nothing was moved', (s) => s.op === 'migrate' && s.ret === 'true']]);
  },
};
