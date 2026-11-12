/**
 * House sync payload vectors (N2, 4007a; card 6 part 2b „sync payload,
 * merges"): the full state a house sync carries (`buildSyncPayload`), cut to
 * the guest list for a non-member of a listed house and to nothing for anyone
 * else (`syncPayloadForRecipient`, `guestSyncPayload`, `spaceIsListed`), the
 * pre-key bundles per roster row (`memberBundleField`), and the reader of an
 * incoming attachment-storage pointer (`sanitizeAttachmentCloudFolder`) —
 * written by the web app's own functions in `spaces-domain.ts`.
 *
 * Same harness as `people.ts`: every step is one web function with its
 * arguments as JSON text (absent = `undefined`) and its answer `ret` (JSON
 * text, or the error it threw). A `seed` step fills this device's stores
 * (identity, signal-bundle mirror, account roster, appearance, image refs,
 * templates, timetable, holidays, child configs, version meta) through the
 * app's own writers. A `build`/`bundle` step records what the adapter hands
 * the core from those stores (`appearance`, `imageRefs`, `me`, `templates`,
 * `timetable`, `holidays`, `configs`, `version`; a function read as the mark
 * `{"\u0000f":1}`) and the web's answers to the core's questions: `own`
 * (device id → the JSON text of its offer, for an id of mine), `roster` (device id → the
 * account roster's checked offer), `guardians` (child id → guardian ids);
 * a missing entry is `null` / none. Since 4007a these functions are adapters
 * over the core, so writing this file runs the core — the committed file is
 * the web app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_house_sync_payload.rs`).
 */
import { type Scenario, type Step, j, PUB, play, problemsOf, text, throws, withRig } from './people';

const F = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const F2 = 'f6f6f6f6f6f6f6f6f6f6f6f6';
const A = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const A2 = 'b3b3b3b3b3b3b3b3b3b3b3b3';
const L = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const G = 'd4d4d4d4d4d4d4d4d4d4d4d4';
const K = 'e5e5e5e5e5e5e5e5e5e5e5e5';
const K2 = 'a7a7a7a7a7a7a7a7a7a7a7a7';
const P = 'b8b8b8b8b8b8b8b8b8b8b8b8';
const X = 'c9c9c9c9c9c9c9c9c9c9c9c9';
const H = 'h-4007';

const FN = { '\u0000f': 1 };
const bundle = (id: string, n = 1) => ({ v: 2, deviceId: id, registrationId: 4000 + n, olm: { identityKey: `ik-${id}-${n}`, fallbackKey: `fk-${n}` }, accountSig: `sig-${n}` });
const offer = (id: string, n = 1) => ({ publicKeyJwk: PUB, bundle: bundle(id, n) });
const devices = (...ids: unknown[]) => ({ accountId: 'acc', devices: ids.map((deviceId) => ({ deviceId })), sig: 'sig' });
const LONG = 'x'.repeat(5000);

const MEMBERS = [
  { deviceId: F, displayName: 'Gründerin', role: 'founder', roles: ['founder'], joinedAt: '2026-01-01T00:00:00.000Z', memberDevices: devices(F, F2), signalBundle: offer(F, 0), deviceBundles: { [F2]: offer(F2, 0) }, unreadLocal: 3 },
  { deviceId: A, displayName: 'Admin', role: 'admin', roles: ['admin'], joinedAt: '2026-01-02T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', lastSeen: '2026-10-20T00:00:00.000Z', wake: 'mute', wakeAt: '2026-10-02T00:00:00.000Z', alId: 'AL-ADM-1', alIdAt: '2026-10-03T00:00:00.000Z', displayNameAt: '2026-10-04T00:00:00.000Z', roleGrant: { sig: 'rg' }, memberDevices: devices(A, A2), signalBundle: offer(A), deviceBundles: { [A2]: offer(A2), 'not-listed': offer('not-listed') } },
  { deviceId: L, displayName: 'Lehrer', role: 'Lehrer', roles: ['Lehrer', 'guest'], joinedAt: '2026-01-03T00:00:00.000Z', wake: 'all', alId: 'AL-L', rewardAwards: [] },
  { deviceId: G, displayName: 'Gast', role: 'guest', joinedAt: '2026-01-04T00:00:00.000Z', lastSeen: '' },
  { deviceId: K, displayName: 'Kind', role: 'guest', roles: ['guest', 'Kind'], joinedAt: '2026-01-05T00:00:00.000Z', memberDevices: devices(K, K2), rewardAwards: [{ taskId: 't1', points: 5, at: '2026-10-10T00:00:00.000Z' }] },
  { deviceId: P, displayName: 'Eltern', role: 'Eltern', roles: ['Eltern'], joinedAt: '2026-01-06T00:00:00.000Z', rewardAwards: 'abc' },
];

