/**
 * Circle group vectors (N2, 3893a; card 11): the circle's groups as the web
 * app keeps them, written by the web app's own functions
 * (`src/app/lib/menschen-group-members.ts`) — one file per stored and sent
 * form:
 *
 *   * `circle-group-members.json` — the member lists `aregoland_group_members`:
 *     the loader (stored shapes, the old `admin` read as `member`), the gated
 *     write (an id that moved away or that I removed comes back only through a
 *     list that still stands, 1414/1599; my name in a list I own only while
 *     every member may see it, 2943t #2; the sync stamp lifted on the meta,
 *     2950e), add/remove/delete, the founding list of `createGroup`, the
 *     mirror of a wire list (roles from the verdict, the old kind's sender
 *     rule, me always in it — 1380/2950e) and the readers the receivers ask
 *     (any group, a roster name, the vouched co-member, group traffic);
 *   * `circle-group-meta.json` — the meta `aregoland_group_meta` and its
 *     founder binding: the latch over a rebuild (stamp only grows, a future
 *     stamp counts as none, a proof about another group or older than the
 *     kept one replaces nothing, the handover chain only grows, the arrival is
 *     written once), the end of my membership carried, the checked proof
 *     remembered, the handed-over owners, the meta's delete;
 *   * `circle-group-sync.json` — the sent form between my own devices (pot
 *     `group`): what travels (meta + members, the stamp), the incoming state
 *     (shape, moved-away ids, the level's „not yet", last-write-wins, the
 *     latch with the claimed stamp dropped) and the removal.
 *
 * Each step records what the adapter hands the core from other cards and the
 * web (`in`): whether the id moved away or was removed by me, my device id, my
 * shareable name, the ids no list may name me to (`notMay`), whether the
 * level lets the group come into being here (`mayJoin`), which ids count as
 * mine and known. Same harness as `people.ts`. Since 3893a these functions
 * are adapters over the core, so writing this file runs the core — the
 * committed file is the web app's behaviour from before the switch.
 */
import {
  C1, C2, C4, ME, SIS, T0, MIN, type Scenario, type Step,
  commonOps, give, iso, j, play, problemsOf, text, withRig,
} from './people';

const G1 = 'group-00112233445566778899aabb';
const G2 = 'fg-0a0b0c0d0e0f';
const G3 = 'group-ffeeddccbbaa998877665544';
const G4 = 'group-123412341234123412341234';
const BLK = 'f0f0f0f0f0f0';
/** Every id a step may ask the name rule about (the blocked one never may). */
const IDS = [ME, SIS, C1, C2, C4, BLK, 'AC-12-34'];

const IDENTITY = () => ({ displayName: 'Ich Selbst' });

