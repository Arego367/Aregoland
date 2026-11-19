/**
 * House org tree vectors (N2 follow-up 4459b; card 6 6.70/6.141): the
 * organisation chart a viewer sees of a house's rooms — written by the web
 * app's own `org-tree.ts` (`buildOrgTree`, `effectiveOrgVisibility`).
 *
 * The sight: a sibling device sees as the member that carries it (1221), the
 * founder and an admin see every room, a room on `none` is hidden, on
 * `house_members` (the default, and the legacy `all`, 1210) only members see
 * it, on `room_members` only who passes the room's person and role masks
 * along every parent (creator and moderator always); a hidden room hides its
 * whole subtree, and the member list of a shown room is open only to who may
 * enter it (`showMembers`).
 *
 * Same harness as `people.ts`: every step is one web function with its
 * arguments as JSON text (absent = `undefined`) and its answer `ret` (JSON
 * text, or the error it threw). Since 4459b `org-tree.ts` is an adapter over
 * the core, so writing this file runs the core — the committed file is the
 * web app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_house_org_tree.rs`).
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

const ROOMS = [
  { id: 'r-a', spaceId: 's', name: 'Klasse 1', memberIds: [L, G] },
  { id: 'r-b', spaceId: 's', name: 'Unter A', parentRoomId: 'r-a', memberIds: [G] },
  { id: 'r-b2', spaceId: 's', name: 'Unter B', parentRoomId: 'r-b', orgVisibility: 'room_members', memberIds: [G, L] },
  { id: 'r-c', spaceId: 's', name: 'Versteckt', orgVisibility: 'none', memberIds: [L] },
  { id: 'r-c2', spaceId: 's', name: 'Unter Versteckt', parentRoomId: 'r-c', memberIds: [L, G] },
  { id: 'r-d', spaceId: 's', name: 'Nur Raum', orgVisibility: 'room_members', memberIds: [L], creatorId: G },
  { id: 'r-e', spaceId: 's', name: 'Unter D', parentRoomId: 'r-d', orgVisibility: 'room_members', memberIds: [L, G] },
  { id: 'r-f', spaceId: 's', name: 'Rollen', orgVisibility: 'room_members', memberIds: [], visibleRoles: ['Eltern'] },
  { id: 'r-g', spaceId: 's', name: 'Alt', orgVisibility: 'all', memberIds: [] },
  { id: 'r-h', spaceId: 's', name: 'Waise', parentRoomId: 'r-zz', memberIds: [G] },
  { id: 'r-i', spaceId: 's', name: 'Mod', orgVisibility: 'room_members', memberIds: [], moderatorId: K },
  { id: 'r-j', spaceId: 's', name: 'Komisch', orgVisibility: 'weird', memberIds: [A] },
  { id: 'r-k', spaceId: 's', name: 'Haus', orgVisibility: 'house_members', memberIds: [] },
];

const step = (op: string, args: Record<string, unknown>): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};
const tree = (rooms: unknown, viewerDeviceId: unknown, spaceMembers: unknown, founderId: unknown) =>
  step('tree', { rooms, options: { viewerDeviceId, spaceMembers, founderId } });

const SIGHT: Scenario = {
  name: 'the org tree per viewer',
  steps: [
    ...[F, F2, A, L, G, K, K2, P, X, '', undefined].map((v) => tree(ROOMS, v, MEMBERS, F)),
    tree(ROOMS, G, MEMBERS, undefined),
    tree(ROOMS, G, MEMBERS, G),
    tree(ROOMS, X, MEMBERS, X),
    tree(ROOMS, undefined, MEMBERS, undefined),
    tree(ROOMS, '', MEMBERS, ''),
    tree(ROOMS, '', 'x', F),
    tree(ROOMS, undefined, null, F),
    tree(ROOMS, K2, [{ deviceId: K, role: 'admin', memberDevices: devices(K, K2) }], F),
    tree(ROOMS, K2, [{ deviceId: K, memberDevices: { devices: 'x' } }], F),
    tree(ROOMS, K2, [{ deviceId: K, memberDevices: 'x' }], F),
    tree(ROOMS, K2, [{ deviceId: K, memberDevices: { devices: [null, { deviceId: K2 }] } }], F),
    tree(ROOMS, K2, [{ deviceId: null, memberDevices: devices(K2) }], F),
    tree(ROOMS, K2, [{ memberDevices: devices(K2) }, { deviceId: K2 }], F),
    tree(ROOMS, K2, [5, { deviceId: K, memberDevices: devices(K2) }], F),
    tree(ROOMS, G, [null], F),
    tree(ROOMS, G, [{ deviceId: G }, null], F),
    tree(ROOMS, G, 'x', F),
    tree(ROOMS, G, { a: 1 }, F),
    tree(ROOMS, G, undefined, F),
    tree(ROOMS, P, [{ deviceId: P, roles: 'Eltern' }], F),
    tree(ROOMS, P, [{ deviceId: P, roles: [], role: 'Eltern' }], F),
    tree(ROOMS, 5, [{ deviceId: 5, role: 'admin' }], F),
  ],
};

const BROKEN: Scenario = {
  name: 'broken room lists',
  steps: [
    tree([], F, MEMBERS, F),
    tree(undefined, F, MEMBERS, F),
    tree(null, F, MEMBERS, F),
    tree('abc', F, MEMBERS, F),
    tree({ length: 1 }, F, MEMBERS, F),
    tree([null], F, MEMBERS, F),
    tree([{ id: 'a' }, null], G, MEMBERS, F),
    tree(['abc', 'abc', 5], G, MEMBERS, F),
    tree(['abc', 5, 'abc'], G, [{ deviceId: G }], F),
    tree([5, { id: 'x' }], G, MEMBERS, F),
    // Cycles and doubles: a room its own parent, a loop of two, two rooms one id.
    tree([{ id: 'y', parentRoomId: 'y', memberIds: [G] }, { id: 'z1', parentRoomId: 'z2' }, { id: 'z2', parentRoomId: 'z1' }], G, MEMBERS, F),
    tree([{ id: 'd', memberIds: [G] }, { id: 'd', orgVisibility: 'none' }, { id: 'e', parentRoomId: 'd', orgVisibility: 'room_members', memberIds: [G] }], G, MEMBERS, F),
    tree([{ id: 'd', orgVisibility: 'none' }, { id: 'd', memberIds: [G] }, { id: 'e', parentRoomId: 'd' }], G, MEMBERS, F),
    tree([{ id: 'd', orgVisibility: 'none' }, { id: 'd', memberIds: [G] }, { id: 'e', parentRoomId: 'd' }], F, MEMBERS, F),
    tree([{ id: 'p', orgVisibility: 'room_members', memberIds: [G] }, { id: 'q', parentRoomId: 'p', orgVisibility: 'room_members', memberIds: [L] }], G, MEMBERS, F),
    tree([{ id: 'p', orgVisibility: 'room_members', memberIds: 'd4' }], 'd', [{ deviceId: 'd' }], F),
    tree([{ id: 'p', orgVisibility: 'room_members', memberIds: { a: 1 } }], G, MEMBERS, F),
    tree([{ id: 'p', orgVisibility: 'room_members', memberIds: 5 }], G, MEMBERS, F),
    tree([{ id: 'p', memberIds: 5 }], G, MEMBERS, F),
    tree([{ id: 'p', orgVisibility: 'room_members', memberIds: [], visibleRoles: 'Eltern' }], P, MEMBERS, F),
    tree([{ id: { o: 1 }, memberIds: [G] }, { id: [1], memberIds: [G] }, { id: 'c', parentRoomId: { o: 1 } }], G, MEMBERS, F),
    tree([{ id: 'p', orgVisibility: null }, { id: 'q', parentRoomId: null }, { id: 'r', orgVisibility: 5 }, { id: 's', orgVisibility: { v: 'none' } }], G, MEMBERS, F),
    tree([{ id: 'p', parentRoomId: 0 }, { id: 0 }, { id: 'q', parentRoomId: 0 }, { parentRoomId: 0 }], G, MEMBERS, F),
    tree([{ id: 'p' }, { id: 'q', parentRoomId: 'p' }, { id: 'r', parentRoomId: 'q' }, { id: 's', parentRoomId: 'r', orgVisibility: 'room_members', memberIds: [G] }], G, MEMBERS, F),
    tree([{ id: 'p', parentRoomId: false }, { id: 'q', parentRoomId: '' }], G, MEMBERS, F),
    tree([{ id: 'p', creatorId: G, orgVisibility: 'none' }], G, MEMBERS, F),
    tree([{ id: 'p', creatorId: G, orgVisibility: 'room_members', memberIds: [] }], G, MEMBERS, F),
  ],
};

const VIS: Scenario = {
  name: 'the effective sight of one room',
  steps: ['all', 'none', 'house_members', 'room_members', 'weird', '', 0, 5, false, true, null, undefined, { v: 1 }, ['none']]
    .map((value) => step('visibility', { value })),
};

export const SCENARIOS = [SIGHT, BROKEN, VIS];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  const T = await import('../../../src/app/lib/org-tree');
  return async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    switch (st.op) {
      case 'tree': return { ret: text(T.buildOrgTree(val(a.rooms) as never, val(a.options) as never)) };
      case 'visibility': return { ret: text(T.effectiveOrgVisibility(val(a.value) as never)) };
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  return withRig('house-org-tree-4459b', [], async (rig) => {
    const op = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, op);
    return {
      note: 'Card 6 house org tree (4459b): every step is one web function of org-tree.ts with its arguments as JSON text (absent = undefined) and its answer ret (JSON text, or the error it threw).',
      sources: ['src/app/lib/org-tree.ts', 'src/app/lib/room-membership.ts', 'src/app/lib/room-tree.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-org-tree', [
    ['no room was hidden', (s) => s.op === 'tree' && typeof s.ret === 'string' && !s.ret.includes('"r-c"') && s.ret.includes('"r-a"')],
    ['no broken list threw', (s) => throws(s)],
    ['no member list was closed', (s) => s.op === 'tree' && typeof s.ret === 'string' && s.ret.includes('"showMembers":false')],
  ]);
}
