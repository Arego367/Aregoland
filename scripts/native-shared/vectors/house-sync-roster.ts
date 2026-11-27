/**
 * House sync roster vectors (N2, 4007a; card 6 part 2b „sync payload,
 * merges"): how a received roster is taken in — the reward ledgers
 * (`mergeRewardAwardsOnly`, and inside every merge), the old sender's full
 * replacement (`mergeSpaceMembers`), the union merge with its removal
 * tombstones (`mergeSpaceRoster`), the tombstone list itself
 * (`sanitizeRemovedMembers`, `addRemovedMember`, `clearRemovedMember`) and
 * the narrowing of a member's proven devices (`narrowMemberDevices`), and
 * the device ids of a member and of a house (`memberDeviceIds`,
 * `spaceMemberDeviceIds`, `memberHasDevice`, 5307), the member behind a
 * device id (`findSpaceMember`, `isSpaceMemberDevice`, `isSameSpacePerson`,
 * `countAbsentPeople`, `spaceAwaitsFounder`, 5326), a member's roles
 * (`memberRoleList`, `memberHasRole`, `addMemberRole`, `removeMemberRole`,
 * `setMemberRole`, `rolesDroppedBySet`, `assignNeedsConfirm`,
 * `applyFounderHandover`, `renameRoleInSpace`, `removeRoleFromSpace`,
 * `memberSeesAnySettings`, `canToggleFeature`, 5327), who sees content and
 * channels and who writes (`canSeeContent`, `canSeeChannel`,
 * `canWriteChannel`, 5328), a house's features and templates
 * (`memberWakePref`, `isHighRole`, `isEventOnWeb`, `spaceFskLevels`,
 * `featuresFromKeys`, `featuresWithProtection`, `getTemplate` with its
 * `defaultFeatures`, the offered templates, `templateCustomRoles`,
 * `createGlobalChannel`, `featureHasContent`, 5329 — the stores outside
 * card 6 it reads are the step's `web`, a template role's names its `names`),
 * which name a member shows (`memberNameInfo`, 5330 — the look-ups of
 * nickname, own identity and known name are the step's `web`, this page's
 * device id its `me`, the placeholder its `unknown`) —
 * written by the web app's own functions in `spaces-domain.ts`.
 *
 * Same harness as `people.ts`: every step is one web function with its
 * arguments as JSON text (absent = `undefined`) and its answer `ret` (JSON
 * text, or the error it threw). `removedDeviceIds` (a set) crosses as a list
 * in its order. `dates` is what `Date.parse` gave for every text the call
 * read that is not in the form `toISOString` writes (text → ms, `null` =
 * NaN; measured in the writing process, whose time zone the local forms
 * use). Since 4007a these functions are adapters over the core, so writing
 * this file runs the core — the committed file is the web app's behaviour
 * from before the switch, which the core must keep
 * (`core/tests/vectors_house_sync_roster.rs`). One known exception (5328):
 * `canSeeChannel` with a `readRoles` that has no length (a number) threw on
 * the web and answers `false` on the core, which the sync filters had read
 * that way since 4007i — the web took the core's answer for those 16 steps.
 */
import { type Scenario, type Step, T0, MIN, DAY, j, play, problemsOf, text, throws, withRig } from './people';

const iso = (ms: number) => new Date(ms).toISOString();

const F = 'dev-founder';
const F2 = 'dev-founder-pc';
const A = 'dev-admin';
const A2 = 'dev-admin-pc';
const K = 'dev-kind';
const K2 = 'dev-kind-tablet';
const G = 'dev-gast';
const N = 'dev-neu';
const X = 'dev-fremd';

const PAST = iso(T0 - DAY);
const OLDER = iso(T0 - 2 * DAY);
const OLDEST = iso(T0 - 10 * DAY);
const SOON = iso(T0 + 4 * MIN); // inside the 5-minute skew: kept
const FAR = iso(T0 + 10 * MIN); // beyond it: clamped to now
const Y9999 = '9999-12-31T23:59:59.999Z';
const NOW = iso(T0);

const devices = (...ids: string[]) => ({ accountId: 'acc', proof: 'sig', devices: ids.map((deviceId) => ({ deviceId, label: deviceId })) });
const award = (id: string, points: number, day = '2026-10-20') => ({ id, points, day });

const FOUNDER = { deviceId: F, displayName: 'Gründer', role: 'founder', roles: ['founder'], joinedAt: OLDEST, updatedAt: OLDEST, memberDevices: devices(F, F2) };
const ADMIN = { deviceId: A, displayName: 'Admin', role: 'admin', roles: ['admin'], joinedAt: OLDEST, updatedAt: OLDER, memberDevices: devices(A, A2) };
const KIND = {
  deviceId: K, displayName: 'Kind', role: 'guest', roles: ['guest', 'Kind'], joinedAt: OLDER, updatedAt: OLDER,
  points: 12, streak: 3, lastTaskDoneDay: '2026-10-20', rewardAwards: [award('t1', 5), award('t2', 7)],
  memberDevices: devices(K, K2), signalBundle: { k: 'kb' }, deviceBundles: { [K2]: { k: 'k2b' } },
  lastSeen: PAST, wake: 'muted', wakeAt: OLDER, alId: 'AL-KIND', alIdAt: OLDER,
};
const GAST = { deviceId: G, displayName: 'Gast', role: 'guest', roles: ['guest'], joinedAt: OLDER, updatedAt: OLDER };
const LOCAL = [FOUNDER, ADMIN, KIND, GAST];

const step = (op: string, args: Record<string, unknown>, now = T0): Step => {
  const out: Step = { op, now };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};
/** A value with a `__proto__` member of its own, as `JSON.parse` makes it. */
const proto = (t: string) => JSON.parse(t);

// ── the reward ledgers ─────────────────────────────────────────────────────

const BAD_AWARDS = [
  award('neg', -5), award('zero', 0), award('half', 0.5), award('frac', 2.7), award('huge', 1e300),
  { id: 'str', points: '5', day: '2026-10-20' }, { id: '', points: 1, day: '2026-10-20' }, { id: 5, points: 1, day: '2026-10-20' },
  award('d1', 1, '2026-1-01'), award('d2', 1, '2026-10-20\n'), award('d3', 1, '２０２６-10-20'), { id: 'd4', points: 1, day: 20261020 },
  award('d5', 1, '9999-99-99'), null, 'x', 7, [award('inarr', 1)], { points: 1, day: '2026-10-20' },
  proto('{"__proto__": {"id": "p"}, "id": "proto", "points": 3, "day": "2026-10-21"}'),
  award('ok', 4, '2026-10-21'),
];

const AWARDS: Scenario = {
  name: 'the reward ledgers (mergeRewardAwardsOnly)',
  steps: [
    step('awardsOnly', { existing: LOCAL, incoming: [{ deviceId: K, rewardAwards: [award('t1', 5), award('t3', 2)] }] }),
    step('awardsOnly', { existing: LOCAL, incoming: [{ deviceId: K, rewardAwards: [award('t1', 5), award('t2', 7)] }] }),
    step('awardsOnly', { existing: LOCAL, incoming: [{ deviceId: K, rewardAwards: [award('t1', 99)] }] }),
    step('awardsOnly', { existing: LOCAL, incoming: [{ deviceId: K, rewardAwards: BAD_AWARDS }] }),
    step('awardsOnly', { existing: LOCAL, incoming: [{ deviceId: G, rewardAwards: BAD_AWARDS }] }),
    step('awardsOnly', { existing: LOCAL, incoming: [{ deviceId: G, rewardAwards: [award('neg', -1000)] }] }),
    step('awardsOnly', { existing: LOCAL, incoming: [{ deviceId: G, rewardAwards: [award('a', 1), award('a', 2), award('b', 3)] }] }),
    step('awardsOnly', { existing: LOCAL, incoming: [{ deviceId: X, rewardAwards: [award('a', 1)] }] }),
    step('awardsOnly', { existing: LOCAL, incoming: [{ deviceId: K, rewardAwards: [award('x', 1)] }, { deviceId: K, rewardAwards: [award('y', 1)] }] }),
    step('awardsOnly', { existing: LOCAL, incoming: [{ deviceId: G, rewardAwards: 'abc' }, { deviceId: K, rewardAwards: { id: 'a' } }] }),
    step('awardsOnly', { existing: LOCAL, incoming: [] }),
    step('awardsOnly', { existing: LOCAL }),
    step('awardsOnly', { existing: LOCAL, incoming: null }),
    step('awardsOnly', { existing: LOCAL, incoming: 5 }),
    step('awardsOnly', { existing: LOCAL, incoming: 'ab' }),
    step('awardsOnly', { existing: LOCAL, incoming: { length: 1 } }),
    step('awardsOnly', { existing: LOCAL, incoming: [null] }),
    step('awardsOnly', { existing: LOCAL, incoming: ['abc', 5, { rewardAwards: [award('u', 1)] }] }),
    step('awardsOnly', { incoming: [{ deviceId: K, rewardAwards: [award('a', 1)] }] }),
    step('awardsOnly', { existing: null, incoming: [{ deviceId: K, rewardAwards: [award('a', 1)] }] }),
    step('awardsOnly', { existing: 'abc', incoming: [{ deviceId: K, rewardAwards: [award('a', 1)] }] }),
    step('awardsOnly', { existing: 'abc', incoming: [] }),
    step('awardsOnly', { existing: [null], incoming: [{ deviceId: K, rewardAwards: [award('a', 1)] }] }),
    step('awardsOnly', { existing: ['abc', 5], incoming: [{ rewardAwards: [award('a', 1)] }] }),
    step('awardsOnly', { existing: [{ deviceId: K, rewardAwards: 'ab' }], incoming: [{ deviceId: K, rewardAwards: [award('a', 1)] }] }),
    step('awardsOnly', { existing: [{ deviceId: K, rewardAwards: [null] }], incoming: [{ deviceId: K, rewardAwards: [award('a', 1)] }] }),
    step('awardsOnly', { existing: [{ deviceId: K, rewardAwards: [{ id: 'a' }, 'b'] }], incoming: [{ deviceId: K, rewardAwards: [award('a', 1), award('b', 2)] }] }),
    step('awardsOnly', { existing: [{ deviceId: K, rewardAwards: [award('neg', -1), award('ok', 1)] }], incoming: [{ deviceId: K, rewardAwards: [award('new', 1)] }] }),
    step('awardsOnly', { existing: [{ deviceId: K, rewardAwards: null }], incoming: [{ deviceId: K, rewardAwards: [award('a', 1)] }] }),
    step('awardsOnly', { existing: [{ deviceId: 5, x: 1 }], incoming: [{ deviceId: 5, rewardAwards: [award('a', 1)] }, { deviceId: '5', rewardAwards: [award('b', 1)] }] }),
    step('awardsOnly', { existing: [{ deviceId: { o: 1 } }], incoming: [{ deviceId: { o: 1 }, rewardAwards: [award('a', 1)] }] }),
    step('awardsOnly', { existing: [proto('{"deviceId": "k", "__proto__": {"x": 1}}')], incoming: [{ deviceId: 'k', rewardAwards: [award('a', 1)] }] }),
  ],
};

