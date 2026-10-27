/**
 * House store vectors (N2, 3901b; card 6 part 2 „house store and list"):
 * the house store and the small stores beside it, written by the web app's
 * own functions — one file, `house-store.json`, one scenario per part:
 *
 *   * the houses `aregoland_spaces` (`spaces-domain.ts`): the loader over
 *     every stored shape and every lift of an older record (posts and their
 *     web flag, channels, rooms from `subrooms`, reports, members with the old
 *     child flag, `joinedAt`, the role list and the primary role, custom role
 *     rights, features, the join requirement, the pay state, the succession
 *     fields), the save, the two migrations at load, the rules the loader
 *     shares with other callers (features, roles, the web flag);
 *   * the „seen" reports `aregoland_space_report_seen` and the own order
 *     `aregoland_spaces_order`;
 *   * a house's appearance `aregoland_space_appearance` and its reader of an
 *     incoming one, the text color and look (`space-text-color.ts`,
 *     `space-look.ts`), the look-off map `aregoland_space_look_off`;
 *   * the list records on a house (`space-list-deleted.ts`,
 *     `space-list-known-by.ts`);
 *   * the house id and the ids inside it (`space-id.ts`), the randomness read
 *     back from the id it made;
 *   * a house's emojis `aregoland_space_custom_emojis`
 *     (`space-custom-emojis.ts`) and the reader of an incoming list;
 *   * the network helper's record `aregoland_network_helper`
 *     (`space-helper.ts`).
 *
 * Same harness as `people.ts`: before each scenario the store is empty, the
 * clock moves one minute per step, every step records its answer (`ret`, JSON
 * text, or the error's name), the events fired and the stored texts after
 * (`after.store`, `after.shelf`). Since 3901b these functions are adapters
 * over the core, so writing this file runs the core — the committed file is
 * the web app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_house_store.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, throws, withRig } from './people';

export const KEYS = [
  'aregoland_spaces', 'aregoland_space_features_init_v1_done', 'aregoland_space_report_seen', 'aregoland_spaces_order',
  'aregoland_space_appearance', 'aregoland_space_look_off', 'aregoland_space_custom_emojis', 'aregoland_network_helper',
] as const;

const T0 = '2026-10-01T10:00:00.000Z';
const F = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const M = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const H = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `Haus ${id.slice(-2)}`, createdAt: T0, founderId: F, ...over });
const PNG = `data:image/png;base64,${'iVBORw0KGgo'.repeat(4)}==`;
const WEBP = 'data:image/webp;base64,UklGRhYAAABXRUJQVlA4';

// ── the houses ─────────────────────────────────────────────────────────────

const SPACES: Scenario = {
  name: 'the houses',
  steps: [
    { op: 'spaces' },
    ...['kaputt', '', 'null', '5', '"text"', '{}', '[]', 'true', '[null]', '[5]', '["ab"]', '[[1]]', '[{}]',
      j([H('s1', { posts: 'x' })]), j([H('s1', { members: 'x' })]), j([H('s1', { members: [null] })]),
      j([H('s1', { members: { a: 1 } })]), j([H('s1', { customRoles: 'x' })]), j([H('s1', { customRoles: [null] })]),
      j([H('s1', { posts: [null] })]), j([H('s1', { posts: [{ badge: 'event' }, null] })]),
    ].flatMap((value) => [raw('aregoland_spaces', value), { op: 'spaces' }]),
    raw('aregoland_spaces', [
      H('s1', {
        fsk: 12, visibility: 'public', subrooms: [{ id: 'sub-1', name: 'Alt' }],
        posts: [
          { id: 'p1', badge: 'event', public: true, title: 'Fest' },
          { id: 'p2', badge: 'event', public: false },
          { id: 'p3', badge: 'event', public: true, webPublic: false },
          { id: 'p4', badge: 'news', public: true },
          'text', 7,
        ],
        members: [
          { deviceId: F, role: 'founder', is_child: true },
          { deviceId: M, role: 'member', joinedAt: null },
          { deviceId: 'c3c3c3c3c3c3', roles: ['member', 'guest', 'member', 'Lehrer', 3, null], role: 'admin' },
          { deviceId: 'd4', roles: [], role: 'Kassenwart' },
          { roles: ['guest', 'guest'] },
          'ab', 5, [1, 2],
          { 2: 'zwei', deviceId: 'e5', role: 'admin', roles: ['admin', 'founder'] },
        ],
        customRoles: [
          { name: 'Lehrer', permissions: { inviteMembers: true, viewSettings: 1, moderateBlocks: 'yes', moderateWishes: true, manageRoles: null, extra: 1 } },
          { name: 'Leer' },
          { name: 'Text', permissions: 'abc' },
          { name: 'Null', permissions: null, color: 'blue' },
          'roh', 4,
        ],
        features: { channels: false, subrooms: false, wishes: true, fsk: null, extra: 1 },
        heirOrder: [M], heirEligibility: 'all', inactivitySuccessionDays: 30, founderDeletion: { at: T0 },
        autoRenew: false, payStatus: 'suspended', paidUntil: T0,
      }),
      H('s2', { rooms: [{ id: 'r1' }], subrooms: [{ id: 'old' }], features: 'alles', joinIdentityRequirement: 'fullName', autoRenew: null }),
      H('s3', { features: 5, posts: [], members: [], customRoles: [], channels: null, reports: null, rooms: null, fsk: null, createdAt: undefined }),
      { id: 's4', posts: [{ badge: 'event' }], visibility: 'private', members: [{ deviceId: F }] },
      { 1: 'eins', id: 's5', members: [{ deviceId: F, joinedAt: '' }] },
    ]),
    { op: 'spaces' },
    raw('aregoland_spaces', j(['ab', [3], H('s6', { members: [{ deviceId: 'x', is_child: false, role: null }] })])),
    { op: 'spaces' },
    { op: 'save', spaces: j([H('s1'), H('s2', { members: [{ deviceId: F, role: 'founder' }] })]) },
    { op: 'spaces' },
    { op: 'save', spaces: j([{ id: 'x', text: 'lone \ud800 half' }]) },
    { op: 'full', on: true },
    { op: 'save', spaces: j([H('s9')]) },
    { op: 'spaces' },
    { op: 'full', on: false },
    { op: 'save', spaces: '[]' },
    { op: 'spaces' },
  ],
};

const MIGRATIONS: Scenario = {
  name: 'the migrations at load',
  steps: [
    { op: 'migrate' },
    raw('aregoland_space_features_init_v1_done', null),
    raw('aregoland_spaces', [H('s1'), H('s2', { features: { rooms: false } }), H('s3', { features: null }), H('s4', { features: 0 }), H('s5', { heirOrder: [M], founderDeletion: null })]),
    { op: 'migrate' },
    { op: 'migrate' },
    raw('aregoland_space_features_init_v1_done', null),
    ...['kaputt', '', '"text"', '""', '5', 'null', '{}', '[null]', '[5]', '[[1]]', '["a"]', j([[1], H('s1')]), j([H('s1', { heirEligibility: 1 }), 'x'])].flatMap((value) => [
      raw('aregoland_space_features_init_v1_done', null),
      raw('aregoland_spaces', value),
      { op: 'migrate' },
    ]),
    raw('aregoland_space_features_init_v1_done', '0'),
    raw('aregoland_spaces', [H('s1', { features: false, inactivitySuccessionDays: 3 })]),
    { op: 'full', on: true },
    { op: 'migrate' },
    { op: 'full', on: false },
    { op: 'migrate' },
  ],
};

const RULES: Scenario = {
  name: 'the rules the loader shares',
  steps: [
    ...[undefined, null, 5, 'x', [], { rooms: true }, { subrooms: true, rooms: null }, { channels: 0, wishes: 'yes', extra: 1 }].flatMap((value) => [
      { op: 'features', ...(value === undefined ? {} : { value: j(value) }) },
      { op: 'features', ...(value === undefined ? {} : { value: j(value) }), fallback: j({ channels: false, rooms: false, tasks: false, events: false, news: false, timetable: false, absence: false, customRoles: false, fsk: false, publicVisibility: false, wishes: false }) },
      { op: 'features', ...(value === undefined ? {} : { value: j(value) }), fallback: j({ tasks: true }) },
    ]),
    ...[{ role: 'member' }, {}, { role: null }, { role: 7, roles: [] }, { roles: ['member', 'guest', 'guest'], role: 'founder' }, { roles: 'x', role: 'admin' }, { roles: [null, 'guest'] }, { roles: [{}, {}] }, { roles: ['Chor', 'founder', 'Chor'] }]
      .map((member) => ({ op: 'normalizeRoles', member: j(member) })),
    { op: 'normalizeRoles', member: 'null' },
    ...[[], ['guest'], ['guest', 'Chor', 'admin'], ['Chor', 'Kasse'], [null], ['guest', null], [3, 'guest'], ['admin', 'founder']].map((roles) => ({ op: 'primaryRole', roles: j(roles) })),
    { op: 'eventWebFlag', posts: j([{ badge: 'event', public: true }, { badge: 'event', public: true, webPublic: true }, { badge: 'news' }]), visibility: j('public') },
    { op: 'eventWebFlag', posts: j([{ badge: 'event', public: true }]), visibility: j('private') },
    { op: 'eventWebFlag', posts: j([{ badge: 'event', public: 'true' }]) },
    { op: 'eventWebFlag', posts: j([{ badge: 'news' }]), visibility: j('public') },
    { op: 'eventWebFlag', posts: j([{ badge: 'event' }, null]) },
    { op: 'eventWebFlag', posts: j('abc') },
  ],
};

const SEEN_ORDER: Scenario = {
  name: 'seen reports and the own order',
  steps: [
    { op: 'seenAll' },
    { op: 'seen', id: 'rep-1' },
    { op: 'markSeen', id: 'rep-1' },
    { op: 'markSeen', id: '__proto__' },
    { op: 'markSeen', id: 'toString' },
    { op: 'seen', id: 'rep-1' },
    { op: 'seen', id: 'rep-2' },
    { op: 'seen', id: 'toString' },
    { op: 'seenAll' },
    ...[
      ['kaputt', ['x']], ['null', ['x']], ['"abc"', ['0']], ['[true]', ['0', 'length']], ['5', ['x']], ['{"__proto__":true}', ['__proto__']],
    ].flatMap(([value, ids]) => [raw('aregoland_space_report_seen', value), ...(ids as string[]).flatMap((id) => [{ op: 'seen', id }, { op: 'markSeen', id }, { op: 'seenAll' }])]),
    raw('aregoland_space_report_seen', '[1,2,3]'),
    { op: 'markSeen', id: 'length' },
    { op: 'markSeen', id: '5' },
    { op: 'full', on: true },
    { op: 'markSeen', id: 'neu' },
    { op: 'seenAll' },
    { op: 'full', on: false },

    { op: 'order', houses: j([H('s1'), H('s2'), H('s3')]) },
    { op: 'saveOrder', houses: j([H('s3'), H('s1'), { name: 'ohne id' }]) },
    { op: 'order', houses: j([H('s1'), H('s2'), H('s3'), { name: 'x' }]) },
    raw('aregoland_spaces_order', ['s2', 's9', 's2', 's1']),
    { op: 'order', houses: j([H('s1'), H('s2'), H('s3'), H('s2', { name: 'doppelt' })]) },
    ...['kaputt', 'null', '[]', '5', '"s1"', '"x"', j({ length: 2 }), j({ length: 0 }), j([null, 's3', { id: 's1' }])].flatMap((value) => [
      raw('aregoland_spaces_order', value),
      { op: 'order', houses: j([H('s1'), H('s2'), H('s3'), { name: 'ohne id' }, { id: null }, { id: 5 }]) },
    ]),
    raw('aregoland_spaces_order', '[5, null, "s1"]'),
    { op: 'order', houses: j([H('s1'), { id: 5 }, { id: null }]) },
    { op: 'order', houses: '[]' },
    { op: 'saveOrder', houses: '[]' },
  ],
};

// ── the appearance ─────────────────────────────────────────────────────────

const APP_IN = [
  null, 5, 'x', [], {},
  { icon: { type: 'emoji', value: '🏠' } },
  { icon: { type: 'image', value: PNG }, banner: { type: 'color', value: 'blue' }, textColor: 'dark', look: { accent: 'teal', background: 'warm' } },
  { icon: { type: 'image', value: 'x'.repeat(512 * 1024 + 1) } },
  { icon: { type: 'emoji', value: 'y'.repeat(600) } },
  { icon: { type: 'svg', value: '<svg/>' }, banner: { type: 'image', value: 'b' }, textColor: 'blue' },
  { icon: { value: 5 }, banner: 'red', textColor: '__proto__', look: { accent: 'teal' } },
  { icon: 'x', banner: { type: 'color', value: 7 }, look: { accent: 'constructor', background: 'neutral' } },
  { look: { accent: 'pink', background: 'neutral' }, extra: 1 },
  { look: { accent: 'Pink', background: 'neutral' }, textColor: 'light' },
  { look: ['teal', 'warm'] },
];

const APPEARANCE: Scenario = {
  name: 'the appearance',
  steps: [
    { op: 'appearance', id: 's1' },
    { op: 'saveAppearance', id: 's1', app: j({ icon: { type: 'emoji', value: '🎨' }, textColor: 'light', look: { accent: 'indigo', background: 'blue' } }) },
    { op: 'saveAppearance', id: 's2', app: j({ textColor: 'nope', look: { accent: 'red', background: 'blue' } }) },
    { op: 'saveAppearance', id: '__proto__', app: j({ textColor: 'dark' }) },
    ...['s1', 's2', 's3', '__proto__', 'hasOwnProperty'].flatMap((id) => [{ op: 'appearance', id }, { op: 'textColor', id }, { op: 'look', id }]),
    ...['kaputt', 'null', '[{"textColor":"dark"}]', '"abc"', '5', j({ s1: null, s2: 'x', s3: { textColor: 'dark', look: { accent: 'blue', background: 'neutral' } } })].flatMap((value) => [
      raw('aregoland_space_appearance', value),
      ...['s1', 's2', 's3', '0'].flatMap((id) => [{ op: 'appearance', id }, { op: 'textColor', id }, { op: 'look', id }]),
      { op: 'saveAppearance', id: 's1', app: j({ textColor: 'light' }) },
    ]),
    raw('aregoland_space_appearance', null),
    { op: 'full', on: true },
    { op: 'saveAppearance', id: 's1', app: j({ textColor: 'dark' }) },
    { op: 'appearance', id: 's1' },
    { op: 'full', on: false },
    ...APP_IN.map((v) => ({ op: 'sanitizeAppearance', raw: j(v) })),
    { op: 'sanitizeAppearance' },
    ...[null, 'x', {}, { accent: 'blue', background: 'neutral', more: 1 }, { accent: 'blue', background: 'grey' }, { accent: 5, background: 'blue' }, { background: 'blue', accent: 'amber' }].map((v) => ({ op: 'sanitizeLook', raw: j(v) })),
    ...['light', 'dark', 'Light', '', 5, null, ['light']].map((v) => ({ op: 'toTextColor', raw: j(v) })),
    { op: 'toTextColor' },
    { op: 'lookOff', id: 's1' },
    { op: 'setLookOff', id: 's1', off: true },
    { op: 'setLookOff', id: 's2', off: true },
    { op: 'setLookOff', id: '__proto__', off: true },
    { op: 'lookOff', id: 's1' },
    { op: 'lookOff', id: '__proto__' },
    { op: 'setLookOff', id: 's1', off: false },
    { op: 'setLookOff', id: 'nie', off: false },
    ...['kaputt', 'null', '[true]', '"x"', '{"s1":"true","s2":true,"__proto__":true}'].flatMap((value) => [
      raw('aregoland_space_look_off', value),
      { op: 'lookOff', id: 's1' }, { op: 'lookOff', id: 's2' }, { op: 'lookOff', id: '0' }, { op: 'lookOff', id: '__proto__' },
      { op: 'setLookOff', id: 's3', off: true },
      { op: 'setLookOff', id: '__proto__', off: false },
    ]),
  ],
};

// ── the list records ───────────────────────────────────────────────────────

const ch = (id: unknown, over: Record<string, unknown> = {}) => ({ id, name: `K ${String(id)}`, ...over });
const LISTS: Scenario = {
  name: 'the list records',
  steps: [
    ...[undefined, null, 'x', ['a', '', 5, 'b', 'a'], Array.from({ length: 300 }, (_, i) => `id-${i}`)].flatMap((prev) => [
      { op: 'noteDeleted', ...(prev === undefined ? {} : { prev: j(prev) }), ids: j(['b', 'c', '', 7, 'c']) },
      { op: 'noteDeleted', ...(prev === undefined ? {} : { prev: j(prev) }), ids: '[]' },
    ]),
    ...[undefined, null, 'x', ['a', '', 5, 'a'], { a: 1 }].map((record) => ({ op: 'deletedSet', ...(record === undefined ? {} : { record: j(record) }) })),
    ...[undefined, null, [ch('a'), ch('b'), null, 'x', ch(5), { name: 'ohne' }], 'abc', 5].flatMap((list) => [
      { op: 'without', ...(list === undefined ? {} : { list: j(list) }), deleted: j(['a']) },
      { op: 'roomsWithout', ...(list === undefined ? {} : { rooms: j(list) }), deleted: j(['a']) },
      { op: 'roomsWithout', ...(list === undefined ? {} : { rooms: j(list) }), deleted: '[]' },
    ]),
    { op: 'roomsWithout', rooms: j([{ id: 'r1', channels: [ch('a'), ch('k')] }, { id: 'r2', channels: [ch('k')] }, { id: 'r3', channels: 'x' }, { id: 'a', channels: [] }, 5]), deleted: j(['a']) },
    { op: 'roomsWithout', rooms: j([null]), deleted: j(['a']) },
    ...[
      [[ch('a')], [{ id: 'r1', channels: [ch('rc')] }], [ch('a'), ch('n1'), ch('d'), ch('n1'), null, ch('')], [{ id: 'r1', channels: [ch('rc'), ch('n2'), ch('d')] }, { id: 'r2', channels: [ch('n3'), ch('d')] }, { id: 'd' }, null, { id: 'r1', channels: [ch('n4')] }]],
      [undefined, undefined, undefined, undefined],
      ['ab', null, 'cd', null],
      [[], [{ id: 'r1' }], [], [{ id: 'r1', channels: [ch('x')] }]],
      [[], [{ id: 'r1', channels: 'x' }], [], [{ id: 'r1', channels: [ch('y')] }]],
      [[], [{ id: 'r1' }], [], [{ id: 'r1', channels: 'x' }]],
      [[], [], [], [{ id: 'r2', channels: 'x' }]],
      [[], 'x', [], []],
    ].map(([lc, lr, ic, ir]) => ({
      op: 'newToDevice',
      ...(lc === undefined ? {} : { localChannels: j(lc) }), ...(lr === undefined ? {} : { localRooms: j(lr) }),
      ...(ic === undefined ? {} : { incomingChannels: j(ic) }), ...(ir === undefined ? {} : { incomingRooms: j(ir) }),
      deleted: j(['d']),
    })),
    ...[[undefined, undefined], [[ch('a'), ch(''), ch(5), null, ch('a')], [{ id: 'r1', channels: [ch('b'), ch('a')] }, null, { id: '' }, { channels: [ch('c')] }]], ['x', 'y'], [{ a: 1 }, { b: 2 }]]
      .map(([c, r]) => ({ op: 'idsOf', ...(c === undefined ? {} : { channels: j(c) }), ...(r === undefined ? {} : { rooms: j(r) }) })),
    ...[
      [{ [M]: ['c1', 'r1', 5], other: ['c2'] }, M, [{ id: 'r1', channels: [ch('c3'), ch('c4')] }, { id: 'r2', channels: [ch('c5')] }, null, 'x']],
      [{ [M]: 'c1' }, M, undefined],
      [null, M, undefined],
      ['abc', M, undefined],
      [{ [M]: ['c1'] }, '', undefined],
      [[['c1', 'r1']], '0', [{ id: 'r1', channels: [ch('c9')] }]],
      [{ constructor: ['c1'] }, 'constructor', undefined],
      [{}, 'toString', undefined],
    ].map(([knownBy, sender, localRooms]) => ({
      op: 'knownToSender',
      removed: j({ channelIds: ['c1', 'c2', 'c3', 'c5', 'c9'], roomIds: ['r1', 'r2'] }),
      ...(knownBy === undefined ? {} : { knownBy: j(knownBy) }), sender: j(sender), ...(localRooms === undefined ? {} : { localRooms: j(localRooms) }),
    })),
    ...[
      [{ [F]: ['c1', 'gone', 5], [M]: ['c2'], x: 'c1', e: [] }, M, true],
      [{ [F]: ['c1'] }, M, false],
      [{ [M]: ['gone'] }, M, true],
      [undefined, M, true],
      [null, '', true],
      ['abc', F, true],
      [[['c1'], ['c2']], '1', true],
      [{ [M]: ['c1', 'c2'] }, M, true],
      [{}, 'toString', true],
      [{ toString: ['c1'] }, 'toString', true],
      [JSON.parse('{"__proto__":["c1"]}'), '__proto__', true],
      [{}, '__proto__', true],
      [JSON.parse('{"__proto__":["c1"],"b":["c2"]}'), 'b', true],
    ].map(([prev, sender, may]) => ({ op: 'recordKnownBy', ...(prev === undefined ? {} : { prev: j(prev) }), sender: j(sender), may, incoming: j(['c1', 'c3', 'gone2']), held: j(['c1', 'c2', 'c3']) })),
    ...[[['a'], ['a', 'b']], [['a', 'b'], ['b']], [[], []]].map(([was, now]) => ({ op: 'gained', was: j(was), is: j(now) })),
    ...[
      [undefined, undefined], [undefined, {}], [{}, {}], [{ a: ['x', 'y'] }, { a: ['y', 'x', 'x'] }], [{ a: ['x'], b: [] }, { a: ['x'] }],
      [{ a: ['x'], b: ['y'] }, { b: ['y'], a: ['x'] }], [{ a: ['x'] }, { a: ['z'] }], [{ a: 'x' }, {}], [[['x']], { 0: ['x'] }],
      [JSON.parse('{"__proto__":["x"]}'), {}], ['x', undefined], [{ a: [5, 'x'] }, { a: ['x'] }],
    ].map(([prev, next]) => ({ op: 'knownByChanged', ...(prev === undefined ? {} : { prev: j(prev) }), ...(next === undefined ? {} : { next: j(next) }) })),
  ],
};

// ── ids ────────────────────────────────────────────────────────────────────

const BOUND = `space-${'0123456789abcdef'.repeat(2)}-${'a'.repeat(24)}`;
const IDS: Scenario = {
  name: 'the ids',
  steps: [
    ...[F, `AC-${F.slice(0, 4)}-${F.slice(4, 8)}`, 'ac-ABCD-ef01', '1234567890ab'].map((founder) => ({ op: 'spaceId', founder: j(founder) })),
    ...['', 'AC-', 'xyz', '--', 5, null, 'ÄB', 'K12'].map((founder) => ({ op: 'spaceId', founder: j(founder) })),
    ...[BOUND, 'space-123', `space-${'A'.repeat(32)}-${'a'.repeat(24)}`, `${BOUND}\n`, `space-${'0'.repeat(32)}-${'0'.repeat(25)}`, `space-${'0'.repeat(31)}-${'0'.repeat(24)}`, 5, null, `space-${'0'.repeat(32)}_${'0'.repeat(24)}`]
      .map((id) => ({ op: 'bound', id: j(id) })),
    ...['ch', 'sub', 'post', 'cmt', 'role'].map((kind) => ({ op: 'itemId', kind })),
  ],
};
/** Steps whose answer needs the id made just before (bindsTo). */
const BINDS = [F, `AC-${F.toUpperCase()}`, M, '', 5];

