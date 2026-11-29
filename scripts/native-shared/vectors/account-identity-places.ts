/**
 * Identity places vectors (cover 4455 piece 5456; card 2 3301 F1/H4/H4c/H5b/
 * H5c/H5e/H5g/U4/U5, 3005x, 3347f): written by the web app's own code before
 * these rules ran on the core —
 *
 *   * which own identity a place speaks as (`identities/resolver.ts`): a bound
 *     place with its identity known, an unknown one, none;
 *   * which own identity speaks for a shared item (`item-identity.ts`): where
 *     it arrived, the page named, one profile named, several, keys missing;
 *   * what hidden identities conceal (`hidden-identities.ts`): their ids, the
 *     markers of an entry (id, devices, key device, AL-ID, Häuser, Kreis
 *     groups; never a short one), a conversation row of a hidden identity;
 *   * „me in this Kreis group" (`kreis-identity.ts`): the row's tag first, the
 *     member list, a profile without its keys here (nobody speaks);
 *   * where a conversation comes from (`identity-place.ts`): the first Haus
 *     binding, the Haus's name, shown only for a visible profile in a Haus,
 *     the identity at the end of a conversation id;
 *   * the start into the one view (`one-view.ts`): back to the main namespace
 *     only from a separated profile with a main stand here, the stands merged;
 *   * the profile contact store (`identity-contacts.ts`): entries kept by
 *     shape, an update keeping its first `addedAt`, never an own device,
 *     removal, the identity forgotten, a full store;
 *   * „Brauchst du dieses Profil noch?" (`unused-profile.ts`): 6 calendar
 *     months (Europe/Berlin) after the last use, hidden and kept never asked.
 *
 * Every step records what the adapter hands the core (`in`, read with the
 * same web readers just before the call) and the web's answer `ret`, with the
 * stores after it. Since 5456 the eight files are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_identity_places.rs`).
 */
import { type Scenario, type Step, give, iso, j, play, text, withRig, T0, DAY } from './people';