// ── the old sender's full replacement ─────────────────────────────────────

const INC_KIND = {
  deviceId: K, displayName: 'Kind neu', role: 'Kind', updatedAt: PAST, points: 999, streak: 99, lastTaskDoneDay: '2030-01-01',
  rewardAwards: [award('t3', 3)], lastSeen: OLDER, wake: 'all', wakeAt: PAST, alId: ' AL-KIND-2 ', alIdAt: PAST, is_child: true,
};
const OPTS = [
  undefined, {}, { wakeSenderDeviceId: '' }, { wakeSenderDeviceId: K }, { wakeSenderDeviceId: K2 }, { wakeSenderDeviceId: X },
  { wakeSenderDeviceId: F, founderId: F }, { wakeSenderDeviceId: F2, founderId: F }, { wakeSenderDeviceId: F2 }, { wakeSenderDeviceId: A, founderId: A },
  { wakeSenderDeviceId: null }, { wakeSenderDeviceId: 0 }, 'opts', null, { wakeSenderDeviceId: K, founderId: X },
];

const MEMBERS: Scenario = {
  name: 'the old sender (mergeSpaceMembers)',
  steps: [
    ...OPTS.map((opts) => step('members', { existing: LOCAL, incoming: [FOUNDER, INC_KIND, { deviceId: N, role: 'guest', wake: 'muted', wakeAt: PAST }], opts })),
    step('members', { existing: LOCAL, incoming: [] }),
    step('members', { existing: LOCAL }),
    step('members', { incoming: [] }),
    step('members', { existing: null, incoming: null }),
    step('members', { incoming: [INC_KIND] }),
    step('members', { existing: 'abc', incoming: [INC_KIND] }),
    step('members', { existing: [null], incoming: [INC_KIND] }),
    step('members', { existing: LOCAL, incoming: [null] }),
    step('members', { existing: LOCAL, incoming: 'ab' }),
    step('members', { existing: LOCAL, incoming: { length: 1 } }),
    step('members', { existing: LOCAL, incoming: ['ab', 5, [1, 2], { role: 'member' }] }),
    step('members', { existing: ['ab', 0], incoming: ['cd', { x: 1 }] }),
    // A forged proof, bundle and child flag reach this function only when called directly.
    step('members', { existing: LOCAL, incoming: [{ deviceId: G, role: 'guest', memberDevices: devices(G, X), signalBundle: { k: 'x' }, deviceBundles: {}, is_child: true }] }),
    step('members', { existing: LOCAL, incoming: [{ deviceId: K, roles: ['member', 'Kind', 'member'], role: 'x' }] }),
    step('members', { existing: LOCAL, incoming: [{ deviceId: K, roles: [], role: 'member' }] }),
    step('members', { existing: LOCAL, incoming: [{ deviceId: K, roles: 'Kind' }] }),
    // the wake choice by its own stamp
    ...[
      { wake: 'loud', wakeAt: PAST }, { wake: 'all' }, { wakeAt: PAST }, { wake: 'all', wakeAt: OLDEST }, { wake: 'all', wakeAt: 'kaputt' },
      { wake: 'all', wakeAt: '2026-10-21' }, { wake: '', wakeAt: PAST }, { wake: 'all', wakeAt: 5 }, { wake: 'all', wakeAt: OLDER },
    ].map((w) => step('members', { existing: LOCAL, incoming: [{ deviceId: K, ...w }] })),
    step('members', { existing: [{ deviceId: K, wake: 'bogus', wakeAt: PAST }], incoming: [{ deviceId: K }] }),
    step('members', { existing: [{ deviceId: K, wakeAt: PAST }], incoming: [{ deviceId: K, wake: 'muted' }] }),
    // the AL-ID by its own stamp
    ...[
      { alId: 'AL-NEU', alIdAt: PAST }, { alId: 'AL-NEU', alIdAt: OLDEST }, { alId: 'AL-NEU' }, { alId: 'AL--X', alIdAt: PAST },
      { alId: 'A'.repeat(38), alIdAt: PAST }, { alId: 'A'.repeat(37), alIdAt: PAST }, { alId: 'AL-Ü-1', alIdAt: PAST }, { alId: 'AL-日本', alIdAt: PAST },
      { alId: 5, alIdAt: PAST }, { alId: 'AL-NEU', alIdAt: 'Wed, 21 Oct 2026 11:30:00 GMT' }, { alId: '', alIdAt: PAST },
    ].map((a) => step('members', { existing: LOCAL, incoming: [{ deviceId: K, ...a }] })),
    step('members', { existing: [{ deviceId: K, alId: 'kaputt id', alIdAt: PAST }], incoming: [{ deviceId: K }] }),
    // the name by its own stamp
    ...[
      { displayName: 'Neu', displayNameAt: PAST }, { displayName: 'Neu', displayNameAt: OLDEST }, { displayName: 'Neu' },
      { displayName: 'N'.repeat(201), displayNameAt: PAST }, { displayName: 'N'.repeat(200), displayNameAt: PAST },
      { displayName: { first: 'x' }, displayNameAt: PAST }, { displayName: 'Alt', displayNameAt: '1960-01-01T00:00:00.000Z' },
    ].flatMap((nm) => [
      step('members', { existing: LOCAL, incoming: [{ deviceId: K, ...nm }] }),
      step('members', { existing: [{ deviceId: K, displayName: 'Lokal', displayNameAt: OLDER }], incoming: [{ deviceId: K, ...nm }] }),
    ]),
    // lastSeen monotone
    ...[
      [PAST, OLDER], [OLDER, PAST], [undefined, PAST], [PAST, undefined], ['', PAST], [PAST, 'kaputt'], ['kaputt', 'z'], [5, PAST],
      ['2026-10-21', '2026-10-21T00:00:00.000Z'], ['2026-10-21T00:00:00.000Z', '2026-10-21'],
    ].map(([l, i]) => step('members', { existing: [{ deviceId: K, lastSeen: l }], incoming: [{ deviceId: K, lastSeen: i }] })),
    // the ledger inside the merge
    step('members', { existing: LOCAL, incoming: [{ deviceId: K, rewardAwards: BAD_AWARDS }] }),
    step('members', { existing: [{ deviceId: K }], incoming: [{ deviceId: K, rewardAwards: [award('neg', -1)] }] }),
    step('members', { existing: [{ deviceId: K, rewardAwards: [award('a', 1)] }], incoming: [{ deviceId: K, rewardAwards: [award('a', 1), award('a', 2)] }] }),
    step('members', { existing: [{ deviceId: K, points: 3 }], incoming: [{ deviceId: K, rewardAwards: 'x', points: 5 }] }),
    step('members', { existing: [{ deviceId: K }], incoming: [{ deviceId: K, points: 5, streak: 1, lastTaskDoneDay: 'x' }] }),
    // doubles
    step('members', { existing: [{ deviceId: K, x: 1 }, { deviceId: K, x: 2 }], incoming: [{ deviceId: K, y: 1 }, { deviceId: K, y: 2 }] }),
    step('members', { existing: [{ deviceId: K, memberDevices: devices(K, K2), wake: 'muted', wakeAt: PAST }], incoming: [{ deviceId: K, wake: 'all', wakeAt: NOW }], opts: { wakeSenderDeviceId: K2 } }),
    step('members', { existing: [{ deviceId: F, memberDevices: devices(F, F2) }, { deviceId: K }], incoming: [{ deviceId: K, wake: 'all', wakeAt: NOW }], opts: { wakeSenderDeviceId: F2, founderId: F2 } }),
    step('members', { existing: [{ deviceId: F, memberDevices: { devices: 'x' } }], incoming: [{ deviceId: K }], opts: { wakeSenderDeviceId: X, founderId: F } }),
    step('members', { existing: 'abc', incoming: [{ deviceId: K }], opts: { wakeSenderDeviceId: X, founderId: F } }),
    step('members', { existing: [{ deviceId: K, memberDevices: { devices: 'ab' } }], incoming: [{ deviceId: K }], opts: { wakeSenderDeviceId: X } }),
    step('members', { existing: [{ deviceId: K, memberDevices: { devices: [null, 'x', { deviceId: X }] } }], incoming: [{ deviceId: K, wake: 'all', wakeAt: NOW }], opts: { wakeSenderDeviceId: X } }),
  ],
};

// ── the tombstone list ─────────────────────────────────────────────────────

