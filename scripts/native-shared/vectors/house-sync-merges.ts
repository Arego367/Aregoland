/**
 * House sync merges vectors (N2, 4007a; card 6 part 2b „sync payload,
 * merges"): how a received house state is taken in — the posts
 * (`mergeSpacePosts`), the reports (`mergeIncomingReports`), the channels
 * (`mergeSpaceChannels`, `laterChannelActivity`, and the activity-only merges
 * `mergeChannelActivityOnly` / `mergeRoomChannelActivityOnly`), the rooms
 * (`mergeSpaceRooms`), and which channels and rooms a received sync may
 * delete here (`listDeletionGate`, `channelsRemovedBySync`,
 * `syncLeavesDeletionsOpen`) — written by the web app's own functions in
 * `spaces-domain.ts`.
 *
 * Same harness as `people.ts`: every step is one web function with its
 * arguments as JSON text (absent = `undefined`) and its answer `ret` (JSON
 * text, or the error it threw). `nowMs` crosses as the adapter hands it: a
 * number's JSON, `NaN`/`±Infinity` as the text `"NaN"`/`"Infinity"`/
 * `"-Infinity"`; for the `args` ops (`removed`, `leaves`) `args` is the
 * object's JSON and `nowMs` stands beside it only when `args.nowMs` is a
 * number. `dates` is what `Date.parse` gave for every text the call read
 * that is not in the form `toISOString` writes (text → ms, `null` = NaN).
 * Since 4007a these functions are adapters over the core, so writing this
 * file runs the core — the committed file is the web app's behaviour from
 * before the switch, which the core must keep
 * (`core/tests/vectors_house_sync_merges.rs`).
 */
import { type Scenario, type Step, T0, MIN, DAY, j, play, problemsOf, text, throws, withRig } from './people';

const iso = (ms: number) => new Date(ms).toISOString();

const F = 'dev-founder';
const F2 = 'dev-founder-pc';
const A = 'dev-admin';
const K = 'dev-kind';
const K2 = 'dev-kind-tablet';
const G = 'dev-gast';
const M = 'dev-mitglied';
const X = 'dev-fremd';

const NOW = iso(T0);
const PAST = iso(T0 - DAY);
const OLDER = iso(T0 - 2 * DAY);
const OLDEST = iso(T0 - 10 * DAY);
const SOON = iso(T0 + 4 * MIN); // inside the 5-minute skew
const FAR = iso(T0 + 10 * MIN); // beyond it
const Y9999 = '9999-12-31T23:59:59.999Z';

/** A value with a `__proto__` member of its own, as `JSON.parse` makes it. */
const proto = (t: string) => JSON.parse(t);
/** An object whose `toString` is its own (not callable): `String(v)` throws. */
const noString = proto('{"toString": 1, "x": 1}');

const devices = (...ids: string[]) => ({ accountId: 'acc', proof: 'sig', devices: ids.map((deviceId) => ({ deviceId, label: deviceId })) });
const MEMBERS = [
  { deviceId: F, role: 'founder', roles: ['founder'], memberDevices: devices(F, F2) },
  { deviceId: A, role: 'admin', roles: ['admin'] },
  { deviceId: K, role: 'guest', roles: ['guest', 'Kind'], memberDevices: devices(K, K2) },
  { deviceId: G, role: 'guest' },
  { deviceId: M, role: 'Mitglied', roles: ['Mitglied', 'Lehrer'] },
];

/** The adapter's `nowMs`: a number's JSON, the non-finite ones as text. */
const nowText = (n: unknown): string | undefined => {
  if (n === undefined) return undefined;
  if (typeof n === 'number' && !Number.isFinite(n)) return JSON.stringify(String(n));
  return j(n);
};
const nowOf = (t: unknown): unknown => {
  if (t === undefined) return undefined;
  const v = JSON.parse(t as string);
  return v === 'NaN' ? NaN : v === 'Infinity' ? Infinity : v === '-Infinity' ? -Infinity : v;
};

const step = (op: string, args: Record<string, unknown>, now = T0): Step => {
  const out: Step = { op, now };
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined) continue;
    out[k] = k === 'nowMs' ? nowText(v) : j(v);
  }
  return out;
};
/** A step of an `args` op: `nowMs` beside the args when it is a number. */
const argsStep = (op: string, args: unknown, now = T0): Step => {
  const out: Step = { op, now };
  if (args !== undefined) out.args = j(args);
  const n = (args as { nowMs?: unknown } | null | undefined)?.nowMs;
  if (typeof n === 'number') out.nowMs = nowText(n);
  return out;
};

// ── posts ──────────────────────────────────────────────────────────────────

const c = (id: unknown, createdAt?: unknown, extra: Record<string, unknown> = {}) => ({ id, authorId: F, text: `c-${String(id)}`, ...(createdAt === undefined ? {} : { createdAt }), ...extra });
const post = (id: unknown, createdAt?: unknown, extra: Record<string, unknown> = {}) => ({ id, authorId: F, title: `p-${String(id)}`, createdAt, ...extra });

const P1 = post('p1', OLDEST, { upvotes: [F, A], comments: [c('c1', OLDEST), c('c2', PAST)], rsvp: { [F]: 'yes' }, pinned: false });
const P2 = post('p2', OLDER, { upvotes: [G], comments: [c('c3', OLDER)] });
const P2R = post('p2', OLDER, { title: 'p2 neu', upvotes: [G, K, F], comments: [c('c4', PAST), c('c3', NOW, { text: 'anders' })], rsvp: { [K]: 'no' }, pinned: true });
const P3 = post('p3', PAST, { public: true });
const P1R = post('p1', OLDEST, { upvotes: [M], comments: [c('c5', OLDER), c('c0')], rsvp: { [F]: 'no', [A]: 'yes' } });

const many = (n: number, prefix: string, stamp: (i: number) => unknown) => Array.from({ length: n }, (_, i) => post(`${prefix}${i}`, stamp(i)));