// ── emojis ─────────────────────────────────────────────────────────────────

const E = (id: string, shortcode: string, over: Record<string, unknown> = {}) => ({ id, spaceId: 's1', shortcode, imageData: PNG, mime: 'image/png', createdAt: T0, createdBy: F, ...over });
const EMOJIS: Scenario = {
  name: 'the emojis',
  steps: [
    { op: 'emojis', id: 's1' },
    { op: 'addEmoji', emoji: j(E('e1', 'lachen')) },
    { op: 'addEmoji', emoji: j(E('e2', 'lachen')) },
    { op: 'addEmoji', emoji: j(E('e3', 'mit leer')) },
    { op: 'addEmoji', emoji: j(E('e4', 'a'.repeat(33))) },
    { op: 'addEmoji', emoji: j({ id: 'e5', spaceId: 's1', imageData: PNG }) },
    { op: 'addEmoji', emoji: j(E('e6', 'zwei', { spaceId: 's2' })) },
    { op: 'addEmoji', emoji: j(E('e7', 'proto', { spaceId: '__proto__' })) },
    { op: 'addEmoji', emoji: j(E('e8', 'ctor', { spaceId: 'constructor' })) },
    { op: 'addEmoji', emoji: j({ shortcode: 'ohne', id: 'e9' }) },
    { op: 'addEmoji', emoji: 'null' },
    { op: 'emojis', id: 's1' },
    { op: 'emojis', id: 'undefined' },
    { op: 'emojis', id: '__proto__' },
    { op: 'deleteEmoji', spaceId: 's1', emojiId: j('e1') },
    { op: 'deleteEmoji', spaceId: 's1', emojiId: j('nie') },
    { op: 'deleteEmoji', spaceId: 'leer', emojiId: j('e1') },
    { op: 'deleteEmoji', spaceId: 'toString', emojiId: j('e1') },
    { op: 'replaceEmojis', spaceId: 's3', list: j([E('a', 'eins', { spaceId: 'falsch' }), null, { shortcode: 'x' }]) },
    { op: 'replaceEmojis', spaceId: 's3', list: '[]' },
    { op: 'replaceEmojis', spaceId: 's3', list: '[]' },
    { op: 'replaceEmojis', spaceId: 'valueOf', list: '[]' },
    { op: 'emojis', id: 's3' },
    ...['kaputt', 'null', '"abc"', '5', '[[]]', j({ s1: 'x', s2: [null], s3: { a: 1 } })].flatMap((value) => [
      raw('aregoland_space_custom_emojis', value),
      { op: 'emojis', id: 's1' },
      { op: 'emojis', id: '0' },
      { op: 'addEmoji', emoji: j(E('n1', 'neu')) },
      raw('aregoland_space_custom_emojis', value),
      { op: 'addEmoji', emoji: j(E('n2', 'neu', { spaceId: '0' })) },
      raw('aregoland_space_custom_emojis', value),
      { op: 'deleteEmoji', spaceId: 's2', emojiId: j('n1') },
      raw('aregoland_space_custom_emojis', value),
      { op: 'replaceEmojis', spaceId: 's1', list: '[]' },
      raw('aregoland_space_custom_emojis', value),
      { op: 'replaceEmojis', spaceId: 's1', list: j([E('r', 'r')]) },
    ]),
    raw('aregoland_space_custom_emojis', null),
    { op: 'full', on: true },
    { op: 'addEmoji', emoji: j(E('f1', 'voll')) },
    { op: 'emojis', id: 's1' },
    { op: 'addEmoji', emoji: j(E('f2', 'voll')) },
    { op: 'full', on: false },
    ...[
      null, 'x', {},
      [E('a', 'eins'), E('b', 'eins'), E('c', 'drei', { imageData: WEBP, mime: 'image/png' }), E('', 'leer'), E('d', 'bad code'), E('e', 'gif', { imageData: 'data:image/gif;base64,R0lG' }),
        E('f', 'gross', { imageData: `data:image/png;base64,${'A'.repeat(256 * 1024)}` }), E('g', 'ohnezeit', { createdAt: '', createdBy: 5 }), null, 'roh', [E('h', 'arr')],
        E('i', 'pad', { imageData: 'data:image/png;base64,AAAA===' }), E('k', 'kein', { imageData: 'data:image/png;base64,' }), { id: 'l', shortcode: 'zahl', imageData: PNG, createdAt: 7 }],
      Array.from({ length: 205 }, (_, i) => E(`m${i}`, `c${i}`)),
    ].map((value) => ({ op: 'sanitizeEmojis', raw: j(value), spaceId: 's7' })),
    { op: 'sanitizeEmojis', spaceId: 's7' },
    ...[PNG, WEBP, 'data:image/png;base64,', 'data:image/png;base64,a=b', 'DATA:image/png;base64,AA', 'data:image/jpeg;base64,AA', `${PNG}\n`, 'data:image/png;base64,ÄÄ'].map((url) => ({ op: 'mime', url: j(url) })),
  ],
};

