/**
 * Who may ring the locked device (4932e; `src/app/lib/native-call-gate.ts`,
 * 550q/905a/1650/1654/3301/3509p): the allowed call rooms (contacts with a
 * device id, not blocked, from this device; a profile's contacts from that
 * identity's device), the group rooms (only groups that are really mine,
 * from the profile's device or this one; members with a device id, not that
 * device, not blocked), the mirror for the shell (stranger flag, rooms,
 * group rooms) and whether a call may wake for a room (strangers allowed,
 * no room, an allowed room, a group ring in a group room).
 *
 * The four functions are cut from the file and run as they are; the
 * lookups of the other cards (identity, contacts, blocks, profile
 * identities, groups and their members, the stranger flag, the narrow call
 * targets) stand in with each step's data (`world`). Replayed by the core in
 * `core/tests/vectors_ring_gate.rs`; written from HEAD's web file and through
 * the adapter over the core, the same.
 */
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/native-call-gate.ts';

type Dev = { deviceId?: unknown; identityId?: unknown };
type World = {
  me?: unknown;
  contacts?: Dev[];
  blocked?: string[];
  identities?: Dev[];
  keys?: Record<string, unknown>;
  groups?: string[];
  kreis?: Record<string, unknown>;
  mine?: string[];
  members?: Record<string, Dev[]>;
  strangers?: unknown;
  extra?: Record<string, string[]>;
};