const CHANNELS = [
  { id: 'c1', spaceId: H, name: 'Alle', isGlobal: true, readRoles: [], writeRoles: ['founder'], public: false, excludedMemberIds: [G], lastMessageTime: '2026-10-20T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', unreadCount: 4, lastMessage: 'geheim' },
  { id: 'c2', name: 'Öffentlich', public: true },
  { id: 'c3', name: 'Lehrerzimmer', readRoles: ['Lehrer'] },
  { id: 'c4', name: 'Leitung', readRoles: ['admin', 'founder'] },
];
const ROOMS = [
  { id: 'r1', spaceId: H, name: 'Klasse 1', creatorId: L, moderatorId: L, memberIds: [K, P], parentRoomId: null, orgVisibility: 'house_members', visibleRoles: [], cloudFolderId: 'cf', cloudFolderSetAt: '2026-10-01T00:00:00.000Z', channels: [{ id: 'rc1', name: 'Klasse', readRoles: [], unreadCount: 2 }], createdAt: '2026-02-01T00:00:00.000Z', localOnly: true },
  { id: 'r2', name: 'Verborgen', orgVisibility: 'none', memberIds: [L], channels: [] },
  { id: 'r3', name: 'Leitung', memberIds: [A], orgVisibility: 'room_members', channels: [{ id: 'rc3', name: 'x' }] },
];
const POSTS = [
  { id: 'p1', public: true, title: 'Fest', createdAt: '2026-10-01T00:00:00.000Z' },
  { id: 'p2', readRoles: ['Lehrer'], title: 'Intern' },
];
const REPORTS = [
  { id: 'rp1', targetRoleId: 'admin', reporterId: G, preview: 'x', seen: true },
  { id: 'rp2', targetRoleId: 'Lehrer' },
];

const FULL_SPACE = {
  id: H,
  name: 'Schule',
  description: 'Eine Schule',
  template: 'school',
  color: '#123456',
  founderId: F,
  members: MEMBERS,
  removedMembers: [{ deviceId: 'gone', removedAt: '2026-09-01T00:00:00.000Z' }],
  channels: CHANNELS,
  customRoles: [{ name: 'Lehrer', permissions: { manageChats: true } }],
  roleMatrix: { sig: 'rm' },
  alIdGrant: { sig: 'ag', alId: 'AL-H-1' },
  posts: POSTS,
  rooms: ROOMS,
  tags: ['schule', 'berlin'],
  visibility: 'private',
  paidUntil: '2027-01-01T00:00:00.000Z',
  autoRenew: false,
  payStatus: 'paid',
  features: { channels: true, rooms: false },
  restrictReactions: true,
  fsk: 12,
  fskLevels: [12, 16],
  fskGrant: { sig: 'fg' },
  joinIdentityRequirement: 'alId',
  reports: REPORTS,
  founderLastSeen: '2026-10-25T00:00:00.000Z',
  founderGoneAction: 'dissolve',
  attachmentCloudFolder: { folderId: 'fo', providers: [{ position: 1, provider: 's3' }] },
  founderTransfer: { sig: 'ft' },
  founderTransferChain: [{ sig: 'c1' }],
  folderSharePolicies: [{ sig: 'fsp' }],
  nodeGrants: [{ node: 'n1' }],
  roleDelegations: [{ id: 'd1', revoked: false }],
  unreadCount: 9,
  customEmojis: { e: 'data:base64' },
  lastReadAt: 'local',
};
const MIN_SPACE = { id: H, name: 'Klein', founderId: F, members: [{ deviceId: F, role: 'founder' }, { deviceId: G, role: 'guest' }] };

const RECIPIENTS = [F, F2, A, A2, L, G, K, K2, P, X, '', undefined];

const step = (op: string, args: Record<string, unknown>): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};
const buildStep = (space: unknown, recipientId?: unknown) => step('build', { space, recipientId });

interface Seed {
  me?: string | null;
  guardians?: string[];
  mirror?: unknown;
  roster?: unknown[];
  appearance?: unknown;
  imageRefs?: unknown;
  templates?: unknown[];
  timetable?: unknown[];
  holidays?: unknown[];
  configs?: unknown[];
  version?: unknown;
  spaceId?: string;
}
const seed = (s: Seed): Step => ({ op: 'seed', seed: j(s) });