// ── the network helper ─────────────────────────────────────────────────────

const HELPER: Scenario = {
  name: 'the network helper',
  steps: [
    { op: 'helper', id: 's1' },
    { op: 'helperEnabled' },
    { op: 'setHelper', id: 's1', on: true },
    { op: 'setMobile', id: 's1', on: true },
    { op: 'setMobile', id: 's2', on: true },
    { op: 'setHelper', id: '__proto__', on: true },
    { op: 'helper', id: 's1' },
    { op: 'helper', id: 's2' },
    { op: 'helper', id: 'toString' },
    { op: 'helperEnabled' },
    { op: 'setHelper', id: 's1', on: false },
    { op: 'helperEnabled' },
    ...['kaputt', 'null', '5', '"ab"', '[{"enabled":true},"x"]', j({ s1: 'ab', s2: { enabled: 1, mobileData: 'x', extra: true }, s3: null, s4: 0 })].flatMap((value) => [
      raw('aregoland_network_helper', value),
      ...['s1', 's2', 's3', '0'].map((id) => ({ op: 'helper', id })),
      { op: 'helperEnabled' },
      { op: 'setHelper', id: 's2', on: true },
      { op: 'setMobile', id: '1', on: true },
    ]),
  ],
};

export const SCENARIOS = [SPACES, MIGRATIONS, RULES, SEEN_ORDER, APPEARANCE, LISTS, IDS, EMOJIS, HELPER];