const POSTS: Scenario = {
  name: 'the posts (mergeSpacePosts)',
  steps: [
    step('posts', { local: [P1, P2], remote: [P2R, P3] }),
    step('posts', { local: [P1, P2], remote: [P1R] }),
    step('posts', { local: [P1, P2], remote: [P1R, P1R] }),
    step('posts', { local: [P2R], remote: [P2] }),
    step('posts', { local: [P1, P2], remote: [] }),
    step('posts', { local: [P1, P2] }),
    step('posts', { local: [P1, P2], remote: null }),
    step('posts', { local: [P1, P2], remote: '' }),
    step('posts', { local: [P1, P2], remote: { length: 0 } }),
    step('posts', { local: [P1, P2], remote: 0 }),
    step('posts', { remote: [P3, P1] }),
    step('posts', { local: null, remote: [P3, P1] }),
    step('posts', {}),
    step('posts', { local: 'abc', remote: [] }),
    step('posts', { local: 'ab', remote: [P3] }),
    step('posts', { local: 5, remote: [P3] }),
    step('posts', { local: { x: 1 }, remote: [P3] }),
    step('posts', { local: [P1], remote: 5 }),
    step('posts', { local: [P1], remote: { length: 1 } }),
    step('posts', { local: [P1], remote: 'xy' }),
    step('posts', { local: [P1], remote: [null] }),
    step('posts', { local: [null], remote: [P1] }),
    step('posts', { local: [P1], remote: [5, true] }),
    step('posts', { local: ['ab', 7], remote: [P1, 'cd'] }),
    // ids: none, numbers vs texts, objects, duplicates
    step('posts', { local: [{ title: 'a', createdAt: OLDER }], remote: [{ title: 'b', createdAt: PAST, upvotes: ['x'] }] }),
    step('posts', { local: [post(1, OLDER, { upvotes: ['a'] })], remote: [post('1', PAST), post(1, OLDEST, { upvotes: ['b'] })] }),
    step('posts', { local: [post({ o: 1 }, OLDER)], remote: [post({ o: 1 }, PAST)] }),
    step('posts', { local: [post(null, OLDER, { upvotes: ['a'] })], remote: [post(null, PAST, { upvotes: ['b'] })] }),
    step('posts', { local: [post('', OLDER, { upvotes: ['a'] })], remote: [post('', PAST, { upvotes: ['b'] })] }),
    step('posts', { local: [], remote: [post('d', OLDER, { a: 1 }), post('d', PAST, { b: 2 }), post('d', OLDEST, { a: 3, upvotes: ['z'] })] }),
    step('posts', { local: [post('__proto__', OLDER)], remote: [post('__proto__', PAST, { upvotes: ['u'] })] }),
    step('posts', { local: [post('p', OLDER, { upvotes: ['a', 'b', 'a'] })], remote: [post('p', OLDER, { upvotes: ['b', 'c', 'c'] })] }),
    step('posts', { local: [post('p', OLDER, { upvotes: 'abca' })], remote: [post('p', OLDER, { upvotes: 'bd' })] }),
    step('posts', { local: [post('p', OLDER, { upvotes: [{ d: 1 }, 1, '1', null] })], remote: [post('p', OLDER, { upvotes: [{ d: 1 }, 1, null, true] })] }),
    step('posts', { local: [post('p', OLDER, { upvotes: 5 })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER)], remote: [post('p', OLDER, { upvotes: { a: 1 } })] }),
    step('posts', { local: [post('p', OLDER, { upvotes: null, comments: null, rsvp: null })], remote: [post('p', OLDER, { upvotes: null, comments: null, rsvp: null })] }),
    // comments: union, order, broken entries
    step('posts', { local: [post('p', OLDER, { comments: [c('b', PAST), c('a', OLDER), c('x')] })], remote: [post('p', OLDER, { comments: [c('a', NOW), c('c', OLDEST), c('d', '')] })] }),
    step('posts', { local: [post('p', OLDER, { comments: [c('a', 'z'), c('b', 'Z'), c('c', 'a'), c('d', 'A'), c('e', '10'), c('f', '9'), c('g', 'a b'), c('h', 'a-b'), c('i', 'ab')] })], remote: [post('p', OLDER, { comments: [c('j', '_'), c('k', '.'), c('l', ' ')] })] }),
    step('posts', { local: [post('p', OLDER, { comments: [c('a', PAST), c('b', PAST), c('c', PAST)] })], remote: [post('p', OLDER, { comments: [c('d', PAST), c('e', OLDER)] })] }),
    step('posts', { local: [post('p', OLDER, { comments: [null] })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER)], remote: [post('p', OLDER, { comments: [c('a', PAST), null] })] }),
    step('posts', { local: [post('p', OLDER, { comments: 'ab' })], remote: [post('p', OLDER, { comments: [c('a', PAST)] })] }),
    step('posts', { local: [post('p', OLDER, { comments: 5 })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER, { comments: [c('a', 5)] })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER, { comments: [c('a', 5), c('b', PAST)] })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER, { comments: [c('a', PAST), c('b', 5)] })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER, { comments: [c('a', PAST), c('b', { x: 1 })] })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER, { comments: [c('a', PAST), c('b', noString)] })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER, { comments: [c('a', PAST), c('b', ['x', null, 1])] })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER, { comments: [c('a', PAST), c('b', null)] })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER, { comments: [c(1, PAST), c('1', OLDER)] })], remote: [post('p', OLDER, { comments: [c(1, NOW), c(undefined, OLDEST), c(undefined, NOW)] })] }),
    step('posts', { local: [post('p', OLDER, { comments: [c({ o: 1 }, PAST)] })], remote: [post('p', OLDER, { comments: [c({ o: 1 }, OLDER)] })] }),
    step('posts', { local: [post('p', OLDER, { comments: ['ab', 7] })], remote: [post('p', OLDER, { comments: [c('a', PAST)] })] }),
    // rsvp
    step('posts', { local: [post('p', OLDER, { rsvp: { b: 'yes', 2: 'no' } })], remote: [post('p', OLDER, { rsvp: { a: 'no', 1: 'yes', b: 'maybe' } })] }),
    step('posts', { local: [post('p', OLDER, { rsvp: { a: 'yes' } })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER)], remote: [post('p', OLDER, { rsvp: { a: 'yes' } })] }),
    step('posts', { local: [post('p', OLDER, { rsvp: 'ab' })], remote: [post('p', OLDER, { rsvp: ['x', 'y', 'z'] })] }),
    step('posts', { local: [post('p', OLDER, { rsvp: 5 })], remote: [post('p', OLDER, { rsvp: true })] }),
    step('posts', { local: [post('p', OLDER, { rsvp: '' })], remote: [post('p', OLDER, { rsvp: 0 })] }),
    step('posts', { local: [post('p', OLDER, { rsvp: proto('{"__proto__": {"x": 1}, "a": "yes"}') })], remote: [post('p', OLDER, { rsvp: { b: 'no' } })] }),
    step('posts', { local: [post('p', OLDER, { rsvp: {} })], remote: [post('p', OLDER)] }),
    step('posts', { local: [post('p', OLDER, { upvotes: ['a'] })], remote: [{ ...post('p', OLDER), rsvp: { x: 'yes' }, upvotes: ['b'], comments: [c('k', PAST)], z: 1 }] }),
    step('posts', { local: [post('p', OLDER)], remote: [proto('{"__proto__": {"x": 1}, "id": "p", "createdAt": "2026-10-20T12:00:00.000Z", "upvotes": ["u"]}')] }),
    step('posts', { local: ['pq'], remote: [{ title: 'kein id' }] }),
    step('posts', { local: [post('p', OLDER)], remote: ['ab'] }),
    // the order of the result: newest first, missing stamps last
    step('posts', { local: [post('a', OLDEST), post('b'), post('c', NOW)], remote: [post('d', PAST), post('e', '')] }),
    step('posts', { local: [post('a', OLDEST), post('b', 5)], remote: [post('d', PAST)] }),
    step('posts', { local: [post('a', 5)], remote: [post('d', PAST)] }),
    step('posts', { local: [post('a', 5)], remote: [post('a', 6)] }),
    step('posts', { local: [post('a', PAST), post('b', { x: 1 })], remote: [post('d', OLDER)] }),
    step('posts', { local: [post('a', PAST), post('b', noString)], remote: [post('d', OLDER)] }),
    step('posts', { local: [post('a', PAST), post('b', [1, [2, null]])], remote: [post('d', OLDER)] }),
    step('posts', { local: [post('a', PAST), post('b', null)], remote: [post('d', OLDER), post('e', true)] }),
    step('posts', { local: [post('a', PAST), post('b', 'kaputt'), post('c', '2026-10-21')], remote: [post('d', '2026-10-21T12:00:00Z')] }),
    step('posts', { local: many(40, 'x', (i) => iso(T0 - (i % 7) * DAY)), remote: many(40, 'y', (i) => iso(T0 - (i % 5) * MIN)) }),
    step('posts', { local: many(70, 'z', (i) => (i % 3 === 0 ? PAST : i % 3 === 1 ? OLDER : NOW)), remote: [post('z5', OLDEST, { upvotes: ['k'] })] }),
  ],
};

// ── reports ────────────────────────────────────────────────────────────────

const rep = (id: unknown, targetRoleId?: unknown, extra: Record<string, unknown> = {}) => ({ id, spaceId: 's1', reporterId: G, ...(targetRoleId === undefined ? {} : { targetRoleId }), preview: `r-${String(id)}`, ...extra });
const R1 = rep('r1', 'admin');
const R2 = rep('r2', 'Kind');
const R3 = rep('r3', 'Lehrer');
const R4 = rep('r4', 'founder');