const FULL_SEED: Seed = {
  me: F,
  mirror: bundle(F, 7),
  roster: [
    { deviceId: F2, publicKeyJwk: PUB, signalBundle: bundle(F2, 7) },
    { deviceId: A2, publicKeyJwk: PUB, signalBundle: bundle(A2, 9) },
    { deviceId: 'no-key', signalBundle: bundle('no-key') },
  ],
  appearance: { icon: { type: 'emoji', value: '🏫' }, banner: '#abcdef', textColor: '#ffffff', look: 'warm', bannerImage: 'data:x' },
  imageRefs: { icon: { ref: 'i1', key: 'k1' }, emojiBundle: { ref: 'e1', key: 'k2' } },
  templates: [{ id: 'tt1', spaceId: H, title: 'Aufräumen', points: 3 }],
  timetable: [{ id: 'te1', spaceId: H, weekday: 1, startTime: '08:00', endTime: '08:45', subject: 'Mathe', roomId: 'r1' }],
  holidays: [{ id: 'ho1', spaceId: H, name: 'Herbst', startDate: '2026-10-19', endDate: '2026-10-30' }, { id: 'ho2', spaceId: 'other', name: 'x' }],
  configs: [
    { id: 'cc1', childId: K, spaceId: H, ogsUntil: '15:00', bus: '07:10' },
    { id: 'cc2', childId: G, spaceId: H },
    { id: 'cc3', childId: K, spaceId: 'other' },
  ],
  version: { version: 7, lastChangedBy: A, lastChangedRole: 'admin', lastChangedAt: '2026-10-21T12:00:00.000Z' },
  spaceId: H,
};

// ── the full state per recipient ───────────────────────────────────────────

const FULL: Scenario = {
  name: 'the full state per recipient, listed and not (1274, 3404, 3510bh)',
  steps: [
    seed(FULL_SEED),
    ...RECIPIENTS.map((rec) => buildStep(FULL_SPACE, rec)),
    ...RECIPIENTS.map((rec) => buildStep({ ...FULL_SPACE, visibility: 'public' }, rec)),
    ...[F, G, X, undefined].map((rec) => buildStep(MIN_SPACE, rec)),
    ...[G, X].map((rec) => buildStep({ ...MIN_SPACE, visibility: 'public' }, rec)),
    buildStep({ ...MIN_SPACE, visibility: 'PUBLIC' }, X),
    buildStep({ ...MIN_SPACE, visibility: null }, X),
    buildStep({ ...MIN_SPACE, paidUntil: null, autoRenew: null, features: null, restrictReactions: 0, fsk: 0, fskLevels: [], tags: null, joinIdentityRequirement: '', attachmentCloudFolder: 0, founderGoneAction: 'Dissolve', founderTransferChain: [], folderSharePolicies: 'p', nodeGrants: {} }, F),
    buildStep({ ...MIN_SPACE, fsk: null, fskLevels: 'x', joinIdentityRequirement: null, roleDelegations: null, removedMembers: null }, G),
  ],
};

// ── the device's own entries: its stores, its children ─────────────────────

const CHILD_SEED: Seed = { ...FULL_SEED, me: K, guardians: [P], mirror: bundle(K, 3), roster: [{ deviceId: K2, publicKeyJwk: PUB, signalBundle: bundle(K2, 3) }] };

const CHILD: Scenario = {
  name: "a child's ledger only to the child, its guardians and my devices (3404)",
  steps: [
    seed(CHILD_SEED),
    ...RECIPIENTS.map((rec) => buildStep(FULL_SPACE, rec)),
    seed({ ...FULL_SEED, me: P }),
    ...[K, K2, P, A, G].map((rec) => buildStep(FULL_SPACE, rec)),
    seed({ me: null }),
    ...[F, K, P].map((rec) => buildStep(FULL_SPACE, rec)),
  ],
};

// ── the stores: empty, malformed, odd house ids ────────────────────────────

