/**
 * House rooms vectors (N2, 4013a; card 6 part 6a „rooms"): written by the web
 * app's own functions in `room-tree.ts` (children, lookup, descendants,
 * ancestors, the parent check), `room-membership.ts` (the person/role masks
 * cut along the parents, who may see a room, a room's effective members),
 * `room-id.ts` (which `roomId` is a group room, the bound group's body) and
 * `group-member-rooms.ts` (the pair rooms a group needs on this device).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text, absent = `undefined`) and its answer (`ret`, JSON text, or `throws
 * <name>`). A function that hands back rooms or members of the list it got
 * answers with their places in that list (`indexOf`): the web returns the
 * caller's own objects, and the place is all that says which. A mask (a
 * `Set`) answers as the list of its values in their order. `canAccessRoom`
 * gets the room as its place in `rooms` (`at`), or — a room the list does not
 * hold — as `room`.
 *
 * Since 4013a these functions are adapters over the core
 * (`core/src/cards/house/sync/rooms.rs`, `ids.rs`), so writing this file runs
 * the core — the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_house_rooms.rs`). Every argument crosses as
 * JSON, so no two objects in a case are the same object.
 */

const J = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));

type Case = { fn: string; args: Record<string, string>; ret: string | null };

const S = 'space-4013';
const F = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const A = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const L = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const G = 'd4d4d4d4d4d4d4d4d4d4d4d4';
const K = 'e5e5e5e5e5e5e5e5e5e5e5e5';

/** A house's rooms: a tree of four levels, a second root, a foreign room. */
const TREE = [
  { id: 'r-a', spaceId: S, memberIds: [F, A, L, G], creatorId: F },
  { id: 'r-b', spaceId: S, parentRoomId: 'r-a', memberIds: [F, A, L], moderatorId: G },
  { id: 'r-c', spaceId: S, parentRoomId: 'r-b', memberIds: [A, L, K], visibleRoles: ['Lehrer'] },
  { id: 'r-d', spaceId: S, parentRoomId: 'r-c', memberIds: [L], creatorId: K },
  { id: 'r-e', spaceId: S, parentRoomId: 'r-a', memberIds: [], visibleRoles: ['guest'] },
  { id: 'r-f', spaceId: S, memberIds: [K, G] },
  { id: 'r-x', spaceId: 'space-nebenan', memberIds: [F] },
  { id: 'r-g', spaceId: S, parentRoomId: 'r-f', memberIds: [K], visibleRoles: 'guest' },
  { id: 'r-h', spaceId: S, parentRoomId: null, memberIds: [F, F] },
  { id: 'r-i', spaceId: S, parentRoomId: '', memberIds: [G] },
  { id: 'r-j', spaceId: S, parentRoomId: 'r-weg', memberIds: [A] },
];
/** Broken data: a cycle, a self loop, a duplicate id, odd ids and fields. */
const BROKEN = [
  { id: 'c-1', spaceId: S, parentRoomId: 'c-2', memberIds: [A] },
  { id: 'c-2', spaceId: S, parentRoomId: 'c-3', memberIds: [A, L] },
  { id: 'c-3', spaceId: S, parentRoomId: 'c-1', memberIds: [A] },
  { id: 's-1', spaceId: S, parentRoomId: 's-1', memberIds: [L] },
  { id: 'd-1', spaceId: S, memberIds: [G] },
  { id: 'd-1', spaceId: 'space-anders', parentRoomId: 'c-1', memberIds: [K] },
  { id: 7, spaceId: S, memberIds: [7, '7'] },
  { id: 'n-1', spaceId: S, parentRoomId: 7, memberIds: 'abc' },
  { id: 'n-2', spaceId: S, parentRoomId: 'n-1' },
  { spaceId: S, memberIds: [G] },
  { id: 'u-1', parentRoomId: 'u-0', memberIds: [null, 0, ''] },
];
const MEMBERS = [
  { deviceId: F, role: 'founder', roles: ['founder'] },
  { deviceId: A, role: 'admin', roles: ['admin'] },
  { deviceId: L, role: 'Lehrer', roles: ['Lehrer', 'guest'] },
  { deviceId: G, role: 'guest' },
  { deviceId: K, roles: ['guest', 'Kind'] },
  { deviceId: 'x9', roles: [], role: 'Lehrer' },
  { deviceId: 'y9' },
];
const ODD_MEMBERS = [
  { deviceId: L, roles: 'Lehrer' },
  { deviceId: G, roles: ['g'], role: 'guest' },
  { deviceId: 7, role: 'guest' },
  {},
];
const IDS_OF = (rooms: Array<{ id?: unknown }>) => [...rooms.map((r) => r.id), 'r-weg', 'c-weg', null, undefined, '', 0];