const REPORTS: Scenario = {
  name: 'the reports (mergeIncomingReports)',
  steps: [
    ...[F, F2, A, K, K2, G, M, X, '', undefined, null, 5].map((me) => step('reports', { local: [R1], remote: [R2, R3, R4, rep('r1', 'Kind', { preview: 'anders' })], myDeviceId: me, members: MEMBERS })),
    step('reports', { local: [R1, R2], remote: [R3], myDeviceId: A }),
    step('reports', { local: [R1, R2], remote: [R3], myDeviceId: A, members: null }),
    step('reports', { local: [R1, R2], remote: [R3], myDeviceId: A, members: [] }),
    step('reports', { local: [R1, R2], remote: [R3], myDeviceId: A, members: 'ab' }),
    step('reports', { local: [R1, R2], remote: [R3], myDeviceId: A, members: [null] }),
    step('reports', { local: [R1, R2], remote: [R3], myDeviceId: A, members: [{ deviceId: A, roles: 'xadminx' }] }),
    step('reports', { local: [R1, R2], remote: [R3], myDeviceId: A, members: [{ deviceId: A, roles: [], role: 'Lehrer' }] }),
    step('reports', { local: [R1, R2], remote: [R3], myDeviceId: A, members: [{ deviceId: A }] }),
    step('reports', { local: [R1, R2], remote: [R3], myDeviceId: A, members: [{ deviceId: A, roles: 5 }] }),
    step('reports', { local: [rep('a'), rep('b', null), rep('c', '')], remote: [rep('d'), rep('e', 'admin')], myDeviceId: A, members: MEMBERS }),
    step('reports', { local: [rep('a'), rep('b', null)], remote: [rep('d', 'guest')], myDeviceId: G, members: [{ deviceId: G, roles: [null, 'guest'] }] }),
    step('reports', { local: [rep('a', null)], remote: [], myDeviceId: G, members: [{ deviceId: G, roles: [null] }] }),
    // shapes
    step('reports', { local: [R1], remote: { id: 'x' }, myDeviceId: A, members: MEMBERS }),
    step('reports', { local: [R1], remote: 'abc', myDeviceId: A, members: MEMBERS }),
    step('reports', { local: [R1], myDeviceId: A, members: MEMBERS }),
    step('reports', { local: [R1], remote: null, myDeviceId: A, members: MEMBERS }),
    step('reports', { remote: [R1], myDeviceId: A, members: MEMBERS }),
    step('reports', { local: null, remote: [R1], myDeviceId: A, members: MEMBERS }),
    step('reports', { local: 'ab', remote: [R1], myDeviceId: A, members: MEMBERS }),
    step('reports', { local: 5, remote: [R1], myDeviceId: A, members: MEMBERS }),
    step('reports', { local: { id: 'r1' }, remote: [R1], myDeviceId: A, members: MEMBERS }),
    step('reports', { local: [null, 5, 'x', { id: 7 }, R1], remote: [null, 0, '', 'r9', { id: 9, targetRoleId: 'admin' }, { targetRoleId: 'admin' }, R1, R4, R4], myDeviceId: A, members: MEMBERS }),
    step('reports', { local: [R1, rep('r1', 'founder')], remote: [rep('r1', 'admin')], myDeviceId: F, members: MEMBERS }),
    step('reports', { local: [], remote: [rep('__proto__', 'admin'), proto('{"__proto__": {"targetRoleId": "admin"}, "id": "rp"}'), rep('constructor', 'admin')], myDeviceId: A, members: MEMBERS }),
    step('reports', { local: [], remote: [rep('long', 'admin', { preview: 'x'.repeat(5000) })], myDeviceId: A, members: MEMBERS }),
    step('reports', { local: [], remote: [rep('s1', 'Kind')], myDeviceId: K2, members: [{ deviceId: K, roles: ['Kind'], memberDevices: devices(K, K2) }, { deviceId: K2, roles: ['guest'] }] }),
    step('reports', { local: [], remote: [rep('s1', 'Kind')], myDeviceId: K2, members: [{ deviceId: K, roles: ['Kind'], memberDevices: { devices: 'ab' } }] }),
    step('reports', { local: [], remote: [rep('s1', 'Kind')], myDeviceId: K2, members: [{ deviceId: K, roles: ['Kind'], memberDevices: { devices: [null] } }] }),
    step('reports', { local: [], remote: [rep('s1', 'Kind')], myDeviceId: { d: 1 }, members: MEMBERS }),
  ],
};

// ── channels ───────────────────────────────────────────────────────────────

const ch = (id: unknown, extra: Record<string, unknown> = {}) => ({ id, name: `#${String(id)}`, ...extra });
const CH1 = ch('c1', { readRoles: ['admin'], unreadCount: 3, lastMessage: 'hallo', lastMessageTime: PAST, createdAt: OLDEST });
const CH2 = ch('c2', { isGlobal: true, unreadCount: 0, lastMessageTime: OLDER, createdAt: OLDEST });
const NOWS = [undefined, T0, T0 + DAY, T0 - DAY, 0, null, NaN, Infinity, true, -1];

const CHANNELS: Scenario = {
  name: 'the channels (mergeSpaceChannels)',
  steps: [
    step('channels', { local: [CH1, CH2], remote: [ch('c1', { readRoles: ['Lehrer'], unreadCount: 99, lastMessage: 'fremd', lastMessageTime: NOW, name: 'neu' }), ch('c3', { lastMessage: 'x', lastMessageTime: SOON, unreadCount: 7 })] }),
    ...NOWS.map((n) => step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: FAR }), ch('c4', { lastMessageTime: FAR }), ch('c5', { lastMessageTime: Y9999 })], nowMs: n })),
    ...NOWS.map((n) => step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: OLDER }), ch('c4', { lastMessageTime: OLDEST })], nowMs: n })),
    step('channels', { local: [CH1, CH2], remote: [] }),
    step('channels', { local: [CH1, CH2] }),
    step('channels', { local: [CH1, CH2], remote: null }),
    step('channels', { local: [CH1], remote: { length: 0 } }),
    step('channels', { remote: [CH1] }),
    step('channels', { local: null, remote: [CH1] }),
    step('channels', { local: 'ab', remote: [CH2] }),
    step('channels', { local: 'ab', remote: [] }),
    step('channels', { local: 5, remote: [CH2] }),
    step('channels', { local: [CH1], remote: 5 }),
    step('channels', { local: [CH1], remote: 'xy' }),
    step('channels', { local: [CH1], remote: { 0: CH1, length: 1 } }),
    step('channels', { local: [CH1], remote: [null] }),
    step('channels', { local: [null], remote: [CH1] }),
    step('channels', { local: [CH1], remote: [5, true, 'ab'] }),
    // stamps on the line
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: '2026-10-22' })] }),
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: 'Wed, 21 Oct 2026 11:30:00 GMT' })] }),
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: 'kaputt' })] }),
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: 'x'.repeat(41) })] }),
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: `${NOW}                ` })] }),
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: `${NOW}                 ` })] }),
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: T0 })] }),
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: null })] }),
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: { x: 1 } })] }),
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: '' })] }),
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: PAST })] }),
    step('channels', { local: [CH1], remote: [ch('c1', { lastMessageTime: '1960-01-01T00:00:00.000Z' })] }),
    step('channels', { local: [ch('c1', { lastMessageTime: 'kaputt' })], remote: [ch('c1', { lastMessageTime: OLDEST })] }),
    step('channels', { local: [ch('c1', { lastMessageTime: 5 })], remote: [ch('c1', { lastMessageTime: OLDEST })] }),
    step('channels', { local: [ch('c1', { lastMessageTime: T0 })], remote: [ch('c1', { lastMessageTime: OLDEST })] }),
    step('channels', { local: [ch('c1', { lastMessageTime: { x: 1 } })], remote: [ch('c1', { lastMessageTime: OLDEST })] }),
    step('channels', { local: [ch('c1', { lastMessageTime: noString })], remote: [ch('c1', { lastMessageTime: OLDEST })] }),
    step('channels', { local: [ch('c1', { lastMessageTime: noString })], remote: [ch('c1', { lastMessageTime: 'kaputt' })] }),
    step('channels', { local: [ch('c1', { lastMessageTime: [NOW] })], remote: [ch('c1', { lastMessageTime: OLDEST })] }),
    step('channels', { local: [ch('c1', { lastMessageTime: FAR })], remote: [ch('c1', { lastMessageTime: Y9999 })] }),
    step('channels', { local: [ch('c1', { lastMessageTime: Y9999 })], remote: [ch('c1', { lastMessageTime: NOW })] }),
    step('channels', { local: [ch('c1', { lastMessageTime: '' })], remote: [ch('c1', { lastMessageTime: OLDEST })] }),
    step('channels', { local: [ch('c1')], remote: [ch('c1', { lastMessageTime: '+020000-01-01T00:00:00.000Z' })], nowMs: 3e14 }),
    step('channels', { local: [ch('c1')], remote: [ch('c1', { lastMessageTime: '+020000-01-01T00:00:00.000Z' })], nowMs: -7e13 }),
    step('channels', { local: [ch('c1')], remote: [ch('c1', { lastMessageTime: NOW })], nowMs: -7e13 }),
    // unreadCount, preview, ids, duplicates
    step('channels', { local: [], remote: [ch('n1', { unreadCount: '5' }), ch('n2', { unreadCount: null }), ch('n3', { unreadCount: -2.5 }), ch('n4', { unreadCount: 1e300 }), ch('n5')] }),
    step('channels', { local: [ch('c1', { unreadCount: 'x', lastMessage: { t: 1 } })], remote: [ch('c1', { unreadCount: 4, lastMessage: 'wire' })] }),
    step('channels', { local: [], remote: [ch('d', { a: 1 }), ch('d', { lastMessageTime: PAST, b: 2, lastMessage: 'w' }), ch('d', { lastMessageTime: OLDER, unreadCount: 9, a: 3 })] }),
    step('channels', { local: [ch('d', { a: 1 })], remote: [ch('d', { lastMessageTime: PAST, b: 2 }), ch('d', { c: 3 })] }),
    step('channels', { local: [ch('d', { a: 1, unreadCount: 2 })], remote: [ch('d', { b: 2 }), ch('d', { lastMessageTime: NOW, c: 3 })] }),
    step('channels', { local: [ch(1), ch('1')], remote: [ch(1, { x: 1 }), ch({ o: 1 }), ch({ o: 1 }), ch(null), ch(null, { y: 2 })] }),
    step('channels', { local: [{ name: 'ohne' }], remote: [{ name: 'auch ohne', lastMessageTime: PAST }] }),
    step('channels', { local: [ch('__proto__', { a: 1 })], remote: [ch('__proto__', { b: 1 }), proto('{"__proto__": {"x": 1}, "id": "pp", "lastMessage": "w"}')] }),
    step('channels', { local: [CH1], remote: [{ ...ch('c1'), lastMessage: undefined, unreadCount: undefined }] }),
    step('channels', { local: ['ab'], remote: [{ id: undefined, name: 'u' }] }),
    step('channels', { local: [CH1], remote: ['xy'] }),
  ],
};