const STORES: Scenario = {
  name: "this device's stores: empty, partial, odd house ids",
  steps: [
    buildStep(FULL_SPACE, F),
    buildStep(FULL_SPACE, X),
    buildStep({ ...FULL_SPACE, visibility: 'public' }, X),
    seed({ me: F, appearance: { icon: { type: 'image', ref: 'r' } }, imageRefs: { emojiBundle: { ref: 'e' } }, spaceId: H }),
    buildStep(MIN_SPACE, F),
    seed({ me: F, appearance: { banner: '', textColor: '#000', icon: { type: 'emoji' } }, imageRefs: { icon: null, emojiBundle: 0 }, version: { version: 1 }, spaceId: H }),
    buildStep(MIN_SPACE, F),
    buildStep({ ...MIN_SPACE, visibility: 'public' }, X),
    seed({ me: F, appearance: { look: 'cool' }, spaceId: H }),
    buildStep(MIN_SPACE, F),
    ...['constructor', '__proto__', 'toString', 'hasOwnProperty'].flatMap((id) => [
      buildStep({ ...MIN_SPACE, id, visibility: 'public' }, F),
      buildStep({ ...MIN_SPACE, id, visibility: 'public' }, X),
    ]),
    buildStep({ ...MIN_SPACE, id: 5 }, F),
    buildStep(null, F),
    buildStep('haus', F),
  ],
};

// ── hostile rosters and lists ──────────────────────────────────────────────

const HOSTILE: Scenario = {
  name: 'hostile rosters and lists from other members',
  steps: [
    seed(FULL_SEED),
    buildStep({ ...MIN_SPACE, members: [...MIN_SPACE.members, null] }, F),
    buildStep({ ...MIN_SPACE, members: [...MIN_SPACE.members, null] }, undefined),
    buildStep({ ...MIN_SPACE, members: 'abc' }, F),
    buildStep({ ...MIN_SPACE, members: 'abc' }, undefined),
    buildStep({ ...MIN_SPACE, members: { 0: { deviceId: F } } }, F),
    buildStep({ ...MIN_SPACE, members: null }, F),
    buildStep({ ...MIN_SPACE, members: undefined }, X),
    buildStep({ ...MIN_SPACE, members: [{ deviceId: F }, 5, 'x', [G]] }, F),
    buildStep({ ...MIN_SPACE, members: [{ deviceId: F, role: 'founder', displayName: LONG, wake: 'x', wakeAt: '', alId: '', alIdAt: 'y', updatedAt: 0, displayNameAt: 'z', rewardAwards: {}, roleGrant: 0, memberDevices: 'x' }] }, F),
    buildStep({ ...MIN_SPACE, members: [{ deviceId: F, roles: 'founder' }, { deviceId: 5, role: 'admin', roles: [5, null] }, { role: 'guest' }] }, F),
    buildStep({ ...MIN_SPACE, members: [{ deviceId: F }, { deviceId: G, rewardAwards: [{ points: 1e9 }] }] }, G),
    buildStep({ ...MIN_SPACE, members: [{ deviceId: F }, { deviceId: G, rewardAwards: [{ points: 1 }] }] }, F2),
    buildStep({ ...MIN_SPACE, members: [{ deviceId: F, memberDevices: devices(F, G) }, { deviceId: G, rewardAwards: [1] }] }, G),
    buildStep({ ...MIN_SPACE, members: [{ deviceId: F, memberDevices: { devices: 'abc' } }] }, F),
    buildStep({ ...MIN_SPACE, members: [{ deviceId: F, memberDevices: { devices: { 0: 1 } } }] }, F),
    buildStep({ ...MIN_SPACE, members: [{ deviceId: F, memberDevices: { devices: [null, 5, 'x', { deviceId: 7 }, { deviceId: '' }, { deviceId: F }, { deviceId: F2 }, { deviceId: F2 }] } }] }, F),
    buildStep({ ...MIN_SPACE, channels: [null] }, F),
    buildStep({ ...MIN_SPACE, channels: 'abc' }, F),
    buildStep({ ...MIN_SPACE, rooms: [{ id: 'r', name: 'kein channels' }] }, F),
    buildStep({ ...MIN_SPACE, rooms: [{ id: 'r', channels: 'xy' }] }, F),
    buildStep({ ...MIN_SPACE, rooms: [{ id: 'r', channels: [null] }] }, F),
    buildStep({ ...MIN_SPACE, reports: 'abc', posts: 'abc' }, F),
    buildStep({ ...MIN_SPACE, roleDelegations: 'abc' }, F),
    buildStep({ ...MIN_SPACE, members: [{ deviceId: F }, null], roleDelegations: [1] }, X),
    buildStep({ ...MIN_SPACE, members: { length: 1 } }, undefined),
    buildStep({ ...MIN_SPACE, founderTransferChain: 'ab', folderSharePolicies: [0], nodeGrants: { length: 2 } }, F),
    buildStep({ ...FULL_SPACE, visibility: 'public', name: LONG, description: LONG, tags: ['t'.repeat(3000)] }, X),
    buildStep({ ...FULL_SPACE, id: 'fremd', visibility: 'public' }, X),
    buildStep({ ...FULL_SPACE, id: 'fremd' }, K),
  ],
};