const m = (deviceId: string, over: Record<string, unknown> = {}) => ({ deviceId, displayName: `N ${deviceId.slice(0, 4)}`, ...over });
const meta = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `Gruppe ${id.slice(-4)}`, createdAt: iso(T0 - 86_400_000), ...over });
const proof = (groupId: string, at: number, over: Record<string, unknown> = {}) => ({
  v: 1, group_id: groupId, founder_member_id: C1, members_digest: 'd'.repeat(8), issued_at: at,
  founder_account_key_jwk: { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' }, sig: `sig-${at}`, ...over,
});
const link = (groupId: string, from: string, to: string, at: number, over: Record<string, unknown> = {}) => ({
  v: 1, group_id: groupId, from_member_id: from, to_member_id: to, issued_at: at,
  account_key_jwk: { y: 'yy', x: 'xx', kty: 'EC' }, sig: `h-${from.slice(0, 2)}-${at}`, ...over,
});
const accept = (owner: string, p: unknown, attested = true) => ({ kind: 'accept', ownerMemberId: owner, attested, heals: attested, proof: p });

const MEMBERS_KEYS = ['aregoland_group_members', 'aregoland_group_meta'] as const;
const STORE_KEYS = [...MEMBERS_KEYS, 'aregoland_identity', 'aregoland_blocked', 'aregoland_fsk', 'aregoland_group_moves'];

const MOVES = j({ [G3]: { to: 'group-gmovedtarget0000000000', startedAt: T0 - MIN } });

// ── circle-group-members.json ───────────────────────────────────────────────

const MEMBERS: Scenario[] = [
  {
    name: 'stored shapes',
    steps: [
      { op: 'load', id: G1 },
      { op: 'any', device: C1 },
      ...['kaputt', '', 'null', '5', '"text"', '[]', 'true',
        j({ [G1]: [m(C1, { role: 'admin' }), m(C2, { role: 'owner' }), null, 'xy', 7, [1], { role: 'owner' }] }),
        j({ [G1]: 'abc' }), j({ [G1]: { a: 1 } }), j({ [G1]: null }), j({ [G1]: 5 }), j([[m(C1)]]),
      ].flatMap((value) => [
        { op: 'raw', key: 'aregoland_group_members', value },
        { op: 'load', id: G1 },
        { op: 'load', id: '0' },
        { op: 'load', id: 'toString' },
        { op: 'load', id: 'length' },
        { op: 'any', device: C1 },
        { op: 'any', device: '' },
        { op: 'rosterName', device: C1 },
      ]),
    ],
  },
  {
    name: 'save gates and the stamp',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1) }) },
      { op: 'save', id: G1, members: j([m(C1, { role: 'owner' }), m(C2)]) },
      { op: 'save', id: G2, members: j([m(C1)]) },
      { op: 'raw', key: 'aregoland_group_moves', value: MOVES },
      { op: 'save', id: G3, members: j([m(C1)]) },
      { op: 'raw', key: 'aregoland_group_members', value: j({ [G3]: [m(C4)] }) },
      { op: 'save', id: G3, members: j([m(C1)]) },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1, { updatedAt: iso(T0 + 3_600_000) }), [G4]: meta(G4) }) },
      { op: 'save', id: G1, members: j([m(C2)]) },
      { op: 'save', id: G1, members: j([m(C2)]) },
      { op: 'deleteMeta', id: G4 },
      { op: 'deleteMembers', id: G4 },
      { op: 'save', id: G4, members: j([m(C1)]) },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: 'text', [G2]: 0 }) },
      { op: 'save', id: G1, members: j([m(C1)]) },
      { op: 'save', id: G2, members: j([m(C1)]) },
      { op: 'raw', key: 'aregoland_group_meta', value: 'null' },
      { op: 'save', id: G1, members: j([m(C1)]) },
      ...['null', '"text"', '5'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_group_members', value },
        { op: 'save', id: G1, members: j([m(C1)]) },
      ]),
      { op: 'raw', key: 'aregoland_group_members', value: '[]' },
      { op: 'save', id: '1', members: j([m(C1)]) },
      { op: 'save', id: G2, members: j([m(C1)]) },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1) }) },
      { op: 'full', on: true },
      { op: 'save', id: G1, members: j([m(C4)]) },
      { op: 'load', id: G1 },
      { op: 'full', on: false },
    ],
  },
  {
    name: 'my name in my own list',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_blocked', value: j([BLK]) },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1), [G2]: meta(G2) }) },
      { op: 'save', id: G1, members: j([m(ME, { role: 'owner', displayName: '' }), m(C1)]) },
      { op: 'save', id: G1, members: j([m(ME, { role: 'owner', displayName: 'Alt' }), m(C1)]) },
      { op: 'add', id: G1, member: j(m(BLK)) },
      { op: 'load', id: G1 },
      { op: 'remove', id: G1, device: BLK },
      { op: 'load', id: G1 },
      { op: 'save', id: G2, members: j([m(ME, { displayName: '' }), m(BLK)]) },
      { op: 'save', id: G2, members: j([m(ME, { role: 'owner' }), null]) },
      { op: 'save', id: G2, members: j([null, m(ME, { role: 'owner' })]) },
      { op: 'save', id: G2, members: j([m(ME, { role: 'owner' }), 'x', m(BLK)]) },
      { op: 'save', id: G2, members: j([m(ME, { role: 'owner', displayName: '' }), 'x', m(C1)]) },
      { op: 'save', id: G2, members: j([m(ME, { role: 'owner', displayName: '' }), m(C1, { deviceId: 5 })]) },
      { op: 'identity', deviceId: ME, name: '' },
      { op: 'save', id: G2, members: j([m(ME, { role: 'owner', displayName: '' }), m(C1)]) },
      { op: 'identity', deviceId: null },
      { op: 'save', id: G2, members: j([m(ME, { role: 'owner', displayName: '' }), m(BLK)]) },
    ],
  },
  {
    name: 'add, remove, delete',
    steps: [
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1, { updatedAt: iso(T0) }) }) },
      { op: 'add', id: G1, member: j(m(C1)) },
      { op: 'add', id: G1, member: j(m(C2, { avatar: 'a', role: 'owner' })) },
      { op: 'add', id: G1, member: j({ deviceId: C2, displayName: 'Neu' }), undefBack: ['avatar', 'role'] },
      { op: 'add', id: G1, member: j({ deviceId: C1, role: 'owner' }) },
      { op: 'add', id: G1, member: j({ deviceId: C4 }), undefFront: ['role'] },
      { op: 'add', id: G2, member: j(m(C1)) },
      { op: 'remove', id: G1, device: 'nobody' },
      { op: 'remove', id: G1, device: C2 },
      { op: 'remove', id: G2, device: C1 },
      { op: 'deleteMembers', id: G1 },
      { op: 'deleteMembers', id: G1 },
      { op: 'deleteMembers', id: 'toString' },
      { op: 'raw', key: 'aregoland_group_members', value: j({ [G1]: [m(C1)], [G2]: 'x' }) },
      { op: 'add', id: G2, member: j(m(C1)) },
      { op: 'remove', id: G2, device: C1 },
      ...['null', '5', '"ab"'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_group_members', value },
        { op: 'deleteMembers', id: G1 },
        { op: 'deleteMembers', id: '0' },
      ]),
      { op: 'raw', key: 'aregoland_group_members', value: j([[m(C1)], 'x']) },
      { op: 'deleteMembers', id: '1' },
      { op: 'deleteMembers', id: 'length' },
    ],
  },
  {
    name: 'readers',
    steps: [
      { op: 'raw', key: 'aregoland_group_members', value: j({
        [G1]: [m(C1, { role: 'owner' }), m(ME), m(C2, { displayName: '  Zwei  ' })],
        [G2]: [m(C4, { role: 'owner' }), m(C2, { displayName: C2 }), m(SIS)],
        [G3]: [m(C2, { displayName: 'abcdefabcdef' }), m(BLK, { role: 'owner' }), m(ME)],
        [G4]: [m(C2, { displayName: 'Vier' })],
      }) },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1), [G2]: meta(G2, { membershipEndedAt: iso(T0) }) }) },
      { op: 'any', device: C2 },
      { op: 'any', device: 'nobody' },
      { op: 'rosterName', device: C2 },
      { op: 'rosterName', device: C4 },
      { op: 'rosterName', device: 'nobody' },
      { op: 'rosterName', device: '' },
      { op: 'vouched', device: C2, mine: [ME], known: [] },
      { op: 'vouched', device: C2, mine: [ME], known: [C1] },
      { op: 'vouched', device: C2, mine: [], known: [C1, C4, BLK] },
      { op: 'vouched', device: C2, mine: [SIS], known: [C4] },
      { op: 'vouched', device: C2, mine: [ME], known: [BLK] },
      { op: 'vouched', device: '', mine: [ME], known: [C1] },
      { op: 'vouched', device: 'nobody', mine: [ME], known: [C1] },
      { op: 'roster', ids: [SIS] },
      { op: 'vouched', device: C2, mine: [], known: [C4] },
      { op: 'raw', key: 'aregoland_group_members', value: j({ [G1]: [m(C2), null], [G2]: [null, m(C2)] }) },
      { op: 'vouched', device: C2, mine: [C2], known: [] },
      { op: 'any', device: C2 },
      { op: 'rosterName', device: C2 },
      { op: 'raw', key: 'aregoland_group_members', value: j({ [G1]: [m(C2, { displayName: 5 })] }) },
      { op: 'rosterName', device: C2 },
      { op: 'raw', key: 'aregoland_group_members', value: j({ [G1]: [m(C2, { displayName: null })], [G2]: [m(C2, { displayName: 'Zwei' })] }) },
      { op: 'rosterName', device: C2 },
      { op: 'raw', key: 'aregoland_group_members', value: j({ [G1]: [m(C2, { displayName: false })] }) },
      { op: 'rosterName', device: C2 },
      ...['null', '"ab"', '7', j({ [G1]: 'x' }), j({ [G1]: { a: 1 } })].flatMap((value) => [
        { op: 'raw', key: 'aregoland_group_members', value },
        { op: 'any', device: C2 },
        { op: 'rosterName', device: C2 },
        { op: 'vouched', device: C2, mine: [C2], known: [] },
      ]),
      ...['', 'kaputt', 'null', '"group_msg"', j({ _t: 'group_msg' }), j({ _t: 'group_call_key', x: 1 }), j({ _t: 'chat' }), j({ _t: 5 }), j([{ _t: 'group_msg' }]), j({ _t: 'group_event' }), j({ _t: 'group_file_chunk' })]
        .map((t) => ({ op: 'traffic', text: t })),
    ],
  },
  {
    name: 'mirror of a wire list',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_blocked', value: j([BLK]) },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1), [G2]: meta(G2) }) },
      // the old kind: the owner role only from the sender's own entry
      { op: 'upsert', id: G2, members: j([m(C1, { role: 'owner' }), m(C2, { role: 'owner', avatar: 'p' }), null, { deviceId: '' }, { deviceId: 5 }, m(C4)]), verdict: j({ kind: 'unbound' }), senders: [C1] },
      { op: 'load', id: G2 },
      { op: 'upsert', id: G2, members: j([m(C2, { role: 'owner' }), m(ME, { displayName: 'X' })]), verdict: j({ kind: 'unbound' }) },
      { op: 'load', id: G2 },
      { op: 'upsert', id: G2, members: j([m(BLK)]), verdict: j({ kind: 'reject' }), senders: [] },
      { op: 'load', id: G2 },
      // a founder-signed list: the roles from the verdict
      { op: 'heal', id: G1, members: j([m(C1, { role: 'member' }), m(C2, { role: 'owner' })]), verdict: j(accept(C1, proof(G1, T0 - MIN))) },
      { op: 'load', id: G1 },
      { op: 'meta', id: G1 },
      { op: 'heal', id: G1, members: j([m(C1), m(C4)]), verdict: j(accept(C1, proof(G1, T0 - 2 * MIN), false)) },
      { op: 'load', id: G1 },
      { op: 'meta', id: G1 },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1, { founderProof: proof(G1, T0 - MIN, { owner_handover: [link(G1, C1, C2, T0 - MIN)] }) }) }) },
      { op: 'chained', id: G1 },
      { op: 'heal', id: G1, members: j([m(C1)]), verdict: j(accept(C1, proof(G1, T0))) },
      { op: 'load', id: G1 },
      { op: 'meta', id: G1 },
      { op: 'upsert', id: G3, members: j([m(C1)]), verdict: j(accept(C1, proof(G3, T0))) },
      { op: 'load', id: G3 },
      { op: 'meta', id: G3 },
      { op: 'upsert', id: G1, members: 'null', verdict: j({ kind: 'unbound' }) },
    ],
  },
  {
    name: 'founding a group',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'create', name: 'Neu', owner: j(m(ME, { role: 'member' })), members: [j(m(C1)), j(m(ME)), j(m(C2, { role: 'owner' })), j(m(C1, { displayName: 'Doppelt' }))] },
      { op: 'create', name: 'Zwei', owner: j({ deviceId: ME }), ownerUndef: ['avatar'], members: [j({ deviceId: C4 })], membersUndef: [['role']], avatar: 'bild' },
    ],
  },
];