const many = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ deviceId: `t${String(i).padStart(4, '0')}`, removedAt: iso(T0 - (from + i) * MIN) }));
const TIES = [
  { deviceId: 'b', removedAt: PAST }, { deviceId: 'a', removedAt: PAST }, { deviceId: 'c', removedAt: '2026-10-21' },
  { deviceId: 'd', removedAt: '2026-10-21T00:00:00.000Z' }, { deviceId: 'B', removedAt: PAST }, { deviceId: 'ä', removedAt: PAST },
];

const REMOVED: Scenario = {
  name: 'the tombstone list (sanitizeRemovedMembers, addRemovedMember, clearRemovedMember)',
  steps: [
    ...[
      undefined, null, 'abc', 5, { deviceId: 'x', removedAt: PAST }, [],
      [null, 'x', 5, [], { deviceId: '', removedAt: PAST }, { deviceId: 5, removedAt: PAST }, { deviceId: 'a' }, { deviceId: 'a', removedAt: 5 },
        { deviceId: 'a', removedAt: 'kaputt' }, { deviceId: 'a', removedAt: '1970-01-01T00:00:00.000Z' }, { deviceId: 'a', removedAt: '' }],
      [{ deviceId: 'neg', removedAt: '1960-01-01T00:00:00.000Z' }, { deviceId: 'day', removedAt: '2026-10-21' }, { deviceId: 'gmt', removedAt: 'Wed, 21 Oct 2026 11:30:00 GMT' },
        { deviceId: 'soon', removedAt: SOON }, { deviceId: 'far', removedAt: FAR }, { deviceId: 'y9', removedAt: Y9999 }, { deviceId: 'feb', removedAt: '2026-02-30T00:00:00.000Z' }],
      [{ deviceId: 'x', removedAt: OLDER }, { deviceId: 'x', removedAt: PAST }, { deviceId: 'x', removedAt: OLDEST }, { deviceId: 'y', removedAt: OLDEST }],
      [{ deviceId: 'x', removedAt: '2026-10-21' }, { deviceId: 'x', removedAt: '2026-10-21T00:00:00.000Z' }],
      [{ deviceId: 'x', removedAt: FAR }, { deviceId: 'x', removedAt: Y9999 }, { deviceId: 'x', removedAt: SOON }],
      TIES, [...TIES].reverse(),
      [{ deviceId: 'x', removedAt: PAST, extra: 1 }, proto('{"__proto__": {"deviceId": "p"}, "deviceId": "q", "removedAt": "2026-10-20T12:00:00.000Z"}')],
      many(520, 1), [...many(520, 1)].reverse(), many(500, 1),
    ].map((raw) => step('sanitize', { raw, nowMs: T0 })),
    step('sanitize', { raw: [{ deviceId: 'x', removedAt: FAR }], nowMs: T0 + 6 * MIN }),
    step('sanitize', { raw: [{ deviceId: 'x', removedAt: FAR }], nowMs: T0 + 5 * MIN }),
    step('sanitize', { raw: [{ deviceId: 'x', removedAt: FAR }], nowMs: T0 + 5 * MIN - 1 }),
    step('add', { removed: [{ deviceId: G, removedAt: OLDER }, { deviceId: X, removedAt: OLDEST }], deviceId: G, removedAt: PAST }),
    step('add', { removed: [{ deviceId: X, removedAt: OLDEST }], deviceId: G, removedAt: NOW }),
    step('add', { deviceId: G, removedAt: NOW }),
    step('add', { removed: null, deviceId: G, removedAt: FAR }),
    step('add', { removed: [{ deviceId: G, removedAt: OLDER }], deviceId: G, removedAt: 'kaputt' }),
    step('add', { removed: [{ deviceId: G, removedAt: OLDER }], deviceId: G, removedAt: '2026-10-21' }),
    step('add', { removed: [{ deviceId: G, removedAt: OLDER }, 'x', 5], deviceId: G, removedAt: NOW }),
    step('add', { removed: [null], deviceId: G, removedAt: NOW }),
    step('add', { removed: 'abc', deviceId: G, removedAt: NOW }),
    step('add', { removed: { length: 0 }, deviceId: G, removedAt: NOW }),
    step('add', { removed: many(500, 1), deviceId: G, removedAt: iso(T0 - 1000 * MIN) }),
    step('add', { removed: many(500, 1), deviceId: G, removedAt: NOW }),
    step('add', { removed: [], deviceId: 5, removedAt: NOW }),
    step('add', { removed: [], removedAt: NOW }),
    step('clear', { removed: [{ deviceId: G, removedAt: OLDER }, { deviceId: X, removedAt: OLDEST }, { deviceId: G, removedAt: PAST }], deviceId: G }),
    step('clear', { removed: [{ deviceId: G, removedAt: OLDER }, 'x', 5, [], { deviceId: 5 }], deviceId: G }),
    step('clear', { removed: [{ deviceId: 5 }, { deviceId: '5' }, {}], deviceId: 5 }),
    step('clear', { removed: [{ deviceId: 'a' }, {}], }),
    step('clear', { deviceId: G }),
    step('clear', { removed: null, deviceId: G }),
    step('clear', { removed: [null], deviceId: G }),
    step('clear', { removed: 'abc', deviceId: G }),
    step('clear', { removed: 5, deviceId: G }),
  ],
};

// ── narrowing a member's proven devices ────────────────────────────────────

const NARROW: Scenario = {
  name: 'a removed sibling device (narrowMemberDevices)',
  steps: [
    step('narrow', { member: KIND, removedDeviceIds: [K2] }),
    step('narrow', { member: KIND, removedDeviceIds: [K] }),
    step('narrow', { member: KIND, removedDeviceIds: [K, K2] }),
    step('narrow', { member: KIND, removedDeviceIds: [X] }),
    step('narrow', { member: KIND, removedDeviceIds: [] }),
    step('narrow', { member: GAST, removedDeviceIds: [G] }),
    step('narrow', { member: { deviceId: K, memberDevices: { devices: [] } }, removedDeviceIds: [K] }),
    step('narrow', { member: { deviceId: K, memberDevices: { devices: 'ab' } }, removedDeviceIds: [K] }),
    step('narrow', { member: { deviceId: K, memberDevices: { devices: 'ab' } }, removedDeviceIds: [] }),
    step('narrow', { member: { deviceId: K, memberDevices: { devices: { length: 1 } } }, removedDeviceIds: [K] }),
    step('narrow', { member: { deviceId: K, memberDevices: { devices: [null] } }, removedDeviceIds: [K] }),
    step('narrow', { member: { deviceId: K, memberDevices: { devices: ['x', 5, {}, { deviceId: 5 }, { deviceId: K2 }] } }, removedDeviceIds: [K2, 5] }),
    step('narrow', { member: { deviceId: K, memberDevices: 'abc' }, removedDeviceIds: [K] }),
    step('narrow', { member: { deviceId: K, memberDevices: null }, removedDeviceIds: [K] }),
    step('narrow', { member: { memberDevices: { devices: [{ deviceId: K2 }], x: 1 }, z: 2 }, removedDeviceIds: [K2] }),
    step('narrow', { member: 'abc', removedDeviceIds: [K] }),
    step('narrow', { member: 5, removedDeviceIds: [K] }),
    step('narrow', { member: null, removedDeviceIds: [K] }),
    step('narrow', { removedDeviceIds: [K] }),
    step('narrow', { member: null, removedDeviceIds: [] }),
  ],
};

// ── the device ids of a member and of a house (5307) ──────────────────────

const ODD_DEVICES = [
  { deviceId: K, memberDevices: { devices: [] } },
  { deviceId: K, memberDevices: { devices: 'ab' } },
  { deviceId: K, memberDevices: { devices: '' } },
  { deviceId: K, memberDevices: { devices: { length: 1 } } },
  { deviceId: K, memberDevices: { devices: { length: 0 } } },
  { deviceId: K, memberDevices: { devices: [null] } },
  { deviceId: K, memberDevices: { devices: ['x', 5, {}, { deviceId: 5 }, { deviceId: '' }, { deviceId: 0 }, { deviceId: K }, { deviceId: K2 }, { deviceId: K2 }] } },
  { deviceId: K, memberDevices: 'abc' },
  { deviceId: K, memberDevices: null },
  { deviceId: K, memberDevices: 5 },
  { deviceId: K, memberDevices: { devices: null } },
  { deviceId: '', memberDevices: devices('', K2) },
  { deviceId: 5, memberDevices: devices(K2) },
  { memberDevices: devices(K2) },
  { memberDevices: { devices: [{ deviceId: K2 }] } },
  {},
  'abc',
  5,
  null,
];

const DEVICES: Scenario = {
  name: 'the device ids of a member and of a house (memberDeviceIds, spaceMemberDeviceIds, memberHasDevice)',
  steps: [
    ...[FOUNDER, ADMIN, KIND, GAST, ...ODD_DEVICES].map((member) => step('deviceIds', { member })),
    step('deviceIds', {}),
    step('spaceDeviceIds', { members: LOCAL }),
    step('spaceDeviceIds', { members: [KIND, KIND, { deviceId: K2 }, GAST, { deviceId: '' }, { memberDevices: devices(G, X) }] }),
    step('spaceDeviceIds', { members: [{ deviceId: K, memberDevices: devices(F) }, FOUNDER] }),
    step('spaceDeviceIds', { members: [{ deviceId: 5 }, { deviceId: '5' }, { deviceId: 0 }, { deviceId: null }] }),
    step('spaceDeviceIds', { members: [] }),
    step('spaceDeviceIds', { members: null }),
    step('spaceDeviceIds', {}),
    step('spaceDeviceIds', { members: 'ab' }),
    step('spaceDeviceIds', { members: 5 }),
    step('spaceDeviceIds', { members: { length: 1 } }),
    step('spaceDeviceIds', { members: [null] }),
    step('spaceDeviceIds', { members: [GAST, { deviceId: K, memberDevices: { devices: 'ab' } }] }),
    ...[FOUNDER, KIND, GAST, ...ODD_DEVICES].flatMap((member) =>
      [K, K2, F, X, '', 5, null, undefined].map((deviceId) => step('hasDevice', { member, deviceId }))),
  ],
};