// ── the bundles per roster row ─────────────────────────────────────────────

const many = Array.from({ length: 20 }, (_, i) => `dev-${String(i).padStart(2, '0')}`);
const proto = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty', 'length', '0', '1', 'map', 'charAt', 'toFixed', 'at'];
const bundleStep = (m: unknown) => step('bundle', { m });

const BUNDLES: Scenario = {
  name: 'pre-key bundles per roster row (1291, 3301, 3510bh)',
  steps: [
    bundleStep({ deviceId: F }),
    seed(FULL_SEED),
    bundleStep({ deviceId: F }),
    bundleStep({ deviceId: F, signalBundle: offer(F, 0) }),
    bundleStep({ deviceId: F, memberDevices: devices(F, F2, A2, 'no-key', 'unknown') }),
    bundleStep({ deviceId: F2, memberDevices: devices(F, F2) }),
    bundleStep({ deviceId: F2, memberDevices: devices(F2) }),
    bundleStep({ deviceId: 'other', memberDevices: devices('other', F), deviceBundles: { [F]: 'forged' } }),
    bundleStep({ deviceId: A, signalBundle: offer(A), memberDevices: devices(A, A2, 'x'), deviceBundles: { [A2]: offer(A2), x: 0, y: offer('y') } }),
    bundleStep({ deviceId: A, signalBundle: 0, memberDevices: devices(A, A2), deviceBundles: null }),
    bundleStep({ deviceId: A, signalBundle: 'raw', memberDevices: devices(A, A2), deviceBundles: 'abc' }),
    bundleStep({ deviceId: A, memberDevices: devices(A, ...many), deviceBundles: Object.fromEntries(many.map((d) => [d, offer(d)])) }),
    bundleStep({ deviceId: A, memberDevices: devices(A, A2, A2, A), deviceBundles: { [A2]: offer(A2) } }),
    ...[{ [proto[0]]: offer('p') }, {}, ['a', 'b'], 'abcdef', 5, true, { constructor: 1, length: 0, 0: 'z' }].map((db) =>
      bundleStep({ deviceId: A, memberDevices: devices(A, ...proto), deviceBundles: db })),
    bundleStep({ deviceId: A, memberDevices: devices(A, '__proto__'), deviceBundles: JSON.parse('{"__proto__": {"x": 1}}') }),
    bundleStep({ deviceId: A, memberDevices: devices(A, '2', '1', 'b', 'a'), deviceBundles: { a: 1, b: 2, 1: 3, 2: 4 } }),
    bundleStep({ deviceId: F, memberDevices: devices(F, ...proto, F2) }),
    bundleStep({ deviceId: 5, memberDevices: devices(5, F2) }),
    bundleStep({ deviceId: '', signalBundle: offer('x') }),
    bundleStep({ memberDevices: devices(undefined, F2) }),
    bundleStep({ deviceId: A, memberDevices: 'abc' }),
    bundleStep({ deviceId: A, memberDevices: { devices: 'abc' } }),
    bundleStep({ deviceId: A, memberDevices: { devices: [null, 3] } }),
    bundleStep({ deviceId: A, memberDevices: null }),
    bundleStep(null),
    bundleStep('abc'),
    seed({ me: F, roster: [{ deviceId: F2, publicKeyJwk: PUB, signalBundle: bundle(F2, 1) }, { deviceId: F2, publicKeyJwk: PUB, signalBundle: bundle(F2, 2) }, { deviceId: A2, signalBundle: bundle(A2) }] }),
    bundleStep({ deviceId: F, memberDevices: devices(F, F2, A2) }),
    seed({ me: F, mirror: bundle('someone-else') }),
    bundleStep({ deviceId: F, memberDevices: devices(F, F2) }),
    bundleStep({ deviceId: F2, memberDevices: devices(F2, F) }),
    seed({ me: null }),
    bundleStep({ deviceId: F, signalBundle: offer(F), memberDevices: devices(F, F2), deviceBundles: { [F2]: offer(F2) } }),
  ],
};