export async function build() {
  const env = installEnv('ring-gate-4932e');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let world: World = {};
    const key = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
    const scope: Record<string, unknown> = {
      loadIdentity: () => (world.me === undefined ? null : { deviceId: world.me }),
      loadContacts: () => world.contacts ?? [],
      isBlocked: (id: unknown) => (world.blocked ?? []).includes(id as string),
      listIdentityContacts: () => world.identities ?? [],
      readIdentityKeys: (id: unknown) => (world.keys && key(id) in world.keys ? { deviceId: world.keys[key(id)] } : null),
      listGroupIds: () => world.groups ?? [],
      kreisDeviceId: (g: string) => world.kreis?.[g],
      groupCountsAsMine: (g: string, own: unknown) => (world.mine ?? []).includes(`${g}|${String(own)}`),
      loadGroupMembers: (g: string) => world.members?.[g] ?? [],
      strangerCallsAllowed: () => world.strangers,
      // The narrow targets (4932d, their own vectors): the pair room, and the rooms of proven siblings.
      resolveCallTargets: (own: unknown, peer: unknown) => [
        { roomId: [String(own), String(peer)].sort().join(':') },
        ...(world.extra?.[`${String(own)}|${String(peer)}`] ?? []).map((roomId) => ({ roomId })),
      ],
      queryCard: core.queryCard, CoreCard: core.CoreCard,
    };
    for (const helper of ['gateAsk', 'roomsOf']) {
      const c = cut(FILE, helper);
      if (c.node) scope[helper] = drive(c.text, scope, { strict: true, name: FILE }).value;
    }
    const fn = (name: string) => {
      const c = cut(FILE, name);
      if (!c.node) throw new Error(`ring-gate vectors: ${name} is gone`);
      const f = drive(c.text, scope, { strict: true, name: FILE }).value as (...a: unknown[]) => unknown;
      scope[name] = f;
      return f;
    };
    const rooms = fn('allowedCallRooms');
    const groupRooms = fn('groupCallRooms');
    const payload = fn('computeCallContactsPayload');
    const allowed = fn('callRoomAllowed');
    const steps: Array<Record<string, unknown>> = [];
    const add = (name: string, w: World, probes: Array<[unknown, unknown]> = []) => {
      world = w;
      const run = (f: string, args: unknown[], go: () => unknown) => {
        let ret: string | null;
        try {
          ret = J(go());
        } catch (e) {
          ret = `throws ${(e as Error).name}`;
        }
        steps.push({ name: `${f}: ${name}${args.length ? ` ${J(args)}` : ''}`, fn: f, args: J(args), world: J(w), ret });
      };
      run('rooms', [], () => rooms());
      run('groupRooms', [], () => groupRooms());
      run('payload', [], () => payload());
      for (const [room, group] of probes) run('allowed', group === undefined ? [room] : [room, group], () => (group === undefined ? allowed(room) : allowed(room, group)));
    };

    const ME = 'a1';
    const P = (a: string, b: string) => [a, b].sort().join(':');
    add('no identity', { contacts: [{ deviceId: 'c1' }], strangers: false }, [[P(ME, 'c1'), undefined], ['', undefined]]);
    add('an identity without device', { me: '', contacts: [{ deviceId: 'c1' }], strangers: true }, [['x', undefined]]);
    add('contacts', { me: ME, contacts: [{ deviceId: 'c1' }, { deviceId: 'c2' }, {}, { deviceId: '' }, { deviceId: null }], strangers: false },
      [[P(ME, 'c1'), undefined], [P(ME, 'c2'), false], [P(ME, 'c3'), undefined], ['', undefined], [null, undefined]]);
    add('a blocked contact', { me: ME, contacts: [{ deviceId: 'c1' }, { deviceId: 'c2' }], blocked: ['c2'], strangers: false }, [[P(ME, 'c2'), undefined], [P(ME, 'c1'), true]]);
    add('strangers allowed', { me: ME, contacts: [{ deviceId: 'c1' }], strangers: true }, [['anything', undefined], ['', undefined], [null, true]]);
    add('a stranger flag of another kind', { me: ME, contacts: [], strangers: 1 }, [['x', undefined]]);
    add('no stranger flag', { me: ME, contacts: [{ deviceId: 'c1' }] }, [[P(ME, 'c1'), undefined], ['x', undefined]]);
    add('siblings and a twin', { me: ME, contacts: [{ deviceId: 'c1' }, { deviceId: 'c1' }, { deviceId: 'c2' }], extra: { [`${ME}|c1`]: [P(ME, 'c1b'), P(ME, 'c2')] }, strangers: false },
      [[P(ME, 'c1b'), undefined]]);
    add('profile contacts', {
      me: ME, contacts: [{ deviceId: 'c1' }],
      identities: [{ deviceId: 'p1', identityId: 'i1' }, { deviceId: 'p2', identityId: 'i2' }, { deviceId: 'p3', identityId: 'i3' }, { deviceId: '', identityId: 'i1' }, { deviceId: 'p4', identityId: 'i1' }],
      keys: { i1: 'own1', i2: '' }, blocked: ['p4'], strangers: false,
    }, [[P('own1', 'p1'), undefined], [P(ME, 'p1'), undefined], [P('own1', 'p4'), undefined]]);
    add('groups', {
      me: ME, groups: ['g1', 'g2', 'g3'], kreis: { g2: 'k2', g3: null }, mine: [`g1|${ME}`, 'g2|k2'],
      members: { g1: [{ deviceId: 'm1' }, { deviceId: ME }, { deviceId: '' }, { deviceId: 'm2' }, {}], g2: [{ deviceId: 'm3' }, { deviceId: 'k2' }, { deviceId: ME }], g3: [{ deviceId: 'm9' }] },
      blocked: ['m2'], strangers: false,
    }, [[P(ME, 'm1'), true], [P(ME, 'm1'), false], [P(ME, 'm1'), undefined], [P('k2', 'm3'), true], [P(ME, 'm9'), true], [P('k2', ME), true]]);
    add('a group not mine', { me: ME, groups: ['g1'], mine: [], members: { g1: [{ deviceId: 'm1' }] }, strangers: false }, [[P(ME, 'm1'), true]]);
    add('a group of a profile counted from this device only', { me: ME, groups: ['g1'], kreis: { g1: 'k1' }, mine: [`g1|${ME}`], members: { g1: [{ deviceId: 'm1' }] }, strangers: false }, [[P('k1', 'm1'), true]]);
    add('a contact also in a group', { me: ME, contacts: [{ deviceId: 'm1' }], groups: ['g1'], mine: [`g1|${ME}`], members: { g1: [{ deviceId: 'm1' }, { deviceId: 'm5' }] }, strangers: false },
      [[P(ME, 'm1'), false], [P(ME, 'm5'), false], [P(ME, 'm5'), true]]);
    add('number ids', { me: ME, contacts: [{ deviceId: 7 }], groups: ['g1'], mine: [`g1|${ME}`], members: { g1: [{ deviceId: 8 }] }, strangers: false }, [[`7:${ME}`, undefined], [`8:${ME}`, true]]);
    add('everything empty', { me: ME, strangers: false }, [[P(ME, 'c1'), true]]);

    // 5444 (ceo 5444c): the shells' half — the payload as a shell receives
    // it (the text `computeCallContactsPayload` mirrors), a room and whether
    // the push is a group ring, and the core's `allowed` over what the payload
    // says. The service worker (`src/sw-call-gate.ts`) and the Android shell
    // (`CallGateLogic`, `CallGateLogicCheck`) replay these steps; odd values
    // stand in so every shell reads the payload as the core does (a flag by
    // JavaScript truthiness, only text rooms can match).
    const gate = (name: string, p: Record<string, unknown>, probes: Array<[string, boolean]>) => {
      for (const [room, groupRing] of probes) {
        const ret = J((scope.gateAsk as (q: string, a: unknown) => unknown)('allowed', { strangers: p.allowStrangers, room, groupRing, rooms: p.rooms, groupRooms: p.groupRooms }));
        steps.push({ name: `gate: ${name} ${J([room, groupRing])}`, fn: 'gate', args: J([JSON.stringify(p), room, groupRing]), world: '{}', ret });
      }
    };
    const C1 = P(ME, 'c1'), M1 = P(ME, 'm1');
    const every: Array<[string, boolean]> = [[C1, false], [C1, true], [M1, false], [M1, true], ['', false], ['', true], ['x', true]];
    const lists = { rooms: [C1, ''], groupRooms: [M1] };
    gate('closed', { allowStrangers: false, ...lists }, every);
    gate('strangers', { allowStrangers: true, ...lists }, [['x', false], ['', false]]);
    for (const [what, flag] of [['flag 1', 1], ['flag 0', 0], ['flag text false', 'false'], ['flag text true', 'true'], ['flag empty text', ''], ['flag null', null], ['flag object', {}]] as Array<[string, unknown]>) {
      gate(what, { allowStrangers: flag, ...lists }, [['x', false], [C1, false]]);
    }
    gate('no flag', lists, [['x', false], [C1, false], [M1, true]]);
    gate('rooms of other kinds', { allowStrangers: false, rooms: [7, null, { r: C1 }, [C1], P(ME, 'c2')], groupRooms: [8, M1, false] },
      [['7', false], [C1, false], [C1, true], [P(ME, 'c2'), false], ['8', true], [M1, true], ['false', true]]);
    gate('empty lists', { allowStrangers: false, rooms: [], groupRooms: [] }, [[C1, false], [M1, true]]);

    return { note: 'who may ring the locked device (4932e): each step one function over the lookups in `world` and its answer; `gate` steps (5444) are the shells\' half over the mirrored payload.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; ret: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`ring-gate: no step where ${what}`); };
  any('a room was allowed', steps.some((s) => s.fn === 'allowed' && s.ret === 'true'));
  any('a room was refused', steps.some((s) => s.fn === 'allowed' && s.ret === 'false'));
  any('a group room stood', steps.some((s) => s.fn === 'groupRooms' && s.ret !== '[]'));
  if (steps.length < 60) problems.push(`ring-gate: only ${steps.length} steps`);
  // 5444: the service worker's adapter answers every `gate` step as the core did.
  const { readCallContacts, callRoomAllowed } = await import('../../../src/sw-call-gate');
  const gates = doc.steps.filter((s) => s.fn === 'gate') as Array<{ name: string; args: string; ret: string | null }>;
  if (gates.length < 30) problems.push(`ring-gate: only ${gates.length} gate steps`);
  for (const g of gates) {
    const [payload, room, groupRing] = JSON.parse(g.args) as [string, string, boolean];
    const got = JSON.stringify(callRoomAllowed(readCallContacts(JSON.parse(payload)), room, groupRing));
    if (got !== g.ret) problems.push(`ring-gate: service worker ${g.name}: ${got}, core ${g.ret}`);
  }
  return problems;
}