// ── circle-group-meta.json ──────────────────────────────────────────────────

const META: Scenario[] = [
  {
    name: 'the founder latch',
    steps: [
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: proof(G1, T0 - 10 * MIN), founderProofAt: T0 - 10 * MIN, arrival: { by: C1, byContact: true, at: iso(T0) } })) },
      // a rebuild from the wire: name and picture only
      { op: 'saveMeta', meta: j({ id: G1, name: 'Umbenannt', avatar: 'b', createdAt: iso(T0) }) },
      // older proof, other group, future stamp: none replaces
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: proof(G1, T0 - 20 * MIN), founderProofAt: T0 - 20 * MIN })) },
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: proof(G2, T0 + MIN), founderProofAt: T0 + 60 * MIN })) },
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: proof(G1, T0 + 60 * MIN), founderProofAt: 'x', arrival: { by: C2 } })) },
      // a newer proof replaces; the stamp grows only
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: proof(G1, T0 - MIN), founderProofAt: T0 - 30 * MIN })) },
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: proof(G1, T0 - MIN), founderProofAt: T0 - MIN })) },
      // the handover chain grows, a fork keeps what is here
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: proof(G1, T0, { owner_handover: [link(G1, C1, C2, T0)] }) })) },
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: proof(G1, T0) })) },
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: proof(G1, T0 + MIN, { owner_handover: [link(G1, C1, C4, T0)] }) })) },
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: proof(G1, T0 + 2 * MIN, { owner_handover: [link(G1, C1, C2, T0), link(G1, C2, C4, T0 + MIN)] }) })) },
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: proof(G1, T0 + 3 * MIN, { owner_handover: [link(G1, C1, C2, T0, { account_key_jwk: { kty: 'EC', x: 'other', y: 'yy' } }), link(G1, C2, C4, T0 + MIN), link(G1, C4, C1, T0 + 2 * MIN)] }) })) },
      { op: 'saveMeta', meta: j(meta(G1, { founderProof: null })) },
      { op: 'meta', id: G1 },
      // the old kind's chain beside the meta
      { op: 'saveMeta', meta: j(meta(G2, { ownerHandover: [link(G2, C1, C2, T0)] })) },
      { op: 'saveMeta', meta: j(meta(G2, { ownerHandover: [] })) },
      { op: 'saveMeta', meta: j(meta(G2, { ownerHandover: 'ab' })) },
      { op: 'saveMeta', meta: j(meta(G2, { ownerHandover: [link(G2, C1, C2, T0), link(G2, C2, C4, T0 + MIN)] })) },
      { op: 'handedOver', id: G2 },
      { op: 'handedOver', id: G1 },
      { op: 'handedOver', id: 'nobody' },
      { op: 'chained', id: G1 },
      { op: 'chained', id: G2 },
      { op: 'meta', id: G2 },
    ],
  },
  {
    name: 'membership end, gates, delete',
    steps: [
      { op: 'saveMeta', meta: j(meta(G1)) },
      { op: 'ended', id: G1, ended: true },
      { op: 'ended', id: G1, ended: true },
      { op: 'saveMeta', meta: j(meta(G1, { name: 'Wire' })) },
      { op: 'saveMeta', meta: j(meta(G1)), undefBack: ['membershipEndedAt'] },
      { op: 'ended', id: G1, ended: true },
      { op: 'ended', id: G1, ended: false },
      { op: 'ended', id: 'nobody', ended: true },
      { op: 'raw', key: 'aregoland_group_moves', value: MOVES },
      { op: 'saveMeta', meta: j(meta(G3)) },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1), [G3]: meta(G3) }) },
      { op: 'saveMeta', meta: j(meta(G3, { name: 'Weiter' })) },
      { op: 'deleteMeta', id: G1 },
      { op: 'deleteMeta', id: G1 },
      { op: 'saveMeta', meta: j(meta(G1)) },
      { op: 'deleteLocal', id: G3 },
      { op: 'saveMeta', meta: j(meta(G3)) },
      { op: 'ids' },
      { op: 'saveMeta', meta: j({ name: 'ohne id' }) },
      { op: 'ids' },
      ...['kaputt', 'null', '5', '"ab"', '[]', j([meta(G1)])].flatMap((value) => [
        { op: 'raw', key: 'aregoland_group_meta', value },
        { op: 'ids' },
        { op: 'meta', id: '0' },
        { op: 'saveMeta', meta: j(meta('0')) },
        { op: 'ended', id: '0', ended: true },
        { op: 'deleteMeta', id: '0' },
        { op: 'handedOver', id: '0' },
      ]),
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1, { founderProof: { owner_handover: [null] } }), [G2]: meta(G2, { ownerHandover: 'xy' }) }) },
      { op: 'handedOver', id: G1 },
      { op: 'handedOver', id: G2 },
      { op: 'full', on: true },
      { op: 'saveMeta', meta: j(meta(G4)) },
      { op: 'meta', id: G4 },
      { op: 'ended', id: G4, ended: true },
    ],
  },
  {
    name: 'a checked proof remembered',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1, { founderProof: proof(G1, T0 - 5 * MIN), founderProofAt: T0 - 5 * MIN }) }) },
      { op: 'raw', key: 'aregoland_group_members', value: j({ [G1]: [m(C1, { role: 'owner' }), m(ME)] }) },
      // the same proof again: nothing changes
      { op: 'heal', id: G1, members: j([m(C1), m(ME)]), verdict: j(accept(C1, proof(G1, T0 - 5 * MIN))) },
      { op: 'meta', id: G1 },
      // an older genuine proof: kept proof stays, stamp stays
      { op: 'heal', id: G1, members: j([m(C1), m(ME)]), verdict: j(accept(C1, proof(G1, T0 - 9 * MIN))) },
      { op: 'meta', id: G1 },
      // newer, not attested: the proof is kept for passing on, the stamp stays
      { op: 'heal', id: G1, members: j([m(C1), m(ME)]), verdict: j(accept(C1, proof(G1, T0 - MIN), false)) },
      { op: 'meta', id: G1 },
      // attested: the stamp moves
      { op: 'heal', id: G1, members: j([m(C1), m(ME)]), verdict: j(accept(C1, proof(G1, T0))) },
      { op: 'meta', id: G1 },
      // a longer chain on the same proof is news
      { op: 'heal', id: G1, members: j([m(C1), m(ME)]), verdict: j(accept(C1, proof(G1, T0, { owner_handover: [link(G1, C1, ME, T0)] }))) },
      { op: 'meta', id: G1 },
      { op: 'upsert', id: G1, members: j([m(C1)]), verdict: j(accept(C1, proof(G1, T0 - 7 * MIN, { owner_handover: [link(G1, C1, ME, T0), link(G1, ME, C2, T0 + MIN)] }))) },
      { op: 'meta', id: G1 },
      // a kept proof from the future counts as none
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1, { founderProof: proof(G1, T0 + 60 * MIN), founderProofAt: T0 + 60 * MIN }) }) },
      { op: 'heal', id: G1, members: j([m(C1), m(ME)]), verdict: j(accept(C1, proof(G1, T0 - MIN))) },
      { op: 'meta', id: G1 },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1, { founderProofAt: 'x' }) }) },
      { op: 'heal', id: G1, members: j([m(C1), m(ME)]), verdict: j(accept(C1, proof(G1, T0 - MIN))) },
      { op: 'meta', id: G1 },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: 'text' }) },
      { op: 'heal', id: G1, members: j([m(C1), m(ME)]), verdict: j(accept(C1, proof(G1, T0))) },
      { op: 'meta', id: G1 },
      { op: 'meta', id: 'undefined' },
    ],
  },
];