/** The JSON text a step hands in as a value, parsed (absent = `undefined`). */
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  const D = await import('../../../src/app/lib/spaces-domain');
  const L = await import('../../../src/app/lib/space-list-deleted');
  const K = await import('../../../src/app/lib/space-list-known-by');
  const I = await import('../../../src/app/lib/space-id');
  const E = await import('../../../src/app/lib/space-custom-emojis');
  const LK = await import('../../../src/app/lib/space-look');
  const TC = await import('../../../src/app/lib/space-text-color');
  const HP = await import('../../../src/app/lib/space-helper');
  const set = (t: unknown) => new Set(val(t) as string[]);
  return async (st: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = st as Record<string, unknown>;
    switch (st.op) {
      case 'spaces': return { ret: text(D.loadSpaces()) };
      case 'save': return { ret: text(D.saveSpaces(val(a.spaces) as never)) };
      case 'migrate': D.migrateSpaceFeaturesV1(); D.migrateErbfolgeRausV1(); return { ret: null };
      case 'features': return { ret: text(D.normalizeFeatures(val(a.value), (val(a.fallback) ?? D.ALL_FEATURES_ON) as never)) };
      case 'normalizeRoles': return { ret: text(D.normalizeMemberRoles(val(a.member) as never)) };
      case 'primaryRole': return { ret: text(D.primaryRole(val(a.roles) as never)) };
      case 'eventWebFlag': return { ret: text(D.migrateEventWebPublic(val(a.posts) as never, val(a.visibility) as never)) };
      case 'seenAll': return { ret: text(D.loadReportSeen()) };
      case 'seen': return { ret: text(D.isReportSeen(a.id as string)) };
      case 'markSeen': D.markReportSeen(a.id as string); return { ret: null };
      case 'order': {
        const houses = val(a.houses) as object[];
        return { ret: text(D.applyOrder(houses as never).map((h) => houses.indexOf(h))) };
      }
      case 'saveOrder': D.saveOrder(val(a.houses) as never); return { ret: null };
      case 'appearance': return { ret: text(D.loadAppearance(a.id as string)) };
      case 'saveAppearance': return { ret: text(D.saveAppearance(a.id as string, val(a.app) as never)) };
      case 'sanitizeAppearance': return { ret: text(D.sanitizeAppearance(val(a.raw))) };
      case 'textColor': return { ret: text(D.loadSpaceTextColor(a.id as string)) };
      case 'look': return { ret: text(D.loadSpaceLook(a.id as string)) };
      case 'sanitizeLook': return { ret: text(LK.sanitizeSpaceLook(val(a.raw))) };
      case 'toTextColor': return { ret: text(TC.toSpaceTextColor(val(a.raw))) };
      case 'lookOff': return { ret: text(LK.isSpaceLookOff(a.id as string)) };
      case 'setLookOff': LK.setSpaceLookOff(a.id as string, a.off as boolean); return { ret: null };
      case 'noteDeleted': return { ret: text(L.noteListDeleted(val(a.prev), val(a.ids) as string[])) };
      case 'deletedSet': return { ret: text([...L.listDeletedSet(val(a.record))]) };
      case 'without': return { ret: text(L.withoutDeleted(val(a.list) as never, set(a.deleted))) };
      case 'roomsWithout': return { ret: text(L.roomsWithoutDeleted(val(a.rooms) as never, set(a.deleted))) };
      case 'newToDevice': return {
        ret: text(L.listEntriesNewToDevice({
          localChannels: val(a.localChannels) as never, localRooms: val(a.localRooms) as never,
          incomingChannels: val(a.incomingChannels) as never, incomingRooms: val(a.incomingRooms) as never, deleted: set(a.deleted),
        })),
      };
      case 'idsOf': return { ret: text([...K.listIdsOf(val(a.channels), val(a.rooms))]) };
      case 'knownToSender': return { ret: text(K.removalsKnownToSender(val(a.removed) as never, val(a.knownBy), val(a.sender) as string, val(a.localRooms))) };
      case 'recordKnownBy': return { ret: text(K.recordListKnownBy(val(a.prev), val(a.sender) as string, a.may as boolean, set(a.incoming), set(a.held))) };
      case 'gained': return { ret: text(K.listGained(set(a.was), set(a.is))) };
      case 'knownByChanged': return { ret: text(K.listKnownByChanged(val(a.prev), val(a.next) as never)) };
      case 'spaceId': {
        const made = await I.createSpaceId(val(a.founder) as string);
        // The randomness the platform drew, read back from the id it made.
        return { ret: text(made), extra: { rand: made.split('-')[1], binds: await Promise.all(BINDS.map((f) => I.spaceIdBindsTo(made, f as string))) } };
      }
      case 'bound': return { ret: text(I.isBoundSpaceId(val(a.id) as string)), extra: { binds: await Promise.all(BINDS.map((f) => I.spaceIdBindsTo(val(a.id) as string, f as string))) } };
      case 'itemId': {
        const made = I.createSpaceItemId(a.kind as never);
        return { ret: text(made), extra: { rand: made.slice(made.indexOf('-') + 1) } };
      }
      case 'emojis': return { ret: text(E.loadCustomEmojis(a.id as string)) };
      case 'addEmoji': return { ret: text(E.addCustomEmoji(val(a.emoji) as never)) };
      case 'deleteEmoji': return { ret: text(E.deleteCustomEmoji(a.spaceId as string, val(a.emojiId) as string)) };
      case 'replaceEmojis': return { ret: text(E.replaceCustomEmojis(a.spaceId as string, val(a.list) as never)) };
      case 'sanitizeEmojis': return { ret: text(E.sanitizeCustomEmojis(val(a.raw), a.spaceId as string)) };
      case 'mime': return { ret: text(E.emojiDataUrlMime(val(a.url) as string)) };
      case 'helper': return { ret: text(HP.getHelperConfig(a.id as string)) };
      case 'helperEnabled': return { ret: text(HP.listEnabledHelperSpaces()) };
      case 'setHelper': HP.setHelperEnabled(a.id as string, a.on as boolean); return { ret: null };
      case 'setMobile': HP.setHelperMobileData(a.id as string, a.on as boolean); return { ret: null };
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  return withRig('house-store-3901b', KEYS, async (rig) => {
    const op = await rigOps();
    const common = commonOps(rig, () => ({}));
    const played = await play(rig, SCENARIOS, common, op);
    return {
      note: 'Card 6 house store (3901b): each scenario starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined), its answer ret (JSON text, or the error it threw), the events and the stored texts after. spaceId/itemId carry the randomness read back from the id (rand); bound/spaceId carry spaceIdBindsTo for the founders of BINDS (binds).',
      sources: ['src/app/lib/spaces-domain.ts', 'src/app/lib/space-list-deleted.ts', 'src/app/lib/space-list-known-by.ts', 'src/app/lib/space-id.ts', 'src/app/lib/space-custom-emojis.ts', 'src/app/lib/space-look.ts', 'src/app/lib/space-text-color.ts', 'src/app/lib/space-helper.ts'],
      keys: [...KEYS],
      binds: BINDS,
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-store', [
    ['no house was lifted', (s) => s.op === 'spaces' && typeof s.ret === 'string' && s.ret.includes('"payStatus":"active"')],
    ['no stored shape threw', (s) => throws(s)],
    ['no id was made', (s) => s.op === 'spaceId' && typeof s.ret === 'string' && s.ret.startsWith('"space-')],
  ]);
}