// ── the member behind a device id (5326) ───────────────────────────────────

const ODD_LISTS: unknown[] = [
  LOCAL,
  [{ deviceId: K2 }, KIND],
  [{ deviceId: X, memberDevices: devices(K) }, KIND],
  [{ memberDevices: devices(K2) }, GAST],
  [GAST, null],
  [GAST, { deviceId: K, memberDevices: { devices: 'ab' } }],
  [GAST, { deviceId: K, memberDevices: { devices: [null, { deviceId: K2 }] } }],
  [{ deviceId: 5 }, { deviceId: '5' }],
  [],
  null,
  undefined,
  'ab',
  5,
  { length: 1 },
  [null],
];
const LOOKUP_IDS: unknown[] = [K, K2, F2, G, X, '', '5', 5, null, undefined];

const PAIRS: [unknown, unknown][] = [
  [K, K2], [K2, K], [K2, K2], [F, K], [F2, F], [X, X], [X, K], [K, X], ['', ''], [K, null], [null, null], [undefined, K], [5, 5], [K, ''],
];

const ABSENCES: unknown[] = [
  [{ memberId: K }, { memberId: K2 }],
  [{ memberId: K }, { memberId: K }, { memberId: K2 }, { memberId: G }],
  [{ memberId: X }, { memberId: X }, { memberId: 'dev-weg' }],
  [{ memberId: F2 }, { memberId: F }, { memberId: A2 }, { memberId: K2 }, { memberId: X }],
  [{ memberId: 5 }, { memberId: '5' }, { memberId: '' }, { memberId: null }, {}],
  [{}, {}],
  [],
  'ab',
  null,
  [null],
  5,
];

const SPACES: [unknown, unknown][] = [
  [{ founderId: F, members: LOCAL }, A],
  [{ founderId: F, members: [GAST] }, A],
  [{ founderId: F, members: [GAST] }, F],
  [{ founderId: F, members: [GAST] }, F2],
  [{ founderId: F, members: [GAST] }, ''],
  [{ founderId: F, members: [GAST] }, null],
  [{ founderId: F, members: [GAST] }, undefined],
  [{ founderId: F2, members: LOCAL }, A],
  [{ founderId: F, members: [{ deviceId: K, memberDevices: devices(K, F) }] }, A],
  [{ founderId: F }, A],
  [{ founderId: F, members: null }, A],
  [{ founderId: F, members: [] }, A],
  [{ founderId: '', members: [] }, A],
  [{ members: [GAST] }, A],
  [{ founderId: 5, members: [{ deviceId: 5 }] }, 5],
  [{ founderId: 5, members: [{ deviceId: '5' }] }, A],
  [{ founderId: F, members: 'ab' }, A],
  [{ founderId: F, members: [null] }, A],
  [{ founderId: F, members: [{ deviceId: F }, null] }, A],
  [{}, A],
  [null, A],
  [undefined, A],
  ['abc', A],
  [[1, 2], A],
];

const LOOKUP: Scenario = {
  name: 'the member behind a device id (findSpaceMember, isSpaceMemberDevice, isSameSpacePerson, countAbsentPeople, spaceAwaitsFounder)',
  steps: [
    ...ODD_LISTS.flatMap((members) => LOOKUP_IDS.map((deviceId) => step('find', { members, deviceId }))),
    ...ODD_LISTS.flatMap((members) => [K2, X, null].map((deviceId) => step('isMemberDevice', { members, deviceId }))),
    ...[LOCAL, [{ memberDevices: devices(K2) }, KIND], [GAST, null], null, 'ab', [{ deviceId: 5 }]].flatMap((members) =>
      PAIRS.map(([a, b]) => step('samePerson', { members, a, b }))),
    ...[LOCAL, [{ memberDevices: devices(K2) }, GAST], undefined, null, 'ab', [null]].flatMap((members) =>
      ABSENCES.map((absences) => step('countAbsent', { absences, members }))),
    ...SPACES.map(([space, myDeviceId]) => step('awaitsFounder', { space, myDeviceId })),
  ],
};

// ── a member's roles (5327) ────────────────────────────────────────────────

const ROLE_MEMBERS: unknown[] = [
  FOUNDER, ADMIN, KIND, GAST,
  { deviceId: X, role: 'admin' },
  { deviceId: X, role: 'admin', roles: [] },
  { deviceId: X, roles: ['Kind', 'Kind', 'guest'] },
  { deviceId: X, roles: ['Trainer', 'admin', 'Kind'] },
  { deviceId: X, role: 'member', roles: ['member'] },
  { deviceId: X, role: '', roles: null },
  { deviceId: X },
  { deviceId: X, roles: [5, null, 'guest'] },
  { deviceId: X, role: 5 },
  { role: 'guest', roles: ['guest'], displayName: 'ohne Id' },
  {},
];
/** Shapes only the reading rules meet (a spread of them would be the JS spread of a primitive). */
const ODD_ROLE_MEMBERS: unknown[] = [{ deviceId: X, roles: 'ab' }, null, undefined, 'ab', 5, [], ['admin']];
const ROLE_IDS: unknown[] = ['founder', 'admin', 'guest', 'Kind', 'Trainer', 'member', '', undefined, null, 5, 'a'];

const perm = (p: Record<string, unknown>) => ({ id: 'r-kind', name: 'Kind', permissions: p });
const CUSTOM_ROLES: unknown[] = [
  [perm({ inviteMembers: true })],
  [perm({ manageChats: true })],
  [perm({ manageRoles: 1 })],
  [perm({ viewSettings: true, visibleSettingsSections: [] })],
  [perm({ viewSettings: true, visibleSettingsSections: ['members'] })],
  [perm({ viewSettings: true })],
  [perm({ viewSettings: false, visibleSettingsSections: ['members'] })],
  [perm({ viewSettings: true, visibleSettingsSections: 'ab' })],
  [perm({ viewSettings: true, visibleSettingsSections: 5 })],
  [perm({})],
  [{ id: 'r-tr', name: 'Trainer', permissions: { inviteMembers: true } }, perm({})],
  [{ name: 'Kind' }],
  [{ name: 'Fehlt' }],
  [null],
  [],
  null,
  undefined,
  'ab',
];

const HANDOVERS: unknown[] = [
  { newFounderId: A, oldFounderId: F, stamp: NOW },
  { newFounderId: A, oldFounderId: F },
  { newFounderId: A },
  { newFounderId: A2, oldFounderId: F2 },
  { newFounderId: A, oldFounderId: G, stamp: NOW },
  { newFounderId: F, oldFounderId: F, stamp: NOW },
  { newFounderId: A, oldFounderId: F, stamp: '' },
  { newFounderId: A, oldFounderId: F, stamp: 5 },
  { newFounderId: X, oldFounderId: '' },
  {},
  null,
  undefined,
];
const HANDOVER_LISTS: unknown[] = [
  LOCAL,
  [{ ...FOUNDER, roles: ['founder', 'Kind'] }, { deviceId: A, role: 'guest' }, { deviceId: F, role: 'admin', roles: ['admin'] }],
  [{ deviceId: F, role: 'founder' }, { role: 'founder', roles: ['founder'] }],
  [],
  [null],
  null,
  'ab',
];

const ch = (id: string, readRoles: unknown, writeRoles: unknown, extra: Record<string, unknown> = {}) => ({ id, name: id, readRoles, writeRoles, ...extra });
const ROLE_SPACE = {
  id: 'space-1', name: 'Haus', founderId: F,
  members: [FOUNDER, KIND, { deviceId: X, role: 'Trainer', roles: ['Trainer', 'Kind'] }, { deviceId: N, role: 'Kind', roles: ['Kind'] }, GAST],
  channels: [ch('c-all', [], [], { isGlobal: true }), ch('c-kind', ['Kind', 'guest'], ['Kind']), ch('c-both', ['Kind', 'Trainer'], ['Trainer', 'Kind', 'Kind'])],
  rooms: [{ id: 'r1', name: 'Raum', channels: [ch('r1-c', ['Kind'], ['admin', 'Kind'])] }, { id: 'r2', name: 'Leer', channels: [] }],
  posts: [{ id: 'p1', text: 'bleibt' }],
};
const ROLE_SPACES: unknown[] = [
  ROLE_SPACE,
  { ...ROLE_SPACE, rooms: undefined },
  { ...ROLE_SPACE, rooms: null },
  { ...ROLE_SPACE, channels: [ch('c-str', 'Kind', ['Kind'])] },
  { ...ROLE_SPACE, channels: [ch('c-odd', [5, null, 'Kind', 'Trainer'], [])] },
  { members: [], channels: [] },
  { members: [] },
  {},
  { ...ROLE_SPACE, members: 'ab' },
  { ...ROLE_SPACE, members: [null] },
  { ...ROLE_SPACE, channels: [null] },
  { ...ROLE_SPACE, channels: [{ id: 'c-none' }] },
  { ...ROLE_SPACE, rooms: [null] },
  { ...ROLE_SPACE, rooms: [{ id: 'r-none' }] },
  { ...ROLE_SPACE, rooms: 'ab' },
  null,
];
const RENAMES: [unknown, unknown][] = [
  ['Kind', 'Trainer'], ['Kind', 'Kinder'], ['Kind', 'Kind'], ['Trainer', 'Kind'], ['guest', 'Gast'], ['Fehlt', 'Neu'],
  ['Kind', null], ['Kind', undefined], [undefined, undefined], ['Kind', 5],
];
const REMOVES: unknown[] = ['Kind', 'Trainer', 'guest', 'founder', 'Fehlt', '', null, undefined];