// ── circle-group-sync.json ──────────────────────────────────────────────────

const SYNC_KEYS = [...MEMBERS_KEYS] as const;

const synced = (id: string, at: number, over: Record<string, unknown> = {}) => j({ ...meta(id), updatedAt: iso(at), members: [m(C1, { role: 'owner' }), m(ME)], ...over });

const SYNC: Scenario[] = [
  {
    name: 'what travels',
    steps: [
      { op: 'state' },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1, { updatedAt: iso(T0) }), [G2]: meta(G2), [G3]: null, [G4]: 0 }) },
      { op: 'raw', key: 'aregoland_group_members', value: j({ [G1]: [m(C1, { role: 'admin' }), m(ME, { role: 'owner' })], [G3]: [m(C2)] }) },
      { op: 'state' },
      { op: 'save', id: G1, members: j([m(C2)]) },
      { op: 'state' },
      { op: 'raw', key: 'aregoland_group_members', value: j({ [G2]: 'x' }) },
      { op: 'state' },
      { op: 'raw', key: 'aregoland_group_meta', value: 'null' },
      { op: 'state' },
      { op: 'raw', key: 'aregoland_group_meta', value: '"ab"' },
      { op: 'raw', key: 'aregoland_group_members', value: '{}' },
      { op: 'state' },
    ],
  },
  {
    name: 'an incoming state',
    steps: [
      { op: 'identity', deviceId: ME },
      ...[null, 5, 'x', {}, { id: '' }, { id: G1, name: 'n' }, { id: G1, name: 5, updatedAt: iso(T0), members: [] },
        { id: G1, name: 'n', updatedAt: iso(T0), members: 'x' }, { id: G1, name: 'n', updatedAt: iso(T0), members: [null] },
        { id: G1, name: 'n', updatedAt: iso(T0), members: [{ deviceId: '' }] }, [1]]
        .map((g) => ({ op: 'apply', group: j(g) })),
      // the level: not yet
      { op: 'apply', group: synced(G1, T0) },
      { op: 'raw', key: 'aregoland_fsk', value: j({ verified: true, level: 18 }) },
      { op: 'apply', group: synced(G1, T0) },
      { op: 'state' },
      // last write wins
      { op: 'apply', group: synced(G1, T0) },
      { op: 'apply', group: synced(G1, T0 - MIN, { name: 'Älter' }) },
      { op: 'apply', group: synced(G1, T0 + MIN, { name: 'Neuer', members: [m(C2)] }) },
      { op: 'apply', group: synced(G1, T0 + 2 * MIN, { updatedAt: 'kaputt' }) },
      // moved away
      { op: 'raw', key: 'aregoland_group_moves', value: MOVES },
      { op: 'apply', group: synced(G3, T0) },
      // the latch: a binding earned here survives, a claimed stamp is dropped
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G2]: meta(G2, { updatedAt: iso(T0), founderProof: proof(G2, T0 - MIN), founderProofAt: T0 - MIN, arrival: { by: C1, byContact: true, at: iso(T0) } }) }) },
      { op: 'apply', group: synced(G2, T0 + MIN, { founderProofAt: T0 + 99 * MIN, arrival: { by: C4 } }) },
      { op: 'apply', group: synced(G2, T0 + 2 * MIN, { founderProof: proof(G2, T0), founderProofAt: T0 }) },
      { op: 'apply', group: synced(G2, T0 + 3 * MIN, { founderProof: proof(G2, T0 - 9 * MIN) }) },
      { op: 'apply', group: synced(G4, T0, { movedFrom: G3, membershipEndedAt: iso(T0) }) },
      { op: 'state' },
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: 'text' }) },
      { op: 'apply', group: synced(G1, T0) },
      { op: 'raw', key: 'aregoland_group_meta', value: 'null' },
      { op: 'apply', group: synced(G1, T0) },
      { op: 'raw', key: 'aregoland_group_meta', value: '{}' },
      { op: 'raw', key: 'aregoland_group_members', value: '7' },
      { op: 'apply', group: synced(G1, T0) },
      { op: 'raw', key: 'aregoland_group_members', value: '{}' },
      { op: 'full', on: true },
      { op: 'apply', group: synced(G3.replace('f', 'e'), T0) },
    ],
  },
  {
    name: 'removed on another device',
    steps: [
      { op: 'raw', key: 'aregoland_group_meta', value: j({ [G1]: meta(G1), [G2]: meta(G2) }) },
      { op: 'raw', key: 'aregoland_group_members', value: j({ [G1]: [m(C1)], [G3]: [m(C2)] }) },
      { op: 'removeRemote', id: G1 },
      { op: 'removeRemote', id: G3 },
      { op: 'removeRemote', id: 'nobody' },
      { op: 'state' },
      { op: 'raw', key: 'aregoland_group_members', value: '5' },
      { op: 'removeRemote', id: G2 },
      { op: 'raw', key: 'aregoland_group_meta', value: '[1,2]' },
      { op: 'raw', key: 'aregoland_group_members', value: '{}' },
      { op: 'removeRemote', id: '1' },
    ],
  },
];