const LATER: Scenario = {
  name: 'the later activity stamp (laterChannelActivity)',
  steps: [
    ...NOWS.map((n) => step('later', { local: PAST, incoming: FAR, nowMs: n })),
    ...NOWS.map((n) => step('later', { local: NOW, incoming: SOON, nowMs: n })),
    step('later', { incoming: NOW }),
    step('later', { local: NOW }),
    step('later', { local: NOW, incoming: NOW }),
    step('later', { local: PAST, incoming: OLDER }),
    step('later', { local: 'kaputt', incoming: OLDER }),
    step('later', { local: '', incoming: OLDER }),
    step('later', { local: null, incoming: OLDER }),
    step('later', { local: null, incoming: 'kaputt' }),
    step('later', { local: 7, incoming: OLDER }),
    step('later', { local: { x: 1 }, incoming: OLDER }),
    step('later', { local: noString, incoming: OLDER }),
    step('later', { local: noString, incoming: 'kaputt' }),
    step('later', { local: Y9999, incoming: Y9999 }),
    step('later', { local: FAR, incoming: Y9999 }),
    step('later', { local: SOON, incoming: Y9999 }),
    step('later', { local: PAST, incoming: '2026-10-21T13:00:00Z' }),
    step('later', { local: PAST, incoming: '2026-10-21' }),
    step('later', { local: PAST, incoming: 'Wed, 21 Oct 2026 11:30:00 GMT' }),
    step('later', { local: PAST, incoming: 'x'.repeat(40) }),
    step('later', { local: PAST, incoming: 5 }),
    step('later', { local: PAST, incoming: ['2026-10-21'] }),
    step('later', { local: PAST, incoming: '0' }),
    step('later', { local: PAST, incoming: '-271821-04-20T00:00:00.000Z' }),
    step('later', { local: PAST, incoming: '+275760-09-13T00:00:00.000Z' }),
    step('later', { local: PAST, incoming: '+275760-09-13T00:00:00.001Z' }),
    step('later', { local: PAST, incoming: '+020000-01-01T00:00:00.000Z', nowMs: 3e14 }),
    step('later', { local: '+020000-01-01T00:00:00.000Z', incoming: '+030000-01-01T00:00:00.000Z', nowMs: 1e15 }),
    step('later', { local: PAST, incoming: '0001-01-01T00:00:00.000Z', nowMs: -62e12 }),
    step('later', { local: PAST, incoming: NOW, nowMs: -62.2e12 }),
  ],
};

const ACTIVITY: Scenario = {
  name: 'the activity-only merges (mergeChannelActivityOnly, mergeRoomChannelActivityOnly)',
  steps: [
    step('activity', { local: [CH1, CH2], remote: [ch('c1', { lastMessageTime: NOW, readRoles: [], name: 'forged' }), ch('c2', { lastMessageTime: OLDEST }), ch('c9', { lastMessageTime: NOW })] }),
    ...NOWS.map((n) => step('activity', { local: [CH1, CH2], remote: [ch('c1', { lastMessageTime: FAR }), ch('c2', { lastMessageTime: Y9999 })], nowMs: n })),
    step('activity', { local: [CH1], remote: [ch('c1', { lastMessageTime: PAST })] }),
    step('activity', { local: [CH1], remote: [ch('c1', { lastMessageTime: 'kaputt' })] }),
    step('activity', { local: [CH1], remote: [ch('c1')] }),
    step('activity', { local: [CH1], remote: [ch('c1', { lastMessageTime: NOW }), ch('c1', { lastMessageTime: OLDEST })] }),
    step('activity', { local: [CH1], remote: [ch('c1', { lastMessageTime: OLDEST }), ch('c1', { lastMessageTime: NOW })] }),
    step('activity', { local: [CH1, CH1], remote: [ch('c1', { lastMessageTime: NOW })] }),
    step('activity', { local: [ch('c1', { lastMessageTime: 5 })], remote: [ch('c1', { lastMessageTime: NOW })] }),
    step('activity', { local: [ch('c1', { lastMessageTime: noString })], remote: [ch('c1', { lastMessageTime: NOW })] }),
    step('activity', { local: [ch('c1', { lastMessageTime: noString })], remote: [ch('c1', { lastMessageTime: 7 })] }),
    step('activity', { local: [ch(5)], remote: [ch(5, { lastMessageTime: NOW }), ch('5', { lastMessageTime: NOW })] }),
    step('activity', { local: [ch('c1')], remote: [null, 'ab', 5, ch(7, { lastMessageTime: NOW }), ch('c1', { lastMessageTime: NOW })] }),
    step('activity', { local: [CH1], remote: [] }),
    step('activity', { local: [CH1] }),
    step('activity', { local: [CH1], remote: null }),
    step('activity', { local: [CH1], remote: 'ab' }),
    step('activity', { local: [CH1], remote: { length: 1 } }),
    step('activity', { local: [CH1], remote: 5 }),
    step('activity', { remote: [CH1] }),
    step('activity', { local: null, remote: [CH1] }),
    step('activity', { local: 'ab', remote: [CH1] }),
    step('activity', { local: 'ab', remote: [] }),
    step('activity', { local: { length: 1 }, remote: [CH1] }),
    step('activity', { local: [null], remote: [CH1] }),
    step('activity', { local: ['c1', 5], remote: [CH1] }),
    step('activity', { local: [ch('__proto__')], remote: [ch('__proto__', { lastMessageTime: NOW })] }),
    // rooms
    step('roomActivity', { local: [{ id: 'r1', name: 'R1', channels: [CH1, CH2] }, { id: 'r2', channels: [CH1] }, { id: 'r3' }], remote: [{ id: 'r1', channels: [ch('c1', { lastMessageTime: NOW, readRoles: [] })], memberIds: [X] }, { id: 'r3', channels: [ch('c1', { lastMessageTime: NOW })] }, { id: 'r9', channels: [] }] }),
    ...NOWS.map((n) => step('roomActivity', { local: [{ id: 'r1', channels: [CH1, CH2] }], remote: [{ id: 'r1', channels: [ch('c1', { lastMessageTime: FAR }), ch('c2', { lastMessageTime: Y9999 })] }], nowMs: n })),
    step('roomActivity', { local: [{ id: 'r1', channels: [CH1] }], remote: [{ id: 'r1', channels: [] }] }),
    step('roomActivity', { local: [{ id: 'r1' }], remote: [{ id: 'r1', channels: [] }] }),
    step('roomActivity', { local: [{ id: 'r1', channels: 'ab' }], remote: [{ id: 'r1', channels: [] }] }),
    step('roomActivity', { local: [{ id: 'r1', channels: 'ab' }], remote: [{ id: 'r1', channels: [CH1] }] }),
    step('roomActivity', { local: [{ id: 'r1', channels: [CH1] }], remote: [{ id: 'r1', channels: 'ab' }] }),
    step('roomActivity', { local: [{ id: 'r1', channels: [CH1] }], remote: [{ id: 'r1', channels: null }] }),
    step('roomActivity', { local: [{ id: 'r1', channels: [CH1] }], remote: [{ id: 'r1', channels: [ch('c1', { lastMessageTime: NOW })] }, { id: 'r1', channels: [ch('c1', { lastMessageTime: OLDER })] }] }),
    step('roomActivity', { local: [{ id: 'r1', channels: [CH1] }], remote: [null, 'r1', { id: 5, channels: [] }, { channels: [] }] }),
    step('roomActivity', { local: [{ id: 'r1', channels: [CH1] }], remote: [] }),
    step('roomActivity', { local: [{ id: 'r1', channels: [CH1] }] }),
    step('roomActivity', { local: [{ id: 'r1', channels: [CH1] }], remote: 'ab' }),
    step('roomActivity', { local: [{ id: 'r1', channels: [CH1] }], remote: 7 }),
    step('roomActivity', { remote: [{ id: 'r1', channels: [] }] }),
    step('roomActivity', { local: 'ab', remote: [{ id: 'r1', channels: [] }] }),
    step('roomActivity', { local: [null], remote: [{ id: 'r1', channels: [] }] }),
    step('roomActivity', { local: ['ab', 5, { name: 'x' }], remote: [{ id: 'r1', channels: [] }] }),
  ],
};