// ── the cut for a recipient, the listing, the guest list ───────────────────

const PAYLOAD = { space_id: H, name: 'n', description: 'd', template: 't', color: 'c', founderId: F, tags: ['a'], appearance: { banner: 'b' }, spaceImages: { icon: { ref: 'i' } }, members: [{ deviceId: F }], removedMembers: [{ deviceId: 'x' }], channels: [{ id: 'c' }], posts: [], rooms: [], reports: [{ id: 'r' }], features: { a: true }, restrictReactions: false, fsk: 12, fskLevels: [12], fskGrant: { s: 1 }, alIdGrant: { s: 2 }, joinIdentityRequirement: 'displayName', customRoles: [{ name: 'Lehrer' }], roleMatrix: { s: 3 }, visibility: 'public', paidUntil: null, autoRenew: true, payStatus: 'paid', taskTemplates: [1], timetableEntries: [2], schoolHolidays: [3], childScheduleConfigs: [4], founderLastSeen: 'x', founderGoneAction: 'transfer', attachmentCloudFolder: null, founderTransfer: { s: 4 }, founderTransferChain: [1], folderSharePolicies: [1], nodeGrants: [1], roleDelegations: [1], versionMeta: { version: 3, lastChangedBy: A, lastChangedRole: 'admin', lastChangedAt: 'x' } };
const MEM2 = [{ deviceId: F, memberDevices: devices(F, F2) }, { deviceId: G }];

const CUT: Scenario = {
  name: 'the cut: member, listed guest, nothing (1274)',
  steps: [
    ...[F, F2, G, X, '', undefined].flatMap((rec) => ['public', 'private', undefined, null, 'Public'].map((visibility) =>
      step('forRecipient', { full: PAYLOAD, space: { members: MEM2, visibility }, recipientId: rec }))),
    step('forRecipient', { full: PAYLOAD, space: { visibility: 'public' }, recipientId: X }),
    step('forRecipient', { full: PAYLOAD, space: { members: [null], visibility: 'public' }, recipientId: X }),
    step('forRecipient', { full: PAYLOAD, space: { members: 'abc', visibility: 'public' }, recipientId: X }),
    step('forRecipient', { full: null, space: { members: MEM2, visibility: 'public' }, recipientId: X }),
    step('forRecipient', { full: null, space: { members: MEM2, visibility: 'public' }, recipientId: F }),
    step('forRecipient', { full: PAYLOAD, space: null, recipientId: X }),
    ...[{ visibility: 'public' }, { visibility: 'private' }, {}, { visibility: null }, { visibility: 1 }, { visibility: ' public' }, null].map((space) => step('listed', { space })),
    step('guest', { full: PAYLOAD }),
    step('guest', { full: { ...PAYLOAD, versionMeta: undefined, customRoles: undefined } }),
    step('guest', { full: { space_id: H, name: null, fsk: 0, members: undefined } }),
    ...['abc', 0, 5, true, [1, 2], null, {}, { lastChangedBy: 'x', version: 1, a: { b: 1 } }].map((versionMeta) => step('guest', { full: { space_id: H, versionMeta } })),
    step('guest', { full: {} }),
    step('guest', { full: null }),
    step('guest', { full: 'abc' }),
    step('guest', { full: [1, 2] }),
    step('guest', { full: { ...PAYLOAD, name: LONG, members: [{ deviceId: F, displayName: LONG }] } }),
  ],
};

// ── the attachment-storage pointer ─────────────────────────────────────────

