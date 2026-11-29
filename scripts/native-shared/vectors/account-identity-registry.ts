/**
 * Identity registry vectors (cover 4455 piece 5457; card 2 3301 F1/F3/F4/F7/
 * H1/H2/H2b/H3/H4d/H5g/U1c/U2/U3/U5, 2957do): written by the web app's own
 * code before these rules ran on the core —
 *
 *   * the identity list (`identities/registry.ts`): records kept by shape and
 *     cleaned (device ids, AL-ID, picture, stamps, the left Haus's name, the
 *     own fields), the fields cleaned alone, a record put (new, replaced, its
 *     stamp kept or not, undefined members), changed, forgotten with its
 *     bindings, a full store;
 *   * the bindings: kept by shape, one place one identity (bound, rebound,
 *     the identity before stamped, a left identity in use again), another
 *     device's bindings taken over, leaving a place (the day and the Haus's
 *     name noted), unbinding;
 *   * „me in this Haus" (`haus-identity.ts`): a bound Haus with its keys
 *     here, without, the page's own, the separated page; the Signal store of
 *     an own device id, the session token, the own identity of a pair room,
 *     an own identity's device;
 *   * the join profile (`join-profile.ts`): the ready profiles, the pick that
 *     counts, a join as the main profile, under a ready profile (and undone),
 *     under the profile of a first request, a new one refused;
 *   * the identity account key (`identity-account-key.ts`): the device's cert
 *     and binding of the CURRENT key, the siblings' certs, a hello (kept,
 *     gave, waits, ignored — the hello's cert is checked), a key gift (older
 *     taken, newer refused, no key), the device-sync events;
 *   * recovery (`identity-recovery.ts`): a recovery key's public half, the
 *     identities that go into the Nest vault.
 *
 * Every step records what the adapter hands the core (`in`, read with the
 * same web readers just before the call) and the web's answer `ret`, with
 * the stores after it. Since 5457 the five files are adapters over the core,
 * so writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_identity_registry.rs`). The keys below are
 * fixed test keys (their certs verify), so the file is the same every run.
 */
import { type Scenario, type Step, give, iso, j, play, text, withRig, withUndef, T0, DAY } from './people';

/** Fixed P-256 test keys: devices L (this device under profile-L), A, B; account keys OLD, MINE, NEW; certs. */
const FIX = {"L": {"deviceId": "a9e8ff58da8c2e0861f90e7a", "pub": {"kty": "EC", "crv": "P-256", "x": "wu0j8WiDIHnrznBvY6EdKWkRIS0ZgYDbna4B056eXOQ", "y": "8lzrkPtptJoz2foWfO5iPHiY_uF6gJaXZqKTNpZVT0A"}, "priv": {"kty": "EC", "crv": "P-256", "x": "wu0j8WiDIHnrznBvY6EdKWkRIS0ZgYDbna4B056eXOQ", "y": "8lzrkPtptJoz2foWfO5iPHiY_uF6gJaXZqKTNpZVT0A", "d": "nkgqusjiYg2B0misvMSkp3DKwVp_18NJakY_zOtjxIg"}}, "A": {"deviceId": "775026b742a50f8ac559d7ca", "pub": {"kty": "EC", "crv": "P-256", "x": "qQUwbtRnTwUoSBkN4mKaz_D7o7WWhrWGkPyKFh6rhUg", "y": "vr1VrL1hhBsxw3xcuJeNBzkvL3nCd07OTc1xN3BplYY"}, "priv": {"kty": "EC", "crv": "P-256", "x": "qQUwbtRnTwUoSBkN4mKaz_D7o7WWhrWGkPyKFh6rhUg", "y": "vr1VrL1hhBsxw3xcuJeNBzkvL3nCd07OTc1xN3BplYY", "d": "kkPgew4JodgvZdiCGD8_w8u74JVLJhxFGwkTye4OEnU"}}, "B": {"deviceId": "df13e0947d11674c68a8f629", "pub": {"kty": "EC", "crv": "P-256", "x": "kFXBV82I5n4-nRBXOv5zoLljIcbB8FL8LrpDbskD10Q", "y": "sdy15RkyNevWr2h1mzimbB-hboojvpcI_EuCjBMaXI4"}, "priv": {"kty": "EC", "crv": "P-256", "x": "kFXBV82I5n4-nRBXOv5zoLljIcbB8FL8LrpDbskD10Q", "y": "sdy15RkyNevWr2h1mzimbB-hboojvpcI_EuCjBMaXI4", "d": "WdP52X1fLv8lLjVi64hABJ9YwjL5syeSNiZ-EDbAy4g"}}, "OLD": {"pub": {"kty": "EC", "crv": "P-256", "x": "CSnMa-fu0wWj-FJWYBpAHH8C7M7beino8KG2pcFHIZE", "y": "LaJF2AzdNXhGV8P61Wp0jaLD6HKroq9XvXhQmOs0uNg"}, "priv": {"kty": "EC", "crv": "P-256", "x": "CSnMa-fu0wWj-FJWYBpAHH8C7M7beino8KG2pcFHIZE", "y": "LaJF2AzdNXhGV8P61Wp0jaLD6HKroq9XvXhQmOs0uNg", "d": "Buiia64GYrdJDywMhN2LSoV5_m4zEa-K1wxT3AEfRoU"}}, "MINE": {"pub": {"kty": "EC", "crv": "P-256", "x": "XJtz5XEIfQUyT-HJL0ELMEt4VBxOGO7zAZ6KHw-zC2E", "y": "5_ZAIpGJ66D0t2iDDaYLBy5DEf_Fd8aBztz_FHgRbxo"}, "priv": {"kty": "EC", "crv": "P-256", "x": "XJtz5XEIfQUyT-HJL0ELMEt4VBxOGO7zAZ6KHw-zC2E", "y": "5_ZAIpGJ66D0t2iDDaYLBy5DEf_Fd8aBztz_FHgRbxo", "d": "9Ugw1DqcZnWz-AO6uozl1Fd4cHEn97TCNwMW7m7LVDY"}}, "NEW": {"pub": {"kty": "EC", "crv": "P-256", "x": "g4a9FRULiKFo1OpCgEHKxHYirAAk7B9AcG_z3GcoO8w", "y": "cwsfVLSu0AcFeoYLqSui2_EX-M_4eTqK22df-I6VozI"}, "priv": {"kty": "EC", "crv": "P-256", "x": "g4a9FRULiKFo1OpCgEHKxHYirAAk7B9AcG_z3GcoO8w", "y": "cwsfVLSu0AcFeoYLqSui2_EX-M_4eTqK22df-I6VozI", "d": "wf_ceIFYp2eBHxHJHngoG32wuMaWEZi3pcak0RwG4bc"}}, "certA_OLD": "HJTb7aP8XkdLNpqP/Of2aJMMOJ6SXToK47eINcLnzzbSEubwXsD4u/6/rCU/aYDRPI3i1UXPyxhnqdR5DTMelQ==", "certA_NEW": "nR5pIpSKPmxFgV4pXXtRyz57+HwjYzC3iHMpSL9meSmUV4Af/JEl6iEDah7pzV13gmRk1SFlowJ5psB6FUHxJA==", "certB_MINE": "Ckn25R+oGwxGbLitPQjLMSon3SrK22r0qd4hyFCPTz8pv4j63Hr1T1O2xiCqTQgHbRZJkaWd6EBmVKgoONddfQ==", "certL_MINE": "Ygnfi28n792LXBkl1WaJS4F6w81YBEK3xoymY34FDgMkEsOiuYd1eq4HgXNnzP6nfsKzc0w6WzZuLiot9kSpXg=="} as const;