// ── rooms ──────────────────────────────────────────────────────────────────

const room = (id: unknown, extra: Record<string, unknown> = {}) => ({ id, name: `R-${String(id)}`, ...extra });
const RM1 = room('r1', { createdAt: OLDER, memberIds: [F, A], channels: [CH1], parentRoomId: null });
const RM1R = room('r1', { createdAt: PAST, name: 'R1 neu', memberIds: [A, K], channels: [ch('c1', { name: 'neu', lastMessageTime: NOW }), ch('c7')], visibleRoles: ['Kind'] });

const ROOMS: Scenario = {
  name: 'the rooms (mergeSpaceRooms)',
  steps: [
    step('rooms', { local: [RM1, room('r2')], remote: [RM1R, room('r3', { createdAt: NOW })] }),
    step('rooms', { local: [RM1R], remote: [RM1] }),
    step('rooms', { local: [RM1], remote: [{ ...RM1R, createdAt: OLDER }] }),
    step('rooms', { local: [room('r1', { memberIds: ['a'] })], remote: [room('r1', { createdAt: OLDEST, memberIds: ['b'] })] }),
    step('rooms', { local: [room('r1', { createdAt: '' })], remote: [room('r1', { x: 1 })] }),
    step('rooms', { local: [room('r1', { createdAt: PAST })], remote: [room('r1', { x: 1 })] }),
    step('rooms', { local: [room('r1', { createdAt: 'b' })], remote: [room('r1', { createdAt: 'a', x: 1 })] }),
    step('rooms', { local: [room('r1', { createdAt: 5 })], remote: [room('r1', { createdAt: '10', x: 1 })] }),
    step('rooms', { local: [room('r1', { createdAt: 5 })], remote: [room('r1', { createdAt: 'x', x: 1 })] }),
    step('rooms', { local: [room('r1', { createdAt: { a: 1 } })], remote: [room('r1', { createdAt: '[object Z', x: 1 })] }),
    step('rooms', { local: [room('r1', { createdAt: noString })], remote: [room('r1', { createdAt: NOW, x: 1 })] }),
    step('rooms', { local: [room('r1', { createdAt: PAST })], remote: [room('r1', { createdAt: noString, x: 1 })] }),
    step('rooms', { local: [room('r1', { createdAt: PAST })], remote: [room('r1', { createdAt: [NOW], x: 1 })] }),
    step('rooms', { local: [room('r1', { createdAt: true })], remote: [room('r1', { createdAt: 2, x: 1 })] }),
    step('rooms', { local: [], remote: [room('d', { a: 1, createdAt: OLDER }), room('d', { b: 2, createdAt: PAST, memberIds: ['m'], channels: [ch('x', { lastMessageTime: NOW })] }), room('d', { c: 3, createdAt: OLDEST, cloudFolderId: 'f', cloudFolderSetAt: PAST, channels: [ch('x', { lastMessageTime: FAR })] })] }),
    step('rooms', { local: [room('d', { a: 1 })], remote: [room('d', { cloudFolderId: 'f1' }), room('d', { cloudFolderId: 'f2', cloudFolderSetAt: PAST }), room('d', { cloudFolderId: 'f0' })] }),
    step('rooms', { local: [room('d', { channels: [ch('c', { lastMessageTime: PAST })] })], remote: [room('d', { channels: [ch('c', { b: 1 })] }), room('d', { channels: [ch('c', { lastMessageTime: NOW, c: 2 })] })] }),
    step('rooms', { local: [room('d', { channels: [ch('c')] })], remote: [room('d', { channels: [ch('c', { b: 1 })] }), room('d', { channels: [ch('c', { lastMessageTime: NOW, unreadCount: 3, lastMessage: 'w' })] })] }),
    step('rooms', { local: [room(1), room('1')], remote: [room(1, { x: 1 }), room({ o: 1 }), room({ o: 1 }), room(null, { y: 1 }), room(null, { y: 2 })] }),
    step('rooms', { local: [{ name: 'ohne' }], remote: [{ name: 'auch ohne', createdAt: NOW }] }),
    step('rooms', { local: [room('__proto__')], remote: [room('__proto__', { createdAt: NOW }), proto('{"__proto__": {"x": 1}, "id": "pp"}')] }),
    // members, channels inside
    step('rooms', { local: [room('r', { memberIds: 'abc' })], remote: [room('r', { memberIds: 'cd' })] }),
    step('rooms', { local: [room('r', { memberIds: [{ a: 1 }, 1, '1'] })], remote: [room('r', { memberIds: [{ a: 1 }, 1, null] })] }),
    step('rooms', { local: [room('r', { memberIds: 5 })], remote: [room('r')] }),
    step('rooms', { local: [room('r')], remote: [room('r', { memberIds: { a: 1 } })] }),
    step('rooms', { local: [room('r', { memberIds: null, channels: null })], remote: [room('r', { memberIds: null, channels: null })] }),
    step('rooms', { local: [room('r', { channels: 'ab' })], remote: [room('r', { channels: [] })] }),
    step('rooms', { local: [room('r', { channels: 'ab' })], remote: [room('r', { channels: [ch('c')] })] }),
    step('rooms', { local: [room('r', { channels: [CH1] })], remote: [room('r', { channels: 'xy' })] }),
    step('rooms', { local: [room('r', { channels: [CH1] })], remote: [room('r', { channels: 5 })] }),
    step('rooms', { local: [room('r', { channels: [CH1] })], remote: [room('r', { channels: [null] })] }),
    step('rooms', { local: [room('r', { channels: [CH1] })], remote: [room('r', { channels: [ch('c1', { lastMessageTime: Y9999 })] })] }, T0 + DAY),
    // the cloud folder
    ...[
      [{}, {}], [{ cloudFolderId: 'a' }, {}], [{}, { cloudFolderId: 'b' }], [{ cloudFolderId: 'a' }, { cloudFolderId: 'b' }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: OLDER }, { cloudFolderId: 'b', cloudFolderSetAt: PAST }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: PAST }, { cloudFolderId: 'b', cloudFolderSetAt: OLDER }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: PAST }, { cloudFolderSetAt: NOW }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: PAST }, { cloudFolderId: '', cloudFolderSetAt: NOW }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: PAST }, { cloudFolderId: 'b', cloudFolderSetAt: PAST }],
      [{ cloudFolderId: 'b', cloudFolderSetAt: PAST }, { cloudFolderId: 'a', cloudFolderSetAt: PAST }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: FAR }, { cloudFolderId: 'b', cloudFolderSetAt: Y9999 }],
      [{ cloudFolderId: 'b', cloudFolderSetAt: FAR }, { cloudFolderId: 'a', cloudFolderSetAt: Y9999 }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: PAST }, { cloudFolderId: 'b' }],
      [{ cloudFolderId: 'a' }, { cloudFolderId: 'b', cloudFolderSetAt: OLDEST }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: 'kaputt' }, { cloudFolderId: 'b', cloudFolderSetAt: '2026-10-19' }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: '1960-01-01T00:00:00.000Z' }, { cloudFolderId: 'b' }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: '1960-01-01T00:00:00.000Z' }, { cloudFolderId: 'b', cloudFolderSetAt: '1950-01-01T00:00:00.000Z' }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: 5 }, { cloudFolderId: 'b', cloudFolderSetAt: '' }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: { x: 1 } }, { cloudFolderId: 'b' }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: noString }, { cloudFolderId: 'b' }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: PAST }, { cloudFolderId: noString, cloudFolderSetAt: PAST }],
      [{ cloudFolderId: noString, cloudFolderSetAt: PAST }, { cloudFolderId: 'b', cloudFolderSetAt: OLDER }],
      [{ cloudFolderId: 5, cloudFolderSetAt: PAST }, { cloudFolderId: '10', cloudFolderSetAt: PAST }],
      [{ cloudFolderId: 0, cloudFolderSetAt: PAST }, { cloudFolderId: null, cloudFolderSetAt: PAST }],
      [{ cloudFolderId: null }, { cloudFolderId: null }],
      [{ cloudFolderId: 'a' }, { cloudFolderId: null }],
      [{ cloudFolderId: 'a', cloudFolderSetAt: PAST }, { cloudFolderId: ['z'], cloudFolderSetAt: PAST }],
    ].map(([l, r]) => step('rooms', { local: [room('r', { createdAt: OLDER, ...l })], remote: [room('r', { createdAt: OLDER, ...r })] })),
    // shapes
    step('rooms', { local: [RM1], remote: [] }),
    step('rooms', { local: [RM1] }),
    step('rooms', { local: [RM1], remote: null }),
    step('rooms', { local: [RM1], remote: { length: 0 } }),
    step('rooms', { local: [RM1], remote: { length: 1 } }),
    step('rooms', { local: [RM1], remote: 'ab' }),
    step('rooms', { local: [RM1], remote: 5 }),
    step('rooms', { remote: [RM1] }),
    step('rooms', { local: null, remote: [RM1] }),
    step('rooms', { local: 'ab', remote: [RM1] }),
    step('rooms', { local: 'ab', remote: [{ name: 'ohne id' }] }),
    step('rooms', { local: 5, remote: [RM1] }),
    step('rooms', { local: [null], remote: [RM1] }),
    step('rooms', { local: [], remote: [null] }),
    step('rooms', { local: [], remote: [null, RM1] }),
    step('rooms', { local: [RM1], remote: [null] }),
    step('rooms', { local: [], remote: ['ab', 5, RM1] }),
  ],
};