const prov = (position: unknown, provider: unknown) => ({ position, provider });
const SANITIZE: Scenario = {
  name: 'an incoming attachment-storage pointer',
  steps: [
    ...[
      undefined, null, 0, 'abc', true, [], {},
      { folderId: 'f', providers: [prov(2, 's3'), prov(1, 'webdav')] },
      { folderId: 'f', providers: [prov(2, 's3'), prov(1, 'webdav'), prov(2, 'b'), prov(-0, 'zero'), prov(-5, 'neg')], secret: 'k' },
      { folderId: 'f', providers: [prov('x', 5)] },
      { folderId: 'f', providers: [] },
      { folderId: 'f', providers: 'abc' },
      { folderId: 'f', providers: { 0: prov(1, 'a'), length: 1 } },
      { folderId: 'f' },
      { folderId: '', providers: [prov(1, 'a')] },
      { folderId: 5, providers: [prov(1, 'a')] },
      { folderId: 'f'.repeat(200), providers: [prov(1, 'a')] },
      { folderId: 'f'.repeat(201), providers: [prov(1, 'a')] },
      { folderId: '🗂'.repeat(100), providers: [prov(1, 'a')] },
      { folderId: '🗂'.repeat(101), providers: [prov(1, 'a')] },
      { folderId: 'f', providers: [prov(1, 'p'.repeat(64)), prov(2, 'p'.repeat(65)), prov(3, ''), prov(4, null)] },
      { folderId: 'f', providers: [null, 0, 'x', [1], prov(1.5, 'a'), prov(9007199254740991, 'max'), prov(9007199254740992, 'over'), prov(-9007199254740991, 'min'), prov(1e300, 'big'), prov('1', 's'), prov(true, 'b'), prov(3, 'ok')] },
      { folderId: 'f', providers: Array.from({ length: 20 }, (_, i) => prov(20 - i, `p${i}`)) },
      { folderId: 'f', providers: [...Array.from({ length: 16 }, () => null), prov(1, 'late')] },
      { folderId: 'f', providers: [{ position: 1, provider: 'a', secret: 'x' }] },
      [{ folderId: 'f', providers: [prov(1, 'a')] }],
    ].map((raw) => step('sanitize', { raw })),
  ],
};

export const SCENARIOS = [FULL, CHILD, STORES, HOSTILE, BUNDLES, CUT, SANITIZE];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

/** Every string inside a value (the device ids the core may ask about). */
function strings(v: unknown, out = new Set<string>()): Set<string> {
  if (typeof v === 'string') out.add(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); strings(x, out); }
  return out;
}