const K = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const P2 = 'b3b3b3b3b3b3b3b3b3b3b3b3';
const Q = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const R = 'd4d4d4d4d4d4d4d4d4d4d4d4';
const H = 'e5e5e5e5e5e5e5e5e5e5e5e5';
const X = 'f6f6f6f6f6f6f6f6f6f6f6f6';
const JWK = { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' };

const KEYS = [
  'aregoland_identity', 'aregoland_identities', 'aregoland_identity_bindings', 'aregoland_active_profile_id', 'aregoland_profiles',
  'aregoland_identity_keys_profile-P', 'aregoland_identity_keys_profile-Q', 'aregoland_identity_keys_profile-H', 'aregoland_identity_keys_profile-L',
  'aregoland_identity_keys_Profile-a', 'aregoland_identity_keys_profile-A',
] as const;

const seed = (key: string, value: unknown): Step => ({ op: 'seed', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const T = iso(T0 - 400 * DAY);
const T1 = iso(T0 - 300 * DAY);
const T2 = iso(T0 - 200 * DAY);
const ME = { deviceId: K, displayName: 'Anna Muster', publicKeyJwk: JWK, privateKeyJwk: { ...JWK, d: 'dd' }, createdAt: T };

const rec = (id: string, deviceIds: string[], over: Record<string, unknown> = {}) => ({
  id, deviceIds, alId: null, nickname: `Nick ${id.slice(-1)}`, avatar: null, createdAt: T, hidden: false, updatedAt: T, leftAt: null, ...over,
});
const keysOf = (identityId: string, deviceId: string, over: Record<string, unknown> = {}) => ({
  identityId, deviceId, publicKeyJwk: { kty: 'EC', x: deviceId.slice(0, 4) }, privateKeyJwk: { kty: 'EC', d: deviceId.slice(0, 4) },
  eudiHash: 'h', profileRoot: deviceId, accountSecret: null, ...over,
});
const B = (identityId: string, kind: string, ref: string) => ({ identityId, kind, ref });

// ── the identity list ───────────────────────────────────────────────────────

const LONG = 'L'.repeat(250);
const EMOJI = 'a' + '\u{1F600}'.repeat(60);
const RAW_LIST = [
  rec('r-plain', [K]),
  { id: 'r-mixed', deviceIds: [P, '', 5, null, P2], nickname: 'Mix', alId: '   ', avatar: '', createdAt: 7, hidden: 'true', leftAt: '', leftPlace: LONG, keptAt: '', cardAt: T1, extra: 'weg' },
  { id: 'r-fields', deviceIds: [], nickname: '', alId: ' AL-1 ', avatar: 'data:x', hidden: true, updatedAt: T2, leftAt: T1, leftPlace: ' Schach ', keptAt: T2, fields: { firstName: '  Anna  ', lastName: 5, status: 's'.repeat(600) } },
  { id: 'r-blank-fields', deviceIds: [Q], nickname: 'B', fields: { firstName: '   ', status: '' } },
  { id: 'r-array-fields', deviceIds: [Q], nickname: 'C', fields: ['x'] },
  { id: 'r-emoji', deviceIds: [Q], nickname: 'E', fields: { firstName: EMOJI } },
  { id: '', deviceIds: [], nickname: 'leer' },
  { id: 5, deviceIds: [], nickname: 'Zahl' },
  { id: 'r-nodev', deviceIds: 'x', nickname: 'x' },
  { id: 'r-nonick', deviceIds: [] },
  ['r-array'], null, 'r-text', 7,
  rec('r-plain', [Q], { nickname: 'Doppelt' }),
];

const LIST: Scenario = {
  name: 'the identity list',
  steps: [
    { op: 'list' },
    { op: 'get', id: 'r-plain' },
    seed('aregoland_identities', RAW_LIST),
    { op: 'list' },
    { op: 'get', id: 'r-plain' },
    { op: 'get', id: 'r-mixed' },
    { op: 'get', id: 'r-fields' },
    { op: 'get', id: 'nobody' },
    { op: 'get', id: '' },
    seed('aregoland_identities', 'kaputt{'),
    { op: 'list' },
    seed('aregoland_identities', { id: 'r-plain' }),
    { op: 'list' },
    { op: 'fields' },
    { op: 'fields', raw: null },
    { op: 'fields', raw: 'text' },
    { op: 'fields', raw: 5 },
    { op: 'fields', raw: [] },
    { op: 'fields', raw: {} },
    { op: 'fields', raw: { firstName: '  ', lastName: '', status: '\t\n' } },
    { op: 'fields', raw: { firstName: ' Anna ', lastName: ' Muster', status: 'hier', other: 'x' } },
    { op: 'fields', raw: { firstName: 'x'.repeat(150), lastName: 'y'.repeat(101), status: 'z'.repeat(501) } },
    { op: 'fields', raw: { firstName: EMOJI, status: '\u00a0\ufeffda\u3000' } },
    { op: 'fields', raw: { firstName: 5, lastName: true, status: { a: 1 } } },
    { op: 'fields', raw: { status: 'ok', firstName: 'A' } },
  ],
};

const PUT: Scenario = {
  name: 'a record put and changed',
  steps: [
    { op: 'put', record: rec('n-1', [K], { updatedAt: undefined }) },
    { op: 'put', record: rec('n-2', [P], { nickname: 'Zwei' }) },
    { op: 'put', record: rec('n-1', [K, P], { nickname: 'Eins neu', updatedAt: T1 }) },
    { op: 'put', record: rec('n-2', [P], { updatedAt: T1 }), keep: true },
    { op: 'put', record: rec('n-3', [Q], { updatedAt: '' }), keep: true },
    { op: 'put', record: { ...rec('n-4', [Q]), updatedAt: undefined }, keep: true },
    { op: 'put', record: rec('n-5', [R]), undefFront: ['updatedAt'], undefBack: ['avatar'] },
    { op: 'put', record: { id: 'n-6', deviceIds: [5], nickname: 7 } },
    { op: 'put', record: { nickname: 'ohne id', deviceIds: [] } },
    { op: 'list' },
    { op: 'update', id: 'nobody', change: { nickname: 'x' } },
    { op: 'update', id: 'n-1', change: { nickname: 'Eins geändert' } },
    { op: 'update', id: 'n-2', change: { leftAt: T2, leftPlace: 'Chor', keptAt: T2 } },
    { op: 'update', id: 'n-2', change: { leftPlace: null }, undefBack: ['keptAt'] },
    { op: 'update', id: 'n-3', change: { fields: { firstName: 'Neu' }, cardAt: T2 } },
    { op: 'update', id: 'n-3', change: {} },
    { op: 'full', on: true },
    { op: 'put', record: rec('n-7', [X]) },
    { op: 'update', id: 'n-1', change: { nickname: 'voll' } },
    { op: 'list' },
    { op: 'full', on: false },
    { op: 'list' },
  ],
};

const IDS = [
  rec('profile-P', [P, P2], { alId: 'AL-PIA-0007', nickname: 'Pia' }),
  rec('profile-Q', [Q], { nickname: '' }),
  rec('profile-R', [R], { nickname: 'Ronja', leftAt: T1, leftPlace: 'Alt' }),
  rec('profile-H', [H], { nickname: 'Hanna', hidden: true }),
];
const BINDINGS = [
  B('profile-P', 'haus', 'space-P'),
  B('profile-P', 'kreis', 'group-K'),
  B('profile-Q', 'haus', 'space-Q'),
  B('profile-R', 'haus', 'space-R'),
  B('profile-H', 'haus', 'space-H'),
  B('profile-gone', 'haus', 'space-gone'),
  B('profile-Q', 'haus', 'space-P'),
];
const RAW_BINDINGS = [
  ...BINDINGS,
  { identityId: '', kind: 'haus', ref: 'x' },
  { identityId: 'profile-P', kind: '', ref: 'x' },
  { identityId: 'profile-P', kind: 'haus', ref: 5 },
  { identityId: 'profile-P', kind: 'haus', ref: 'space-extra', extra: 1 },
  null, 'b', [1],
];

const BIND: Scenario = {
  name: 'the bindings',
  steps: [
    { op: 'bindings' },
    { op: 'bindingFor', kind: 'haus', ref: 'space-P' },
    seed('aregoland_identities', IDS),
    seed('aregoland_identity_bindings', RAW_BINDINGS),
    { op: 'bindings' },
    { op: 'bindingFor', kind: 'haus', ref: 'space-P' },
    { op: 'bindingFor', kind: 'haus', ref: 'space-extra' },
    { op: 'bindingFor', kind: 'haus', ref: 'nowhere' },
    { op: 'bindingFor', kind: 'haus', ref: 5 },
    { op: 'bind', identity: 'nobody', kind: 'haus', ref: 'space-new' },
    { op: 'bind', identity: 'profile-P', kind: '', ref: 'space-new' },
    { op: 'bind', identity: 'profile-P', kind: 'haus', ref: '' },
    { op: 'bind', identity: 'profile-P', kind: 'haus', ref: 'space-new' },
    { op: 'bind', identity: 'profile-R', kind: 'haus', ref: 'space-P' },
    { op: 'bind', identity: 'profile-R', kind: 'haus', ref: 'space-P' },
    { op: 'bind', identity: 'profile-H', kind: 'haus', ref: 'space-gone' },
    { op: 'bind', identity: 'profile-Q', kind: 'haus', ref: 7 },
    { op: 'list' },
    { op: 'unbind', kind: 'haus', ref: 'nowhere' },
    { op: 'unbind', kind: 'haus', ref: 'space-new' },
    { op: 'unbind', kind: 'haus', ref: 7 },
    { op: 'leave', kind: 'haus', ref: 'nowhere', name: 'Nirgends' },
    { op: 'leave', kind: 'kreis', ref: 'group-K', name: 'Kreis' },
    { op: 'leave', kind: 'haus', ref: 'space-Q', name: '  Quartett  ' },
    { op: 'leave', kind: 'haus', ref: 'space-H', name: null },
    { op: 'leave', kind: 'haus', ref: 'space-P', name: LONG },
    { op: 'leave', kind: 'haus', ref: 'space-R', name: '   ' },
    { op: 'list' },
    { op: 'bind', identity: 'profile-R', kind: 'haus', ref: 'space-R2' },
    { op: 'full', on: true },
    { op: 'bind', identity: 'profile-Q', kind: 'haus', ref: 'space-full' },
    { op: 'unbind', kind: 'haus', ref: 'space-R2' },
    { op: 'full', on: false },
    { op: 'bindings' },
  ],
};

const REPLACE: Scenario = {
  name: "another device's bindings and forgetting",
  steps: [
    seed('aregoland_identities', IDS),
    seed('aregoland_identity_bindings', BINDINGS),
    { op: 'replace', identity: 'profile-P', incoming: [{ kind: 'haus', ref: 'space-P' }, { kind: 'kreis', ref: 'group-K' }] },
    { op: 'replace', identity: 'profile-P', incoming: [{ kind: 'haus', ref: 'space-Q' }, { kind: 'haus', ref: 'space-P2' }, { kind: 'haus', ref: 'space-P2' }, null, { kind: '', ref: 'x' }, { kind: 'haus', ref: 5 }, 'x'] },
    { op: 'replace', identity: 'profile-Q', incoming: [] },
    { op: 'replace', identity: 'profile-new', incoming: [{ kind: 'haus', ref: 'space-new' }] },
    { op: 'replace', identity: 'profile-P', incoming: 'kein Array' },
    { op: 'bindings' },
    { op: 'forget', id: 'nobody' },
    { op: 'forget', id: 'profile-new' },
    { op: 'forget', id: 'profile-R' },
    { op: 'forget', id: 'profile-P' },
    { op: 'full', on: true },
    { op: 'forget', id: 'profile-H' },
    { op: 'full', on: false },
    { op: 'list' },
    { op: 'bindings' },
  ],
};

// ── me in a Haus ────────────────────────────────────────────────────────────

const SETUP: Step = { op: 'setup' };
const SEPARATED: Step = { op: 'separated' };

const HAUS: Scenario = {
  name: 'me in a Haus',
  steps: [
    { op: 'haus', space: 'space-P' },
    { op: 'room', room: 'x:y' },
    SETUP,
    { op: 'haus', space: null },
    { op: 'haus', space: '' },
    { op: 'haus', space: 'space-P' },
    { op: 'haus', space: 'space-Q' },
    { op: 'haus', space: 'space-R' },
    { op: 'haus', space: 'space-H' },
    { op: 'haus', space: 'space-gone' },
    { op: 'haus', space: 'space-none' },
    { op: 'haus', space: 5 },
    { op: 'token', id: 'profile-P', token: 'tok-P' },
    { op: 'scope', device: null },
    { op: 'scope', device: K },
    { op: 'scope', device: P },
    { op: 'scope', device: P2 },
    { op: 'scope', device: H },
    { op: 'scope', device: X },
    { op: 'room', room: null },
    { op: 'room', room: 'kein-raum' },
    { op: 'room', room: `${K}:${X}` },
    { op: 'room', room: `${X}:${P}` },
    { op: 'room', room: `${Q}:${P}` },
    { op: 'room', room: `${X}:${R}` },
    { op: 'room', room: `${P2}:${X}` },
    { op: 'room', room: `${X}:${X}` },
    { op: 'room', room: ':' },
    { op: 'room', room: `${X}::${H}` },
    { op: 'room', room: 5 },
    { op: 'device', device: '' },
    { op: 'device', device: K },
    { op: 'device', device: Q },
    { op: 'device', device: R },
    { op: 'device', device: X },
    { op: 'own', device: '' },
    { op: 'own', device: K },
    { op: 'own', device: P2 },
    { op: 'own', device: H },
    { op: 'own', device: R },
    { op: 'own', device: X },
    SEPARATED,
    { op: 'haus', space: 'space-P' },
    { op: 'haus', space: 'space-Q' },
    { op: 'haus', space: 'space-none' },
    { op: 'scope', device: P },
    { op: 'scope', device: K },
    { op: 'room', room: `${P}:${X}` },
    { op: 'room', room: `${K}:${X}` },
    { op: 'own', device: P },
    { op: 'own', device: K },
    { op: 'device', device: P },
  ],
};

// ── the join profile ────────────────────────────────────────────────────────

const choice = (pick: string, over: Record<string, unknown> = {}) => ({ useMain: false, pick, nick: '', ...over });
const JOIN: Scenario = {
  name: 'the join profile',
  steps: [
    { op: 'ready' },
    { op: 'pick', choice: choice('neu'), canCreate: true },
    { op: 'pick', choice: choice('neu'), canCreate: false },
    SETUP,
    { op: 'ready' },
    { op: 'exists', canCreate: false },
    { op: 'pick', choice: choice('neu'), canCreate: true },
    { op: 'pick', choice: choice('neu'), canCreate: false },
    { op: 'pick', choice: choice('profile-L'), canCreate: true },
    { op: 'pick', choice: choice('profile-P'), canCreate: false },
    { op: 'pick', choice: choice('profile-H'), canCreate: false },
    { op: 'pick', choice: choice('nobody'), canCreate: true },
    { op: 'join', space: 'space-J', choice: choice('neu', { useMain: true }), canCreate: true },
    { op: 'join', space: 'space-J', choice: choice('neu', { nick: '   ' }), canCreate: true },
    { op: 'join', space: 'space-J', choice: choice('neu', { nick: 'Neu' }), canCreate: false },
    { op: 'join', space: 'space-P', choice: choice('neu', { nick: 'Neu' }), canCreate: true },
    { op: 'undo' },
    { op: 'join', space: 'space-J', choice: choice('profile-L'), canCreate: true },
    { op: 'ready' },
    { op: 'join', space: 'space-J', choice: choice('profile-L'), canCreate: true },
    { op: 'undo' },
    { op: 'undo2' },
    { op: 'bindings' },
    { op: 'join', space: 'space-Q', choice: choice('profile-L'), canCreate: false },
    { op: 'undo' },
    { op: 'bindings' },
    seed('aregoland_identity', null),
    { op: 'join', space: 'space-K', choice: choice('neu', { nick: 'Neu' }), canCreate: true },
    { op: 'exists', canCreate: false },
  ],
};

// ── the identity account key ────────────────────────────────────────────────

const LID = 'profile-L';
const lkeys = (over: Record<string, unknown> = {}) => ({
  identityId: LID, deviceId: FIX.L.deviceId, publicKeyJwk: FIX.L.pub, privateKeyJwk: FIX.L.priv, eudiHash: 'h', profileRoot: FIX.L.deviceId, accountSecret: 's',
  accountKey: { publicKeyJwk: FIX.MINE.pub, privateKeyJwk: FIX.MINE.priv, createdAt: T1 },
  accountKeyCert: { pub: 'CANON-MINE', sig: FIX.certL_MINE },
  deviceBinding: { pub: 'CANON-MINE', sig: 'binding-L' },
  siblingCerts: [
    { deviceId: FIX.B.deviceId, publicKeyJwk: FIX.B.pub, pub: 'CANON-MINE', cert: 'old-cert-B' },
    { deviceId: FIX.L.deviceId, publicKeyJwk: FIX.L.pub, pub: 'CANON-MINE', cert: 'self' },
    { deviceId: X, publicKeyJwk: JWK, pub: 'other', cert: 'x' },
  ],
  ...over,
});
const hello = (dev: 'A' | 'B' | 'L', ak: 'OLD' | 'MINE' | 'NEW', cert: string, createdAt: string, over: Record<string, unknown> = {}) => ({
  kind: 'hello', identityId: LID, deviceId: FIX[dev].deviceId, publicKeyJwk: FIX[dev].pub, accountKeyJwk: FIX[ak].pub, createdAt, cert, ...over,
});
const keyGift = (ak: 'OLD' | 'MINE' | 'NEW' | null, createdAt: string, over: Record<string, unknown> = {}) => ({
  kind: 'key', identityId: LID, deviceId: FIX.L.deviceId, plain: ak ? { publicKeyJwk: FIX[ak].pub, privateKeyJwk: FIX[ak].priv, createdAt } : { nope: true }, ...over,
});

const AKEY: Scenario = {
  name: 'the identity account key',
  steps: [
    { op: 'akeys', id: LID },
    { op: 'lkeys' },
    { op: 'akeys', id: LID },
    { op: 'lkeys', over: { accountKeyCert: { pub: 'CANON-MINE' }, deviceBinding: { pub: 'stale', sig: 'x' } } },
    { op: 'akeys', id: LID },
    { op: 'lkeys', over: { accountKey: null, siblingCerts: null } },
    { op: 'akeys', id: LID },
    { op: 'lkeys', over: { siblingCerts: [null] } },
    { op: 'akeys', id: LID },
    { op: 'lkeys', over: { siblingCerts: 'x' } },
    { op: 'akeys', id: LID },
    { op: 'lkeys', over: { accountKey: { publicKeyJwk: 'kein Schlüssel', privateKeyJwk: {}, createdAt: T1 }, accountKeyCert: { pub: '{}', sig: 's' } } },
    { op: 'akeys', id: LID },
    { op: 'lkeys' },
    { op: 'hello', hello: hello('B', 'MINE', FIX.certB_MINE, T1) },
    { op: 'hello', hello: hello('B', 'MINE', FIX.certB_MINE, T1, { reply: true }) },
    { op: 'hello', hello: hello('A', 'OLD', FIX.certA_OLD, T) },
    { op: 'hello', hello: hello('A', 'NEW', FIX.certA_NEW, T2) },
    { op: 'hello', hello: hello('A', 'NEW', FIX.certA_NEW, T1, { reply: true }) },
    { op: 'hello', hello: hello('A', 'OLD', FIX.certA_OLD, 'kein Datum') },
    { op: 'hello', hello: hello('A', 'NEW', FIX.certA_OLD, T) },
    { op: 'hello', hello: hello('L', 'MINE', FIX.certL_MINE, T1) },
    { op: 'hello', hello: hello('B', 'MINE', FIX.certB_MINE, T1, { identityId: 'profile-H' }) },
    { op: 'akeys', id: LID },
    { op: 'gift', gift: keyGift('NEW', T2) },
    { op: 'gift', gift: keyGift(null, T) },
    { op: 'gift', gift: keyGift('OLD', T, { deviceId: X }) },
    { op: 'gift', gift: keyGift('OLD', T, { raw: 'kaputt{' }) },
    { op: 'gift', gift: keyGift('MINE', T1) },
    { op: 'lkeys', over: { deviceBinding: { pub: 'CANON-OLD', sig: 'binding-old' } } },
    { op: 'gift', gift: keyGift('OLD', T) },
    { op: 'akeys', id: LID },
    { op: 'gift', gift: keyGift('OLD', T) },
    { op: 'lkeys', over: { accountKey: null, deviceBinding: { pub: 'CANON-NEW', sig: 'binding-new' } } },
    { op: 'gift', gift: keyGift('NEW', T2) },
    { op: 'akeys', id: LID },
    { op: 'lkeys' },
    { op: 'event', payload: null },
    { op: 'event', payload: 'hello' },
    { op: 'event', payload: { kind: 'hello', identityId: LID } },
    { op: 'event', payload: { kind: 'key', identityId: LID, deviceId: FIX.L.deviceId } },
    { op: 'event', payload: hello('B', 'MINE', FIX.certB_MINE, T1, { cert: 'neu', reply: true }) },
    { op: 'lkeys', over: { deviceBinding: { pub: 'CANON-OLD', sig: 'binding-old' } } },
    { op: 'event', payload: keyGift('OLD', T) },
    { op: 'akeys', id: LID },
    SEPARATED,
    { op: 'hello', hello: hello('B', 'MINE', FIX.certB_MINE, T1) },
    { op: 'gift', gift: keyGift('OLD', T) },
  ],
};

// ── recovery ────────────────────────────────────────────────────────────────

const RECOVERY: Scenario = {
  name: 'recovery keys and the vault',
  steps: [
    { op: 'recoveryPublic', jwk: FIX.OLD.priv },
    { op: 'recoveryPublic', jwk: { kty: 'RSA', d: 'x' } },
    { op: 'recoveryPublic', jwk: { x: 5, y: null, crv: 'P-384' } },
    { op: 'vault' },
    seed('aregoland_identities', [rec('profile-P', [P], { nickname: 'Pia', hidden: true }), rec('profile-A', [X], { nickname: 'Anton', createdAt: '' })]),
    seed('aregoland_identity_keys_profile-P', keysOf('profile-P', P, { accountSecret: 'sec-P', recoveryPrivateJwk: { ...JWK, d: 'rp' } })),
    seed('aregoland_identity_keys_profile-Q', keysOf('profile-Q', Q, { accountSecret: 'sec-Q', recoveryPrivateJwk: { ...JWK, d: 'rq' } })),
    seed('aregoland_identity_keys_profile-H', keysOf('profile-H', H, { accountSecret: '', recoveryPrivateJwk: { ...JWK, d: 'rh' } })),
    seed('aregoland_identity_keys_profile-L', keysOf('profile-L', FIX.L.deviceId, { accountSecret: 'sec-L' })),
    seed('aregoland_identity_keys_Profile-a', keysOf('Profile-a', R, { accountSecret: 'sec-a', recoveryPrivateJwk: { ...JWK, d: 'ra' } })),
    seed('aregoland_identity_keys_profile-A', keysOf('profile-A', X, { accountSecret: 'sec-A', recoveryPrivateJwk: { ...JWK, d: 'rA' } })),
    { op: 'vault' },
    seed('aregoland_identity_keys_profile-Q', keysOf('other', Q, { accountSecret: 'sec-Q', recoveryPrivateJwk: { ...JWK, d: 'rq' } })),
    { op: 'vault' },
  ],
};

export async function build() {
  return withRig('account-identity-registry-vectors-5457', KEYS, async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const facts = await import('../../../src/app/lib/core/identity-places-core');
    const registry = await import('../../../src/app/lib/identities/registry');
    const haus = await import('../../../src/app/lib/identities/haus-identity');
    const join = await import('../../../src/app/lib/identities/join-profile');
    const akey = await import('../../../src/app/lib/identities/identity-account-key');
    const recovery = await import('../../../src/app/lib/identities/identity-recovery');
    const inbox = await import('../../../src/app/lib/identities/inbox-identities');
    const { readIdentityKeys, listIdentityKeyIds } = await import('../../../src/app/lib/identities/keys');
    const { loadIdentity, getEudiHash } = await import('../../../src/app/auth/identity');
    const { readLocalList } = await import('../../../src/app/lib/local-store');
    // The canonical public form (`account-key.ts`): `{kty, crv, x, y}` as JSON text.
    const canonOf = (jwk: { kty?: string; crv?: string; x?: string; y?: string }) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
    const CANON: Record<string, string> = { 'CANON-MINE': canonOf(FIX.MINE.pub), 'CANON-OLD': canonOf(FIX.OLD.pub), 'CANON-NEW': canonOf(FIX.NEW.pub) };
    const fill = (v: unknown): unknown => (typeof v === 'string' && v in CANON ? CANON[v] : Array.isArray(v) ? v.map(fill) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)])) : v);
    const here = () => facts.hereText();
    const ids = () => j(readLocalList('aregoland_identities'));
    const binds = () => j(readLocalList('aregoland_identity_bindings'));
    const keysText = (id: string) => j(readIdentityKeys(id)) ?? 'null';
    const sent: string[] = [];
    // A gift's announce would sign a fresh cert (random bytes): gifts and events run without the channel.
    const channelOn = () => akey.setIdentityAccountChannel(CHANNEL);
    const CHANNEL: Parameters<typeof akey.setIdentityAccountChannel>[0] = ({
      broadcast: (p) => { sent.push(`broadcast ${p.kind} ${p.deviceId}${p.reply ? ' reply' : ''}`); },
      sendTo: (to, p) => { sent.push(`to ${to} ${p.kind} ${p.deviceId}${'reply' in p && p.reply ? ' reply' : ''}`); },
    });
    channelOn();
    const who = (u: { deviceId: string; displayName: string; createdAt: string; isMainDevice?: boolean; publicKeyJwk?: unknown } | null) =>
      u ? { deviceId: u.deviceId, displayName: u.displayName, createdAt: u.createdAt, main: u.isMainDevice ?? null, key: u.publicKeyJwk ?? null } : null;
    // What the adapters hand in beside the stores: the texts as they cross (member order) and the calendar.
    const localAt = () => facts.num(Date.parse(readIdentityKeys(LID)?.accountKey?.createdAt as string));
    const helloFacts = (h: Record<string, unknown>) => ({ hello: j(h), helloAt: facts.num(Date.parse(h.createdAt as string)), localAt: localAt() });
    const giftFacts = (sealed: string) => {
      let incoming: unknown = null;
      try { incoming = JSON.parse(sealed); } catch { /* it does not open */ }
      return { sealed, incoming: j(incoming) ?? 'null', incomingAt: facts.num(Date.parse((incoming as { createdAt?: string } | null)?.createdAt as string)), localAt: localAt() };
    };
    let undo: (() => void) | null = null;
    let undo2: (() => void) | null = null;
    const scenarios = await play(rig, [LIST, PUT, BIND, REPLACE, HAUS, JOIN, AKEY, RECOVERY], (step) => {
      if (step.op === 'seed') {
        if (step.value === null) localStorage.removeItem(step.key as string);
        else localStorage.setItem(step.key as string, step.value as string);
        return true;
      }
      if (step.op === 'full') { rig.setFull(step.on === true); return true; }
      if (step.op === 'setup') {
        localStorage.setItem('aregoland_identity', j(ME));
        for (const [id, dev] of [['profile-P', P], ['profile-Q', Q], ['profile-H', H]]) localStorage.setItem(`aregoland_identity_keys_${id}`, j(keysOf(id, dev, id === 'profile-P' ? { profileRoot: P2 } : {})));
        localStorage.setItem('aregoland_identity_keys_profile-L', j(fill(lkeys())));
        localStorage.setItem('aregoland_identity_signal_bundle_profile-L', j({ v: 2, deviceId: FIX.L.deviceId }));
        localStorage.setItem('aregoland_identities', j([...IDS, rec(LID, [FIX.L.deviceId], { nickname: 'Lena' })]));
        localStorage.setItem('aregoland_identity_bindings', j(BINDINGS));
        localStorage.setItem('aregoland_eudi_hash', 'eudi-1');
        return true;
      }
      if (step.op === 'separated') {
        localStorage.setItem('aregoland_profiles', j([{ id: 'main-1', name: 'main-1', deviceId: 'main-1', isSeparated: false, isHidden: false, createdAt: T }, { id: 'profile-P', name: 'profile-P', deviceId: 'profile-P', isSeparated: true, isHidden: false, createdAt: T }]));
        localStorage.setItem('aregoland_active_profile_id', 'profile-P');
        localStorage.setItem('aregoland_identity', j({ ...ME, deviceId: P, displayName: 'Pia' }));
        return true;
      }
      if (step.op === 'lkeys') {
        localStorage.setItem('aregoland_identity_keys_profile-L', j(fill({ ...lkeys(), ...((step.over as object | undefined) ?? {}) })));
        if (!localStorage.getItem('aregoland_identities')) localStorage.setItem('aregoland_identities', j([rec(LID, [FIX.L.deviceId], { nickname: 'Lena' }), rec('profile-H', [H], { hidden: true })]));
        return true;
      }
      if (step.op === 'token') { inbox.setIdentitySessionToken(step.id as string, step.token as string); return true; }
      return false;
    }, async (step) => {
      sent.length = 0;
      const withSent = <T>(r: T) => ({ ...r, extra: { sent: [...sent] } });
      switch (step.op) {
        case 'list': return { in: give({ list: ids() }), ret: text(registry.listIdentities()) };
        case 'get': return { in: give({ list: ids() }), ret: text(registry.getIdentity(step.id as string)) };
        case 'fields': return { ret: text(registry.cleanIdentityFields(step.raw)) };
        case 'put': {
          const record = withUndef(step, step.record) as Record<string, unknown>;
          return { in: give({ list: ids(), record: j(record), order: Object.keys(record) }), ret: text(registry.putIdentity(record as never, step.keep === undefined ? undefined : { keepStamp: step.keep as boolean })) };
        }
        case 'update': {
          const change = withUndef(step, step.change) as Record<string, unknown>;
          return { in: give({ list: ids(), change: j(change), order: Object.keys(change) }), ret: text(registry.updateIdentity(step.id as string, change as never)) };
        }
        case 'forget': return { in: give({ identities: ids(), bindings: binds() }), ret: text(registry.forgetIdentity(step.id as string)) };
        case 'bindings': return { in: give({ list: binds() }), ret: text(registry.listBindings()) };
        case 'bindingFor': return { in: give({ list: binds() }), ret: text(registry.bindingFor(step.kind as string, step.ref as string)) };
        case 'bind': return { in: give({ identities: ids(), bindings: binds() }), ret: text(registry.bindIdentity(step.identity as string, step.kind as string, step.ref as string)) };
        case 'replace': return { in: give({ list: binds(), incoming: j(step.incoming) }), ret: text(registry.replaceBindingsOf(step.identity as string, step.incoming as never)) };
        case 'unbind': return { in: give({ identities: ids(), bindings: binds() }), ret: text(registry.unbindIdentity(step.kind as string, step.ref as string)) };
        case 'leave': return { in: give({ identities: ids(), bindings: binds() }), ret: text(registry.leaveBinding(step.kind as string, step.ref as string, step.name as string | null)) };
        case 'haus': {
          const space = step.space as string;
          const input = give({ here: here(), page: loadIdentity()?.deviceId ?? null, token: inbox.getIdentitySessionToken('profile-P') });
          return { in: input, ret: text({ me: who(haus.hausIdentity(space)), device: haus.hausDeviceId(space), scope: haus.hausSignalScope(space) ?? null, token: haus.hausSessionToken(space), meInP: haus.isMeInHaus(space, P) }) };
        }
        case 'scope': {
          const input = give({ here: here(), page: loadIdentity()?.deviceId ?? null });
          const d = step.device as string | null;
          const s = haus.signalScopeOfDevice(d);
          return { in: input, ret: text({ scope: s === undefined ? 'undefined' : s, store: haus.signalStoreScope(d) }) };
        }
        case 'room': return { in: give({ here: here(), page: loadIdentity()?.deviceId ?? null }), ret: text(who(haus.ownIdentityForRoom(step.room as string | null))) };
        case 'device': return { in: give({ here: here(), page: loadIdentity()?.deviceId ?? null }), ret: text(who(haus.ownIdentityForDevice(step.device as string | null))) };
        case 'own': return { in: give({ here: here() }), ret: text(haus.isOwnIdentityDevice(step.device as string | null)) };
        case 'ready': return { in: give({ here: here() }), ret: text(join.readyProfiles()) };
        case 'exists': return { in: give({ here: here() }), ret: text(join.joinChoiceExists(step.canCreate as boolean)) };
        case 'pick': return { in: give({ here: here() }), ret: text(join.effectiveJoinPick(step.choice as never, step.canCreate as boolean)) };
        case 'join': {
          const input = give({ here: here(), page: !!loadIdentity(), eudi: !!getEudiHash(), identities: ids(), bindings: binds() });
          const r = await join.bindJoinProfile(step.space as string, step.choice as never, step.canCreate as boolean);
          undo2 = undo;
          undo = r.status === 'bound' ? r.undo : null;
          const { undo: _u, ...rest } = r as { undo?: unknown };
          return { in: input, ret: text(rest) };
        }
        case 'undo':
        case 'undo2': {
          const input = give({ identities: ids(), bindings: binds() });
          const f = step.op === 'undo' ? undo : undo2;
          if (f) f();
          return { in: input, ret: text(!!f) };
        }
        case 'akeys': {
          const id = step.id as string;
          const input = give({ keys: keysText(id) });
          return { in: input, ret: text({ cert: akey.identityAccountKeyCertSig(id) ?? 'undefined', binding: akey.identityDeviceBindingSig(id) ?? 'undefined', siblings: (() => { try { return akey.identitySiblingCerts(id); } catch (e) { return { throws: (e as Error).name }; } })(), pub: akey.identityAccountPublicKey(id) }) };
        }
        case 'hello': {
          const h = fill(step.hello) as Record<string, unknown>;
          const input = give({ here: here(), keys: keysText(LID), ...helloFacts(h) });
          return withSent({ in: input, ret: text(await akey.takeIdentityAccountHello(h, 'from-device')) });
        }
        case 'gift': {
          const g = step.gift as Record<string, unknown>;
          // An unsealed text opens as itself (`decryptStringFromSender`'s plain path).
          const sealed = typeof g.raw === 'string' ? g.raw : j(g.plain);
          const input = give({ here: here(), keys: keysText(LID), ...giftFacts(sealed) });
          akey.setIdentityAccountChannel(null);
          try {
            return withSent({ in: input, ret: text(await akey.takeIdentityAccountKeyGift({ kind: 'key', identityId: g.identityId as string, deviceId: g.deviceId as string, sealed })) });
          } finally { channelOn(); }
        }
        case 'event': {
          const p = step.payload as Record<string, unknown> | null;
          const payload = p && p.kind === 'key' && 'plain' in p ? { kind: 'key', identityId: p.identityId, deviceId: p.deviceId, sealed: j(p.plain) } : fill(p);
          const pl = payload as Record<string, unknown> | null;
          const input = give({
            here: here(), keys: keysText(LID), payload: j(payload) ?? 'null',
            ...(pl?.kind === 'hello' ? helloFacts(pl) : pl?.kind === 'key' && typeof pl.sealed === 'string' ? giftFacts(pl.sealed) : {}),
          });
          if (payload && (payload as { kind?: unknown }).kind === 'key') akey.setIdentityAccountChannel(null);
          akey.takeIdentityAccountEvent(payload, 'from-device');
          await new Promise((r) => setTimeout(r, 200));
          channelOn();
          return withSent({ in: input, ret: null });
        }
        case 'recoveryPublic': return { ret: text(recovery.recoveryPublicOf(step.jwk as JsonWebKey)) };
        case 'vault': {
          const input = give({ entries: listIdentityKeyIds().map((id) => [id, keysText(id), j(registry.getIdentity(id))]) });
          return { in: input, ret: text(recovery.identitiesForVault()) };
        }
        default: throw new Error(`people vectors: no op ${step.op}`);
      }
    });
    return { about: 'the identity list and its bindings, me in a Haus, the join profile, the identity account key and the recovery keys (card 2; cover 4455 piece 5457)', scenarios };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const problems: string[] = [];
  const has = (op: string, f: (s: Record<string, unknown>) => boolean, what: string) => { if (!steps.some((s) => s.op === op && f(s))) problems.push(`account-identity-registry: ${what}`); };
  has('hello', (s) => s.ret === '"kept"', 'no hello was kept');
  has('hello', (s) => s.ret === '"gave"', 'no hello got the older key');
  has('hello', (s) => s.ret === '"waits"', 'no hello waited for the older key');
  has('gift', (s) => s.ret === 'true', 'no key gift was taken');
  has('join', (s) => typeof s.ret === 'string' && s.ret.includes('"bound"'), 'no join bound a profile');
  has('room', (s) => s.ret === 'null', 'no room where nobody speaks');
  has('leave', (s) => typeof (s.after as { store: Record<string, string | null> }).store.aregoland_identities === 'string' && ((s.after as { store: Record<string, string> }).store.aregoland_identities).includes('"leftPlace":"Quartett"'), 'no left Haus was named');
  return problems;
}
