/**
 * Identity join vectors (cover 4455 piece 5458; card 2 3301 F3/F4/F7/U1c/U2/
 * U5, 3505, CEO 3301e): written by the web app's own code before these rules
 * ran on the core —
 *
 *   * the join (`identities/identity-join.ts`): the pending key pairs kept by
 *     shape, only for identities still listed and not carried here; which
 *     identities are asked for (hidden and carried never, a key pair made
 *     once, asked again only after ten minutes, a doubled record, a full
 *     store, off the main identity); a sibling's request granted (refused: off
 *     the main identity, unknown, hidden, no keys, no device, no key, this
 *     device's own id; the account secret from the keys, from the profile's
 *     stand, made new, a full store) with the signed link and the sealed
 *     secret and recovery key; the answer completed (refused: no pending
 *     entry, another device, another anchor, an empty or broken seal, the
 *     server's no, a full store; the recovery key taken only as a P-256
 *     private key; the AL-ID from the server or the record's; a record not
 *     listed); the device-sync events told apart (request, grant, neither);
 *   * the own identities' list (`identities/identity-list-sync.ts`): an
 *     entry made from a record (its bindings, the optional members), the
 *     entries this device sends (never a hidden one, off the main identity
 *     none), an entry taken over (refused by shape, off the main identity,
 *     for a hidden one here, not newer; its members cleaned, the record's
 *     devices kept, a full store; the take-over listeners), a removal.
 *
 * Every step records what the adapter hands the core (`in`, read with the
 * same web readers just before the call) and the web's answer `ret`, with
 * the stores after it, what went out on the device sync (`sent`) and to the
 * server (`posted`). Since 5458 the two files are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_identity_join.rs`). The keys below are fixed
 * P-256 test keys, the stream and the clock are the vector environment's, so
 * the file is the same every run.
 */
import { type Scenario, type Step, give, iso, j, play, text, withRig, T0, DAY, MIN } from './people';

/** Fixed P-256 test keys (the identity registry's): L the main identity here, A the granting device, B the asking one. */
const FIX = {
  L: { deviceId: 'a9e8ff58da8c2e0861f90e7a', pub: { kty: 'EC', crv: 'P-256', x: 'wu0j8WiDIHnrznBvY6EdKWkRIS0ZgYDbna4B056eXOQ', y: '8lzrkPtptJoz2foWfO5iPHiY_uF6gJaXZqKTNpZVT0A' }, priv: { kty: 'EC', crv: 'P-256', x: 'wu0j8WiDIHnrznBvY6EdKWkRIS0ZgYDbna4B056eXOQ', y: '8lzrkPtptJoz2foWfO5iPHiY_uF6gJaXZqKTNpZVT0A', d: 'nkgqusjiYg2B0misvMSkp3DKwVp_18NJakY_zOtjxIg' } },
  A: { deviceId: '775026b742a50f8ac559d7ca', pub: { kty: 'EC', crv: 'P-256', x: 'qQUwbtRnTwUoSBkN4mKaz_D7o7WWhrWGkPyKFh6rhUg', y: 'vr1VrL1hhBsxw3xcuJeNBzkvL3nCd07OTc1xN3BplYY' }, priv: { kty: 'EC', crv: 'P-256', x: 'qQUwbtRnTwUoSBkN4mKaz_D7o7WWhrWGkPyKFh6rhUg', y: 'vr1VrL1hhBsxw3xcuJeNBzkvL3nCd07OTc1xN3BplYY', d: 'kkPgew4JodgvZdiCGD8_w8u74JVLJhxFGwkTye4OEnU' } },
  B: { deviceId: 'df13e0947d11674c68a8f629', pub: { kty: 'EC', crv: 'P-256', x: 'kFXBV82I5n4-nRBXOv5zoLljIcbB8FL8LrpDbskD10Q', y: 'sdy15RkyNevWr2h1mzimbB-hboojvpcI_EuCjBMaXI4' }, priv: { kty: 'EC', crv: 'P-256', x: 'kFXBV82I5n4-nRBXOv5zoLljIcbB8FL8LrpDbskD10Q', y: 'sdy15RkyNevWr2h1mzimbB-hboojvpcI_EuCjBMaXI4', d: 'WdP52X1fLv8lLjVi64hABJ9YwjL5syeSNiZ-EDbAy4g' } },
  REC: { kty: 'EC', crv: 'P-256', x: 'CSnMa-fu0wWj-FJWYBpAHH8C7M7beino8KG2pcFHIZE', y: 'LaJF2AzdNXhGV8P61Wp0jaLD6HKroq9XvXhQmOs0uNg', d: 'Buiia64GYrdJDywMhN2LSoV5_m4zEa-K1wxT3AEfRoU' },
} as const;