// ── deletions ──────────────────────────────────────────────────────────────

const GATE_ARGS = { seen: undefined, localVersion: 5, incomingVersion: 6, mayChannels: true, mayRooms: true };
const GATE: Scenario = {
  name: 'the list deletion gate (listDeletionGate)',
  steps: [
    argsStep('gate', GATE_ARGS),
    ...[6, 5, 4, 0, -1, 1.5, 2 ** 53, 2 ** 53 - 1, null, undefined, '7', true, -0].map((v) => argsStep('gate', { ...GATE_ARGS, incomingVersion: v })),
    ...[5, null, undefined, 0, '5', 'x', true, [5], { a: 1 }, noString].map((v) => argsStep('gate', { ...GATE_ARGS, localVersion: v })),
    ...[undefined, {}, { channels: 3 }, { channels: 7 }, { channels: 6, rooms: 2 }, { rooms: 9 }, { channels: -1, rooms: 1.5 }, { channels: '3', rooms: null }, { channels: 2 ** 53 }, 'ab', 5, null, [3]].map((seen) => argsStep('gate', { ...GATE_ARGS, seen })),
    ...[[true, false], [false, true], [false, false], ['x', 0], [1, ''], [null, undefined], [{}, []]].map(([mc, mr]) => argsStep('gate', { ...GATE_ARGS, seen: { channels: 2, rooms: 9 }, mayChannels: mc, mayRooms: mr })),
    argsStep('gate', { ...GATE_ARGS, mayChannels: false, mayRooms: false }),
    argsStep('gate', { ...GATE_ARGS, mayChannels: false, mayRooms: false, seen: { channels: 1 } }),
    argsStep('gate', { ...GATE_ARGS, localVersion: null, seen: { channels: 1 } }),
    argsStep('gate', { ...GATE_ARGS, localVersion: noString, seen: { channels: 1, rooms: 1 } }),
    argsStep('gate', { ...GATE_ARGS, localVersion: noString, mayChannels: false, mayRooms: false }),
    argsStep('gate', { ...GATE_ARGS, seen: proto('{"__proto__": {"channels": 1}, "rooms": 2}') }),
    argsStep('gate', { incomingVersion: 3 }),
    argsStep('gate', {}),
    argsStep('gate', null),
    argsStep('gate', undefined),
    argsStep('gate', 'ab'),
    argsStep('gate', 5),
  ],
};

// A house as this device holds it: channels, rooms; the sender's roster.
const LCH = [
  ch('pub', { isGlobal: true, createdAt: OLDEST }),
  ch('admins', { readRoles: ['admin'], createdAt: OLDEST }),
  ch('kids', { readRoles: ['Kind'], createdAt: OLDEST }),
  ch('teach', { readRoles: ['Lehrer'], createdAt: OLDEST }),
  ch('fresh', { isGlobal: true, createdAt: NOW }),
  ch('nostamp', { isGlobal: true }),
  ch('badstamp', { isGlobal: true, createdAt: 'kaputt' }),
  ch('numstamp', { isGlobal: true, createdAt: 5 }),
  ch('later', { isGlobal: true, createdAt: SOON }),
  ch('far', { isGlobal: true, createdAt: Y9999 }),
];
const RCH = (...ids: string[]) => ids.map((id) => ch(id, { isGlobal: true }));
const LROOMS = [
  room('open', { createdAt: OLDEST, channels: [ch('o1', { isGlobal: true, createdAt: OLDEST }), ch('o2', { readRoles: ['admin'], createdAt: OLDEST }), ch('o3', { isGlobal: true, createdAt: NOW }), ch('o4', { readRoles: ['Kind'], createdAt: OLDEST })] }),
  room('secret', { createdAt: OLDEST, orgVisibility: 'none', channels: [ch('s1', { isGlobal: true, createdAt: OLDEST })] }),
  room('masked', { createdAt: OLDEST, orgVisibility: 'members', memberIds: [K], channels: [ch('m1', { isGlobal: true, createdAt: OLDEST })] }),
  room('child', { createdAt: OLDEST, parentRoomId: 'open', channels: [ch('k1', { isGlobal: true, createdAt: OLDEST })] }),
  room('newroom', { createdAt: NOW, channels: [ch('n1', { isGlobal: true, createdAt: OLDEST })] }),
];
const INC_ROOMS_ALL = [
  room('open', { channels: RCH('o1', 'o2', 'o3', 'o4') }),
  room('secret', { channels: RCH('s1') }), room('masked', { channels: RCH('m1') }), room('child', { channels: RCH('k1') }), room('newroom', { channels: RCH('n1') }),
];
const RM = (args: Record<string, unknown>) => ({
  localChannels: LCH, localRooms: LROOMS, incomingChannels: RCH('pub'), incomingRooms: [room('open', { channels: RCH('o1') })],
  incomingMembers: MEMBERS, myDeviceId: K, founderId: F, senderChangedAt: SOON, channelsAuthoritative: true, roomsAuthoritative: true, ...args,
});