const TOGGLE_SPACES: unknown[] = [{ founderId: F }, { founderId: '' }, {}, null, undefined, 'ab', []];
const TOGGLE_MEMBERS: unknown[] = [
  { deviceId: F, role: 'guest' }, { deviceId: A, role: 'admin' }, { deviceId: G, role: 'guest' }, { deviceId: G, role: 'founder' },
  { deviceId: G, roles: ['admin'] }, { role: 'guest' }, {}, null, undefined, 'ab', 0,
];

const ROLES: Scenario = {
  name: 'a member\'s roles (memberRoleList, memberHasRole, addMemberRole, removeMemberRole, setMemberRole, rolesDroppedBySet, assignNeedsConfirm, applyFounderHandover, renameRoleInSpace, removeRoleFromSpace, memberSeesAnySettings, canToggleFeature)',
  steps: [
    ...[...ROLE_MEMBERS, ...ODD_ROLE_MEMBERS].map((member) => step('roleList', { member })),
    ...[...ROLE_MEMBERS, ...ODD_ROLE_MEMBERS].flatMap((member) => ROLE_IDS.map((roleId) => step('hasRole', { member, roleId }))),
    ...[...ROLE_MEMBERS, null].flatMap((member) => ROLE_IDS.map((roleId) => step('addRole', { member, roleId }))),
    ...[...ROLE_MEMBERS, null].flatMap((member) => ROLE_IDS.map((roleId) => step('removeRole', { member, roleId }))),
    ...[...ROLE_MEMBERS.slice(0, 5), null].flatMap((member) => ROLE_IDS.map((roleId) => step('setRole', { member, roleId }))),
    ...[...ROLE_MEMBERS, ...ODD_ROLE_MEMBERS].flatMap((member) => ROLE_IDS.map((roleId) => step('dropped', { member, roleId }))),
    ...[...ROLE_MEMBERS, ...ODD_ROLE_MEMBERS].flatMap((member) => ROLE_IDS.map((roleId) => step('needsConfirm', { member, roleId }))),
    ...HANDOVER_LISTS.flatMap((members) => HANDOVERS.map((args) => step('handover', { members, args }))),
    ...ROLE_SPACES.flatMap((space) => RENAMES.map(([oldName, newName]) => step('renameRole', { space, oldName, newName }))),
    ...ROLE_SPACES.flatMap((space) => REMOVES.map((name) => step('removeRoleAll', { space, name }))),
    ...[...ROLE_MEMBERS, ...ODD_ROLE_MEMBERS].flatMap((member) => CUSTOM_ROLES.map((customRoles) => step('seesSettings', { member, customRoles }))),
    ...TOGGLE_SPACES.flatMap((space) => TOGGLE_MEMBERS.map((member) => step('toggleFeature', { space, member }))),
  ],
};

// ── who sees content and channels, who writes (5328) ───────────────────────

const SIGHT_ROLES: unknown[] = [
  'founder', 'admin', 'guest', 'Kind', 'Kin', '', 5, {}, null, undefined,
  ['guest', 'Kind'], ['guest'], [], ['Trainer', 'Kind'], ['admin', 'guest'], ['founder'], [null], [5], ['guest', 'guest'],
];
const CONTENTS: unknown[] = [
  {}, { public: true }, { public: 'yes' }, { public: false, readRoles: ['Kind'] }, { readRoles: [] }, { readRoles: ['Kind'] },
  { readRoles: ['Trainer'] }, { readRoles: ['guest'] }, { public: true, readRoles: ['x'] }, { readRoles: 'Kinder' },
  { readRoles: 5 }, { readRoles: null }, { readRoles: { length: 1 } }, { id: 'p1', text: 'Post', badge: 'event', readRoles: ['Kind', 'Trainer'] },
  'ab', null, undefined,
];
const SIGHT_CHANNELS: unknown[] = [
  { isGlobal: true }, { isGlobal: 'yes', readRoles: [] }, { public: true }, { public: 1, readRoles: ['Kind'] },
  { readRoles: ['Kind'] }, { readRoles: ['admin'] }, { readRoles: ['founder'] }, { readRoles: ['guest'] }, { readRoles: [] }, {},
  { readRoles: 'Kinder' }, { readRoles: 5 }, { readRoles: null }, { readRoles: { length: 1 } },
  ch('c-kind', ['Kind', 'guest'], ['Kind']), 'ab', null, undefined,
];
const WRITE_CHANNELS: unknown[] = [
  { writeRoles: ['Kind'] }, { writeRoles: ['admin', 'Kind'] }, { writeRoles: ['founder'] }, { writeRoles: [] }, {},
  { writeRoles: null }, { writeRoles: 'Kinder' }, { writeRoles: 5 }, { writeRoles: { length: 1 } }, { writeRoles: { length: 0 } },
  ch('c-both', ['Kind', 'Trainer'], ['Trainer', 'Kind']), { isGlobal: true, public: true, readRoles: ['Kind'] }, 'ab', null, undefined,
];

const SIGHT: Scenario = {
  name: 'who sees content and channels, who writes (canSeeContent, canSeeChannel, canWriteChannel)',
  steps: [
    ...SIGHT_ROLES.flatMap((role) => CONTENTS.map((content) => step('seeContent', { role, content }))),
    ...SIGHT_ROLES.flatMap((role) => SIGHT_CHANNELS.map((channel) => step('seeChannel', { role, channel }))),
    ...SIGHT_ROLES.flatMap((role) => WRITE_CHANNELS.map((channel) => step('writeChannel', { role, channel }))),
  ],
};

// ── a house's features and templates (5329) ───────────────────────────────

const WAKE_MEMBERS: unknown[] = [
  { wake: 'all' }, { wake: 'mentions' }, { wake: 'muted' }, { wake: 'Muted' }, { wake: 'x' }, { wake: '' }, { wake: null }, { wake: 5 },
  { wake: ['muted'] }, {}, KIND, GAST, null, undefined, 'ab', 'muted', 5, [], ['muted'],
];
const HIGH_ROLES: unknown[] = ['admin', 'founder', 'guest', 'Admin', 'admin ', 'Kind', '', null, undefined, 5, ['admin'], {}];
const WEB_POSTS: unknown[] = [
  { public: true, webPublic: true }, { public: true }, { webPublic: true }, { public: true, webPublic: false }, { public: 'true', webPublic: true },
  { public: true, webPublic: 1 }, { public: 1, webPublic: 1 }, { public: false, webPublic: true }, {},
  { id: 'p1', badge: 'event', text: 'Fest', public: true, webPublic: true, readRoles: ['Kind'] }, null, undefined, 'ab', 5, [],
];
const FSK_SPACES: unknown[] = [
  {}, { fsk: 0 }, { fsk: 6 }, { fsk: 12 }, { fsk: 14 }, { fsk: 16 }, { fsk: 18 }, { fsk: 21 }, { fsk: 7 }, { fsk: -1 }, { fsk: 99 },
  { fsk: '12' }, { fsk: 12.5 }, { fsk: null }, { fsk: true }, { fskLevels: [0, 6, 12] }, { fskLevels: [18], fsk: 0 }, { fskLevels: [12, 0, 12] },
  { fskLevels: [] }, { fskLevels: [], fsk: 16 }, { fskLevels: [14, 21] }, { fskLevels: '12', fsk: 6 }, { fskLevels: 12 }, { fskLevels: 14 },
  { fskLevels: ['12', 'x', 99, null] }, { fskLevels: null, fsk: 6 }, { fskLevels: {}, fsk: 12 }, { fskLevels: [true] },
  null, undefined, 'ab', 5, [],
];
const FEATURE_KEY_LISTS: unknown[][] = [
  [], ['rooms'], ['fsk', 'rooms', 'fsk'], ['wishes'], ['channels'], ['customRoles', 'publicVisibility'], ['x'], ['rooms', 'x', 'tasks'],
  ['5'], [5], [null], ['__proto__'], ['', 'news'],
  ['rooms', 'tasks', 'events', 'news', 'timetable', 'absence', 'fsk', 'publicVisibility', 'wishes'],
];
const TEMPLATE_IDS: unknown[] = ['family', 'school', 'club', 'work', 'government', 'community', 'custom', 'Family', 'x', '', 'toString', '__proto__', 'constructor', null, undefined, 5];
const GLOBAL_IDS: unknown[] = ['s1', 'space-ab12', '', 5, 0, null, undefined, true, ['a', 'b'], {}];
const room = (id: string) => ({ id, name: id, channels: [ch(`${id}-c`, ['Kind'], ['Kind'])] });
const CONTENT_SPACES: unknown[] = [
  { id: 's1' },
  { id: 's1', rooms: [room('r1')], posts: [{ id: 'p1', badge: 'event' }], fsk: 18, visibility: 'public' },
  { id: 's2', rooms: [], posts: [{ id: 'p2', badge: 'news' }], fskLevels: [0, 6, 12], visibility: 'private' },
  { posts: [{ badge: 'announcement' }, {}], fsk: 12 },
  { rooms: 'ab', posts: [null] },
  { rooms: 5, posts: 'ab', fsk: '12' },
  { rooms: null, posts: null, fskLevels: [18], visibility: null },
  { posts: [{ badge: 'Event' }, 5, 'x', [], { badge: 'news ' }], visibility: 'PUBLIC', fsk: 0 },
  { rooms: { length: 2 }, posts: {} },
  { rooms: { length: 0 }, posts: [], visibility: 'listed', fskLevels: [16, 18] },
  { rooms: [null, null], fskLevels: [] },
  null, undefined, 'ab', 5, [],
];
const CONTENT_KEYS: unknown[] = [
  'channels', 'customRoles', 'rooms', 'tasks', 'events', 'news', 'timetable', 'absence', 'fsk', 'publicVisibility', 'wishes',
  'x', '', 'Rooms', null, undefined,
];

