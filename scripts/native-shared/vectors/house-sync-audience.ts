/**
 * House sync audience vectors (N2, 4007a; card 6 part 2b „sync payload,
 * merges"): who may hold what of a house — the recipient filters a house
 * sync runs before anything leaves the device (roster, posts, channels,
 * rooms with the org tree's sight, reports, a child's configuration and the
 * child-data rule) and the authority of a received sync's sender, written by
 * the web app's own functions in `spaces-domain.ts` (with `org-tree.ts`,
 * `room-membership.ts`, `room-tree.ts` beneath the room filter).
 *
 * Same harness as `people.ts`: every step is one web function with its
 * arguments as JSON text (absent = `undefined`) and its answer `ret` (JSON
 * text, or the error it threw). `guardians` is what the step's
 * `guardiansOf(childId)` knows (child id → guardian device ids). The
 * authority's two sets cross as lists in their order. Since 4007a these
 * functions are adapters over the core, so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch,
 * which the core must keep (`core/tests/vectors_house_sync.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const F = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const A = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const L = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const G = 'd4d4d4d4d4d4d4d4d4d4d4d4';
const K = 'e5e5e5e5e5e5e5e5e5e5e5e5';
const F2 = 'f6f6f6f6f6f6f6f6f6f6f6f6';
const K2 = 'a7a7a7a7a7a7a7a7a7a7a7a7';
const P = 'b8b8b8b8b8b8b8b8b8b8b8b8';
const X = 'c9c9c9c9c9c9c9c9c9c9c9c9';

const devices = (...ids: string[]) => ({ accountId: 'acc', devices: ids.map((deviceId) => ({ deviceId })) });
const MEMBERS = [
  { deviceId: F, role: 'founder', roles: ['founder'], memberDevices: devices(F, F2) },
  { deviceId: A, role: 'admin', roles: ['admin'] },
  { deviceId: L, role: 'Lehrer', roles: ['Lehrer', 'guest'] },
  { deviceId: G, role: 'guest' },
  { deviceId: K, role: 'guest', roles: ['guest', 'Kind'], memberDevices: devices(K, K2) },
  { deviceId: P, role: 'Eltern', roles: ['Eltern'] },
];

const step = (op: string, args: Record<string, unknown>): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};

// ── posts, channels, reports, roster ───────────────────────────────────────

const POSTS = [
  { id: 'p1', public: true, title: 'Fest' },
  { id: 'p2', readRoles: ['Lehrer'] },
  { id: 'p3', readRoles: [] },
  { id: 'p4' },
  { id: 'p5', readRoles: 'Lehrerzimmer' },
  { id: 'p6', public: 'true', readRoles: ['Eltern', 'Kind'] },
];
const CHANNELS = [
  { id: 'c1', isGlobal: true, name: 'Alle' },
  { id: 'c2', public: true },
  { id: 'c3', readRoles: ['Lehrer'] },
  { id: 'c4', readRoles: [] },
  { id: 'c5' },
  { id: 'c6', readRoles: ['admin', 'founder'] },
  { id: 'c7', readRoles: 'guest' },
];
const REPORTS = [
  { id: 'r1', targetRoleId: 'admin', reporterId: G, preview: 'x' },
  { id: 'r2', targetRoleId: 'Lehrer' },
  { id: 'r3' },
  { id: 'r4', targetRoleId: 'founder', note: 'n' },
];

const LISTS: Scenario = {
  name: 'posts, channels, reports and the roster per recipient',
  steps: [
    ...[F, F2, A, L, G, K, K2, P, X, '', undefined].flatMap((rec) => [
      step('posts', { posts: POSTS, recipientId: rec, members: MEMBERS }),
      step('channels', { channels: CHANNELS, recipientId: rec, members: MEMBERS }),
      step('reports', { reports: REPORTS, recipientId: rec, members: MEMBERS }),
      step('members', { members: MEMBERS, recipientId: rec }),
    ]),
    step('posts', { posts: [], recipientId: F, members: MEMBERS }),
    step('posts', { recipientId: F, members: MEMBERS }),
    step('posts', { posts: POSTS, recipientId: G }),
    step('posts', { posts: POSTS, recipientId: G, members: null }),
    step('posts', { posts: [null], recipientId: G, members: MEMBERS }),
    step('posts', { posts: [null], recipientId: F, members: MEMBERS }),
    step('posts', { posts: 'abc', recipientId: F, members: MEMBERS }),
    step('posts', { posts: 'abc', members: MEMBERS }),
    step('posts', { posts: { length: 0 }, recipientId: F, members: MEMBERS }),
    step('posts', { posts: { a: 1 }, recipientId: F, members: MEMBERS }),
    step('posts', { posts: [{ readRoles: { length: 2 } }], recipientId: L, members: MEMBERS }),
    step('posts', { posts: [{ readRoles: [] }], recipientId: L, members: [{ deviceId: L, roles: 'Lehrer' }] }),
    step('posts', { posts: POSTS, recipientId: L, members: [{ deviceId: L, roles: { length: 1 } }] }),
    step('posts', { posts: POSTS, recipientId: L, members: [{ deviceId: L, roles: [], role: 'Lehrer' }] }),
    step('posts', { posts: POSTS, recipientId: L, members: [{ deviceId: L, roles: [] }] }),
    step('posts', { posts: POSTS, recipientId: L, members: [null] }),
    step('posts', { posts: POSTS, recipientId: L, members: 'x' }),
    step('posts', { posts: POSTS, recipientId: L, members: { a: 1 } }),
    step('posts', { posts: POSTS, recipientId: K2, members: [{ deviceId: K, roles: ['Kind'], memberDevices: { devices: 'x' } }] }),
    step('posts', { posts: POSTS, recipientId: K2, members: [{ deviceId: K, roles: ['Kind'], memberDevices: { devices: [null, { deviceId: K2 }] } }] }),
    step('posts', { posts: POSTS, recipientId: K2, members: [{ deviceId: K, roles: ['Kind'], memberDevices: 'x' }] }),
    step('posts', { posts: POSTS, recipientId: 5, members: [{ deviceId: 5, roles: ['Lehrer'] }] }),
    step('channels', { channels: [{ isGlobal: 'yes' }, { public: 1 }, { readRoles: 'Lehrer' }], recipientId: L, members: MEMBERS }),
    step('channels', { channels: [null], recipientId: L, members: MEMBERS }),
    step('channels', { channels: 7, recipientId: L, members: MEMBERS }),
    step('channels', { channels: CHANNELS, recipientId: L, members: [{ deviceId: L, roles: 'Lehrer' }] }),
    step('reports', { reports: [null], recipientId: A, members: MEMBERS }),
    step('reports', { reports: [{ targetRoleId: null }], recipientId: A, members: [{ deviceId: A, roles: [null] }] }),
    step('reports', { reports: REPORTS, recipientId: A, members: [{ deviceId: A, roles: 'xadminx' }] }),
    step('reports', { reports: 'abc', recipientId: A, members: MEMBERS }),
    step('reports', { reports: { length: 1 }, recipientId: A, members: MEMBERS }),
    step('members', { members: null, recipientId: F }),
    step('members', { members: [null], recipientId: F }),
    step('members', { members: [{ deviceId: 'x' }, null], recipientId: 'x' }),
    step('members', { members: { length: 0 }, recipientId: F }),
  ],
};

// ── rooms: the org tree's sight ────────────────────────────────────────────

const ROOMS = [
  { id: 'r-a', spaceId: 's', name: 'Klasse 1', memberIds: [L, G], channels: CHANNELS.slice(0, 4), createdAt: '2026-09-01T10:00:00.000Z' },
  { id: 'r-b', spaceId: 's', name: 'Unter A', parentRoomId: 'r-a', memberIds: [G], channels: [{ id: 'cb', readRoles: ['guest'] }] },
  { id: 'r-c', spaceId: 's', name: 'Versteckt', orgVisibility: 'none', memberIds: [L] },
  { id: 'r-d', spaceId: 's', name: 'Nur Raum', orgVisibility: 'room_members', memberIds: [L], creatorId: G },
  { id: 'r-e', spaceId: 's', name: 'Unter D', parentRoomId: 'r-d', orgVisibility: 'room_members', memberIds: [L, G] },
  { id: 'r-f', spaceId: 's', name: 'Rollen', orgVisibility: 'room_members', memberIds: [], visibleRoles: ['Eltern'] },
  { id: 'r-g', spaceId: 's', name: 'Alt', orgVisibility: 'all', memberIds: [] },
  { id: 'r-h', spaceId: 's', name: 'Waise', parentRoomId: 'r-zz', memberIds: [G] },
  { id: 'r-i', spaceId: 's', name: 'Mod', orgVisibility: 'room_members', memberIds: [], moderatorId: K },
  { id: 'r-j', spaceId: 's', name: 'Komisch', orgVisibility: 'weird', memberIds: [A] },
];

const TREE: Scenario = {
  name: 'rooms per recipient (the org tree)',
  steps: [
    ...[F, F2, A, L, G, K, K2, P, X, '', undefined].map((rec) => step('rooms', { rooms: ROOMS, recipientId: rec, members: MEMBERS, founderId: F })),
    step('rooms', { rooms: ROOMS, recipientId: G, members: MEMBERS }),
    step('rooms', { rooms: ROOMS, recipientId: G, members: MEMBERS, founderId: G }),
    step('rooms', { rooms: ROOMS, recipientId: X, members: MEMBERS, founderId: X }),
    step('rooms', { rooms: [], recipientId: F, members: MEMBERS, founderId: F }),
    step('rooms', { recipientId: F, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [null], recipientId: F, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: 'abc', recipientId: F, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: ['abc'], recipientId: F, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [5, { id: 'x' }], recipientId: G, members: MEMBERS, founderId: F }),
    // Cycles and doubles: a room its own parent, two rooms one id, a loop of two.
    step('rooms', { rooms: [{ id: 'y', parentRoomId: 'y', memberIds: [G] }, { id: 'z1', parentRoomId: 'z2' }, { id: 'z2', parentRoomId: 'z1' }], recipientId: G, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [{ id: 'd', memberIds: [G] }, { id: 'd', orgVisibility: 'none' }, { id: 'e', parentRoomId: 'd', orgVisibility: 'room_members', memberIds: [G] }], recipientId: G, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [{ id: 'p', orgVisibility: 'room_members', memberIds: [G] }, { id: 'q', parentRoomId: 'p', orgVisibility: 'room_members', memberIds: [L] }], recipientId: G, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [{ id: 'p', orgVisibility: 'room_members', memberIds: 'd4' }], recipientId: 'd', members: [{ deviceId: 'd' }], founderId: F }),
    step('rooms', { rooms: [{ id: 'p', orgVisibility: 'room_members', memberIds: { a: 1 } }], recipientId: G, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [{ id: 'p', orgVisibility: 'room_members', memberIds: 5 }], recipientId: G, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [{ id: 'p', orgVisibility: 'room_members', memberIds: [], visibleRoles: 'Eltern' }], recipientId: P, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [{ id: 'p', orgVisibility: 'room_members', memberIds: [], visibleRoles: ['Eltern'] }], recipientId: P, members: [{ deviceId: P, roles: 'Eltern' }], founderId: F }),
    step('rooms', { rooms: [{ id: 'p', channels: 'x' }], recipientId: G, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [{ id: 'p', channels: null }], recipientId: G, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [{ id: 'p', channels: [null] }], recipientId: G, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [{ id: { o: 1 }, memberIds: [G] }, { id: [1], memberIds: [G] }], recipientId: G, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [{ id: 'p', orgVisibility: null }, { id: 'q', parentRoomId: null }], recipientId: G, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: [{ id: 'p', parentRoomId: 0 }, { id: 0 }, { id: 'q', parentRoomId: 0 }], recipientId: G, members: MEMBERS, founderId: F }),
    step('rooms', { rooms: ROOMS, recipientId: K2, members: [{ deviceId: K, memberDevices: { devices: 'x' } }], founderId: F }),
    step('rooms', { rooms: ROOMS, recipientId: K2, members: [{ deviceId: K, role: 'admin', memberDevices: devices(K, K2) }], founderId: F }),
    step('rooms', { rooms: ROOMS, recipientId: G, members: [null], founderId: F }),
    step('rooms', { rooms: ROOMS, recipientId: G, members: 'x', founderId: F }),
    step('rooms', { rooms: ROOMS, recipientId: G, founderId: F }),
  ],
};

// ── a child's data ─────────────────────────────────────────────────────────

const GUARDIANS = { [K]: [P], [G]: [], 'k-x': [X] };
const CONFIGS = [
  { childId: K, spaceId: 's', ogsUntil: '15:00', bus: '07:10' },
  { childId: G, spaceId: 's' },
  { childId: 'k-x' },
  { childId: 5 },
  null,
  { spaceId: 's' },
];

const CHILD: Scenario = {
  name: "a child's data (3404)",
  steps: [
    ...[K, K2, P, F, F2, G, A, X, '', undefined].flatMap((rec) => [
      step('mayReceive', { childId: K, recipientId: rec, members: MEMBERS, myDeviceId: F, guardians: GUARDIANS }),
      step('mayReceive', { childId: K, recipientId: rec, members: MEMBERS, guardians: GUARDIANS }),
      step('configs', { configs: CONFIGS, recipientId: rec, members: MEMBERS, myDeviceId: A, guardians: GUARDIANS }),
    ]),
    step('mayReceive', { childId: '', recipientId: P, members: MEMBERS, guardians: GUARDIANS }),
    step('mayReceive', { childId: K, recipientId: P, members: null, guardians: GUARDIANS }),
    step('mayReceive', { childId: K, recipientId: P, members: [{ deviceId: 'pp', memberDevices: devices('pp', P) }], guardians: { [K]: ['pp'] } }),
    step('mayReceive', { childId: K, recipientId: 'pp', members: [{ deviceId: 'pp', memberDevices: devices('pp', P) }], guardians: { [K]: [P] } }),
    step('mayReceive', { childId: K, recipientId: 'pp', members: [{ deviceId: 'pp', memberDevices: { devices: 'x' } }], guardians: { [K]: [P] } }),
    step('mayReceive', { childId: K, recipientId: 'pp', members: [{ deviceId: 'pp', memberDevices: { devices: [null] } }], guardians: { [K]: [P] } }),
    step('mayReceive', { childId: K, recipientId: G, members: MEMBERS, myDeviceId: 'unknown', guardians: GUARDIANS }),
    step('configs', { configs: [], recipientId: P, members: MEMBERS, guardians: GUARDIANS }),
    step('configs', { recipientId: P, members: MEMBERS, guardians: GUARDIANS }),
    step('configs', { configs: 'abc', recipientId: P, members: MEMBERS, guardians: GUARDIANS }),
  ],
};

// ── the sender of a received sync ──────────────────────────────────────────

const CUSTOM = [
  { name: 'Lehrer', permissions: { manageChats: true, manageSchedule: true, inviteMembers: false, viewSettings: true, visibleSettingsSections: ['appearance', 'tags', 5, 'appearance'] } },
  { name: 'Eltern', permissions: { manageRoles: true, viewSettings: false, visibleSettingsSections: ['visibility'] } },
  { name: 'Kind', permissions: null },
  { name: 'Kassenwart', permissions: { 2: true, manageChats: 'yes', joinIdentity: true, viewSettings: 1, visibleSettingsSections: 'joinIdentity' } },
  null,
  'roh',
];
const FIELDS = ['identity', 'tags', 'visibility', 'joinIdentity', 'features', 'restrictReactions', 'channels', 'rooms', 'taskTemplates', 'schedule', 'founderGoneAction', 'founderLastSeen', 'attachmentCloudFolder'];
const auth = (input: Record<string, unknown>) => step('authority', { input });

const SENDER: Scenario = {
  name: 'the sender of a received sync (2945)',
  steps: [
    ...[F, F2, A, L, G, K, K2, P, X, 'node-1', '', undefined].map((s) => auth({ members: MEMBERS, customRoles: CUSTOM, founderId: F, senderDeviceId: s, myDeviceId: K, houseNodeIds: ['node-1'] })),
    auth({ members: MEMBERS, customRoles: CUSTOM, founderId: F, senderDeviceId: K2 }),
    auth({ members: MEMBERS, customRoles: CUSTOM, senderDeviceId: F2, myDeviceId: F2 }),
    auth({ members: MEMBERS, senderDeviceId: L }),
    auth({ customRoles: CUSTOM, senderDeviceId: L, founderId: L }),
    auth({ members: [{ deviceId: 'k', roles: ['Kassenwart', 'Lehrer'] }], customRoles: CUSTOM, senderDeviceId: 'k' }),
    auth({ members: [{ deviceId: 'k', roles: 'xfounderx' }], customRoles: CUSTOM, senderDeviceId: 'k' }),
    auth({ members: [{ deviceId: 'k', roles: 'Lehrer' }], customRoles: CUSTOM, senderDeviceId: 'k' }),
    auth({ members: [{ deviceId: 'k', roles: 'Lehrer' }], customRoles: 'xyz', senderDeviceId: 'k' }),
    auth({ members: [{ deviceId: 'k', roles: ['Lehrer'] }], customRoles: { a: 1 }, senderDeviceId: 'k' }),
    auth({ members: [{ deviceId: 'k', roles: ['Lehrer'] }], customRoles: CUSTOM, senderDeviceId: 'k', houseNodeIds: 'xkx' }),
    auth({ members: [{ deviceId: 'k', roles: ['x', 'guest'] }], senderDeviceId: 'k', houseNodeIds: 5 }),
    auth({ members: [{ deviceId: 'k', role: 'guest' }, null], senderDeviceId: 'z' }),
    auth({ members: [{ deviceId: 'k', roles: [{ x: 1 }] }], senderDeviceId: 'k' }),
    auth({ members: [{ deviceId: 'k', roles: [5] }], customRoles: [{ name: 5, permissions: 'ab' }], senderDeviceId: 'k' }),
    step('authority', { input: null }),
    ...[
      { founder: true, admin: false, self: false, role: 'founder', perms: [], sections: [] },
      { founder: false, admin: true, self: false, role: 'admin', perms: [], sections: [] },
      { founder: false, admin: false, self: true, role: 'guest', perms: [], sections: [] },
      { founder: false, admin: false, self: false, role: 'Lehrer', perms: ['manageChats', 'manageSchedule', 'viewSettings'], sections: ['appearance', 'tags'] },
      { founder: false, admin: false, self: false, role: 'Eltern', perms: ['manageRoles'], sections: ['visibility', 'joinIdentity'] },
      { founder: false, admin: false, self: false, role: 'guest', perms: [], sections: [] },
    ].flatMap((a) => FIELDS.map((field) => ({ op: 'may', auth: j(a), field }))),
  ],
};

export const SCENARIOS = [LISTS, TREE, CHILD, SENDER];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  const D = await import('../../../src/app/lib/spaces-domain');
  return async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    const guardians = (val(a.guardians) ?? {}) as Record<string, string[]>;
    const ctx = () => ({
      members: val(a.members) as never,
      ...(a.myDeviceId === undefined ? {} : { myDeviceId: val(a.myDeviceId) as string }),
      guardiansOf: (id: string) => new Set(guardians[id] ?? []),
    });
    switch (st.op) {
      case 'posts': return { ret: text(D.filterPostsForRecipient(val(a.posts) as never, val(a.recipientId) as never, val(a.members) as never)) };
      case 'channels': return { ret: text(D.filterChannelsForRecipient(val(a.channels) as never, val(a.recipientId) as never, val(a.members) as never)) };
      case 'reports': return { ret: text(D.filterReportsForRecipient(val(a.reports) as never, val(a.recipientId) as never, val(a.members) as never)) };
      case 'members': return { ret: text(D.filterMembersForRecipient(val(a.members) as never, val(a.recipientId) as never)) };
      case 'rooms': return { ret: text(D.filterRoomsForRecipient(val(a.rooms) as never, val(a.recipientId) as never, val(a.members) as never, val(a.founderId) as never)) };
      case 'mayReceive': return { ret: text(D.mayReceiveChildData(val(a.childId) as never, val(a.recipientId) as never, ctx())) };
      case 'configs': return { ret: text(D.filterChildConfigsForRecipient(val(a.configs) as never, val(a.recipientId) as never, ctx())) };
      case 'authority': {
        const r = D.spaceSyncSenderAuthority(val(a.input) as never);
        return { ret: text({ ...r, perms: [...r.perms], sections: [...r.sections] }) };
      }
      case 'may': {
        const x = val(a.auth) as { perms: string[]; sections: string[] };
        return { ret: text(D.spaceSyncSenderMay({ ...x, perms: new Set(x.perms), sections: new Set(x.sections) } as never, a.field as never)) };
      }
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  return withRig('house-sync-audience-4007a', [], async (rig) => {
    const op = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, op);
    return {
      note: 'Card 6 house sync audience (4007a): every step is one web function with its arguments as JSON text (absent = undefined) and its answer ret (JSON text, or the error it threw); guardians = what guardiansOf(childId) knows; the authority\'s perms/sections sets as lists in their order.',
      sources: ['src/app/lib/spaces-domain.ts', 'src/app/lib/org-tree.ts', 'src/app/lib/room-membership.ts', 'src/app/lib/room-tree.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-sync-audience', [
    ['no room was hidden', (s) => s.op === 'rooms' && typeof s.ret === 'string' && !s.ret.includes('"r-c"') && s.ret.includes('"r-a"')],
    ['no malformed list threw', (s) => throws(s)],
    ['no child data passed', (s) => s.op === 'mayReceive' && s.ret === 'true'],
  ]);
}