export async function build() {
  const g = globalThis as Record<string, unknown>;
  if (!g.window) g.window = globalThis;
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards?.();
  const tree = await import('../../../src/app/lib/room-tree');
  const mem = await import('../../../src/app/lib/room-membership');
  const rid = await import('../../../src/app/lib/room-id');
  const gmr = await import('../../../src/app/lib/group-member-rooms');

  const cases: Case[] = [];
  const answer = (run: () => unknown): string | null => {
    try {
      const v = run();
      return v === undefined ? null : JSON.stringify(v);
    } catch (err) {
      return `throws ${(err as Error)?.name ?? 'Error'}`;
    }
  };
  const back = (v: unknown) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const add = (fn: string, args: Record<string, unknown>, run: (a: Record<string, unknown>) => unknown) => {
    const argText: Record<string, string> = {};
    for (const [k, v] of Object.entries(args)) {
      const t = J(v);
      if (t !== undefined) argText[k] = t;
    }
    // The web gets the arguments as the core does: fresh from JSON.
    const fresh = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, back(v)]));
    cases.push({ fn, args: argText, ret: answer(() => run(fresh)) });
  };
  const places = (list: unknown, got: unknown[]) => got.map((x) => (list as unknown[]).indexOf(x));

  for (const rooms of [TREE, BROKEN]) {
    for (const parentId of [null, ...IDS_OF(rooms)]) {
      add('getRoomChildren', { rooms, parentId }, (a) => places(a.rooms, tree.getRoomChildren(a.rooms as never, a.parentId as never)));
    }
    for (const roomId of IDS_OF(rooms)) {
      add('findRoomById', { rooms, roomId }, (a) => (a.rooms as unknown[]).indexOf(tree.findRoomById(a.rooms as never, a.roomId as never)));
      add('getRoomDescendants', { rooms, roomId }, (a) => places(a.rooms, tree.getRoomDescendants(a.rooms as never, a.roomId as never)));
      add('getRoomAncestors', { rooms, roomId }, (a) => places(a.rooms, tree.getRoomAncestors(a.rooms as never, a.roomId as never)));
      for (const members of [undefined, MEMBERS, ODD_MEMBERS, []]) {
        add('getRoomPrivacyMaskIntersection', { rooms, roomId, members }, (a) => [...mem.getRoomPrivacyMaskIntersection(a.rooms as never, a.roomId as never, a.members as never)]);
      }
      for (const spaceMembers of [MEMBERS, ODD_MEMBERS, []]) {
        add('getRoomEffectiveMembers', { rooms, roomId, spaceMembers }, (a) => places(a.spaceMembers, mem.getRoomEffectiveMembers(a.rooms as never, a.roomId as never, a.spaceMembers as never)));
      }
    }
    for (const spaceId of [S, 'space-nebenan', undefined]) {
      for (const roomId of [null, 'r-a', 'r-b', 'r-c', 'r-f', 'c-1', 'c-2', 's-1', 'd-1', 'neu', '']) {
        for (const parentRoomId of [undefined, null, '', 'r-a', 'r-b', 'r-d', 'r-x', 'r-weg', 'c-1', 'c-3', 's-1', 'd-1', 7, 'n-1']) {
          add('validateRoomParent', { rooms, spaceId, roomId, parentRoomId }, (a) => tree.validateRoomParent(a.rooms as never, a.spaceId as never, a.roomId as never, a.parentRoomId as never));
        }
      }
    }
    const devices = [F, A, L, G, K, 'x9', 'y9', '', undefined, 7, '7'];
    for (let at = 0; at < rooms.length; at++) {
      for (const deviceId of devices) {
        for (const members of [undefined, MEMBERS, ODD_MEMBERS]) {
          add('canAccessRoom', { rooms, at, deviceId, members }, (a) => mem.canAccessRoom(a.rooms as never, (a.rooms as never[])[a.at as number], a.deviceId as never, a.members as never));
        }
      }
    }
    // A room the list does not hold (an edited copy, a new room).
    for (const room of [{ id: 'r-c', spaceId: S, memberIds: [F] }, { id: 'neu', creatorId: G, memberIds: [F] }, { id: 'r-d', moderatorId: A }]) {
      for (const deviceId of [F, A, L, G, K, '']) {
        add('canAccessRoom', { rooms, room, deviceId, members: MEMBERS }, (a) => mem.canAccessRoom(a.rooms as never, a.room as never, a.deviceId as never, a.members as never));
      }
    }
  }
  // Inputs the web code cannot read.
  for (const rooms of [undefined, null, 'r-a', 5, {}, [null], [{ id: 'r-a' }, 3], [{ id: 'k', parentRoomId: 'r-a' }, null]]) {
    add('getRoomChildren', { rooms, parentId: null }, (a) => places(a.rooms, tree.getRoomChildren(a.rooms as never, a.parentId as never)));
    add('findRoomById', { rooms, roomId: 'k' }, (a) => (a.rooms as unknown[]).indexOf(tree.findRoomById(a.rooms as never, a.roomId as never)));
    add('getRoomDescendants', { rooms, roomId: 'r-a' }, (a) => places(a.rooms, tree.getRoomDescendants(a.rooms as never, a.roomId as never)));
    add('getRoomAncestors', { rooms, roomId: 'k' }, (a) => places(a.rooms, tree.getRoomAncestors(a.rooms as never, a.roomId as never)));
    add('getRoomPrivacyMaskIntersection', { rooms, roomId: 'k', members: MEMBERS }, (a) => [...mem.getRoomPrivacyMaskIntersection(a.rooms as never, a.roomId as never, a.members as never)]);
    add('validateRoomParent', { rooms, spaceId: S, roomId: 'k', parentRoomId: 'r-a' }, (a) => tree.validateRoomParent(a.rooms as never, a.spaceId as never, a.roomId as never, a.parentRoomId as never));
    // What the web decides before it reads the list.
    add('validateRoomParent', { rooms, spaceId: S, roomId: 'k', parentRoomId: '' }, (a) => tree.validateRoomParent(a.rooms as never, a.spaceId as never, a.roomId as never, a.parentRoomId as never));
    add('validateRoomParent', { rooms, spaceId: S, roomId: 'k', parentRoomId: 'k' }, (a) => tree.validateRoomParent(a.rooms as never, a.spaceId as never, a.roomId as never, a.parentRoomId as never));
    for (const deviceId of ['', F, G]) {
      add('canAccessRoom', { rooms, room: { id: 'k', creatorId: F }, deviceId, members: MEMBERS }, (a) => mem.canAccessRoom(a.rooms as never, a.room as never, a.deviceId as never, a.members as never));
    }
  }
  for (const members of [null, 'Lehrer', 5, [null], [{ deviceId: L, roles: 5 }], [{ deviceId: L, roles: { length: 1 } }]]) {
    add('getRoomPrivacyMaskIntersection', { rooms: TREE, roomId: 'r-e', members }, (a) => [...mem.getRoomPrivacyMaskIntersection(a.rooms as never, a.roomId as never, a.members as never)]);
    add('getRoomEffectiveMembers', { rooms: TREE, roomId: 'r-a', spaceMembers: members }, (a) => places(a.spaceMembers, mem.getRoomEffectiveMembers(a.rooms as never, a.roomId as never, a.spaceMembers as never)));
  }
  for (const room of [null, 5, { id: 'r-a', memberIds: 5 }, { id: 'r-a', memberIds: { a: 1 } }, { id: 'r-a', memberIds: [F], visibleRoles: 5 }]) {
    add('canAccessRoom', { rooms: TREE, room, deviceId: F, members: MEMBERS }, (a) => mem.canAccessRoom(a.rooms as never, a.room as never, a.deviceId as never, a.members as never));
    add('getRoomPrivacyMaskIntersection', { rooms: [room], roomId: 'r-a', members: MEMBERS }, (a) => [...mem.getRoomPrivacyMaskIntersection(a.rooms as never, a.roomId as never, a.members as never)]);
  }

  // Which roomId is a group room.
  const IDS = [
    'group-0123456789abcdef01234567', 'group-g0123456789abcdef0123456789abcdef01234567', 'gb-0123', 'fg-aaaa', 'group-',
    'group-g', 'gb-', 'fg-', 'groups-x', 'Group-x', 'a1:b2', 'space-1', '', ' group-x', 'g', 'fg', 'gb', 'grou',
    7, null, undefined, true, {}, ['group-x'],
  ];
  for (const id of IDS) {
    add('isGroupRoomId', { id }, (a) => rid.isGroupRoomId(a.id as never));
    add('isBoundGroupId', { id }, (a) => rid.isBoundGroupId(a.id as never));
    add('boundGroupBody', { id }, (a) => rid.boundGroupBody(a.id as never));
    add('isLegacyFamilyGroupId', { id }, (a) => rid.isLegacyFamilyGroupId(a.id as never));
  }

  // The pair rooms of a group's members.
  const LISTS: unknown[] = [
    [], [{ deviceId: A }, { deviceId: F }, { deviceId: L }],
    [{ deviceId: A }, { deviceId: A }, null, {}, { deviceId: '' }, { deviceId: F }, undefined, { deviceId: G, role: 'x' }],
    [{ deviceId: 'zz' }, { deviceId: 'AA' }, { deviceId: 5 }, { deviceId: true }, { deviceId: 'a1a1' }],
    'abc', [5, 'x', { deviceId: { a: 1 } }],
  ];
  for (const members of LISTS) {
    for (const myDeviceId of [F, 'm', 'zzzz', 'A']) {
      add('memberRoomIdsOf', { members, myDeviceId }, (a) => gmr.memberRoomIdsOf(a.members as never, a.myDeviceId as never));
    }
  }
  for (const members of [null, 5, {}, undefined]) {
    add('memberRoomIdsOf', { members, myDeviceId: F }, (a) => gmr.memberRoomIdsOf(a.members as never, a.myDeviceId as never));
  }

  return {
    note: 'Card 6 house rooms (4013a): every case is one web function (fn) with its arguments as JSON text (absent = undefined) and its answer ret (JSON text, or throws <name>); rooms and members the web hands back answer as their places in the list it got, a mask as the list of its values, canAccessRoom gets its room as at (its place in rooms) or room.',
    sources: ['src/app/lib/room-tree.ts', 'src/app/lib/room-membership.ts', 'src/app/lib/room-id.ts', 'src/app/lib/group-member-rooms.ts'],
    cases,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const has = (what: string, ok: (c: Case) => boolean) => {
    if (!doc.cases.some(ok)) problems.push(`house-rooms: no case where ${what}`);
  };
  has('a cycle was refused', (c) => c.fn === 'validateRoomParent' && c.ret === '"cycle"');
  has('a foreign parent was refused', (c) => c.fn === 'validateRoomParent' && c.ret === '"cross_space"');
  has('a room was hidden', (c) => c.fn === 'canAccessRoom' && c.ret === 'false');
  has('a role opened a room', (c) => c.fn === 'getRoomPrivacyMaskIntersection' && c.args.roomId === '"r-e"' && c.ret !== '[]' && !String(c.ret).startsWith('throws'));
  has('a malformed list threw', (c) => String(c.ret).startsWith('throws'));
  has('a bound group body was read', (c) => c.fn === 'boundGroupBody' && c.ret !== null && c.ret !== 'null' && !String(c.ret).startsWith('throws'));
  if (doc.cases.length < 1500) problems.push(`house-rooms: only ${doc.cases.length} cases`);
  return problems;
}