const FEATURES: Scenario = {
  name: "a house's features and templates (memberWakePref, isHighRole, isEventOnWeb, spaceFskLevels, featuresFromKeys, featuresWithProtection, getTemplate, offered templates, templateCustomRoles, createGlobalChannel, featureHasContent)",
  steps: [
    ...WAKE_MEMBERS.map((member) => step('wakePref', { member })),
    ...HIGH_ROLES.map((role) => step('highRole', { role })),
    ...WEB_POSTS.map((post) => step('onWeb', { post })),
    ...FSK_SPACES.map((space) => step('fskLevels', { space })),
    ...FEATURE_KEY_LISTS.map((keys) => step('fromKeys', { keys })),
    ...FEATURE_KEY_LISTS.map((keys) => step('withProtection', { keys })),
    ...TEMPLATE_IDS.map((template) => step('template', { template })),
    step('offered', {}),
    ...TEMPLATE_IDS.map((template) => step('templateRoles', { template })),
    ...GLOBAL_IDS.map((spaceId) => step('globalChannel', { spaceId })),
    ...CONTENT_SPACES.flatMap((space) => CONTENT_KEYS.map((key) => step('hasContent', { space, key }))),
  ],
};

// ── the union merge with tombstones ────────────────────────────────────────

const tomb = (deviceId: string, removedAt: string) => ({ deviceId, removedAt });
const LOCAL_SPACE = { members: LOCAL, removedMembers: [tomb(X, PAST)] };
const roster = (local: unknown, incoming: unknown, founderId?: unknown, selfDeviceId?: unknown, opts?: unknown, now = T0) =>
  step('roster', { local, incoming, founderId, selfDeviceId, opts }, now);

const INC_NEW = [
  { ...FOUNDER, memberDevices: undefined, displayName: 'Gründer!', updatedAt: OLDER },
  { deviceId: A, displayName: 'Admin', role: 'Lehrer', roles: ['Lehrer', 'admin'], joinedAt: OLDEST, updatedAt: PAST, lastSeen: PAST },
  { deviceId: K, displayName: 'Kind alt', role: 'guest', updatedAt: OLDEST, joinedAt: PAST, lastSeen: NOW, wake: 'all', wakeAt: PAST, rewardAwards: [award('t9', 1)] },
  { deviceId: N, displayName: 'Neu', role: 'guest', joinedAt: PAST, updatedAt: PAST, wake: 'all', wakeAt: PAST },
];
const many2 = (n: number) => Array.from({ length: n }, (_, i) => tomb(`z${String(i).padStart(4, '0')}`, iso(T0 - (i + 1) * MIN)));

const ROSTER: Scenario = {
  name: 'the union merge with tombstones (mergeSpaceRoster)',
  steps: [
    // the union, each member's last writer, monotone stamps
    roster(LOCAL_SPACE, { members: INC_NEW, removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: INC_NEW, removedMembers: [] }, F, A, { wakeSenderDeviceId: N }),
    roster(LOCAL_SPACE, { members: INC_NEW, removedMembers: [] }, F, A, { wakeSenderDeviceId: K2 }),
    roster(LOCAL_SPACE, { members: INC_NEW, removedMembers: [] }, F, A, { wakeSenderDeviceId: F2 }),
    roster(LOCAL_SPACE, { members: INC_NEW, removedMembers: [] }, F, A, { wakeSenderDeviceId: '' }),
    roster(LOCAL_SPACE, { members: INC_NEW, removedMembers: [] }, F, A, { wakeSenderDeviceId: A, founderId: A }),
    roster(LOCAL_SPACE, { members: INC_NEW, removedMembers: [] }, undefined, undefined, { wakeSenderDeviceId: F2 }),
    roster(LOCAL_SPACE, { members: INC_NEW, removedMembers: [] }, F, A, 'opts'),
    roster(LOCAL_SPACE, { members: INC_NEW, removedMembers: [] }, F, A, { releasedFounderIds: [] }),
    // tombstones: a removal, a re-join, a tie, the guarded ones
    roster(LOCAL_SPACE, { members: [FOUNDER], removedMembers: [tomb(G, PAST)] }, F, A),
    roster(LOCAL_SPACE, { members: [FOUNDER], removedMembers: [tomb(G, OLDEST)] }, F, A),
    roster(LOCAL_SPACE, { members: [FOUNDER], removedMembers: [tomb(G, OLDER)] }, F, A),
    roster(LOCAL_SPACE, { members: [{ ...GAST, joinedAt: PAST, updatedAt: PAST }], removedMembers: [tomb(G, OLDER)] }, F, A),
    roster({ members: LOCAL, removedMembers: [tomb(G, PAST)] }, { members: [{ ...GAST, joinedAt: NOW, updatedAt: NOW }], removedMembers: [] }, F, A),
    roster({ members: LOCAL, removedMembers: [tomb(G, PAST)] }, { members: [{ ...GAST, joinedAt: OLDER, updatedAt: NOW }], removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [tomb(F, NOW), tomb(F2, NOW), tomb(A, NOW), tomb(A2, NOW)] }, F, A),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [tomb(F, NOW), tomb(F2, NOW), tomb(A, NOW), tomb(A2, NOW)] }, X, undefined),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [tomb(F, NOW), tomb(A, NOW)] }, A, undefined, { releasedFounderIds: [F] }),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [tomb(F, NOW), tomb(F2, NOW)] }, F, undefined, { releasedFounderIds: [F] }),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [tomb(F, NOW)] }, undefined, F, { releasedFounderIds: [F] }),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [tomb(K2, NOW)] }, F, A),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [tomb(K, NOW)] }, F, A),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [tomb(K, NOW)] }, F, K2),
    roster({ members: LOCAL, removedMembers: [tomb(F, NOW), tomb(A2, NOW), tomb(K2, PAST)] }, { members: [GAST], removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [tomb(G, FAR)] }, F, A),
    roster(LOCAL_SPACE, { members: [{ ...GAST, joinedAt: Y9999 }], removedMembers: [tomb(G, NOW)] }, F, A),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [tomb(G, Y9999)] }, F, A, undefined, T0 + 30 * MIN),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: many2(600) }, F, A),
    roster({ members: LOCAL, removedMembers: many2(450) }, { members: [GAST], removedMembers: many2(600).slice(200) }, F, A),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [tomb(G, 'kaputt'), tomb(K, '2026-10-21'), null, 'x', tomb('', NOW)] }, F, A),
    // an empty roster says nothing, its tombstones neither
    roster(LOCAL_SPACE, { members: [], removedMembers: [tomb(G, NOW), tomb(K, NOW)] }, F, A),
    roster(LOCAL_SPACE, { removedMembers: [tomb(G, NOW)] }, F, A),
    roster(LOCAL_SPACE, { members: null, removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: 5, removedMembers: [] }, F, A),
    roster({ removedMembers: [tomb(G, NOW)] }, { members: [], removedMembers: [] }, F, A),
    roster({}, { members: [GAST], removedMembers: [] }, F, A),
    roster({ members: LOCAL, removedMembers: [tomb(F, NOW), tomb(G, NOW)] }, { members: [], removedMembers: [] }, F, A),
    // forged stamps, proofs, bundles, child flags
    roster(LOCAL_SPACE, {
      members: [{ ...GAST, updatedAt: Y9999, joinedAt: FAR, lastSeen: Y9999, wake: 'muted', wakeAt: Y9999, alId: 'AL-G', alIdAt: Y9999, displayName: 'Ewig', displayNameAt: Y9999, memberDevices: devices(G, F), signalBundle: { k: 'x' }, deviceBundles: { [F]: {} }, is_child: true }],
      removedMembers: [],
    }, F, A),
    roster(LOCAL_SPACE, { members: [{ deviceId: N, role: 'guest', updatedAt: SOON, joinedAt: SOON, lastSeen: SOON, memberDevices: null, is_child: false }], removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: [{ deviceId: N, role: 'guest', alId: '  AL-N  ', alIdAt: PAST }, { deviceId: 'n2', alId: 'AL-N2', alIdAt: 'kaputt' }, { deviceId: 'n3', alId: 'bad id', alIdAt: PAST }, { deviceId: 'n4', alIdAt: PAST }, { deviceId: 'n5', alId: 'X'.repeat(40), alIdAt: PAST }] , removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: [{ deviceId: K, updatedAt: NOW, displayName: 'N'.repeat(300), displayNameAt: NOW, alId: 'A'.repeat(70), alIdAt: NOW }], removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: [{ deviceId: K, updatedAt: NOW, rewardAwards: BAD_AWARDS }], removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: [{ deviceId: K, updatedAt: OLDEST, lastSeen: NOW, joinedAt: NOW, wake: 'all', wakeAt: NOW, alId: 'AL-K3', alIdAt: NOW, displayName: 'K3', displayNameAt: NOW }], removedMembers: [] }, F, A, { wakeSenderDeviceId: K }),
    roster(LOCAL_SPACE, { members: [{ deviceId: K, updatedAt: OLDEST, wake: 'all', wakeAt: NOW }], removedMembers: [] }, F, A, { wakeSenderDeviceId: G }),
    roster(LOCAL_SPACE, { members: [{ deviceId: K, updatedAt: OLDER, role: 'admin', points: 1 }, { deviceId: K, updatedAt: PAST, role: 'guest' }], removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: [{ deviceId: K, updatedAt: 'kaputt' }], removedMembers: [] }, F, A),
    roster({ members: [{ deviceId: K, updatedAt: 'kaputt', x: 1 }] }, { members: [{ deviceId: K, y: 1 }], removedMembers: [] }, F, A),
    roster({ members: [{ deviceId: K, updatedAt: '2026-10-21' }] }, { members: [{ deviceId: K, updatedAt: '2026-10-21T00:00:00.000Z', y: 1 }], removedMembers: [] }, F, A),
    // the old sender: full replacement, founder and me kept, local tombstones still hold
    roster(LOCAL_SPACE, { members: [{ deviceId: K, role: 'guest', updatedAt: Y9999, lastSeen: Y9999, memberDevices: devices(K, X), is_child: true }, { deviceId: X, role: 'guest' }, { deviceId: N, role: 'guest' }] }, F, A),
    roster(LOCAL_SPACE, { members: [{ deviceId: K, role: 'guest' }] }, F, A),
    roster(LOCAL_SPACE, { members: [{ deviceId: K, role: 'guest' }] }, F, K2),
    roster(LOCAL_SPACE, { members: [{ deviceId: K, role: 'guest' }] }, undefined, undefined),
    roster(LOCAL_SPACE, { members: [{ deviceId: F2, role: 'guest' }] }, F, A),
    roster(LOCAL_SPACE, { members: [{ deviceId: K, role: 'guest' }] }, X, A, { releasedFounderIds: [F] }),
    roster(LOCAL_SPACE, {}, F, A),
    roster(LOCAL_SPACE, { members: [] }, F, A),
    roster({ members: LOCAL }, { members: [] }, F, A),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: 'x' }, F, A),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: { length: 0 } }, F, A),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: null }, F, A),
    roster({ members: LOCAL, removedMembers: [tomb(K, NOW), tomb(K2, NOW)] }, { members: [{ deviceId: K, role: 'guest', joinedAt: PAST }] }, F, A),
    roster(LOCAL_SPACE, { members: [{ deviceId: N, wake: 'muted', wakeAt: NOW }] }, F, A, { wakeSenderDeviceId: X }),
    roster(LOCAL_SPACE, { members: 'ab' }, F, A),
    roster(LOCAL_SPACE, { members: [null] }, F, A),
    // shapes the wire does not hold
    roster(null, { members: [], removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, null, F, A),
    roster({ members: 'ab', removedMembers: [] }, { members: [GAST], removedMembers: [] }, F, A),
    roster({ members: 'ab', removedMembers: [] }, { members: [GAST] }, F, A),
    roster({ members: 5 }, { members: [GAST], removedMembers: [] }, F, A),
    roster({ members: [null] }, { members: [GAST], removedMembers: [] }, F, A),
    roster({ members: [{ deviceId: K, roles: 'founder' }, { role: 'founder' }, { deviceId: 5, roles: ['founder'] }] }, { members: [GAST], removedMembers: [tomb(K, NOW), tomb('5', NOW)] }, F, A),
    roster({ members: [{ deviceId: K, memberDevices: { devices: 'ab' } }] }, { members: [GAST], removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: 'ab', removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: { length: 1 }, removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: [null], removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: ['ab', 5], removedMembers: [] }, F, A),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [] }, F, A, { releasedFounderIds: 'x' }),
    roster(LOCAL_SPACE, { members: [GAST], removedMembers: [] }, F, A, { releasedFounderIds: null }),
    roster({ members: 'ab' }, { members: [{ deviceId: K }], removedMembers: [] }, F, A, { wakeSenderDeviceId: X, founderId: F }),
    roster({ members: [{ deviceId: K, memberDevices: devices(K, K2) }, { deviceId: G, memberDevices: devices(G, K2) }] }, { members: [GAST], removedMembers: [tomb(K2, NOW)] }, F, A),
    roster({ members: [{ deviceId: G, joinedAt: OLDER }, { deviceId: G, joinedAt: NOW }] }, { members: [{ deviceId: N }], removedMembers: [tomb(G, PAST)] }, F, A),
    roster({ members: [{ deviceId: G, joinedAt: NOW }, { deviceId: G, joinedAt: OLDER }] }, { members: [{ deviceId: N }], removedMembers: [tomb(G, PAST)] }, F, A),
  ],
};