async function rigOps() {
  const D = await import('../../../src/app/lib/spaces-domain');
  const { loadIdentity } = await import('../../../src/app/auth/identity');
  const { getAccountRoster } = await import('../../../src/app/lib/account-devices');
  const { ownIdentityForDevice } = await import('../../../src/app/lib/identities/haus-identity');
  const { ownBundleOffer } = await import('../../../src/app/lib/space-bundle-exchange');
  const { saveLocalSignalBundle, loadLocalSignalBundle } = await import('../../../src/app/lib/signal/local-bundle-mirror');
  const { localGuardiansOfChild } = await import('../../../src/app/lib/space-child-guardians');
  const { loadSpaceImageRefs, saveSpaceImageRefs } = await import('../../../src/app/lib/space-image-refs');
  const { loadTemplatesForSpace, saveTemplates } = await import('../../../src/app/lib/room-task-templates');
  const { getEntriesBySpace, replaceTimetableForSpace } = await import('../../../src/app/lib/timetable');
  const { getHolidaysBySpace, getConfigsBySpace, saveHolidays, saveScheduleConfigs } = await import('../../../src/app/lib/school-schedule');
  const { SpaceVersionStore } = await import('../../../src/app/lib/gossip');

  /** What the adapter hands the core from this device's stores. */
  const stores = (id: unknown) => {
    const appearance = D.loadAppearance(id as string) as unknown;
    const imageRefs = loadSpaceImageRefs(id as string) as unknown;
    const version = SpaceVersionStore.get(id as string) as unknown;
    const obj = (v: unknown) => (v !== null && typeof v === 'object' ? v : {});
    return {
      appearance: j(obj(appearance)),
      imageRefs: j(obj(imageRefs)),
      me: text(loadIdentity()?.deviceId),
      templates: text(loadTemplatesForSpace(id as string)),
      timetable: text(getEntriesBySpace(id as string)),
      holidays: text(getHolidaysBySpace(id as string)),
      configs: text(getConfigsBySpace(id as string)),
      version: j(typeof version === 'function' ? FN : version),
    };
  };
  /** The web's answers to the core's questions about the ids in `v`. */
  const answers = (v: unknown) => {
    const own: Record<string, unknown> = {};
    const roster: Record<string, unknown> = {};
    const guardians: Record<string, string[]> = {};
    const byId = new Map(getAccountRoster().map((d) => [d.deviceId, d]));
    for (const id of strings(v)) {
      if (!id) continue;
      const me = ownIdentityForDevice(id);
      if (me) own[id] = j(ownBundleOffer(me, loadLocalSignalBundle(id)));
      const d = byId.get(id);
      if (d?.signalBundle && d.publicKeyJwk) roster[id] = j({ publicKeyJwk: d.publicKeyJwk, bundle: d.signalBundle });
      const g = [...localGuardiansOfChild(id)];
      if (g.length) guardians[id] = g;
    }
    return { own: j(own), roster: j(roster), guardians: j(guardians) };
  };

  return async (st: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = st as Record<string, unknown>;
    switch (st.op) {
      case 'seed': {
        const s = val(a.seed) as Seed;
        if (s.me === null) localStorage.removeItem('aregoland_identity');
        else if (s.me) localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: s.me, displayName: 'Ich', publicKeyJwk: PUB, privateKeyJwk: PUB, createdAt: '2026-01-01T00:00:00.000Z', ...(s.guardians ? { guardians: s.guardians } : {}) }));
        saveLocalSignalBundle((s.mirror ?? null) as never);
        localStorage.setItem('aregoland_account_devices', JSON.stringify(Object.fromEntries((s.roster ?? []).map((d, i) => [String(i), d]))));
        const id = s.spaceId ?? H;
        D.saveAppearance(id, (s.appearance ?? {}) as never);
        saveSpaceImageRefs(id, (s.imageRefs ?? {}) as never);
        saveTemplates(id, (s.templates ?? []) as never);
        replaceTimetableForSpace(id, (s.timetable ?? []) as never);
        saveHolidays((s.holidays ?? []) as never);
        saveScheduleConfigs((s.configs ?? []) as never);
        if (s.version) SpaceVersionStore.set(id, s.version as never);
        return { ret: null };
      }
      case 'build': {
        // The function runs first, as it is; then what the adapter reads
        // (absent when that read throws — the adapter throws before the core).
        const space = val(a.space) as { id?: unknown } | null;
        let ret: unknown;
        try {
          ret = text(D.buildSyncPayload(space as never, val(a.recipientId) as never));
        } catch (e) {
          ret = { throws: (e as Error).name };
        }
        let extra: Record<string, unknown> = {};
        try {
          extra = { ...stores((space as { id?: unknown }).id), ...answers(space) };
        } catch { /* recorded without the stores */ }
        return { ret, extra };
      }
      case 'bundle': {
        const extra = { me: text(loadIdentity()?.deviceId), ...answers(val(a.m)) };
        return { ret: text(D.memberBundleField(val(a.m) as never)), extra };
      }
      case 'forRecipient': {
        const full = val(a.full);
        const r = D.syncPayloadForRecipient(full as never, val(a.space) as never, val(a.recipientId) as never);
        return { ret: text(r), extra: { same: r !== null && r === full } };
      }
      case 'listed': return { ret: text(D.spaceIsListed(val(a.space) as never)) };
      case 'guest': return { ret: text(D.guestSyncPayload(val(a.full) as never)) };
      case 'sanitize': return { ret: text(D.sanitizeAttachmentCloudFolder(val(a.raw))) };
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

export async function build() {
  return withRig('house-sync-payload-4007a', [], async (rig) => {
    const op = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, op);
    return {
      note: 'Card 6 house sync payload (4007a): every step is one web function with its arguments as JSON text (absent = undefined) and its answer ret (JSON text, or the error it threw). seed fills this device\'s stores; build/bundle carry what the adapter hands the core from them (appearance, imageRefs, me, templates, timetable, holidays, configs, version; a function as {"\\u0000f":1}) and the web\'s answers own/roster (id → offer as JSON text; missing = null) and guardians (id → ids). forRecipient.same = the caller\'s own object came back.',
      sources: ['src/app/lib/spaces-domain.ts', 'src/app/lib/space-bundle-exchange.ts', 'src/app/lib/identities/haus-identity.ts', 'src/app/lib/space-child-guardians.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const has = (s: { op: string; ret: unknown }, op: string, t: string) => s.op === op && typeof s.ret === 'string' && s.ret.includes(t);
  return problemsOf(doc, 'house-sync-payload', [
    ['no build threw', (s) => s.op === 'build' && throws(s)],
    ['no guest cut', (s) => has(s, 'build', '"customRoles":[]') && !String(s.ret).includes('"taskTemplates"')],
    ['no ledger went out', (s) => has(s, 'build', '"rewardAwards"')],
    ['no sibling bundle', (s) => has(s, 'bundle', '"deviceBundles"')],
    ['no pointer passed', (s) => has(s, 'sanitize', '"providers"')],
    ['no member identity kept', (s) => s.op === 'forRecipient' && (s as { same?: boolean }).same === true],
  ]);
}