const K = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const K2 = 'a2a2a2a2a2a2a2a2a2a2a2a2';
const P = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const P2 = 'b3b3b3b3b3b3b3b3b3b3b3b3';
const Q = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const R = 'd4d4d4d4d4d4d4d4d4d4d4d4';
const H = 'e5e5e5e5e5e5e5e5e5e5e5e5';
const X = 'f6f6f6f6f6f6f6f6f6f6f6f6';
const Y = 'f7f7f7f7f7f7f7f7f7f7f7f7';
const JWK = { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' };

const KEYS = [
  'aregoland_identity', 'aregoland_identities', 'aregoland_identity_bindings', 'aregoland_identity_contacts',
  'aregoland_chats', 'aregoland_group_members', 'aregoland_active_profile_id', 'aregoland_profiles',
  'aregoland_identity_keys_profile-P', 'aregoland_identity_keys_profile-Q', 'aregoland_identity_keys_profile-H',
  '__p_main-1__aregoland_identity', '__p_profile-P__aregoland_identity', '__p_stand-S__aregoland_identity', '__p_stand-S__aregoland_x',
] as const;

const seed = (key: string, value: unknown): Step => ({ op: 'seed', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const T = iso(T0 - 400 * DAY);
const ME = { deviceId: K, displayName: 'Anna Muster', publicKeyJwk: JWK, privateKeyJwk: { ...JWK, d: 'dd' }, createdAt: T };

const rec = (id: string, deviceIds: string[], over: Record<string, unknown> = {}) => ({
  id, deviceIds, alId: null, nickname: `Nick ${id.slice(-1)}`, avatar: null, createdAt: T, hidden: false, updatedAt: T, ...over,
});
const keysOf = (identityId: string, deviceId: string) => ({
  identityId, deviceId, publicKeyJwk: { kty: 'EC', x: deviceId.slice(0, 4) }, privateKeyJwk: { kty: 'EC', d: deviceId.slice(0, 4) },
  eudiHash: 'h', profileRoot: deviceId, accountSecret: null,
});
const IDS = [
  rec('profile-P', [P, P2], { alId: 'AL-PIA-0007', nickname: 'Pia' }),
  rec('profile-Q', [Q], { nickname: 'Quentin' }),
  rec('profile-R', [R], { nickname: 'Ronja' }),
  rec('profile-H', [H], { nickname: 'Hanna', hidden: true, alId: 'AL-HANNA-0001' }),
];
const BINDINGS = [
  { identityId: 'profile-P', kind: 'kreis', ref: 'group-K' },
  { identityId: 'profile-P', kind: 'haus', ref: 'space-P' },
  { identityId: 'profile-P', kind: 'haus', ref: 'space-P2' },
  { identityId: 'profile-Q', kind: 'haus', ref: 'space-gone' },
  { identityId: 'profile-H', kind: 'haus', ref: 'space-H' },
  { identityId: 'profile-gone', kind: 'haus', ref: 'space-X' },
  { identityId: 'profile-R', kind: 'haus', ref: 'space-R' },
  { identityId: 'profile-Q', kind: 'haus', ref: 'space-R' },
];
const member = (id: string, name: string) => ({ deviceId: id, displayName: name, role: 'member', joinedAt: T, updatedAt: T });
const SPACES = [
  { id: 'space-P', name: 'Schach', founderId: X, members: [{ ...member(X, 'Xaver'), role: 'founder' }, member(P, 'Pia')] },
  { id: 'space-P2', name: 'Chor', founderId: X, members: [{ ...member(X, 'Xaver'), role: 'founder' }, member(P, 'Pia')] },
  { id: 'space-H', name: 'Geheim', founderId: X, members: [{ ...member(X, 'Xaver'), role: 'founder' }, member(H, 'Hanna')] },
  { id: 'space-R', name: '', founderId: X, members: [{ ...member(X, 'Xaver'), role: 'founder' }, member(R, 'Ronja')] },
];
const GROUPS = {
  'group-K': [{ deviceId: X }, { deviceId: P }],
  'group-H': [{ deviceId: Y }, { deviceId: H }],
  'group-page': [{ deviceId: K }, { deviceId: X }],
  'group-R': [{ deviceId: X }, { deviceId: R }],
  'group-P2': [{ deviceId: P2 }, null, { deviceId: 5 }, 'x'],
  'group-none': [{ deviceId: X }, { deviceId: Y }],
  'group-empty': [],
  'grp-odd': 'kein Array',
};

/** The one device with the page, three profiles with keys (P, Q, H), one without (R). */
const SETUP: Step = { op: 'setup' };
const SEPARATED: Step = { op: 'separated' };

// ── which identity a place speaks as ─────────────────────────────────────────

const PLACE_FOR: Scenario = {
  name: 'which identity a place speaks as',
  steps: [
    { op: 'for' },
    { op: 'for', kind: 'haus', ref: 'space-P' },
    SETUP,
    { op: 'for' },
    { op: 'for', kind: 'haus', ref: 'space-P' },
    { op: 'for', kind: 'haus', ref: 'space-R' },
    { op: 'for', kind: 'haus', ref: 'space-X' },
    { op: 'for', kind: 'haus', ref: 'space-none' },
    { op: 'for', kind: 'kreis', ref: 'group-K' },
    { op: 'for', kind: 'kreis', ref: 'space-P' },
    { op: 'for', kind: '', ref: 'space-P' },
    { op: 'for', kind: 'haus', ref: '' },
    { op: 'for', kind: 'haus' },
    // A stored id that is no text (the house writers hand a number in) is no binding's.
    { op: 'for', kind: 'haus', ref: 5 },
    { op: 'for', kind: 5, ref: 'space-P' },
    { op: 'for', kind: 'haus', ref: 0 },
    SEPARATED,
    { op: 'for' },
    { op: 'for', kind: 'haus', ref: 'space-none' },
    { op: 'for', kind: 'haus', ref: 'space-H' },
    seed('aregoland_identity_bindings', 'kaputt{'),
    { op: 'for', kind: 'haus', ref: 'space-P' },
  ],
};

// ── which identity speaks for a shared item ──────────────────────────────────

const ITEM: Scenario = {
  name: 'which identity speaks for an item',
  steps: [
    { op: 'item', ids: [X, P], page: K },
    SETUP,
    { op: 'item', ids: [], page: K },
    { op: 'item', ids: [X], page: K },
    { op: 'item', ids: [X, P], page: K },
    { op: 'item', ids: [X, P2], page: K },
    { op: 'item', ids: [X, P, K], page: K },
    { op: 'item', ids: [X, P, K2], page: K },
    seed('aregoland_device_sync_known_devices', [K2, 5, 'x']),
    { op: 'item', ids: [X, P, K2], page: K },
    { op: 'item', ids: [X, P, Q], page: K },
    { op: 'item', ids: [X, P, P2], page: K },
    { op: 'item', ids: [X, R], page: K },
    { op: 'item', ids: [X, R, P], page: K },
    { op: 'item', ids: [null, '', X, H], page: K },
    { op: 'item', ids: [X, P], page: K, arrivedAs: Q },
    { op: 'item', ids: [X, P], page: K, arrivedAs: K },
    { op: 'item', ids: [X, P], page: K, arrivedAs: R },
    { op: 'item', ids: [X, P], page: K, arrivedAs: P2 },
    { op: 'item', ids: [X, P], page: K, arrivedAs: X },
    { op: 'item', ids: [X, P], page: K, arrivedAs: '' },
    { op: 'item', ids: [X, P], page: K, arrivedAs: null },
    { op: 'item', ids: [X], page: '' },
    { op: 'item', ids: [X, P], page: P },
    { op: 'itemOf', item: { invitedBy: X, invitedMembers: [{ deviceId: P }, { deviceId: X }] }, page: K },
    { op: 'itemOf', item: { organizerDeviceId: Q, arrivedAs: P }, page: K },
    { op: 'itemOf', item: { organizerDeviceId: Q, arrivedAs: 5 }, page: K },
    { op: 'itemOf', item: null, page: K },
    SEPARATED,
    { op: 'item', ids: [X, P], page: P },
    { op: 'item', ids: [X, Q], page: P },
    { op: 'item', ids: [X, K], page: P },
    { op: 'item', ids: [X, Q], page: P, arrivedAs: P },
  ],
};

// ── what hidden identities conceal ───────────────────────────────────────────

const HIDDEN: Scenario = {
  name: 'what hidden identities conceal',
  steps: [
    { op: 'hidden', id: 'profile-H' },
    { op: 'hiddenMatcher', texts: [H] },
    { op: 'hiddenRow', row: { identityId: 'profile-H' } },
    SETUP,
    { op: 'hidden', id: 'profile-H' },
    { op: 'hidden', id: 'profile-P' },
    { op: 'hidden', id: '' },
    { op: 'hidden', id: null },
    { op: 'hiddenMatcher', texts: [H, `chat:${H}:x`, 'AL-HANNA-0001', 'space-H', 'group-H', 'profile-H', P, 'nothing', 'space-P', ''] },
    { op: 'matcher', ids: ['profile-P'], texts: [P, P2, 'AL-PIA-0007', 'space-P', 'space-P2', 'group-K', 'group-P2', 'group-K-x', 'profile-P', 'group-page', 'nichts'] },
    { op: 'matcher', ids: ['profile-P', 'profile-Q'], texts: [Q, 'space-gone', 'space-R', 'group-R'] },
    { op: 'matcher', ids: ['profile-R'], texts: [R, 'space-R', 'group-R'] },
    { op: 'matcher', ids: [], texts: [P] },
    { op: 'matcherRec', record: { id: 'short', deviceIds: ['abc', 'abcdefgh'], alId: 'AL-1', nickname: 'S' }, texts: ['abc', 'xxabcdefghxx', 'AL-1', 'short'] },
    { op: 'matcherRec', record: { id: 'tiny', deviceIds: ['ab'], alId: null, nickname: 'T' }, texts: ['ab', 'tiny'] },
    { op: 'hiddenRow', row: { identityId: 'profile-H' } },
    { op: 'hiddenRow', row: { identityId: 'profile-P' } },
    { op: 'hiddenRow', row: { id: `${X}@profile-H` } },
    { op: 'hiddenRow', row: { id: `${X}@profile-P` } },
    { op: 'hiddenRow', row: { id: '@profile-H' } },
    { op: 'hiddenRow', row: { id: 'a@b@profile-H' } },
    { op: 'hiddenRow', row: { id: 'profile-H@x' } },
    { op: 'hiddenRow', row: { spaceId: 'space-H' } },
    { op: 'hiddenRow', row: { spaceId: 'space-P' } },
    { op: 'hiddenRow', row: { id: 'group-H' } },
    { op: 'hiddenRow', row: { id: 'group-K' } },
    { op: 'hiddenRow', row: { id: '' } },
    { op: 'hiddenRow', row: {} },
    { op: 'hiddenRow', row: { id: 5 } },
    { op: 'hiddenRow', row: { id: true } },
    { op: 'hiddenRow', row: { id: { a: 1 } } },
    { op: 'hiddenRow', row: { id: ['@', 'profile-H'] } },
    { op: 'hiddenRow', row: { identityId: 5, spaceId: 7, id: null } },
    seed('aregoland_group_members', 'kaputt{'),
    { op: 'hiddenRow', row: { id: 'group-H' } },
    { op: 'hiddenMatcher', texts: ['group-H', H] },
    seed('aregoland_group_members', j(['x', [{ deviceId: H }]])),
    { op: 'hiddenRow', row: { id: '1' } },
    { op: 'hiddenMatcher', texts: ['1', H] },
    seed('aregoland_group_members', j('abc')),
    { op: 'hiddenMatcher', texts: ['0', H] },
    seed('aregoland_group_members', 'null'),
    { op: 'hiddenMatcher', texts: [H] },
    seed('aregoland_identities', j(IDS.map((r) => ({ ...r, hidden: false })))),
    { op: 'hiddenMatcher', texts: [H] },
    { op: 'hiddenRow', row: { identityId: 'profile-H' } },
    { op: 'hiddenRow', row: { id: 5 } },
  ],
};

// ── „me in this Kreis group" ─────────────────────────────────────────────────

const KREIS: Scenario = {
  name: 'me in a Kreis group',
  steps: [
    seed('aregoland_identity', ME),
    { op: 'kreis', group: 'group-K' },
    SETUP,
    { op: 'kreis', group: null },
    { op: 'kreis', group: '' },
    { op: 'kreis', group: 'group-K' },
    { op: 'kreis', group: 'group-page' },
    { op: 'kreis', group: 'group-H' },
    { op: 'kreis', group: 'group-R' },
    { op: 'kreis', group: 'group-P2' },
    { op: 'kreis', group: 'group-none' },
    { op: 'kreis', group: 'group-empty' },
    { op: 'kreis', group: 'group-unknown' },
    { op: 'kreis', group: 'grp-odd' },
    { op: 'kreis', group: 5 },
    { op: 'kreis', group: 0 },
    seed('aregoland_chats', [{ id: 'group-K', identityId: 'profile-Q' }, { id: 'group-page', identityId: 'profile-R' }, { id: 'group-H', identityId: '' }, { id: 'group-none', identityId: 'profile-P' }]),
    { op: 'kreis', group: 'group-K' },
    { op: 'kreis', group: 'group-page' },
    { op: 'kreis', group: 'group-H' },
    { op: 'kreis', group: 'group-none' },
    seed('aregoland_chats', [{ id: 'group-K', identityId: 'profile-gone' }, null, 5]),
    { op: 'kreis', group: 'group-K' },
    seed('aregoland_chats', 'kaputt{'),
    { op: 'kreis', group: 'group-K' },
    seed('aregoland_chats', j({ id: 'group-K', identityId: 'profile-Q' })),
    { op: 'kreis', group: 'group-K' },
    seed('aregoland_group_members', j({ 'group-K': [{ deviceId: X }, { deviceId: K }, { deviceId: P }] })),
    { op: 'kreis', group: 'group-K' },
    SEPARATED,
    { op: 'kreis', group: 'group-K' },
    seed('aregoland_chats', [{ id: 'group-K', identityId: 'profile-P' }]),
    { op: 'kreis', group: 'group-K' },
    seed('aregoland_identity', null),
    { op: 'kreis', group: 'group-K' },
    { op: 'kreis', group: 'group-none' },
    { op: 'kreis', group: null },
  ],
};

// ── where a conversation comes from ──────────────────────────────────────────

const CONV: Scenario = {
  name: 'where a conversation comes from',
  steps: [
    { op: 'place', id: 'profile-P' },
    SETUP,
    ...['profile-P', 'profile-Q', 'profile-R', 'profile-H', 'profile-gone', '', null].map((id) => ({ op: 'place', id })),
    ...[`${X}@profile-P`, `${X}@profile-gone`, '@profile-P', 'profile-P', `a@b@profile-Q`, `${X}@`, '', null, 0, false, 5, true, { id: 1 }, ['@', 'profile-P'], ['x', '@', 'profile-P']].map((id) => ({ op: 'conv', id })),
    ...[5, ['profile-P'], { id: 'profile-P' }].map((id) => ({ op: 'place', id })),
    seed('aregoland_identity_bindings', [...BINDINGS].reverse()),
    { op: 'place', id: 'profile-P' },
    { op: 'place', id: 'profile-Q' },
    seed('aregoland_spaces', []),
    { op: 'place', id: 'profile-P' },
  ],
};

// ── the start into the one view ──────────────────────────────────────────────

const meta = (id: string, isSeparated: boolean, over: Record<string, unknown> = {}) => ({ id, name: id, deviceId: id, isSeparated, isHidden: false, createdAt: T, ...over });

const ONE_VIEW: Scenario = {
  name: 'back to the main namespace',
  steps: [
    { op: 'returnTo' },
    seed('aregoland_profiles', [meta('main-1', false), meta('profile-P', true)]),
    { op: 'returnTo' },
    seed('aregoland_active_profile_id', 'main-1'),
    { op: 'returnTo' },
    seed('aregoland_active_profile_id', 'profile-P'),
    { op: 'returnTo' },
    seed('aregoland_profiles', [meta('main-1', false), meta('profile-P', 'ja' as unknown as boolean)]),
    { op: 'returnTo' },
    seed('aregoland_profiles', [meta('profile-P', true), meta('main-1', false), meta('main-2', false)]),
    seed('__p_main-2__aregoland_identity', j({ deviceId: 'main-2', displayName: 'Zwei' })),
    { op: 'returnTo' },
    seed('aregoland_profiles', [meta('profile-P', true), meta('main-1', true)]),
    seed('__p_main-1__aregoland_identity', j({ deviceId: 'main-1', displayName: 'Eins' })),
    { op: 'returnTo' },
    seed('aregoland_profiles', [meta('profile-P', true)]),
    { op: 'returnTo' },
  ],
};

const ONE_VIEW_MOVE: Scenario = {
  name: 'back to the main namespace: the move',
  steps: [
    seed('aregoland_identity', { ...ME, deviceId: P, displayName: 'Pia' }),
    seed('aregoland_profiles', [meta('main-1', false), meta('profile-P', true)]),
    seed('aregoland_active_profile_id', 'profile-P'),
    seed('__p_main-1__aregoland_identity', j(ME)),
    { op: 'returnTo' },
  ],
};

const MERGE: Scenario = {
  name: 'the stands into the one view',
  steps: [
    { op: 'merge' },
    seed('aregoland_identity', ME),
    seed('aregoland_profiles', [meta('main-1', false), meta('profile-P', true)]),
    seed('aregoland_active_profile_id', 'profile-P'),
    { op: 'merge' },
    seed('aregoland_active_profile_id', 'main-1'),
    seed('__p_stand-S__aregoland_x', j({ a: 1 })),
    { op: 'merge' },
    seed('__p_stand-S__aregoland_identity', j({ deviceId: 'stand-S', displayName: 'Stand' })),
    { op: 'merge' },
  ],
};

// ── the profile contact store ────────────────────────────────────────────────

const XC = (over: Record<string, unknown> = {}) => ({ identityId: 'profile-P', deviceId: X, displayName: 'Xaver', publicKeyJwk: JWK, addedAt: T, ...over });

const CONTACTS: Scenario = {
  name: 'the profile contact store',
  steps: [
    { op: 'cList' },
    { op: 'cSave', contact: XC() },
    { op: 'cSave', contact: XC({ identityId: 'profile-Q' }) },
    { op: 'cSave', contact: XC({ deviceId: Y, displayName: 'Yara', categories: ['a'] }) },
    { op: 'cList' },
    { op: 'cList', identity: 'profile-P' },
    { op: 'cList', identity: 'profile-none' },
    { op: 'cFind', identity: 'profile-P', device: Y },
    { op: 'cFind', identity: 'profile-Q', device: Y },
    { op: 'cSave', contact: XC({ displayName: 'Xaver B.', addedAt: iso(T0), alId: 'AL-X' }) },
    { op: 'cSave', contact: XC({ displayName: 'Xaver C.', addedAt: '' }), undef: ['alId'] },
    { op: 'cSave', contact: XC({ displayName: 'Ohne', addedAt: '' }), undef: ['publicKeyJwk'] },
    { op: 'cSave', contact: XC({ displayName: 'Neu', cardAt: iso(T0) }), undef: ['categories', 'extra'] },
    { op: 'cSave', contact: XC(), own: [K, X] },
    { op: 'cSave', contact: XC({ identityId: '' }) },
    { op: 'cSave', contact: XC({ deviceId: '' }) },
    { op: 'cSave', contact: XC({ publicKeyJwk: null }) },
    { op: 'cSave', contact: XC({ publicKeyJwk: 'jwk' }) },
    { op: 'cSave', contact: XC({ publicKeyJwk: [] , deviceId: 'arr-jwk' }) },
    // A lone surrogate stays a text in the step (the file's readers refuse it bare).
    { op: 'cSave', contactText: j(XC({ deviceId: K2, displayName: 'lone \ud800 half' })) },
    { op: 'cSave', contact: XC({ deviceId: K2, displayName: 'Z', updatedAt: 'alt' }) },
    seed('aregoland_identity_contacts', j([XC({ addedAt: '' }), null, 5, { identityId: 'profile-P' }, XC({ deviceId: Y, updatedAt: 'u', extra: { o: [1] } })])),
    { op: 'cList' },
    { op: 'cSave', contact: XC({ displayName: 'Nach Kaputt', addedAt: iso(T0) }) },
    { op: 'cSave', contact: XC({ deviceId: Y, displayName: 'Yara 2' }), undef: ['addedAt'] },
    seed('aregoland_identity_contacts', j([XC({ addedAt: '' })])),
    { op: 'cSave', contact: XC({ displayName: 'Kein Datum' }), undef: ['addedAt'] },
    seed('aregoland_identity_contacts', j([XC(), XC({ deviceId: Y }), XC({ identityId: 'profile-Q' })])),
    { op: 'full', on: true },
    { op: 'cSave', contact: XC({ displayName: 'Voll' }) },
    { op: 'cRemove', identity: 'profile-P', device: X },
    { op: 'cForget', identity: 'profile-P' },
    { op: 'full', on: false },
    { op: 'cRemove', identity: 'profile-P', device: 'none' },
    { op: 'cRemove', identity: 5, device: X },
    { op: 'cRemove', identity: 'profile-P', device: 5 },
    { op: 'cForget', identity: 5 },
    { op: 'cList', identity: 5 },
    { op: 'cSave', contact: XC({ deviceId: 'own-odd' }), own: [5, null, 'own-odd'] },
    { op: 'cRemove', identity: 'profile-P', device: X },
    { op: 'cRemove', identity: 'profile-P', device: X },
    { op: 'cForget', identity: 'profile-none' },
    { op: 'cForget', identity: 'profile-P' },
    { op: 'cList' },
    seed('aregoland_identity_contacts', 'kaputt{'),
    { op: 'cList' },
    { op: 'cSave', contact: XC() },
    seed('aregoland_identity_contacts', j({ not: 'a list' })),
    { op: 'cRemove', identity: 'profile-P', device: X },
    { op: 'cForget', identity: 'profile-P' },
  ],
};

// ── „Brauchst du dieses Profil noch?" ────────────────────────────────────────

const M = (y: number, m: number, d: number, h = 12) => Date.UTC(y, m - 1, d, h);
const U = (id: string, over: Record<string, unknown>) => rec(id, [`${id}-dev`], { createdAt: iso(M(2026, 1, 10)), ...over });

const UNUSED: Scenario = {
  name: 'the unused profile question',
  steps: [
    { op: 'due', now: M(2026, 11, 29) },
    seed('aregoland_identities', [U('u-new', { createdAt: iso(M(2026, 9, 1)) })]),
    { op: 'due', now: M(2026, 11, 29) },
    seed('aregoland_identities', [U('u-a', {})]),
    { op: 'due', now: M(2026, 7, 10, 9) },
    { op: 'due', now: M(2026, 7, 10, 11) },
    { op: 'due', now: M(2026, 7, 10, 12) },
    { op: 'due', now: M(2026, 11, 29) },
    seed('aregoland_identities', [U('u-a', { createdAt: iso(M(2026, 3, 31)) })]),
    { op: 'due', now: M(2026, 9, 30, 12) },
    { op: 'due', now: M(2026, 10, 1, 11) },
    { op: 'due', now: M(2026, 10, 1, 12) },
    seed('aregoland_identities', [U('u-a', { createdAt: iso(Date.UTC(2026, 2, 28, 23, 30)) })]),
    { op: 'due', now: Date.UTC(2026, 8, 28, 21, 30) },
    { op: 'due', now: Date.UTC(2026, 8, 28, 22, 30) },
    seed('aregoland_identities', [U('u-h', { hidden: true }), U('u-k', { keptAt: iso(M(2026, 8, 1)) }), U('u-b', { leftAt: iso(M(2026, 4, 1)), leftPlace: 'Schach' }), U('u-c', {})]),
    { op: 'due', now: M(2026, 9, 1) },
    { op: 'due', now: M(2026, 11, 1) },
    seed('aregoland_identity_bindings', [{ identityId: 'u-c', kind: 'haus', ref: 'space-c' }, { identityId: 'u-b', kind: 'kreis', ref: 'g' }]),
    { op: 'due', now: M(2026, 9, 1) },
    seed('aregoland_identities', [U('u-d', { cardAt: iso(M(2026, 6, 1)), leftAt: iso(M(2026, 2, 1)) }), U('u-e', { leftAt: iso(M(2026, 1, 20)) })]),
    { op: 'due', now: M(2026, 8, 1) },
    { op: 'due', now: M(2026, 12, 2) },
    seed('aregoland_identities', [U('u-f', { createdAt: 'kaputt' }), U('u-g', { createdAt: '', cardAt: 'auch nicht' }), U('u-i', { createdAt: iso(M(2025, 1, 1)), cardAt: iso(M(2025, 1, 1)), leftAt: iso(M(2025, 1, 1)), leftPlace: '' })]),
    { op: 'due', now: M(2026, 11, 29) },
    seed('aregoland_identities', [U('u-j', { createdAt: '2026-01-10', cardAt: 'Sat, 10 Jan 2026 12:00:00 GMT' })]),
    { op: 'due', now: M(2026, 7, 10, 22) },
    { op: 'due', now: M(2026, 7, 11, 0) },
    { op: 'lastUse', record: U('l-1', { leftAt: iso(M(2026, 2, 1)), cardAt: iso(M(2026, 3, 1)) }), inHaus: false },
    { op: 'lastUse', record: U('l-1', { leftAt: iso(M(2026, 2, 1)), cardAt: iso(M(2026, 3, 1)) }), inHaus: true },
    { op: 'lastUse', record: U('l-2', { createdAt: '', leftAt: null }), inHaus: false },
    { op: 'lastUse', record: U('l-3', { createdAt: iso(M(2026, 3, 1)), cardAt: '2026-03-01T12:00:00Z', leftAt: '2026-03-01T13:00:00+01:00' }), inHaus: false },
  ],
};

/** `addMonths` of `unused-profile.ts` (local calendar, kept on the web): the `in` it hands the core. */
function addMonths(isoText: string, months: number): number {
  const d = new Date(isoText);
  if (Number.isNaN(d.getTime())) return Number.POSITIVE_INFINITY;
  d.setMonth(d.getMonth() + months);
  return d.getTime();
}

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  try {
    return await withRig('account-identity-places-vectors-5456', KEYS, async (rig) => {
      const core = await import('../../../src/app/lib/core/app-core');
      await core.whenCards();
      const facts = await import('../../../src/app/lib/core/identity-places-core');
      const resolver = await import('../../../src/app/lib/identities/resolver');
      const item = await import('../../../src/app/lib/identities/item-identity');
      const hidden = await import('../../../src/app/lib/identities/hidden-identities');
      const kreis = await import('../../../src/app/lib/identities/kreis-identity');
      const place = await import('../../../src/app/lib/identities/identity-place');
      const oneView = await import('../../../src/app/lib/identities/one-view');
      const contacts = await import('../../../src/app/lib/identities/identity-contacts');
      const unused = await import('../../../src/app/lib/identities/unused-profile');
      const registry = await import('../../../src/app/lib/identities/registry');
      const profiles = await import('../../../src/app/lib/profiles');
      const { loadIdentity } = await import('../../../src/app/auth/identity');
      const { loadOwnLinkedDeviceIds } = await import('../../../src/app/lib/device-sync');
      const { loadSpaces } = await import('../../../src/app/lib/spaces-domain');
      const { readLocalList } = await import('../../../src/app/lib/local-store');
      const here = () => facts.hereText();
      const stamps = (r: Record<string, unknown>) => [r.leftAt, r.cardAt, r.createdAt].map((s) => {
        const t = typeof s === 'string' ? s : null;
        return [t, facts.num(t ? Date.parse(t) : NaN), facts.num(t ? addMonths(t, 6) : NaN)];
      });
      const metaFacts = (list: Array<{ id: string; isSeparated?: unknown }>) => list.map((p) => ({ id: p.id, separated: p.isSeparated ?? null }));
      const contactList = () => j(readLocalList('aregoland_identity_contacts'));
      const scenarios = await play(rig, [PLACE_FOR, ITEM, HIDDEN, KREIS, CONV, ONE_VIEW, ONE_VIEW_MOVE, MERGE, CONTACTS, UNUSED], (step) => {
        if (step.op === 'seed') {
          if (step.value === null) localStorage.removeItem(step.key as string);
          else localStorage.setItem(step.key as string, step.value as string);
          return true;
        }
        if (step.op === 'full') { rig.setFull(step.on === true); return true; }
        if (step.op === 'setup') {
          localStorage.setItem('aregoland_identity', j(ME));
          for (const [id, dev] of [['profile-P', P], ['profile-Q', Q], ['profile-H', H]]) localStorage.setItem(`aregoland_identity_keys_${id}`, j(keysOf(id, dev)));
          localStorage.setItem('aregoland_identity_keys_profile-broken', j({ identityId: 'other', deviceId: X }));
          localStorage.setItem('aregoland_identities', j(IDS));
          localStorage.setItem('aregoland_identity_bindings', j(BINDINGS));
          localStorage.setItem('aregoland_group_members', j(GROUPS));
          localStorage.setItem('aregoland_spaces', j(SPACES));
          return true;
        }
        if (step.op === 'separated') {
          // The page runs as the separated profile P (the profile switch, 2.7.3).
          localStorage.setItem('aregoland_profiles', j([meta('main-1', false), meta('profile-P', true)]));
          localStorage.setItem('aregoland_active_profile_id', 'profile-P');
          localStorage.setItem('aregoland_identity', j({ ...ME, deviceId: P, displayName: 'Pia' }));
          return true;
        }
        return false;
      }, async (step) => {
        switch (step.op) {
          case 'for': {
            const ctx = { ...(step.kind === undefined ? {} : { kind: step.kind as string }), ...(step.ref === undefined ? {} : { ref: step.ref as string }) };
            return { in: give({ here: here() }), ret: text(resolver.identityFor(ctx)) };
          }
          case 'item': {
            const input = give({ here: here(), linked: loadOwnLinkedDeviceIds() });
            return { in: input, ret: text(item.itemSpeaker(step.ids as string[], step.page as string, step.arrivedAs as string | null | undefined)) };
          }
          case 'itemOf': {
            const input = give({ here: here(), linked: loadOwnLinkedDeviceIds() });
            return { in: input, ret: text(item.itemSpeakerOf(step.item as never, step.page as string)) };
          }
          case 'hidden': {
            const input = give({ here: here() });
            return { in: input, ret: text({ ids: [...hidden.hiddenIdentityIds()], is: hidden.isIdentityHidden(step.id as string | null) }) };
          }
          case 'hiddenMatcher': {
            const input = give({ here: here(), groups: facts.groupMemberLists() });
            const m = hidden.hiddenItemMatcher();
            return { in: input, ret: text(m ? (step.texts as string[]).map((t) => m(t)) : null) };
          }
          case 'matcher':
          case 'matcherRec': {
            const records = step.op === 'matcher'
              ? (step.ids as string[]).map((id) => registry.getIdentity(id)).filter((r): r is NonNullable<typeof r> => !!r)
              : [step.record as never];
            const input = give({ here: here(), groups: facts.groupMemberLists(), records: j(records) });
            const m = hidden.identityMatcher(records);
            return { in: input, ret: text(m ? (step.texts as string[]).map((t) => m(t)) : null) };
          }
          case 'hiddenRow': {
            const input = give({ here: here(), groups: facts.groupMemberLists() });
            return { in: input, ret: text(hidden.isHiddenConversation(step.row as never)) };
          }
          case 'kreis': {
            const g = step.group as string | null;
            const input = give({ here: here(), page: loadIdentity()?.deviceId ?? null, tag: g ? facts.chatRowTag(g) : null, members: g ? facts.groupMembersOf(g) : [] });
            const me = kreis.kreisIdentity(g);
            return { in: input, ret: text({ me: me ? { deviceId: me.deviceId, displayName: me.displayName } : null, device: kreis.kreisDeviceId(g), id: kreis.kreisIdentityId(g) }) };
          }
          case 'place': {
            const id = step.id as string | null;
            const input = give({ here: here(), spaces: loadSpaces().map((s) => ({ id: s.id, named: !!s.name })) });
            return { in: input, ret: text({ place: place.identityPlaceOf(id), shown: place.shownPlaceOf(id), conversation: place.conversationPlaceOf({ identityId: id }) }) };
          }
          case 'conv': {
            const input = give({ here: here() });
            return { in: input, ret: text(place.identityIdOfConversation(step.id as string | null)) };
          }
          case 'returnTo': {
            const listed = profiles.listProfiles();
            const hasStand = (id: string) => localStorage.getItem(`${profiles.profileSnapshotPrefix(id)}aregoland_identity`) != null;
            const candidates = [...listed, ...profiles.listOrphanProfileSnapshots()].map((p) => ({ id: p.id, separated: !!p.isSeparated, stand: hasStand(p.id) }));
            const input = give({ active: profiles.getActiveProfileId(), listed: metaFacts(listed), candidates });
            return { in: input, ret: text(await oneView.returnToMainNamespace()) };
          }
          case 'merge': {
            const metas = metaFacts([...profiles.listProfiles(), ...profiles.listOrphanProfileSnapshots()]);
            const stands = profiles.listProfileStandIds();
            const input = give({ active: profiles.getActiveProfileId(), listed: metaFacts(profiles.listProfiles()), metas, stands, known: stands.filter((id) => !!registry.getIdentity(id)) });
            return { in: input, ret: text(await oneView.mergeProfileStandsIntoOneView()) };
          }
          case 'cList': {
            const input = give({ list: contactList() });
            return { in: input, ret: text(contacts.listIdentityContacts(step.identity as string | undefined)) };
          }
          case 'cFind': {
            const input = give({ list: contactList() });
            return { in: input, ret: text(contacts.findIdentityContact(step.identity as string, step.device as string)) };
          }
          case 'cSave': {
            const c: Record<string, unknown> = { ...(step.contactText ? JSON.parse(step.contactText as string) : step.contact as object) };
            for (const k of (step.undef as string[] | undefined) ?? []) c[k] = undefined;
            // The contact as it crosses: its JSON text and `Object.keys` (an undefined member keeps its place).
            const input = give({ list: contactList(), contact: j(c), order: Object.keys(c), now: new Date().toISOString() });
            return { in: input, ret: text(contacts.saveIdentityContact(c as never, (step.own as string[] | undefined) ?? [])) };
          }
          case 'cRemove': {
            const input = give({ list: contactList() });
            return { in: input, ret: text(contacts.removeIdentityContact(step.identity as string, step.device as string)) };
          }
          case 'cForget': {
            const input = give({ list: contactList() });
            return { in: input, ret: text(contacts.forgetIdentityContacts(step.identity as string)) };
          }
          case 'due': {
            const now = step.now as number;
            const input = give({ here: here(), stamps: registry.listIdentities().map((r) => stamps(r as never)) });
            return { in: input, ret: text(unused.dueUnusedProfile(now)) };
          }
          case 'lastUse': {
            const input = give({ stamps: stamps(step.record as never) });
            return { in: input, ret: text(unused.lastUseOf(step.record as never, step.inHaus as boolean)) };
          }
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'which own identity speaks for a place, an item, a Kreis group or a conversation; what hidden identities conceal; the start into the one view; the profile contact store; the 6-month unused question (card 2; cover 4455 piece 5456)', scenarios };
    });
  } finally {
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const problems: string[] = [];
  if (!steps.some((s) => s.op === 'returnTo' && s.ret === '"switched"')) problems.push('account-identity-places: no step came back to the main namespace');
  if (!steps.some((s) => s.op === 'kreis' && typeof s.ret === 'string' && s.ret.includes('"me":null'))) problems.push('account-identity-places: no Kreis group without a speaker');
  if (!steps.some((s) => s.op === 'due' && s.ret !== 'null')) problems.push('account-identity-places: the unused question never came');
  if (!steps.some((s) => s.op === 'hiddenRow' && typeof s.ret === 'object' && s.ret !== null)) problems.push('account-identity-places: no conversation row threw');
  return problems;
}