// ── which name a member shows (5330) ───────────────────────────────────────

// Hex ids: `isDeviceId` tells a name from an id by its form.
const N_ME = 'a1a1a1a1a1a1';
const N_SIB = 'b2b2b2b2b2b2';
const N_NICK = 'c3c3c3c3c3c3';
const N_CON = 'd4d4d4d4d4d4';
const N_HEXNICK = 'e5e5e5e5e5e5';
const N_X = 'f6f6f6f6f6f6';
const NAME_JWK = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' };
/** The stores the look-ups read: the page's identity (`me`), a further identity under `N_SIB`, two nicknames and a contact. */
const NAME_STORES: Record<string, string> = {
  aregoland_identity: JSON.stringify({ deviceId: N_ME, displayName: 'Ich', publicKeyJwk: NAME_JWK, privateKeyJwk: { ...NAME_JWK, d: 'd' }, createdAt: OLDEST }),
  aregoland_identity_keys_idB: JSON.stringify({ identityId: 'idB', deviceId: N_SIB, publicKeyJwk: NAME_JWK, privateKeyJwk: NAME_JWK, eudiHash: 'h', profileRoot: N_SIB }),
  aregoland_identities: JSON.stringify([{ id: 'idB', deviceIds: [N_SIB], nickname: 'Zweitprofil', alId: null, createdAt: '', updatedAt: '' }]),
  aregoland_contact_notes: JSON.stringify({ [N_NICK]: { nickname: ' Nicki ' }, [N_HEXNICK]: { nickname: N_HEXNICK } }),
  aregoland_contacts: JSON.stringify([{ deviceId: N_CON, displayName: 'Kontakt', publicKeyJwk: NAME_JWK, addedAt: OLDEST }]),
};
const NAME_MEMBERS: unknown[] = [
  { deviceId: N_NICK, displayName: 'Roster' }, { deviceId: N_NICK },
  { deviceId: N_CON, displayName: ' Roster ' }, { deviceId: N_CON, displayName: N_CON }, { deviceId: N_CON, displayName: '  ' },
  { deviceId: N_CON, displayName: 'AC-12-34' }, { deviceId: N_CON, displayName: '' }, { deviceId: N_CON, displayName: null },
  { deviceId: N_SIB }, { deviceId: N_SIB, displayName: 'R' }, { deviceId: N_SIB, displayName: N_X, alId: 'AL-S' },
  { deviceId: N_ME }, { deviceId: N_ME, displayName: 'Roster' },
  { deviceId: N_HEXNICK, displayName: 'R' }, { deviceId: N_HEXNICK },
  { deviceId: N_X, alId: ' AL-x ' }, { deviceId: N_X, alId: '  ' }, { deviceId: N_X, alId: '' }, { deviceId: N_X },
  { deviceId: N_X, displayName: 'ffffffffffff', alId: 'AL-1' }, { deviceId: N_X, displayName: 'ffffffffffffffffffffffff' },
  { deviceId: '', displayName: 'Leer' }, { deviceId: '' },
  { deviceId: N_CON, displayName: 5 }, { deviceId: N_X, alId: 5 }, { deviceId: N_CON, alId: 5 },
];
const NAMES: Scenario = {
  name: 'which name a house member shows (memberNameInfo)',
  steps: NAME_MEMBERS.map((member) => step('nameInfo', { member })),
};

export const SCENARIOS = [AWARDS, MEMBERS, REMOVED, NARROW, DEVICES, LOOKUP, ROLES, SIGHT, FEATURES, ROSTER, NAMES];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

/** The form `toISOString` writes, which the core reads itself (`sync/ask.rs` `iso_ms`). */
function coreReadsItself(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/.exec(s);
  if (!m) return false;
  const [mo, d, h, mi, se] = [m[2], m[3], m[4], m[5], m[6]].map(Number);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h <= 23 && mi <= 59 && se <= 59;
}

/** The template roles' name keys (their texts stay on the web, 4680b). */
const TEMPLATE_ROLE_KEYS = ['templateRole_teacher', 'templateRole_parent', 'templateRole_pupil', 'templateRole_coach', 'templateRole_member', 'templateRole_lead', 'templateRole_staff'];
type Templates = { id: string; defaultFeatures: unknown }[];
const OFFERED = (D: Record<string, unknown>): Templates => (typeof D.offeredTemplates === 'function' ? (D.offeredTemplates as () => Templates)() : (D.OFFERED_TEMPLATES as Templates));
let i18n: { t: (k: string) => string };
let loadRoomTasks: (id: string) => unknown[];
let loadIdentity: () => { deviceId: string } | null;
let localContactNickname: (id: string) => string;
let resolveKnownMemberName: (id: string, me: string) => string | null;
let ownIdentityForDevice: (id: string) => { displayName: string } | null;
let getEntriesBySpace: (id: string) => unknown[];
let getAbsencesBySpace: (id: string) => unknown[];
let spaceHasWishes: (id: string) => boolean;