type GStep = Step & {
  id?: string; members?: string; member?: string; device?: string; verdict?: string;
  senders?: string[]; mine?: string[]; known?: string[];
};

async function rigOps() {
  const g = await import('../../../src/app/lib/menschen-group-members');
  const moveLog = await import('../../../src/app/lib/group-move-log');
  const removal = await import('../../../src/app/lib/group-removal');
  const admission = await import('../../../src/app/lib/group-guardian-admission');
  const shared = await import('../../../src/app/lib/shared-contact-profiles');
  const helpers = await import('../../../src/app/lib/app-helpers');
  const devices = await import('../../../src/app/lib/account-devices');
  const engine = await import('../../../src/app/lib/sync-engine');
  g.initGroupSync();
  const gates = (id: string) => ({ moved: moveLog.isMovedAwayGroupId(id), removed: removal.groupRemovedByMe(id) });
  const names = () => ({
    me: shared.ownRosterDeviceId(),
    name: helpers.ownShareableName(),
    notMay: IDS.filter((id) => !shared.memberListMayCarryMyName([id])),
  });
  const roster = () => devices.getAccountRoster().map((d) => d.deviceId);
  const withUndef = (textOf: string, front?: string[], back?: string[]) => {
    const out: Record<string, unknown> = Object.fromEntries((front ?? []).map((k) => [k, undefined]));
    Object.assign(out, JSON.parse(textOf));
    for (const k of back ?? []) out[k] = undefined;
    return out;
  };
  return async (raw: Step) => {
    const step = raw as GStep;
    const id = step.id as string;
    switch (step.op) {
      case 'load': return { ret: text(g.loadGroupMembers(id)) };
      case 'meta': return { ret: text(g.loadGroupMeta(id)) };
      case 'ids': return { ret: text(g.listGroupIds()) };
      case 'save': {
        const inn = give({ ...gates(id), ...names() });
        g.saveGroupMembers(id, JSON.parse(step.members as string));
        return { in: inn, ret: null };
      }
      case 'add': {
        const inn = give({ ...gates(id), ...names() });
        const member = withUndef(step.member as string, step.undefFront as string[], step.undefBack as string[]);
        return { in: inn, ret: text(g.addGroupMember(id, member as never)) };
      }
      case 'remove': {
        const inn = give({ ...gates(id), ...names() });
        return { in: inn, ret: text(g.removeGroupMember(id, step.device as string)) };
      }
      case 'deleteMembers': g.deleteGroupMembers(id); return { ret: null };
      case 'saveMeta': {
        const value = withUndef(step.meta as string, step.undefFront as string[], step.undefBack as string[]) as { id: string };
        const inn = give(gates(value.id));
        g.saveGroupMeta(value as never);
        return { in: inn, ret: null };
      }
      case 'ended': {
        const inn = give(gates(id));
        return { in: inn, ret: text(g.setGroupMembershipEnded(id, step.ended as boolean)) };
      }
      case 'deleteMeta': g.deleteGroupMeta(id); return { ret: null };
      case 'deleteLocal': g.deleteGroupMetaLocalOnly(id); return { ret: null };
      case 'any': return { ret: text(g.isMemberOfAnyGroup(step.device as string)) };
      case 'rosterName': return { ret: text(g.groupRosterNameOf(step.device as string)) };
      case 'vouched': {
        const mine = new Set(step.mine ?? []);
        const known = new Set(step.known ?? []);
        const inn = give({ roster: roster() });
        return { in: inn, ret: text(g.isVouchedGroupCoMember(step.device as string, { isMine: (d) => mine.has(d), isKnown: (d) => known.has(d) })) };
      }
      case 'traffic': return { ret: text(g.isGroupTraffic(step.text as string)) };
      case 'handedOver': return { ret: text([...g.handedOverOwnerIds(id)]) };
      case 'chained': return { ret: text(!!g.loadGroupMeta(id)?.founderProof?.owner_handover?.length) };
      case 'upsert':
      case 'heal': {
        const inn = give({ ...gates(id), ...names() });
        const members = JSON.parse(step.members as string);
        const verdict = JSON.parse(step.verdict as string);
        const me = { deviceId: inn.me, displayName: inn.name };
        if (step.op === 'heal') g.healGroupMirror({ groupId: id, members, verdict, me });
        else {
          const senders = step.senders ? new Set(step.senders) : null;
          g.upsertGroupMirror({ groupId: id, members, verdict, me, isSenderEntry: senders ? (d) => senders.has(d) : (() => true) });
        }
        return { in: inn, ret: null };
      }
      case 'create': {
        const owner = withUndef(step.owner as string, undefined, step.ownerUndef as string[]);
        const members = (step.members as string[]).map((t, i) => withUndef(t, undefined, (step.membersUndef as string[][] | undefined)?.[i]));
        const inn = give({ ...names() });
        const made = await g.createGroup({ name: step.name as string, owner: owner as never, members: members as never, avatar: step.avatar as string | undefined });
        return { in: { ...inn, ...gates(made.id) }, ret: text(made) };
      }
      case 'state': {
        const snap = engine.snapshotPots().get('group');
        return { ret: text(snap ? [...snap.values()] : null) };
      }
      case 'apply': {
        const parsed = JSON.parse(step.group as string) as { id?: unknown };
        const gid = typeof parsed?.id === 'string' ? parsed.id : '';
        const inn = give({ moved: moveLog.isMovedAwayGroupId(gid), mayJoin: admission.mayJoinGroup(gid) });
        return { in: inn, ret: text(g.applyIncomingGroup(parsed)) };
      }
      case 'removeRemote': {
        await engine.applySyncState({
          type: 'sync_state', full: false, maxSeq: 0, ts: iso(T0),
          pots: {}, removes: { group: [{ id, at: T0 + 365 * 86_400_000 }] },
        } as never, 'circle-vectors');
        return { ret: null };
      }
      default: throw new Error(`people vectors: no op ${step.op}`);
    }
  };
}