const REMOVED: Scenario = {
  name: 'what a sync deleted here (channelsRemovedBySync)',
  steps: [
    ...[K, K2, A, F, F2, G, M, X, '', undefined, null, 5].map((me) => argsStep('removed', RM({ myDeviceId: me }))),
    ...[SOON, NOW, PAST, OLDEST, FAR, Y9999, '2026-10-21', 'kaputt', '', undefined, null, 5, noString, { x: 1 }].map((at) => argsStep('removed', RM({ senderChangedAt: at }))),
    ...[undefined, T0, T0 - 3 * DAY, T0 + DAY, NaN, Infinity, -Infinity, null, '5', 0].map((n) => argsStep('removed', RM({ nowMs: n }))),
    argsStep('removed', RM({ channelsAuthoritative: false })),
    argsStep('removed', RM({ roomsAuthoritative: false })),
    argsStep('removed', RM({ channelsAuthoritative: 'x', roomsAuthoritative: 0 })),
    argsStep('removed', RM({ incomingChannels: LCH, incomingRooms: INC_ROOMS_ALL })),
    argsStep('removed', RM({ incomingChannels: [], incomingRooms: [] })),
    argsStep('removed', RM({ incomingChannels: null, incomingRooms: null })),
    argsStep('removed', RM({ incomingChannels: 'pub', incomingRooms: { open: 1 } })),
    argsStep('removed', RM({ incomingChannels: [null, 5, { id: 7 }, 'pub'], incomingRooms: [null, 5, { id: 7 }, room('open')] })),
    argsStep('removed', RM({ incomingRooms: [room('open', { channels: 'o1' })] })),
    argsStep('removed', RM({ incomingRooms: [room('open', { channels: [] }), room('open', { channels: RCH('o1', 'o2', 'o3', 'o4') })] })),
    argsStep('removed', RM({ incomingRooms: [room('open', { channels: RCH('o1', 'o2', 'o3', 'o4') }), room('open', { channels: [] })] })),
    argsStep('removed', RM({ incomingRooms: [room('open', { channels: [] })], myDeviceId: A })),
    argsStep('removed', RM({ incomingRooms: [], myDeviceId: F2 })),
    argsStep('removed', RM({ incomingRooms: [], founderId: undefined, myDeviceId: F })),
    argsStep('removed', RM({ incomingRooms: [], founderId: K })),
    argsStep('removed', RM({ incomingRooms: [], founderId: null })),
    // the roster the sender sent
    argsStep('removed', RM({ incomingMembers: [] })),
    argsStep('removed', RM({ incomingMembers: null })),
    argsStep('removed', RM({ incomingMembers: { 0: MEMBERS[2], length: 1 } })),
    argsStep('removed', RM({ incomingMembers: [null, 5, 'x', [], { deviceId: 7 }, { role: 'admin' }, { deviceId: K, roles: ['guest', 'Kind'] }] })),
    argsStep('removed', RM({ incomingMembers: [{ deviceId: K, roles: 'Kind' }] })),
    argsStep('removed', RM({ incomingMembers: [{ deviceId: K, roles: 5 }] })),
    argsStep('removed', RM({ incomingMembers: [{ deviceId: F, memberDevices: devices(F, K2), role: 'founder' }], myDeviceId: K2 })),
    argsStep('removed', RM({ incomingMembers: [{ deviceId: F, memberDevices: { devices: 'ab' } }], myDeviceId: K2 })),
    argsStep('removed', RM({ incomingMembers: [{ deviceId: G, role: 'guest' }], myDeviceId: G })),
    // the local lists
    argsStep('removed', RM({ localChannels: undefined, localRooms: undefined })),
    argsStep('removed', RM({ localChannels: null, localRooms: null })),
    argsStep('removed', RM({ localChannels: [], localRooms: [] })),
    argsStep('removed', RM({ localChannels: 'ab', localRooms: 'ab' })),
    argsStep('removed', RM({ localChannels: 5 })),
    argsStep('removed', RM({ localChannels: [], localRooms: 5 })),
    argsStep('removed', RM({ localChannels: [], localRooms: { length: 1 } })),
    argsStep('removed', RM({ localChannels: { length: 1 } })),
    argsStep('removed', RM({ localChannels: [null, 5, 'x', { id: '' }, { id: 0 }, ch(7, { isGlobal: true, createdAt: OLDEST }), ch({ o: 1 }, { isGlobal: true, createdAt: OLDEST }), ch('dup', { isGlobal: true, createdAt: OLDEST }), ch('dup', { isGlobal: true, createdAt: OLDEST })] })),
    argsStep('removed', RM({ localChannels: [ch('c', { readRoles: 'Kind', createdAt: OLDEST }), ch('d', { readRoles: [], createdAt: OLDEST }), ch('e', { public: true, createdAt: OLDEST }), ch('f', { isGlobal: 'yes', createdAt: OLDEST })] })),
    argsStep('removed', RM({ localChannels: [ch('c', { readRoles: 5, createdAt: OLDEST })] })),
    argsStep('removed', RM({ localChannels: [ch('c', { isGlobal: true, createdAt: '2026-10-19' }), ch('d', { isGlobal: true, createdAt: 'Wed, 21 Oct 2026 11:30:00 GMT' })] })),
    argsStep('removed', RM({ localRooms: [null] })),
    argsStep('removed', RM({ localRooms: [5, 'x', room(''), room(0, { createdAt: OLDEST })] })),
    argsStep('removed', RM({ localRooms: [room({ o: 1 }, { createdAt: OLDEST, channels: [ch('x1', { isGlobal: true }), ch({ q: 1 }, { isGlobal: true })] })] })),
    argsStep('removed', RM({ localRooms: [room(7, { createdAt: OLDEST, channels: [ch('x1', { isGlobal: true })] })] })),
    argsStep('removed', RM({ localRooms: [room('open', { createdAt: OLDEST, channels: [ch({ q: 1 }, { isGlobal: true, createdAt: OLDEST }), ch(9, { isGlobal: true, createdAt: OLDEST }), ch('o9', { isGlobal: true, createdAt: OLDEST })] })] })),
    argsStep('removed', RM({ localRooms: [room('dup', { createdAt: OLDEST, orgVisibility: 'none', channels: [ch('d1', { isGlobal: true, createdAt: OLDEST })] }), room('dup', { createdAt: OLDEST, channels: [ch('d2', { isGlobal: true, createdAt: OLDEST })] })] })),
    argsStep('removed', RM({ incomingRooms: [room('dup', { channels: [] })], localRooms: [room('dup', { createdAt: OLDEST, channels: [ch('d1', { isGlobal: true, createdAt: OLDEST })] }), room('dup', { createdAt: OLDEST, channels: [ch('d2', { isGlobal: true, createdAt: OLDEST }), ch('d3', { readRoles: ['admin'], createdAt: OLDEST })] })] })),
    argsStep('removed', RM({ incomingRooms: [room('dup', { channels: [] })], localRooms: [room('dup', { createdAt: OLDEST, channels: [ch({ q: 1 }, { isGlobal: true, createdAt: OLDEST })] }), room('dup', { createdAt: OLDEST, channels: [ch('d2', { isGlobal: true, createdAt: OLDEST })] })] })),
    argsStep('removed', RM({ incomingRooms: [room('r', { channels: [] })], localRooms: [room('r', { createdAt: OLDEST, channels: [null] })] })),
    argsStep('removed', RM({ incomingRooms: [room('r', { channels: [] })], localRooms: [room('r', { createdAt: OLDEST, channels: 'ab' })] })),
    argsStep('removed', RM({ incomingRooms: [], localRooms: [room('r', { createdAt: OLDEST, channels: [null, 'ab', { id: '' }, ch('z')] })] })),
    argsStep('removed', RM({ incomingRooms: [], localRooms: [room('r', { createdAt: OLDEST, channels: 5 })] })),
    argsStep('removed', RM({ incomingRooms: [], localRooms: [room('r', { createdAt: 'kaputt' }), room('s', { createdAt: 5 }), room('t')] })),
    argsStep('removed', RM({ incomingRooms: [], localRooms: [room('p', { createdAt: OLDEST, orgVisibility: 'members', memberIds: [K] }), room('q', { createdAt: OLDEST, parentRoomId: 'p', orgVisibility: 'members', memberIds: [K, M] }), room('z', { createdAt: OLDEST, parentRoomId: 'p', orgVisibility: 'members', memberIds: [M] })] })),
    argsStep('removed', RM({ incomingRooms: [], localRooms: [room('p', { createdAt: OLDEST, orgVisibility: 'members', visibleRoles: ['Kind'] })] })),
    argsStep('removed', RM({ incomingRooms: [], localRooms: [room('p', { createdAt: OLDEST, orgVisibility: 'members', creatorId: K })] })),
    argsStep('removed', RM({ incomingRooms: [], localRooms: [room('p', { createdAt: OLDEST, memberIds: 5, orgVisibility: 'members' })] })),
    argsStep('removed', RM({ incomingRooms: [], localRooms: [proto('{"__proto__": {"id": "x"}, "id": "pp", "createdAt": "2026-10-11T12:00:00.000Z"}')] })),
    argsStep('removed', RM({ incomingRooms: [], localRooms: [room('__proto__', { createdAt: OLDEST, channels: [ch('__proto__', { isGlobal: true })] })] })),
    // shapes of args
    argsStep('removed', {}),
    argsStep('removed', null),
    argsStep('removed', undefined),
    argsStep('removed', 'ab'),
  ],
};