async function rigOps() {
  const D = await import('../../../src/app/lib/spaces-domain');
  // The stores `featureHasContent` reads live in the cards module.
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  i18n = (await import('../../../src/i18n/i18n')).default as never;
  ({ loadRoomTasks } = await import('../../../src/app/lib/room-tasks') as never);
  ({ getEntriesBySpace } = await import('../../../src/app/lib/timetable') as never);
  ({ getAbsencesBySpace } = await import('../../../src/app/lib/member-absence') as never);
  ({ spaceHasWishes } = await import('../../../src/app/lib/space-wishes') as never);
  ({ loadIdentity } = await import('../../../src/app/auth/identity') as never);
  ({ localContactNickname, resolveKnownMemberName } = await import('../../../src/app/lib/app-helpers') as never);
  ({ ownIdentityForDevice } = await import('../../../src/app/lib/identities/haus-identity') as never);
  return async (st: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = st as Record<string, unknown>;
    const dates: Record<string, number | null> = {};
    const DateNow = Date as unknown as { parse: (s: unknown) => number };
    const realParse = DateNow.parse;
    DateNow.parse = (s: unknown) => {
      const ms = realParse.call(Date, s);
      const t = String(s);
      if (!coreReadsItself(t)) dates[t] = Number.isNaN(ms) ? null : ms;
      return ms;
    };
    const done = (ret: unknown) => ({ ret, extra: Object.keys(dates).length ? { dates } : {} });
    try {
      switch (st.op) {
        case 'awardsOnly': return done(text(D.mergeRewardAwardsOnly(val(a.existing) as never, val(a.incoming) as never)));
        case 'members': return done(text(D.mergeSpaceMembers(val(a.existing) as never, val(a.incoming) as never, val(a.opts) as never)));
        case 'sanitize': return done(text(D.sanitizeRemovedMembers(val(a.raw), val(a.nowMs) as number)));
        case 'add': return done(text(D.addRemovedMember(val(a.removed) as never, val(a.deviceId) as never, val(a.removedAt) as never)));
        case 'clear': return done(text(D.clearRemovedMember(val(a.removed) as never, val(a.deviceId) as never)));
        case 'deviceIds': return done(text(D.memberDeviceIds(val(a.member) as never)));
        case 'spaceDeviceIds': return done(text(D.spaceMemberDeviceIds(val(a.members) as never)));
        case 'hasDevice': return done(text(D.memberHasDevice(val(a.member) as never, val(a.deviceId) as never)));
        case 'find': return done(text(D.findSpaceMember(val(a.members) as never, val(a.deviceId) as never)));
        case 'isMemberDevice': return done(text(D.isSpaceMemberDevice(val(a.members) as never, val(a.deviceId) as never)));
        case 'samePerson': return done(text(D.isSameSpacePerson(val(a.members) as never, val(a.a) as never, val(a.b) as never)));
        case 'countAbsent': return done(text(D.countAbsentPeople(val(a.absences) as never, val(a.members) as never)));
        case 'awaitsFounder': return done(text(D.spaceAwaitsFounder(val(a.space) as never, val(a.myDeviceId) as never)));
        case 'roleList': return done(text(D.memberRoleList(val(a.member) as never)));
        case 'hasRole': return done(text(D.memberHasRole(val(a.member) as never, val(a.roleId) as never)));
        case 'addRole': return done(text(D.addMemberRole(val(a.member) as never, val(a.roleId) as never)));
        case 'removeRole': return done(text(D.removeMemberRole(val(a.member) as never, val(a.roleId) as never)));
        case 'setRole': return done(text(D.setMemberRole(val(a.member) as never, val(a.roleId) as never)));
        case 'dropped': return done(text(D.rolesDroppedBySet(val(a.member) as never, val(a.roleId) as never)));
        case 'needsConfirm': return done(text(D.assignNeedsConfirm(val(a.member) as never, val(a.roleId) as never)));
        case 'handover': return done(text(D.applyFounderHandover(val(a.members) as never, val(a.args) as never)));
        case 'renameRole': return done(text(D.renameRoleInSpace(val(a.space) as never, val(a.oldName) as never, val(a.newName) as never)));
        case 'removeRoleAll': return done(text(D.removeRoleFromSpace(val(a.space) as never, val(a.name) as never)));
        case 'seesSettings': return done(text(D.memberSeesAnySettings(val(a.member) as never, val(a.customRoles) as never)));
        case 'toggleFeature': return done(text(D.canToggleFeature(val(a.space) as never, val(a.member) as never)));
        case 'seeContent': return done(text(D.canSeeContent(val(a.role) as never, val(a.content) as never)));
        case 'seeChannel': return done(text(D.canSeeChannel(val(a.role) as never, val(a.channel) as never)));
        case 'writeChannel': return done(text(D.canWriteChannel(val(a.role) as never, val(a.channel) as never)));
        case 'wakePref': return done(text(D.memberWakePref(val(a.member) as never)));
        case 'highRole': return done(text(D.isHighRole(val(a.role) as never)));
        case 'onWeb': return done(text(D.isEventOnWeb(val(a.post) as never)));
        case 'fskLevels': return done(text(D.spaceFskLevels(val(a.space) as never)));
        case 'fromKeys': return done(text(D.featuresFromKeys(...(val(a.keys) as never[]))));
        case 'withProtection': return done(text(D.featuresWithProtection(...(val(a.keys) as never[]))));
        case 'template': {
          const t = D.getTemplate(val(a.template) as never);
          return done(text({ id: t.id, defaultFeatures: t.defaultFeatures }));
        }
        case 'offered': return done(text(OFFERED(D as unknown as Record<string, unknown>).map((t) => ({ id: t.id, defaultFeatures: t.defaultFeatures }))));
        case 'templateRoles': {
          let n = 0;
          const names = Object.fromEntries(TEMPLATE_ROLE_KEYS.map((k) => [k, i18n.t(`spaces.${k}`)]));
          return { ...done(text(D.templateCustomRoles(val(a.template) as never, () => `id-${n++}`))), extra: { names: j(names) } };
        }
        case 'globalChannel': return done(text(D.createGlobalChannel(val(a.spaceId) as never)));
        case 'hasContent': {
          const sp = val(a.space) as { id?: string } | null | undefined;
          // The stores outside card 6 the rule reads (web input, 5329): what they hold for this house.
          const id = sp && typeof sp === 'object' ? sp.id : undefined;
          const web = { roomTasks: j(loadRoomTasks(id as never).length), timetable: j(getEntriesBySpace(id as never).length), absences: j(getAbsencesBySpace(id as never).length), wishes: j(spaceHasWishes(id as never)) };
          return { ...done(text(D.featureHasContent(val(a.space) as never, val(a.key) as never))), extra: { web } };
        }
        case 'nameInfo': {
          // The stores the look-ups read stand only for this step (5330).
          const keys = Object.keys(NAME_STORES);
          const before = keys.map((k) => localStorage.getItem(k));
          for (const k of keys) localStorage.setItem(k, NAME_STORES[k]);
          try {
            const member = val(a.member) as { deviceId: string; displayName?: string; alId?: string };
            // What the web's look-ups give for this member (web input, 5330).
            const me = loadIdentity()?.deviceId;
            const id = (member as { deviceId?: string } | null)?.deviceId as string;
            const web = { nick: j(localContactNickname(id)), ownName: j(ownIdentityForDevice(id)?.displayName ?? null), known: j(resolveKnownMemberName(id, me ?? '')) };
            const extra = { web, me: me === undefined ? undefined : j(me), unknown: j(i18n.t('menschen.unknownLabel')) };
            try {
              return { ...done(text(D.memberNameInfo(member))), extra: { ...done(undefined).extra, ...extra } };
            } catch (e) {
              (st as Record<string, unknown>).web = web;
              Object.assign(st as Record<string, unknown>, { unknown: extra.unknown, ...(extra.me === undefined ? {} : { me: extra.me }) });
              throw e;
            }
          } finally {
            keys.forEach((k, i) => (before[i] === null ? localStorage.removeItem(k) : localStorage.setItem(k, before[i] as string)));
            // The name memo lasts to the next microtask: no step reads another's.
            await Promise.resolve();
          }
        }
        case 'narrow': return done(text(D.narrowMemberDevices(val(a.member) as never, new Set(val(a.removedDeviceIds) as string[]))));
        case 'roster': return done(text(D.mergeSpaceRoster(val(a.local) as never, val(a.incoming) as never, val(a.founderId) as never, val(a.selfDeviceId) as never, val(a.opts) as never)));
        default: throw new Error(`people vectors: no op ${st.op}`);
      }
    } catch (e) {
      // The dates a throwing call read are recorded too (the core asks them on its way).
      if (Object.keys(dates).length) (st as Record<string, unknown>).dates = dates;
      throw e;
    } finally {
      DateNow.parse = realParse;
    }
  };
}

export async function build() {
  // `Date.parse` reads a text like "5" or "7" as LOCAL time (V8's legacy
  // parser), and `dates` records what it gave — so the zone is pinned, as in
  // circle-budget.ts, or the gate (UTC) writes other numbers than a desk in Berlin.
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  try {
    return await buildInZone();
  } finally {
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

async function buildInZone() {
  return withRig('house-sync-roster-4007a', [], async (rig) => {
    const op = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, op);
    return {
      note: 'Card 6 house sync roster (4007a): every step is one web function with its arguments as JSON text (absent = undefined) and its answer ret (JSON text, or the error it threw); removedDeviceIds (a set) as a list; dates = Date.parse of every text the call read that is not in the toISOString form (null = NaN).',
      sources: ['src/app/lib/spaces-domain.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-sync-roster', [
    ['no malformed list threw', (s) => throws(s)],
    ['no tombstone removed a member', (s) => s.op === 'roster' && typeof s.ret === 'string' && !s.ret.includes(`"deviceId":"${G}","displayName"`) && s.ret.includes(`"removedMembers":[{"deviceId":"${G}"`)],
    ['no award was merged', (s) => s.op === 'awardsOnly' && typeof s.ret === 'string' && s.ret.endsWith('"changed":true}')],
    ['no role was renamed', (s) => s.op === 'renameRole' && typeof s.ret === 'string' && s.ret.includes('"Kinder"')],
    ['no founder was handed over', (s) => s.op === 'handover' && typeof s.ret === 'string' && s.ret.includes(`"deviceId":"${A}","displayName":"Admin","role":"founder","roles":["founder"]`)],
  ]);
}