function groupsRig(seed: string, keys: readonly string[], scenarios: Scenario[], about: string) {
  return withRig(seed, keys, async (rig) => {
    const op = await rigOps();
    const common = commonOps(rig, IDENTITY);
    const played = await play(rig, scenarios, (step) => {
      if (step.op === 'identity' && step.name !== undefined && step.deviceId !== null) {
        localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: step.deviceId, displayName: step.name }));
        return true;
      }
      return common(step);
    }, op);
    return { about, ids: IDS, scenarios: played };
  });
}

export const groupMembers = {
  async build() {
    return groupsRig('circle-group-members-3893a', MEMBERS_KEYS, MEMBERS, 'Circle: the member lists aregoland_group_members and their readers (3893a)');
  },
  async check(doc: Awaited<ReturnType<typeof groupMembers.build>>): Promise<string[]> {
    return problemsOf(doc, 'circle-group-members', [
      ['no write went through', (s) => s.op === 'save' && (s as unknown as { events: string[] }).events.length > 0],
      ['no reader threw', (s) => typeof s.ret === 'object' && s.ret !== null],
    ]);
  },
};

export const groupMeta = {
  async build() {
    return groupsRig('circle-group-meta-3893a', MEMBERS_KEYS, META, 'Circle: the group meta aregoland_group_meta and its founder binding (3893a)');
  },
  async check(doc: Awaited<ReturnType<typeof groupMeta.build>>): Promise<string[]> {
    return problemsOf(doc, 'circle-group-meta', [['no meta was read', (s) => s.op === 'meta' && s.ret !== 'null']]);
  },
};

export const groupSync = {
  async build() {
    return groupsRig('circle-group-sync-3893a', SYNC_KEYS, SYNC, 'Circle: a group as it travels between my own devices, pot `group` (3893a)');
  },
  async check(doc: Awaited<ReturnType<typeof groupSync.build>>): Promise<string[]> {
    return problemsOf(doc, 'circle-group-sync', [['no state was taken', (s) => s.op === 'apply' && s.ret === 'true']]);
  },
};

export const STORE = STORE_KEYS;