const PENDING = 'aregoland_identity_join_pending';
const IDS = 'aregoland_identities';
const BINDS = 'aregoland_identity_bindings';
const PROFILES = 'aregoland_profiles';
const ACTIVE = 'aregoland_active_profile_id';
const KEYS = [
  PENDING, IDS, BINDS, PROFILES, ACTIVE, 'aregoland_eudi_hash',
  'aregoland_identity_keys_profile-P', 'aregoland_identity_keys_profile-Q', 'aregoland_identity_keys_profile-R',
  'aregoland_identity_keys_profile-H', 'aregoland_identity_keys_profile-S', 'aregoland_identity_keys_profile-N',
] as const;

const T = iso(T0 - 400 * DAY);
const T1 = iso(T0 - 300 * DAY);
const T2 = iso(T0 - 200 * DAY);
const T3 = iso(T0 - 100 * DAY);
const JWK = { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' };

const seed = (key: string, value: unknown): Step => ({ op: 'seed', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const rec = (id: string, deviceIds: string[], over: Record<string, unknown> = {}) => ({
  id, deviceIds, alId: null, nickname: `Nick ${id.slice(-1)}`, avatar: null, createdAt: T, hidden: false, updatedAt: T, leftAt: null, ...over,
});
const keysOf = (identityId: string, over: Record<string, unknown> = {}) => ({
  identityId, deviceId: FIX.A.deviceId, publicKeyJwk: FIX.A.pub, privateKeyJwk: FIX.A.priv,
  eudiHash: 'eudi-1', profileRoot: 'root-' + identityId.slice(-1), accountSecret: null, ...over,
});
const pend = (identityId: string, askedAt: number, over: Record<string, unknown> = {}) => ({
  identityId, deviceId: FIX.B.deviceId, publicKeyJwk: FIX.B.pub, privateKeyJwk: FIX.B.priv, askedAt, ...over,
});
const meta = (id: string, isSeparated: boolean) => ({ id, name: id, deviceId: id, isSeparated, isHidden: false, createdAt: T });
const MAIN_PROFILES = [meta('main-1', false)];
/** Off the main identity: a separated profile is the active one. */
const SEPARATED: Step[] = [seed(PROFILES, [meta('main-1', false), meta('profile-X', true)]), seed(ACTIVE, 'profile-X')];
const BACK: Step[] = [seed(ACTIVE, null), seed(PROFILES, MAIN_PROFILES)];

// ── which identities are asked for ──────────────────────────────────────────

const ASK_IDS = [
  rec('profile-P', ['p1']),
  rec('profile-Q', ['q1']),
  rec('profile-H', ['h1'], { hidden: true }),
  rec('profile-R', ['r1']),
  rec('profile-S', ['s1']),
  rec('profile-U', ['u1']),
];
const RAW_PENDING = [
  pend('profile-S', T0 - 2 * MIN),
  pend('profile-U', T0 - 30 * MIN, { deviceId: 'u-own' }),
  pend('profile-U', T0 - 60 * MIN, { deviceId: 'u-second' }),
  pend('profile-P', T0 - 60 * MIN),
  pend('profile-gone', T0 - 60 * MIN),
  pend('profile-Q', 0, { privateKeyJwk: null }),
  pend('profile-Q', 0, { publicKeyJwk: '' }),
  { identityId: 5, deviceId: 'x', publicKeyJwk: JWK, privateKeyJwk: JWK, askedAt: 0 },
  { identityId: 'profile-Q', deviceId: 7, publicKeyJwk: JWK, privateKeyJwk: JWK, askedAt: 0 },
  null, 'text', 0, ['profile-Q'],
  pend('profile-S', 'kein Datum', { deviceId: 's-text' }),
];

const ASK: Scenario = {
  name: 'which identities are asked for',
  steps: [
    { op: 'ask' },
    seed(PROFILES, MAIN_PROFILES),
    seed(IDS, ASK_IDS),
    seed('aregoland_identity_keys_profile-P', keysOf('profile-P')),
    seed(PROFILES, [...MAIN_PROFILES, meta('profile-R', true)]),
    seed(PENDING, RAW_PENDING),
    ...SEPARATED,
    { op: 'ask' },
    seed(ACTIVE, null),
    seed(PROFILES, [...MAIN_PROFILES, meta('profile-R', true)]),
    { op: 'ask' },
    { op: 'ask' },
    { op: 'ask', now: T0 + 13 * MIN },
    { op: 'ask', now: T0 + 30 * MIN },
    seed(PENDING, 'kaputt{'),
    { op: 'ask', now: T0 + 40 * MIN },
    seed(PENDING, { identityId: 'profile-Q' }),
    { op: 'ask', now: T0 + 50 * MIN },
    seed(PENDING, [pend('profile-Q', T0 + 50 * MIN, { askedAt: 'x' }), pend('profile-S', T0 + 1000 * MIN, { askedAt: T0 + 1000 * MIN })]),
    { op: 'ask', now: T0 + 60 * MIN },
    seed(IDS, [rec('profile-D', ['d1']), rec('profile-E', ['e1']), rec('profile-D', ['d2'], { nickname: 'Doppelt' })]),
    seed(PENDING, null),
    { op: 'ask', now: T0 + 70 * MIN },
    { op: 'ask', now: T0 + 90 * MIN },
    seed(IDS, [rec('profile-F', ['f1']), rec('profile-G', ['g1'])]),
    seed(PENDING, [pend('profile-F', T0)]),
    { op: 'full', on: true },
    { op: 'ask', now: T0 + 100 * MIN },
    { op: 'full', on: false },
    { op: 'ask', now: T0 + 101 * MIN },
    seed('aregoland_identity_keys_profile-Q', keysOf('profile-Q')),
    seed(IDS, [rec('profile-Q', ['q1'])]),
    { op: 'ask', now: T0 + 120 * MIN },
  ],
};

// ── a sibling's request granted ─────────────────────────────────────────────

const REQ = { kind: 'request', identityId: 'profile-P', deviceId: FIX.B.deviceId, publicKeyJwk: FIX.B.pub };
const reqOf = (over: Record<string, unknown> = {}) => ({ ...REQ, ...over });
const GRANT_IDS = [rec('profile-P', [FIX.A.deviceId]), rec('profile-H', [FIX.A.deviceId], { hidden: true }), rec('profile-N', ['n1']), rec('profile-S', ['s1']), rec('profile-Q', ['q1'])];

const GRANT: Scenario = {
  name: 'a request granted',
  steps: [
    seed(PROFILES, MAIN_PROFILES),
    { op: 'grant', request: REQ },
    seed(IDS, GRANT_IDS),
    seed('aregoland_identity_keys_profile-P', keysOf('profile-P', { accountSecret: 'sec-P', recoveryPrivateJwk: FIX.REC, recoveryPublicJwk: { kty: 'EC', crv: 'P-256', x: FIX.REC.x, y: FIX.REC.y } })),
    seed('aregoland_identity_keys_profile-H', keysOf('profile-H', { accountSecret: 'sec-H' })),
    seed('aregoland_identity_keys_profile-S', keysOf('profile-S')),
    seed('aregoland_identity_keys_profile-Q', keysOf('profile-Q')),
    ...SEPARATED,
    { op: 'grant', request: REQ },
    ...BACK,
    { op: 'grant', request: reqOf({ identityId: 'profile-gone' }) },
    { op: 'grant', request: reqOf({ identityId: 'profile-H' }) },
    { op: 'grant', request: reqOf({ identityId: 'profile-N' }) },
    { op: 'grant', request: reqOf({ deviceId: '' }) },
    { op: 'grant', request: reqOf({ publicKeyJwk: null }) },
    { op: 'grant', request: reqOf({ deviceId: FIX.A.deviceId }) },
    { op: 'grant', request: REQ },
    { op: 'grant', request: reqOf({ publicKeyJwk: FIX.L.pub, deviceId: FIX.L.deviceId }), from: 'device-L' },
    // The secret from the profile's put-away stand, then one made new.
    seed('__p_profile-S__aregoland_identity', j({ deviceId: 's1' })),
    seed('__p_profile-S__aregoland_account_secret', 'stand-secret-S'),
    { op: 'grant', request: reqOf({ identityId: 'profile-S' }) },
    { op: 'grant', request: reqOf({ identityId: 'profile-S' }) },
    { op: 'grant', request: reqOf({ identityId: 'profile-Q' }) },
    seed('aregoland_identity_keys_profile-Q', keysOf('profile-Q')),
    { op: 'full', on: true },
    { op: 'grant', request: reqOf({ identityId: 'profile-Q' }) },
    { op: 'grant', request: REQ },
    { op: 'full', on: false },
    seed('aregoland_identity_keys_profile-P', keysOf('profile-P', { accountSecret: '', recoveryPrivateJwk: null })),
    { op: 'grant', request: REQ },
  ],
};

// ── the answer completed ────────────────────────────────────────────────────

const PLAIN_GRANT = {
  kind: 'grant', identityId: 'profile-P', deviceId: FIX.B.deviceId, eudiHash: 'eudi-1', profileRoot: 'root-P', timestamp: iso(T0),
  proof: { device_id: FIX.A.deviceId, public_key_jwk: FIX.A.pub, signature: 'c2ln' }, sealed: 'geheim-P',
};
const grantOf = (over: Record<string, unknown> = {}) => ({ ...PLAIN_GRANT, ...over });
const B_SETUP: Step[] = [
  seed('aregoland_identity', j({ deviceId: FIX.L.deviceId, displayName: 'Lena', publicKeyJwk: FIX.L.pub, privateKeyJwk: FIX.L.priv, createdAt: T, keyType: 'jwk' })),
  seed('aregoland_eudi_hash', 'eudi-1'),
  seed(PROFILES, MAIN_PROFILES),
  seed(IDS, [rec('profile-P', ['p-old', FIX.B.deviceId], { alId: 'AL-P-1', nickname: 'Pia', createdAt: T1 }), rec('profile-Q', ['q1'])]),
  seed(PENDING, [pend('profile-P', T0), pend('profile-P', T0, { deviceId: 'p-second' }), pend('profile-Q', T0)]),
];

const COMPLETE: Scenario = {
  name: 'the answer completed',
  steps: [
    { op: 'complete', grant: PLAIN_GRANT },
    ...B_SETUP,
    ...SEPARATED,
    { op: 'complete', grant: PLAIN_GRANT },
    ...BACK,
    { op: 'complete', grant: grantOf({ identityId: 'profile-R' }) },
    { op: 'complete', grant: grantOf({ deviceId: 'b-other' }) },
    { op: 'complete', grant: grantOf({ eudiHash: 'eudi-2' }) },
    { op: 'complete', grant: grantOf({ eudiHash: '' }) },
    { op: 'complete', grant: grantOf({ sealed: '' }) },
    { op: 'complete', grant: grantOf({ sealed: 'enc:pw1:AAAA' }) },
    { op: 'complete', grant: grantOf({ sealed: 'enc:pw1:' }) },
    { op: 'complete', grant: PLAIN_GRANT, link: { ok: false } },
    { op: 'complete', grant: PLAIN_GRANT, link: { throws: true } },
    { op: 'full', on: true },
    { op: 'complete', grant: PLAIN_GRANT },
    { op: 'full', on: false },
    { op: 'complete', grant: grantOf({ sealedRecovery: 'enc:pw1:AAAA' }) },
    ...B_SETUP,
    { op: 'complete', grant: grantOf({ sealedRecovery: j({ kty: 'EC', x: 'rx', y: 'ry' }) }), link: { al_id: '' } },
    ...B_SETUP,
    { op: 'complete', grant: grantOf({ sealedRecovery: j(FIX.REC) }), link: { al_id: 'AL-P-NEU' } },
    ...B_SETUP,
    { op: 'complete', grant: grantOf({ sealedRecovery: 'kaputt{' }) },
    ...B_SETUP,
    { op: 'complete', grant: grantOf({ sealedRecovery: j(['d', 'x', 'y']) }), link: { al_id: 7 } },
    ...B_SETUP,
    { op: 'complete', grant: grantOf({ sealedRecovery: j({ d: 'rd', x: 'rx', y: 'ry', crv: 'P-384', '2': 'zwei' }) }) },
    ...B_SETUP,
    seed(IDS, [rec('profile-Q', ['q1'])]),
    { op: 'complete', grant: grantOf({ sealedRecovery: '' }) },
    ...B_SETUP,
    seed(PROFILES, [...MAIN_PROFILES, meta('profile-P', true)]),
    { op: 'complete', grant: grantOf({ identityId: 'profile-Q', profileRoot: 'root-Q' }) },
    { op: 'complete', grant: PLAIN_GRANT },
  ],
};

/** A real grant from A to B, then B completes it: the sealed secret and recovery key open. */
const ROUND: Scenario = {
  name: 'a grant sealed and opened',
  steps: [
    seed(PROFILES, MAIN_PROFILES),
    seed(IDS, [rec('profile-P', [FIX.A.deviceId])]),
    seed('aregoland_identity_keys_profile-P', keysOf('profile-P', { accountSecret: 'sec-P', recoveryPrivateJwk: FIX.REC })),
    { op: 'grant', request: REQ, keep: true },
    seed('aregoland_identity_keys_profile-P', null),
    ...B_SETUP,
    { op: 'complete', grant: 'kept', link: { al_id: 'AL-P-2' } },
  ],
};

// ── the device-sync events ──────────────────────────────────────────────────

const EVENTS: Scenario = {
  name: 'the device-sync events',
  steps: [
    { op: 'wire' },
    ...B_SETUP,
    seed('aregoland_identity_keys_profile-Q', keysOf('profile-Q', { accountSecret: 'sec-Q' })),
    { op: 'event', event: { type: 'identity_join', payload: reqOf({ identityId: 'profile-Q' }) } },
    { op: 'event', event: { type: 'identity_join', payload: reqOf({ identityId: 'profile-Q', publicKeyJwk: 'text' }) } },
    { op: 'event', event: { type: 'identity_join', payload: reqOf({ identityId: 'profile-Q', deviceId: 5 }) } },
    { op: 'event', event: { type: 'identity_join', payload: reqOf({ identityId: 'profile-Q', kind: 'Request' }) } },
    { op: 'event', event: { type: 'other', payload: reqOf({ identityId: 'profile-Q' }) } },
    { op: 'event', event: { type: 'identity_join', payload: null } },
    { op: 'event', event: { type: 'identity_join', payload: 'request' } },
    { op: 'event', event: { type: 'identity_join', payload: grantOf({ timestamp: 5 }) } },
    { op: 'event', event: { type: 'identity_join', payload: grantOf({ proof: { signature: 7 } }) } },
    { op: 'event', event: { type: 'identity_join', payload: grantOf({ proof: null }) } },
    { op: 'event', event: { type: 'identity_join', payload: grantOf({ sealed: null }) } },
    { op: 'event', event: { type: 'identity_join', payload: grantOf({ profileRoot: 1 }) } },
    { op: 'event', event: { type: 'identity_join', payload: PLAIN_GRANT } },
  ],
};

// ── the own identities' list ────────────────────────────────────────────────

const ITEM_IDS = [
  rec('profile-P', ['p1'], { alId: 'AL-P', avatar: 'data:p', cardAt: T2, fields: { firstName: 'Pia', status: 'da' }, leftPlace: 'Chor', keptAt: T3, leftAt: T2 }),
  rec('profile-Q', ['q1'], { nickname: '' }),
  rec('profile-H', ['h1'], { hidden: true }),
  rec('profile-R', ['r1'], { leftAt: undefined }),
];
const ITEM_BINDS = [
  { identityId: 'profile-P', kind: 'haus', ref: 'space-1' },
  { identityId: 'profile-Q', kind: 'haus', ref: 'space-2' },
  { identityId: 'profile-P', kind: 'kreis', ref: 'group-1' },
  { identityId: 'profile-H', kind: 'haus', ref: 'space-3' },
];

const ITEMS: Scenario = {
  name: 'the entries of the own identities',
  steps: [
    { op: 'read' },
    seed(IDS, ITEM_IDS),
    seed(BINDS, ITEM_BINDS),
    { op: 'read' },
    { op: 'item', record: ITEM_IDS[0] },
    { op: 'item', record: ITEM_IDS[3] },
    { op: 'item', record: { ...ITEM_IDS[1], cardAt: '', fields: null, leftPlace: '', keptAt: undefined } },
    { op: 'item', record: { id: 'profile-Z', deviceIds: [], alId: null, nickname: 'Z', avatar: null, createdAt: T, hidden: false, updatedAt: T } },
    ...SEPARATED,
    { op: 'read' },
    ...BACK,
    seed(PROFILES, null),
    { op: 'read' },
  ],
};

const item = (id: string, over: Record<string, unknown> = {}) => ({
  id, nickname: `Neu ${id.slice(-1)}`, alId: `AL-${id.slice(-1)}`, avatar: `data:${id.slice(-1)}`, createdAt: T1, updatedAt: T2,
  bindings: [{ kind: 'haus', ref: `space-${id.slice(-1)}` }], leftAt: null, ...over,
});

const APPLY: Scenario = {
  name: 'an entry taken over',
  steps: [
    { op: 'listen' },
    seed(PROFILES, MAIN_PROFILES),
    seed(IDS, [rec('profile-P', ['p1', 'p2'], { alId: 'AL-P-alt', updatedAt: T1 }), rec('profile-H', ['h1'], { hidden: true }), rec('profile-O', ['o1'], { updatedAt: T3 })]),
    seed(BINDS, [{ identityId: 'profile-P', kind: 'haus', ref: 'space-alt' }, { identityId: 'profile-O', kind: 'haus', ref: 'space-O' }]),
    { op: 'apply', item: null },
    { op: 'apply', item: 'profile-P' },
    { op: 'apply', item: item('') },
    { op: 'apply', item: item('profile-P', { nickname: 5 }) },
    { op: 'apply', item: item('profile-P', { updatedAt: 7 }) },
    { op: 'apply', item: item('profile-P', { bindings: 'haus' }) },
    { op: 'apply', item: { ...item('profile-P'), id: 9 } },
    ...SEPARATED,
    { op: 'apply', item: item('profile-P') },
    ...BACK,
    { op: 'apply', item: item('profile-H') },
    { op: 'apply', item: item('profile-O', { updatedAt: T3 }) },
    { op: 'apply', item: item('profile-O', { updatedAt: T2 }) },
    { op: 'apply', item: item('profile-P', { alId: '', avatar: '', createdAt: '', leftAt: '', cardAt: T2, fields: { firstName: '  Pia  ', status: 5 }, leftPlace: 'Chor', keptAt: T2, extra: 'weg' }) },
    { op: 'apply', item: item('profile-N', { alId: null, avatar: null, createdAt: null, leftAt: T1, cardAt: '', fields: { status: '   ' }, leftPlace: '', keptAt: 5, bindings: [{ kind: 'haus', ref: 'space-O' }, { kind: 'kreis', ref: 'group-N' }, null, { kind: '', ref: 'x' }] }) },
    { op: 'apply', item: item('profile-M', { createdAt: 5, updatedAt: T3, fields: ['x'], bindings: [] }) },
    { op: 'apply', item: item('profile-P', { updatedAt: T3, nickname: 'Pia später' }) },
    { op: 'full', on: true },
    { op: 'apply', item: item('profile-K', { updatedAt: T3 }) },
    { op: 'full', on: false },
    { op: 'apply', item: item('profile-P', { updatedAt: '￿' }), throwing: true },
    { op: 'read' },
  ],
};

const REMOVE: Scenario = {
  name: 'a removal',
  steps: [
    seed(PROFILES, [...MAIN_PROFILES, meta('profile-P', true)]),
    seed(IDS, [rec('profile-P', ['p1']), rec('profile-Q', ['q1'])]),
    seed('__p_profile-P__aregoland_identity', j({ deviceId: 'p1' })),
    { op: 'removed', id: '' },
    { op: 'removed', id: 'profile-gone' },
    ...SEPARATED,
    { op: 'removed', id: 'profile-Q' },
    ...BACK,
    seed(PROFILES, [...MAIN_PROFILES, meta('profile-P', true)]),
    { op: 'removed', id: 'profile-P' },
    { op: 'removed', id: 'profile-Q' },
  ],
};

export async function build() {
  return withRig('account-identity-join-vectors-5458', KEYS, async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const join = await import('../../../src/app/lib/identities/identity-join');
    const list = await import('../../../src/app/lib/identities/identity-list-sync');
    const registry = await import('../../../src/app/lib/identities/registry');
    const { readIdentityKeys } = await import('../../../src/app/lib/identities/keys');
    const { listProfiles } = await import('../../../src/app/lib/profiles');
    const { getEudiHash } = await import('../../../src/app/auth/identity');
    const { readLocalList, readLocal } = await import('../../../src/app/lib/local-store');
    const { getDeviceSync } = await import('../../../src/app/lib/device-sync');
    const sync = getDeviceSync() as unknown as Record<string, unknown>;
    const sent: string[] = [];
    const posted: string[] = [];
    const taken: string[] = [];
    let handler: ((event: unknown, from: string) => void) | null = null;
    sync.broadcast = async (event: unknown) => { sent.push(`broadcast ${j(event)}`); };
    sync.sendEventTo = (to: string, event: unknown) => { sent.push(`to ${to} ${j(event)}`); };
    sync.onEvent = (h: (event: unknown, from: string) => void) => { handler = h; return () => undefined; };
    let link: Record<string, unknown> = {};
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: { body?: string }) => {
      posted.push(`${url} ${init?.body ?? ''}`);
      if (link.throws) throw new TypeError('offline');
      return { ok: link.ok !== false, json: async () => ('al_id' in link ? { al_id: link.al_id } : {}) } as unknown as Response;
    }) as typeof fetch;
    let kept: unknown = null;
    // What the adapters hand in beside the stores.
    const ids = () => j(registry.listIdentities());
    const binds = () => j(registry.listBindings());
    const pending = () => j(readLocalList(join.IDENTITY_JOIN_PENDING_KEY_NAME));
    const main = () => list.onMainIdentity();
    const carried = (id: string) => !!readIdentityKeys(id) || listProfiles().some((p) => p.id === id);
    const keysText = (id: string) => j(readIdentityKeys(id)) ?? 'null';
    const stand = () => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('__p_')).sort().map((k) => [k, readLocal(k)]));
    const realSetInterval = globalThis.setInterval;
    try {
      const scenarios = await play(rig, [ASK, GRANT, COMPLETE, ROUND, ITEMS, APPLY, REMOVE, EVENTS], (step) => {
        if (step.op === 'seed') {
          if (step.value === null) localStorage.removeItem(step.key as string);
          else localStorage.setItem(step.key as string, step.value as string);
          return true;
        }
        if (step.op === 'full') { rig.setFull(step.on === true); return true; }
        if (step.op === 'listen') { list.onOwnIdentityTakenOver((id) => { taken.push(id); }); return true; }
        return false;
      }, async (step) => {
        sent.length = 0;
        posted.length = 0;
        taken.length = 0;
        link = (step.link as Record<string, unknown> | undefined) ?? {};
        const out = <T>(r: T, more: Record<string, unknown> = {}) => ({ ...r, extra: { sent: [...sent], posted: [...posted], taken: [...taken], stand: stand(), ...more } });
        switch (step.op) {
          case 'ask': {
            const records = registry.listIdentities();
            const input = give({ main: main(), records: j(records), pending: pending(), carried: records.map((r) => carried(r.id)) });
            return out({ in: input, ret: text(await join.askForMissingIdentities(step.now as number | undefined)) });
          }
          case 'grant': {
            const r = step.request as { identityId: string };
            const input = give({ main: main(), record: j(registry.getIdentity(r.identityId)) ?? 'null', keys: keysText(r.identityId), request: j(r) });
            const g = await join.grantJoin(step.request as never, (step.from as string | undefined) ?? 'device-B');
            if (step.keep) kept = g;
            return out({ in: input, ret: text(g) });
          }
          case 'complete': {
            const g = (step.grant === 'kept' ? kept : step.grant) as { identityId: string };
            const input = give({ main: main(), pending: pending(), eudi: getEudiHash(), grant: j(g), record: j(registry.getIdentity(g.identityId)) ?? 'null' });
            return out({ in: input, ret: text(await join.completeJoin(g as never)) });
          }
          case 'item': return out({ in: give({ record: j(step.record), bindings: binds() }), ret: text(list.toOwnIdentityItem(step.record as never)) });
          case 'read': return out({ in: give({ main: main(), records: ids(), bindings: binds() }), ret: text(list.readOwnIdentityItems()) });
          case 'apply': {
            const it = step.item as { id?: unknown } | null;
            const id = it && typeof it === 'object' && typeof it.id === 'string' ? it.id : '';
            const input = give({ main: main(), item: j(step.item), before: j(registry.getIdentity(id)) ?? 'null', bindings: binds() });
            return out({ in: input, ret: text(list.applyOwnIdentityItem(step.item)) });
          }
          case 'removed': {
            const id = step.id as string;
            const input = give({ main: main(), record: j(registry.getIdentity(id)) ?? 'null' });
            const r = list.applyOwnIdentityRemoved(id);
            await new Promise((res) => setTimeout(res, 50));
            return out({ in: input, ret: text(r) });
          }
          case 'wire': {
            (globalThis as { setInterval: unknown }).setInterval = () => 0;
            try { join.initIdentityJoin(); } finally { (globalThis as { setInterval: unknown }).setInterval = realSetInterval; }
            await new Promise((res) => setTimeout(res, 50));
            return out({ ret: text(handler !== null) });
          }
          case 'event': {
            const e = step.event as { payload?: unknown };
            const input = give({ payload: j(e.payload) ?? 'null' });
            handler?.(step.event, 'device-B');
            await new Promise((res) => setTimeout(res, 100));
            return out({ in: input, ret: null });
          }
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'the identity join — the pending key pairs, which identities are asked for, a request granted, the answer completed, the device-sync events — and the own identities\' list: its entries, a take-over, a removal (card 2; cover 4455 piece 5458)', scenarios };
    } finally {
      globalThis.fetch = realFetch;
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const problems: string[] = [];
  const has = (op: string, f: (s: Record<string, unknown>) => boolean, what: string) => { if (!steps.some((s) => s.op === op && f(s))) problems.push(`account-identity-join: ${what}`); };
  const sentOf = (s: Record<string, unknown>) => (s.sent as string[] | undefined) ?? [];
  has('ask', (s) => sentOf(s).some((x) => x.startsWith('broadcast ')), 'no identity was asked for');
  has('grant', (s) => typeof s.ret === 'string' && s.ret.includes('"sealedRecovery"'), 'no grant sealed a recovery key');
  has('complete', (s) => s.ret === 'true', 'no answer was completed');
  has('complete', (s) => s.ret === 'false', 'no answer was refused');
  has('apply', (s) => s.ret === 'true' && ((s.taken as string[] | undefined) ?? []).length > 0, 'no entry was taken over');
  has('event', (s) => sentOf(s).some((x) => x.startsWith('to device-B ')), 'no event was granted');
  return problems;
}
