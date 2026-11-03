/**
 * House join approval vectors (N2, 4012b; card 6 part 5, slice b): written by
 * the web app's own functions in `space-join-approve.ts` (am I the founder of
 * this house in my own store, may a request of my own child go in without a
 * tap, the roster write after the server took an approval),
 * `space-join-own-guardian.ts` (a child's join by its own guardian's code goes
 * straight to him) and `space-join-approval.ts` (what a guardian's yes to a
 * child's house join sends — before signing and the payload itself), and
 * what the founder's answer carries of the house (`joinAnswerHouse`).
 *
 * `scenarios`, with the harness of `people.ts`: before each scenario the
 * store is empty, the clock moves one minute per step, every step records its
 * answer (`ret`, JSON text, or the error's name), the events fired and the
 * house store after (`after.store`, `after.shelf`). Arguments are JSON text
 * (absent = `undefined`). What only the web knows is recorded with the step
 * (`web`): this account's other devices (`siblings`, `loadOwnLinkedDeviceIds`),
 * whether an id is one of my linked children (`myChild`, `isMyChild`) and one
 * of my guardian's devices (`myGuardian`, `isMyGuardianDevice`) — keyed by
 * the id's JSON text. The steps `sib`, `guard` and `kids` set those three on
 * the web's side.
 *
 * Since 4012b these functions are adapters over the core
 * (`core/src/cards/house/join_approve.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_join_approval.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, withRig } from './people';

const SPACES = 'aregoland_spaces';
export const KEYS = [SPACES] as const;

const raw = (value: unknown): Step => ({ op: 'raw', key: SPACES, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const args = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, j(v)]));
const own = (spaceId: unknown, myId: unknown): Step => ({ op: 'own', ...args({ spaceId, myId }) });
const auto = (row: unknown, myId: unknown): Step => ({ op: 'auto', ...args({ row, myId }) });
const straight = (gate: unknown, founderId: unknown, inviteCode: unknown): Step => ({ op: 'straight', ...args({ gate, founderId, inviteCode }) });
const apply = (row: unknown, bundle: unknown, bundleOk: unknown, myId: unknown): Step => ({ op: 'apply', ...args({ row, bundle, bundleOk, myId }) });
const plan = (sealed: unknown, childPublicKeyJwk: unknown, spaceName: unknown): Step => ({ op: 'plan', ...args({ sealed, childPublicKeyJwk, spaceName }) });
const payload = (a: Record<string, unknown>): Step => ({ op: 'payload', a: j(a) });

const ME = 'me0000000001';
const SIB = 'sib000000001';
const OTHER = 'oth000000001';
const KID = 'kid000000001';
const G = 'grd000000001';
const PUB = { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' };

const house = (id: string, founderId: unknown, members: unknown, extra: Record<string, unknown> = {}) => ({ id, name: `Haus ${id}`, founderId, members, ...extra });
const founderRow = (id: unknown, extra: Record<string, unknown> = {}) => ({ deviceId: id, role: 'founder', roles: ['founder'], ...extra });
const STORE = [
  house('h1', ME, [founderRow(ME)]),
  house('h2', OTHER, [founderRow(OTHER), { deviceId: ME, role: 'admin' }]),
  house('h3', SIB, [founderRow(SIB)]),
  null, 5, 'x', [],
  house('h4', OTHER, [founderRow(OTHER, { devices: [{ deviceId: ME }] })]),
  house('h5', OTHER, [founderRow(OTHER, { memberDevices: { devices: [{ deviceId: ME }] } })]),
  house('h1', OTHER, [founderRow(OTHER)]),
  { id: 'h6', members: [] },
  house('h7', '', []),
];

// ── am I the founder of this house in my own store ─────────────────────────

const OWN: Scenario = {
  name: 'the own house as founder',
  steps: [
    own('h1', ME),
    raw(STORE),
    ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'nope', '', 5, null, undefined, ['h1']].map((id) => own(id, ME)),
    own('h1', ''), own('h1', undefined), own('h1', OTHER), own('h2', OTHER), own('h1', 5),
    { op: 'sib', ids: [SIB] },
    own('h3', ME), own('h2', ME), own('h1', SIB),
    { op: 'sib', ids: [] },
    own('h3', ME),
    ...['', 'kaputt', 'null', '5', '{}', '"h1"', '[null]', j([{ id: 'h1', founderId: ME }]), j([{ id: 'h1', founderId: ME, members: 'x' }])].flatMap((v) => [raw(v), own('h1', ME)]),
  ],
};

// ── may a request of my own child go in without a tap ──────────────────────

const req = (extra: Record<string, unknown> = {}) => ({ user_id: KID, space_id: 'h1', status: 'pending', guardian_path: true, ...extra });

const AUTO: Scenario = {
  name: 'the own child goes in by itself',
  steps: [
    raw(STORE),
    auto(req(), ME),
    { op: 'kids', ids: [KID] },
    auto(req(), ME),
    auto(req({ status: 'approved' }), ME),
    auto(req({ status: 'Pending' }), ME),
    auto(req({ guardian_path: 'true' }), ME),
    auto(req({ guardian_path: 1 }), ME),
    auto(req({ guardian_path: undefined }), ME),
    auto(req({ user_id: OTHER }), ME),
    auto(req({ user_id: '' }), ME),
    auto(req({ user_id: 5 }), ME),
    auto(req({ space_id: 'h2' }), ME),
    auto(req({ space_id: 'nope' }), ME),
    auto(req(), OTHER),
    auto(req(), undefined),
    auto(req({ space_id: 'h3' }), ME),
    { op: 'sib', ids: [SIB] },
    auto(req({ space_id: 'h3' }), ME),
    auto(null, ME),
    auto(undefined, ME),
    auto('row', ME),
    auto({}, ME),
    { op: 'kids', ids: [] },
    auto(req(), ME),
  ],
};

// ── a child's join by its own guardian's code ──────────────────────────────

const STRAIGHT: Scenario = {
  name: 'straight to the own guardian',
  steps: [
    straight('guardian', G, 'CODE-1'),
    { op: 'guard', ids: [G] },
    straight('guardian', G, 'CODE-1'),
    straight('free', G, 'CODE-1'),
    straight('blocked', G, 'CODE-1'),
    straight('Guardian', G, 'CODE-1'),
    straight('guardian', G, ''),
    straight('guardian', G, null),
    straight('guardian', G, undefined),
    straight('guardian', '', 'CODE-1'),
    straight('guardian', OTHER, 'CODE-1'),
    straight('guardian', G, 7),
    straight('guardian', 5, 'CODE-1'),
    straight(undefined, G, 'CODE-1'),
    { op: 'guard', ids: [] },
    straight('guardian', G, 'CODE-1'),
  ],
};

// ── the roster write after the server took the approval ────────────────────

const row = (extra: Record<string, unknown> = {}) => ({ space_id: 'h1', user_id: 'u1', user_name: 'Uli', ...extra });
const BUNDLE = { identityKey: 'ik', signedPreKey: { keyId: 1 } };

const APPLY: Scenario = {
  name: 'the roster after an approval',
  steps: [
    apply(row(), BUNDLE, true, ME),
    raw(STORE),
    apply(row({ invite_role: 'admin', al_id: 'AL-11-22' }), BUNDLE, true, ME),
    // A second run: no second entry.
    apply(row(), BUNDLE, true, ME),
    apply(row({ space_id: 'nope' }), BUNDLE, true, ME),
    apply(row({ space_id: 'h2', user_id: 'u2', user_name: 5, al_id: 7, invite_role: 'Admin' }), BUNDLE, false, ME),
    apply(row({ space_id: 'h3', user_id: 'u3', user_name: undefined }), undefined, true, ME),
    apply(row({ space_id: 'h6', user_id: 'u4', invite_role: 'guest' }), null, false, OTHER),
    apply(row({ space_id: 'h7', user_id: 'u5' }), BUNDLE, 'yes', ME),
    // The tombstone of a returning member goes, the others stay.
    raw([house('h1', ME, [founderRow(ME)], { removedMembers: [{ deviceId: 'u1', removedAt: '2026-10-01T00:00:00.000Z' }, { deviceId: 'u9', removedAt: '2026-10-02T00:00:00.000Z' }] })]),
    apply(row(), BUNDLE, true, ME),
    // A member already, through a device of his.
    raw([house('h1', ME, [founderRow(ME), { deviceId: 'u0', role: 'guest', devices: [{ deviceId: 'u1' }] }])]),
    apply(row(), BUNDLE, true, ME),
    // Members of other shapes.
    ...[undefined, null, [], 'ab', { 0: 'x' }, [null], [5, founderRow(ME)], [{ deviceId: ME }], [{ deviceId: ME, role: 'admin' }]].flatMap((members) => [
      raw([members === undefined ? { id: 'h1', founderId: ME } : house('h1', ME, members)]),
      apply(row(), BUNDLE, true, ME),
    ]),
    // Stores of other shapes.
    ...['', 'kaputt', 'null', '{}', '[]', '[null,5]'].flatMap((v) => [raw(v), apply(row(), BUNDLE, true, ME)]),
    // Rows of other shapes.
    raw(STORE),
    apply(null, BUNDLE, true, ME),
    apply(undefined, BUNDLE, true, ME),
    apply({}, BUNDLE, true, ME),
    apply(row({ user_id: undefined }), BUNDLE, true, ME),
    apply(row({ user_id: '' }), BUNDLE, true, ME),
    apply(row({ space_id: 5 }), BUNDLE, true, ME),
    // A full device: the write waits on the shelf, the roster is answered all the same.
    raw(STORE),
    { op: 'full', on: true },
    apply(row({ user_id: 'u8' }), BUNDLE, true, ME),
    apply(row({ user_id: 'u8' }), BUNDLE, true, ME),
    { op: 'full', on: false },
  ],
};

// ── what a guardian's yes sends ────────────────────────────────────────────

const PAY = {
  parentId: G, childId: KID, spaceId: 'h1', gruenderId: ME, sealed: 'blob', spaceNameEncrypted: 'enc',
  parentPublicKeyJwk: PUB, signature: 'sig', timestamp: '2026-11-03T10:00:00.000Z',
};

const SEND: Scenario = {
  name: 'what the guardian sends',
  steps: [
    plan('blob', PUB, 'Haus'),
    plan(undefined, PUB, 'Haus'),
    plan(null, PUB, 'Haus'),
    plan('', PUB, 'Haus'),
    plan('blob', null, 'Haus'),
    plan('blob', undefined, 'Haus'),
    plan('blob', PUB, ''),
    plan('blob', {}, 'Haus'),
    plan(5, PUB, 'Haus'),
    payload(PAY),
    payload({ ...PAY, childBundle: BUNDLE }),
    payload({ ...PAY, childBundle: '' }),
    payload({ ...PAY, childBundle: 0 }),
    payload({ ...PAY, childBundle: null }),
    payload({ ...PAY, childBundle: 'b' }),
    payload({ ...PAY, sealed: '', spaceNameEncrypted: '' }),
    payload({ timestamp: 't', signature: 's', parentId: G }),
    payload({}),
  ],
};

// ── what the founder's answer carries of the house ─────────────────────────

const answer = (spaceId: unknown): Step => ({ op: 'answer', ...args({ spaceId }) });

const ANSWER: Scenario = {
  name: 'what the answer carries',
  steps: [
    answer('h1'),
    raw([house('h1', ME, [], { template: 'school', description: 'Unsere Schule' }), house('h2', ME, []), { id: 'h3', name: null, template: '', description: 0 }, null, { id: 'h4', name: 5, template: ['x'] }]),
    ...['h1', 'h2', 'h3', 'h4', 'nope', '', 5, null, undefined].map(answer),
    ...['', 'kaputt', 'null', '{}', '[null]'].flatMap((v) => [raw(v), answer('h1'), answer(undefined)]),
  ],
};

export const SCENARIOS = [OWN, AUTO, STRAIGHT, APPLY, SEND, ANSWER];

/** The JSON text a step hands in as a value, parsed (absent = `undefined`). */
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  const AP = await import('../../../src/app/lib/space-join-approve');
  const OG = await import('../../../src/app/lib/space-join-own-guardian');
  const SA = await import('../../../src/app/lib/space-join-approval');
  const DS = await import('../../../src/app/lib/device-sync');
  const SC = await import('../../../src/app/lib/share-consent');
  const GC = await import('../../../src/app/lib/guardian-children');
  const asked = (f: (x: never) => boolean, ids: unknown[]) => Object.fromEntries(ids.map((x) => {
    let a: boolean | string;
    try { a = f(x as never); } catch (e) { a = `throws ${(e as Error).name}`; }
    return [j(x) ?? 'undefined', a];
  }));
  return async (st: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = st as Record<string, unknown>;
    switch (st.op) {
      case 'sib': localStorage.setItem('aregoland_device_sync_known_devices', j(a.ids)); return { ret: null };
      case 'guard':
        localStorage.setItem('aregoland_identity', j({ deviceId: 'child-dev', displayName: 'K', publicKeyJwk: PUB, guardians: a.ids }));
        return { ret: null };
      case 'kids': localStorage.setItem('aregoland_linked_children', j((a.ids as string[]).map((id) => ({ childId: id, deviceId: id, displayName: 'K' })))); return { ret: null };
      case 'own': {
        const web = { siblings: DS.loadOwnLinkedDeviceIds() };
        return { ret: text(AP.isOwnHouseAsFounder(val(a.spaceId), val(a.myId) as string)), extra: { web } };
      }
      case 'auto': {
        const r = val(a.row) as { user_id?: unknown } | null | undefined;
        const ids = r && typeof r === 'object' ? [r.user_id] : [];
        const web = { siblings: DS.loadOwnLinkedDeviceIds(), myChild: asked(GC.isMyChild as never, ids) };
        return { ret: text(AP.mayAutoApproveOwnChild(r as never, val(a.myId) as string)), extra: { web } };
      }
      case 'straight': {
        const web = { myGuardian: asked(SC.isMyGuardianDevice as never, [val(a.founderId)]) };
        return { ret: text(OG.joinGoesStraightToGuardian(val(a.gate) as never, val(a.founderId) as string, val(a.inviteCode) as string)), extra: { web } };
      }
      case 'apply': return { ret: text(AP.applyApprovedJoin(val(a.row) as never, val(a.bundle), val(a.bundleOk) as boolean, val(a.myId) as string)) };
      case 'plan': return { ret: text(SA.spaceJoinApprovalPlan(val(a.sealed) as string, val(a.childPublicKeyJwk) as JsonWebKey, val(a.spaceName) as string)) };
      case 'payload': return { ret: text(SA.spaceJoinApprovalPayload(val(a.a) as never)) };
      case 'answer': return { ret: text(AP.joinAnswerHouse(val(a.spaceId))) };
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  const scenarios = await withRig('house-join-approval-4012b', KEYS, async (rig) => {
    const op = await rigOps();
    const common = commonOps(rig, () => ({}));
    return play(rig, SCENARIOS, common, op);
  });
  return {
    note: 'Card 6 house join approval (4012b, card 6 part 5b). scenarios: each starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined), its answer ret (JSON text, or the error it threw), the events and the house store after (store = committed, shelf = waiting writes). web = what only the web knows at that step (siblings: the account\'s other devices; myChild / myGuardian: the answer per id, keyed by the id\'s JSON text); sib / guard / kids set them on the web\'s side.',
    sources: ['src/app/lib/space-join-approve.ts', 'src/app/lib/space-join-own-guardian.ts', 'src/app/lib/space-join-approval.ts'],
    scenarios,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc as never, 'house-join-approval', [
    ['an own house as founder', (s) => s.op === 'own' && s.ret === 'true'],
    ['a house through a sibling device', (s) => s.op === 'own' && s.ret === 'true' && JSON.stringify((s as never as { web: unknown }).web).includes('sib')],
    ['an own child taken in without a tap', (s) => s.op === 'auto' && s.ret === 'true'],
    ['a join straight to the own guardian', (s) => s.op === 'straight' && s.ret === 'true'],
    ['a requester added to the roster', (s) => s.op === 'apply' && typeof s.ret === 'string' && s.ret.includes('"added"')],
    ['a requester already a member', (s) => s.op === 'apply' && typeof s.ret === 'string' && s.ret.includes('"member"')],
    ['a stored shape that throws', (s) => s.op === 'apply' && typeof s.ret === 'object' && s.ret !== null],
    ['a bundle along', (s) => s.op === 'payload' && typeof s.ret === 'string' && s.ret.includes('child_bundle')],
    ['a stored house carried', (s) => s.op === 'answer' && typeof s.ret === 'string' && s.ret.includes('Unsere Schule')],
  ]);
}