const LV = (args: Record<string, unknown>) => {
  const { channelsAuthoritative: _c, roomsAuthoritative: _r, ...rest } = RM({});
  void _c; void _r;
  return { ...rest, mayChannels: false, mayRooms: false, strictlyNewer: true, ...args };
};
const LEAVES: Scenario = {
  name: 'a newer sync that leaves deletions open (syncLeavesDeletionsOpen)',
  steps: [
    argsStep('leaves', LV({})),
    ...[[true, true], [true, false], [false, true], ['x', 1], [0, '']].map(([mc, mr]) => argsStep('leaves', LV({ mayChannels: mc, mayRooms: mr }))),
    ...[false, 0, '', null, undefined, 'yes', 1].map((sn) => argsStep('leaves', LV({ strictlyNewer: sn }))),
    argsStep('leaves', LV({ mayChannels: true, incomingRooms: INC_ROOMS_ALL })),
    argsStep('leaves', LV({ mayRooms: true, incomingChannels: LCH })),
    argsStep('leaves', LV({ incomingChannels: LCH, incomingRooms: INC_ROOMS_ALL })),
    argsStep('leaves', LV({ channelsAuthoritative: false, roomsAuthoritative: false, incomingChannels: [] })),
    argsStep('leaves', LV({ myDeviceId: X })),
    argsStep('leaves', LV({ incomingMembers: [] })),
    argsStep('leaves', LV({ senderChangedAt: 'kaputt' })),
    argsStep('leaves', LV({ senderChangedAt: OLDER })),
    argsStep('leaves', LV({ nowMs: T0 - 30 * DAY })),
    argsStep('leaves', LV({ nowMs: NaN })),
    argsStep('leaves', LV({ localChannels: 5 })),
    argsStep('leaves', LV({ localChannels: 5, mayChannels: true })),
    argsStep('leaves', LV({ senderChangedAt: noString })),
    argsStep('leaves', {}),
    argsStep('leaves', { strictlyNewer: true }),
    argsStep('leaves', null),
    argsStep('leaves', 'ab'),
  ],
};

export const SCENARIOS = [POSTS, REPORTS, CHANNELS, LATER, ACTIVITY, ROOMS, GATE, REMOVED, LEAVES];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));
/** The `args` of an `args` op with its `nowMs` put back. */
const argsOf = (a: Record<string, unknown>): unknown => {
  const v = val(a.args) as Record<string, unknown> | undefined;
  if (a.nowMs !== undefined) (v as Record<string, unknown>).nowMs = nowOf(a.nowMs);
  return v;
};

/** The form `toISOString` writes, which the core reads itself (`sync/ask.rs` `iso_ms`). */
function coreReadsItself(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/.exec(s);
  if (!m) return false;
  const [mo, d, h, mi, se] = [m[2], m[3], m[4], m[5], m[6]].map(Number);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h <= 23 && mi <= 59 && se <= 59;
}

async function rigOps() {
  const D = await import('../../../src/app/lib/spaces-domain');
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
    // `nowMs` absent = the function's own default (`Date.now()`).
    const n = nowOf(a.nowMs) as number | undefined;
    const L = val(a.local) as never;
    const R = val(a.remote) as never;
    try {
      switch (st.op) {
        case 'posts': return done(text(D.mergeSpacePosts(L, R)));
        case 'reports': return done(text(D.mergeIncomingReports(L, val(a.remote), val(a.myDeviceId) as never, val(a.members) as never)));
        case 'channels': return done(text(n === undefined ? D.mergeSpaceChannels(L, R) : D.mergeSpaceChannels(L, R, n)));
        case 'later': return done(text(n === undefined ? D.laterChannelActivity(L, val(a.incoming)) : D.laterChannelActivity(L, val(a.incoming), n)));
        case 'activity': return done(text(n === undefined ? D.mergeChannelActivityOnly(L, R) : D.mergeChannelActivityOnly(L, R, n)));
        case 'roomActivity': return done(text(n === undefined ? D.mergeRoomChannelActivityOnly(L, R) : D.mergeRoomChannelActivityOnly(L, R, n)));
        case 'rooms': return done(text(D.mergeSpaceRooms(L, R)));
        case 'gate': return done(text(D.listDeletionGate(val(a.args) as never)));
        case 'removed': return done(text(D.channelsRemovedBySync(argsOf(a) as never)));
        case 'leaves': return done(text(D.syncLeavesDeletionsOpen(argsOf(a) as never)));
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
  return withRig('house-sync-merges-4007a', [], async (rig) => {
    const op = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, op);
    return {
      note: 'Card 6 house sync merges (4007a): every step is one web function with its arguments as JSON text (absent = undefined) and its answer ret (JSON text, or the error it threw); nowMs as the adapter hands it (NaN/±Infinity as text); args ops carry nowMs beside args when it is a number; dates = Date.parse of every text the call read that is not in the toISOString form (null = NaN).',
      sources: ['src/app/lib/spaces-domain.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-sync-merges', [
    ['no malformed list threw', (s) => throws(s)],
    ['no channel was found deleted', (s) => s.op === 'removed' && typeof s.ret === 'string' && !s.ret.startsWith('{"channelIds":[],')],
    ['no room was found deleted', (s) => s.op === 'removed' && typeof s.ret === 'string' && !s.ret.endsWith('"roomIds":[]}')],
    ['no sync left deletions open', (s) => s.op === 'leaves' && s.ret === 'true'],
    ['no far-future stamp was clamped', (s) => s.op === 'channels' && typeof s.ret === 'string' && s.ret.includes('"lastMessageTime":"2026-10-21T12:05:00.000Z"')],
  ]);
}
