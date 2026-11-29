/**
 * Profiles vectors (cover 4455 piece 5460; card 2 1070c, 1685, 2098l, 2117,
 * 2941e, 2958iw, 3301 F1/F3/F5/F7/H2b/H5e/H5f): written by the web app's own
 * code (`src/app/lib/profiles.ts`) before these rules ran on the core —
 *
 *   * the profile list as it is read (`listProfiles`): missing, empty,
 *     broken, not a list, entries that are not objects, the old field
 *     `aregolandId` moved to `deviceId` (written back, also into a full
 *     store), `__proto__`;
 *   * a profile's AL-ID (`getProfileAlId`), active or put away, blank;
 *   * the start (`ensureProfilesInitialized`): a listed device syncs, none
 *     without an identity, the legacy entry „Persönlich" or what the
 *     profile's own row copy says (name, flags, its time; another id's copy,
 *     a broken one);
 *   * the identity registry following the profiles (`syncIdentityRegistry`):
 *     a separated profile's record from its stand (name, picture, AL-ID, a
 *     card set by hand ruling, the device added, the members carried), its
 *     keys adopted (from its identity and anchor, its account secret and
 *     account key, a change to known keys, nothing without an anchor), a
 *     profile under the main identity none, a second run unchanged;
 *   * the put-away stands (`listProfileStandIds`, `listOrphanProfileSnapshots`):
 *     ids by their first `__`, an orphan from its own row copy or its
 *     identity's name, remains that are no profile, a name that is no text;
 *   * a switch (`switchProfile`): an unknown target refused, an orphan
 *     listed, the active namespace put away (its row copy with it) and the
 *     target brought back, the device's own keys staying, the marker alone,
 *     a full store putting everything back;
 *   * a profile joined from another own device (`placeJoinedProfile`), the
 *     main identity put away (`putAwayMainIdentity`), a profile's account
 *     secret (`ensureProfileAccountSecret`), the active entry following a new
 *     device id (`followActiveProfileDevice`), a profile forgotten here
 *     (`forgetProfileHere`), hidden and shown (`setProfileHidden`), created
 *     in place (`createSeparatedProfile`, the server's answer, a full store
 *     taking the server row away again) and deleted (`deleteProfile`, the
 *     server's unlink, the active profile refused).
 *
 * Every step records the store as `readLocal` reads it before (`before`)
 * and after (`view`) with the store's key order (`keys`), what went to the
 * server (`sent`) and the facts the
 * registry and key store gave the adapter (`in`, read with the same web
 * readers just before the call). Since 5460 `profiles.ts` is an adapter over
 * the core, so writing this file runs the core — the committed file is the
 * web app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_profiles.rs`).
 */
import { type Scenario, type Step, iso, j, play, withRig, T0, DAY } from './people';

const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const Q = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const R = 'd4d4d4d4d4d4d4d4d4d4d4d4';
const JWK = { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' };
const PRIV = { ...JWK, d: 'dd' };
const T = iso(T0 - 100 * DAY);
const T1 = iso(T0 - 50 * DAY);

const raw = (v: unknown) => (v === null ? null : typeof v === 'string' ? v : j(v));
const seed = (key: string, value: unknown): Step => ({ op: 'seed', key, value: raw(value) });
const S = (id: string, key: string, value: unknown): Step => seed(`__p_${id}__${key}`, value);
const LIST = (v: unknown): Step => seed('aregoland_profiles', v);
const ACTIVE = (v: string | null): Step => seed('aregoland_active_profile_id', v);
const meta = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `Name ${id.slice(0, 2)}`, deviceId: id, isSeparated: false, isHidden: false, createdAt: T, ...over });
const sep = (id: string, over: Record<string, unknown> = {}) => meta(id, { isSeparated: true, ...over });
const op = (name: string, over: Record<string, unknown> = {}): Step => ({ op: name, ...over });
const FULL = (on: boolean): Step => ({ op: 'full', on });
const record = (id: string, over: Record<string, unknown> = {}) => ({ id, deviceIds: [id], alId: null, nickname: 'Alt', avatar: null, createdAt: T, hidden: false, updatedAt: T, leftAt: null, ...over });
const keysOf = (id: string, over: Record<string, unknown> = {}) => ({ identityId: id, deviceId: id, publicKeyJwk: JWK, privateKeyJwk: PRIV, eudiHash: 'h', profileRoot: id, accountSecret: null, ...over });
const ident = (id: string, over: Record<string, unknown> = {}) => ({ deviceId: id, displayName: `Ich ${id.slice(0, 2)}`, publicKeyJwk: JWK, privateKeyJwk: PRIV, createdAt: T, ...over });
const ACCOUNT_KEY = { publicKeyJwk: JWK, privateKeyJwk: PRIV, createdAt: T1 };

// ── the list as it is read ──────────────────────────────────────────────────

const LISTS: Scenario = {
  name: 'the profile list',
  steps: [
    op('list'),
    ...[
      '', 'kaputt', '{}', '5', 'null', '"text"', '[]', '[null]', '[5]', '["ab"]', '[[1,2]]', '[true]', '[{}]',
      j([meta(ME), sep(P)]),
      j([{ id: ME, name: 'Alt', aregolandId: ME, isSeparated: false, isHidden: false, createdAt: T }]),
      j([{ id: ME, deviceId: '', aregolandId: 'X1' }, { id: P, aregolandId: 'X2', deviceId: P }]),
      j([{ id: ME, aregolandId: '' }, { aregolandId: 0 }]),
      j([{ id: ME, deviceId: 0, aregolandId: 7 }]),
      '[{"id":"a","__proto__":{"x":1},"aregolandId":"Y"}]',
      '[{"2":"z","id":"a","1":"y","aregolandId":"Q"}]',
      '[{"id":"a","aregolandId":"Q"},null]',
      j([{ id: '\ud800x', aregolandId: 'é' }]),
    ].flatMap((v) => [LIST(v), op('list')]),
    LIST(j([{ id: ME, aregolandId: ME }])),
    FULL(true),
    op('list'),
    FULL(false),
    op('list'),
  ],
};

// ── a profile's AL-ID ───────────────────────────────────────────────────────

const AL_IDS: Scenario = {
  name: 'the AL-ID of a profile',
  steps: [
    op('alId', { id: ME }),
    seed('aregoland_al_id', 'AL-ME'),
    op('alId', { id: ME }),
    ACTIVE(ME),
    op('alId', { id: ME }),
    op('alId', { id: P }),
    S(P, 'aregoland_al_id', 'AL-P'),
    op('alId', { id: P }),
    S(P, 'aregoland_al_id', '   '),
    op('alId', { id: P }),
    S(P, 'aregoland_al_id', ' ﻿'),
    op('alId', { id: P }),
    S(P, 'aregoland_al_id', ' AL-P '),
    op('alId', { id: P }),
    S(P, 'aregoland_al_id', ''),
    op('alId', { id: P }),
    seed('aregoland_al_id', '\n'),
    op('alId', { id: ME }),
    op('alId', { id: '' }),
  ],
};

// ── the start ───────────────────────────────────────────────────────────────

const ensure = (current: string | null) => op('ensure', { current });
const START: Scenario[] = [
  { name: 'a start with a list', steps: [LIST([meta(ME)]), ACTIVE(ME), ensure(ME), ensure(null)] },
  { name: 'a start without identity', steps: [ensure(null), LIST('[]'), ensure(null), LIST('kaputt'), ensure(null)] },
  { name: 'a first start', steps: [seed('aregoland_identity', ident(ME)), ensure(ME), ensure(ME)] },
  {
    name: 'a lost list with its row copy',
    steps: [
      seed('aregoland_profile_self_meta', { id: ME, name: 'Mein Name', isSeparated: true, isHidden: true, createdAt: T1, deviceId: 'anders' }),
      ensure(ME),
      LIST(null), seed('aregoland_profile_self_meta', { id: ME, name: '  ', isSeparated: 1, isHidden: 'true', createdAt: 5 }), ensure(ME),
      LIST(null), seed('aregoland_profile_self_meta', { id: P, name: 'Fremd', isHidden: true }), ensure(ME),
      LIST(null), seed('aregoland_profile_self_meta', 'kaputt'), ensure(ME),
      LIST(null), seed('aregoland_profile_self_meta', [ME]), ensure(ME),
      LIST(null), seed('aregoland_profile_self_meta', 'null'), ensure(ME),
      LIST(null), seed('aregoland_profile_self_meta', '5'), ensure(ME),
      LIST(null), seed('aregoland_profile_self_meta', { id: ME, name: 7, createdAt: null }), ensure(ME),
      LIST(null), seed('aregoland_profile_self_meta', ''), ensure(ME),
      LIST(null), seed('aregoland_profile_self_meta', { id: ME, name: ' Ö ' }), ensure(ME),
    ],
  },
  { name: 'a first start into a full store', steps: [FULL(true), ensure(ME), FULL(false), ensure(ME)] },
];

// ── the identity registry follows the profiles ─────────────────────────────

const SYNC: Scenario[] = [
  {
    name: 'a separated profile in the registry',
    steps: [
      LIST([meta(ME), sep(P, { isHidden: true }), sep(Q, { deviceId: 'dev-Q', createdAt: T1 })]), ACTIVE(ME),
      S(P, 'aregoland_identity', ident(P, { displayName: ' Pia ' })),
      S(P, 'aregoland_profile', { avatarBase64: 'data:img' }),
      S(P, 'aregoland_al_id', 'AL-PIA'),
      S(P, 'aregoland_eudi_hash', 'hash-1'),
      S(P, 'aregoland_account_secret', 'sec-P'),
      S(P, 'aregoland_account_key', ACCOUNT_KEY),
      S(Q, 'aregoland_identity', ident(Q, { displayName: 'dev-Q', privateKeyJwk: undefined })),
      S(Q, 'aregoland_eudi_hash', 'hash-1'),
      op('sync'),
      op('sync'),
      S(P, 'aregoland_identity', ident(P, { displayName: 'Pia Neu' })),
      S(P, 'aregoland_profile', { avatarBase64: '' }),
      op('sync'),
      S(P, 'aregoland_al_id', ' '),
      op('sync'),
    ],
  },
  {
    name: 'a record that was there',
    steps: [
      LIST([meta(ME), sep(P), sep(Q), sep(R)]), ACTIVE(ME),
      seed('aregoland_identities', [
        record(P, { deviceIds: ['other'], alId: 'AL-OLD', cardAt: T1, nickname: 'Karte', avatar: 'pic', fields: { a: 1 }, leftPlace: 'Haus', keptAt: T1, leftAt: T1 }),
        record(Q, { deviceIds: [Q], createdAt: '' }),
        record(R, { nickname: 'Alt' }),
      ]),
      S(P, 'aregoland_identity', ident(P, { displayName: 'Stand' })),
      S(P, 'aregoland_profile', { avatarBase64: 'stand-pic' }),
      S(Q, 'aregoland_identity', 'kaputt'),
      S(Q, 'aregoland_profile', 'kaputt'),
      S(R, 'aregoland_identity', { displayName: 5 }),
      S(R, 'aregoland_profile', [1]),
      seed(`aregoland_identity_keys_${P}`, keysOf(P)),
      S(P, 'aregoland_account_secret', 'sec-P'),
      S(P, 'aregoland_account_key', ACCOUNT_KEY),
      seed(`aregoland_identity_keys_${Q}`, keysOf(Q, { accountSecret: 'have', accountKey: ACCOUNT_KEY })),
      S(Q, 'aregoland_account_secret', 'sec-Q'),
      S(Q, 'aregoland_account_key', { ...ACCOUNT_KEY, createdAt: T }),
      op('sync'),
      op('sync'),
    ],
  },
  {
    name: 'keys that cannot be adopted',
    steps: [
      LIST([meta(ME), sep(P), sep(Q), sep(R), meta('m2')]), ACTIVE(ME),
      S(P, 'aregoland_identity', ident(P)),
      S(Q, 'aregoland_identity', ident(Q, { deviceId: 5 })), S(Q, 'aregoland_eudi_hash', 'h'),
      S(R, 'aregoland_identity', ident(R, { publicKeyJwk: null })), S(R, 'aregoland_eudi_hash', 'h'),
      S('m2', 'aregoland_identity', ident('m2')), S('m2', 'aregoland_eudi_hash', 'h'),
      S(P, 'aregoland_account_key', { ...ACCOUNT_KEY, privateKeyJwk: JWK }),
      op('sync'),
      S(P, 'aregoland_eudi_hash', ''),
      op('sync'),
      S(P, 'aregoland_eudi_hash', 'h'),
      S(P, 'aregoland_account_key', { ...ACCOUNT_KEY, createdAt: 5 }),
      op('sync'),
      S(P, 'aregoland_account_key', 'kaputt'),
      seed(`aregoland_identity_keys_${P}`, null),
      op('sync'),
    ],
  },
  {
    name: 'the active profile is separated',
    steps: [
      LIST([meta(ME), sep(P, { name: 'Aktiv' })]), ACTIVE(P),
      seed('aregoland_identity', ident(P, { displayName: 'Aktiv draußen' })),
      seed('aregoland_eudi_hash', 'h-a'),
      seed('aregoland_al_id', 'AL-A'),
      seed('aregoland_account_secret', 'sec-a'),
      S(ME, 'aregoland_identity', ident(ME)),
      op('sync'),
    ],
  },
  {
    name: 'an orphan stand in the registry',
    steps: [
      LIST([meta(ME)]), ACTIVE(ME),
      S(P, 'aregoland_identity', ident(P, { displayName: 'Waise' })),
      S(P, 'aregoland_profile_self_meta', sep(P, { name: 'Waise intern', isHidden: true })),
      S(P, 'aregoland_eudi_hash', 'h'),
      S(Q, 'aregoland_identity', ident(Q)),
      op('sync'),
    ],
  },
  { name: 'a sync into a full store', steps: [LIST([meta(ME), sep(P)]), ACTIVE(ME), S(P, 'aregoland_identity', ident(P)), S(P, 'aregoland_eudi_hash', 'h'), FULL(true), op('sync'), FULL(false), op('sync')] },
];

// ── the put-away stands ─────────────────────────────────────────────────────

const STANDS: Scenario[] = [
  {
    name: 'stand ids and orphans',
    steps: [
      op('stands'),
      LIST([meta(ME), sep(P)]), ACTIVE(ME),
      S(P, 'aregoland_identity', ident(P)),
      seed('__p___aregoland_x', '1'),
      seed('__p_nosep', '1'),
      seed('__p_ab__', '1'),
      seed('__p_cd__ef__aregoland_x', '1'),
      seed('_p_zz__aregoland_x', '1'),
      S(Q, 'aregoland_theme', 'dark'),
      S(R, 'aregoland_identity', { displayName: '  Rolf  ' }),
      S('e5', 'aregoland_identity', 'kaputt'),
      S('f6', 'aregoland_identity', 'null'),
      S('f7', 'aregoland_identity', ''),
      S('g8', 'aregoland_identity', { displayName: '   ' }),
      S('g8', 'aregoland_profile_self_meta', { id: 'g8', isSeparated: true, createdAt: T1 }),
      S('h9', 'aregoland_identity', {}),
      S('h9', 'aregoland_profile_self_meta', { id: 'h9', name: 'Selbst', isSeparated: true, isHidden: true, createdAt: T1 }),
      op('stands'),
      S('i0', 'aregoland_identity', { displayName: 5 }),
      op('stands'),
      S('i0', 'aregoland_profile_self_meta', { id: 'i0', name: 'Rettet' }),
      op('stands'),
      S('i0', 'aregoland_identity', { displayName: ['x'] }),
      S('i0', 'aregoland_profile_self_meta', null),
      op('stands'),
    ],
  },
];

// ── a switch ────────────────────────────────────────────────────────────────

const sw = (target: string) => op('switch', { target });
const SWITCH: Scenario[] = [
  {
    name: 'a switch and back',
    steps: [
      LIST([meta(ME, { name: 'Haupt' }), sep(P)]), ACTIVE(ME),
      seed('aregoland_identity', ident(ME)),
      seed('aregoland_contacts', [{ deviceId: 'x' }]),
      seed('aregoland_theme', 'light'),
      seed('aregoland_dark_mode', 'true'),
      seed('aregoland_language', 'de'),
      seed('aregoland_identities', [record(P)]),
      seed('aregoland_identity_bindings', []),
      seed('aregoland_identity_contacts', []),
      seed(`aregoland_identity_keys_${P}`, keysOf(P)),
      seed(`aregoland_identity_mls_pool_${P}`, '[]'),
      seed('aregoland_identity_join_pending', '[]'),
      seed('aregoland_reminder_plan_owner', ME),
      seed('other_key', 'x'),
      seed('Aregoland_x', 'x'),
      S(P, 'aregoland_identity', ident(P)),
      S(P, 'aregoland_theme', 'dark'),
      S(P, 'aregoland_dark_mode', 'stand'),
      sw(P),
      sw(ME),
      sw(ME),
      sw('unknown'),
    ],
  },
  {
    name: 'a switch to an orphan',
    steps: [
      LIST([meta(ME)]), ACTIVE(ME),
      seed('aregoland_identity', ident(ME)),
      S(P, 'aregoland_identity', ident(P, { displayName: 'Gefunden' })),
      S(P, 'aregoland_profile_self_meta', sep(P, { name: 'Intern' })),
      sw(P),
      sw(Q),
    ],
  },
  { name: 'a switch without an active profile', steps: [LIST([meta(ME), sep(P)]), sw(P), LIST([meta(ME, { aregolandId: 'z' }), sep(P)]), ACTIVE(null), sw(ME)] },
  {
    name: 'a switch into a full store',
    steps: [
      LIST([meta(ME), sep(P)]), ACTIVE(ME),
      seed('aregoland_identity', ident(ME)),
      seed('aregoland_theme', 'light'),
      S(P, 'aregoland_identity', ident(P)),
      FULL(true),
      sw(P),
      sw(ME),
      sw(Q),
      FULL(false),
      S(Q, 'aregoland_identity', ident(Q)),
      FULL(true),
      sw(Q),
      FULL(false),
      sw(P),
    ],
  },
];

// ── joined, put away, the account secret ───────────────────────────────────

const joined = (over: Record<string, unknown> = {}) => op('join', { p: { identityId: P, deviceId: 'dev-mine', publicKeyJwk: JWK, privateKeyJwk: PRIV, eudiHash: 'h', accountSecret: 'sec', nickname: 'Pia', createdAt: T1, ...over } });
const JOIN: Scenario[] = [
  {
    name: 'a profile joined',
    steps: [
      LIST([meta(ME)]), ACTIVE(ME),
      joined(),
      joined(),
      joined({ identityId: ME }),
      joined({ identityId: Q, nickname: '', createdAt: '', hidden: true }),
      joined({ identityId: R, hidden: 'yes', accountSecret: '' }),
      ACTIVE('z1'),
      joined({ identityId: 'z1' }),
    ],
  },
  { name: 'a profile joined into a full store', steps: [LIST([meta(ME)]), ACTIVE(ME), FULL(true), joined(), FULL(false), joined()] },
  { name: 'a profile joined without a list', steps: [joined(), LIST('kaputt'), joined({ identityId: Q })] },
];

const MAIN: Scenario[] = [
  {
    name: 'the main identity put away',
    steps: [
      op('main'),
      LIST([sep(P), meta(ME), meta('m2')]), ACTIVE(ME),
      op('main'),
      ACTIVE(P),
      op('main'),
      S(ME, 'aregoland_identity', ident(ME)),
      op('main'),
      S(ME, 'aregoland_identity', ident(ME, { publicKeyJwk: '' })),
      op('main'),
      S(ME, 'aregoland_identity', ident(ME, { deviceId: 5 })),
      op('main'),
      S(ME, 'aregoland_identity', 'kaputt'),
      op('main'),
      S(ME, 'aregoland_identity', '5'),
      op('main'),
      LIST([sep(P)]),
      op('main'),
    ],
  },
];

const SECRET: Scenario[] = [
  {
    name: 'a profile account secret',
    steps: [
      LIST([meta(ME), sep(P)]), ACTIVE(ME),
      op('secret', { id: '' }),
      op('secret', { id: ME }),
      op('secret', { id: P }),
      S(P, 'aregoland_identity', ident(P)),
      op('secret', { id: P }),
      op('secret', { id: P }),
      S(P, 'aregoland_account_secret', ''),
      FULL(true),
      op('secret', { id: P }),
      FULL(false),
      S(Q, 'aregoland_identity', ''),
      op('secret', { id: Q }),
    ],
  },
];

// ── follow, forget, hide ────────────────────────────────────────────────────

const follow = (prev: string, next: string) => op('follow', { prev, next });
const FOLLOW: Scenario[] = [
  {
    name: 'the active entry follows the device',
    steps: [
      LIST([meta(ME, { deviceId: 'old' }), sep(P), meta(ME, { deviceId: 'old', name: 'Zweimal' })]), ACTIVE(ME),
      seed('aregoland_identities', [record(ME, { deviceIds: ['x', 'old', 'new', 'y'] })]),
      follow('', 'new'), follow('old', ''), follow('old', 'old'), follow('nope', 'new'),
      follow('old', 'new'),
      follow('new', 'newer'),
      ACTIVE(P),
      follow(P, 'p-new'),
    ],
  },
  { name: 'the active entry follows without a record', steps: [LIST([meta(ME)]), ACTIVE(ME), follow(ME, 'n'), ACTIVE(null), follow('n', 'm')] },
  { name: 'the active entry follows into a full store', steps: [LIST([meta(ME)]), ACTIVE(ME), FULL(true), follow(ME, 'n'), FULL(false)] },
];

const FORGET: Scenario[] = [
  {
    name: 'a profile forgotten here',
    steps: [
      LIST([meta(ME), sep(P), meta(Q)]), ACTIVE(ME),
      seed('aregoland_identities', [record(P), record(Q)]),
      seed(`aregoland_identity_keys_${P}`, keysOf(P)),
      seed(`aregoland_identity_session_token_${P}`, 'tok'),
      seed(`aregoland_identity_mls_pool_${P}`, '[]'),
      S(P, 'aregoland_identity', ident(P)),
      S(P, 'aregoland_theme', 'dark'),
      seed(`__p_${P}x__aregoland_theme`, 'kein Stand von P'),
      op('forget', { id: '' }),
      op('forget', { id: ME }),
      op('forget', { id: P }),
      op('forget', { id: Q, separated: false }),
      op('forget', { id: 'nie' }),
    ],
  },
];

const HIDDEN: Scenario[] = [
  {
    name: 'a profile hidden and shown',
    steps: [
      LIST([meta(ME), sep(P), sep(Q, { isHidden: 'ja' })]), ACTIVE(ME),
      seed('aregoland_identities', [record(P), record(R)]),
      S(P, 'aregoland_identity', ident(P)),
      op('hidden', { id: P, hidden: true }),
      op('hidden', { id: P, hidden: false }),
      op('hidden', { id: Q, hidden: true }),
      op('hidden', { id: ME, hidden: true }),
      op('hidden', { id: R, hidden: true }),
      op('hidden', { id: 'nie', hidden: false }),
      LIST([meta(ME), { id: P, aregolandId: P }]),
      op('hidden', { id: P, hidden: true }),
    ],
  },
];

// ── created and deleted ─────────────────────────────────────────────────────

const ok = (body: unknown = { al_id: 'AL-NEU' }) => ({ status: 200, body });
const create = (name: string, answers: unknown[]) => op('create', { name, answers });
const del = (id: string, answers: unknown[]) => op('delete', { id, answers });
const CREATE: Scenario[] = [
  {
    name: 'profiles created in place',
    steps: [
      LIST([meta(ME)]), ACTIVE(ME),
      create('  Verein  ', [ok()]),
      create('', [ok({ al_id: '  ' })]),
      create('Ohne', [ok('kein json')]),
      create('Text', [ok({ al_id: 5 })]),
      create('Abgelehnt', [{ status: 403, body: { error: 'device_not_verified' } }]),
      create('Netz', ['throw']),
    ],
  },
  {
    name: 'a profile created into a full store',
    steps: [
      LIST([meta(ME)]), ACTIVE(ME),
      FULL(true),
      create('Voll', [ok(), ok()]),
      create('Voll', [ok(), 'throw']),
      FULL(false),
    ],
  },
  {
    name: 'profiles deleted',
    steps: [
      LIST([meta(ME), sep(P, { deviceId: 'dev-P' }), sep(Q), meta(R)]), ACTIVE(ME),
      seed('aregoland_identities', [record(P), record(Q)]),
      S(P, 'aregoland_identity', ident(P)),
      S(Q, 'aregoland_identity', ident(Q)),
      del('nie', []),
      del(ME, []),
      del(P, [{ status: 500, body: {} }]),
      del(P, [{ status: 404, body: { error: 'other' } }]),
      del(P, [{ status: 404 }]),
      del(P, ['throw']),
      del(P, [ok({})]),
      del(Q, [{ status: 404, body: { error: 'target_not_linked' } }]),
      del(R, [ok({})]),
    ],
  },
];

export async function build() {
  return withRig('account-profiles-vectors-5460', [], async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const profiles = await import('../../../src/app/lib/profiles');
    const C = await import('../../../src/app/auth/crypto');
    const { getIdentity } = await import('../../../src/app/lib/identities/registry');
    const { readIdentityKeys } = await import('../../../src/app/lib/identities/keys');
    const { readLocal, listLocalKeys } = await import('../../../src/app/lib/local-store');
    const view = () => Object.fromEntries(listLocalKeys('').sort().map((k) => [k, readLocal(k)]));

    // The caller of the server paths: a main identity made inside the environment.
    const pair = await C.generateIdentityKeyPair();
    const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
    const caller = { deviceId: await C.deriveDeviceId(pair.publicKey), displayName: 'Ich', publicKeyJwk, privateKeyJwk, createdAt: T, keyMaterial: 'software', keyType: 'jwk' } as never;

    const g = globalThis as unknown as { fetch: unknown };
    const realFetch = g.fetch;
    let answers: unknown[] = [];
    let sent: unknown[] = [];
    g.fetch = async (url: unknown, init?: { method?: string; body?: unknown }) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null;
      sent.push({ url: String(url), method: init?.method ?? 'GET', body });
      const a = (answers.shift() ?? { status: 200, body: {} }) as 'throw' | { status: number; body?: unknown };
      if (a === 'throw') throw new TypeError('Failed to fetch');
      return new Response(a.body === undefined ? '' : typeof a.body === 'string' ? a.body : JSON.stringify(a.body), { status: a.status });
    };

    /** What the registry and the key store say about each profile the step reaches. */
    const facts = (): Record<string, unknown> => {
      let metas: Array<{ id: unknown }> = [];
      try { metas = [...profiles.listProfiles(), ...profiles.listOrphanProfileSnapshots()]; } catch { metas = profiles.listProfiles(); }
      const out: Record<string, unknown> = {};
      for (const m of metas) {
        const id = String(m.id);
        const rec = getIdentity(id);
        const keys = readIdentityKeys(id);
        out[id] = { record: rec ? j(rec) : null, keys: keys ? j(keys) : null };
      }
      return out;
    };

    const scenarios = await play(rig, [
      LISTS, AL_IDS, ...START, ...SYNC, ...STANDS, ...SWITCH, ...JOIN, ...MAIN, ...SECRET, ...FOLLOW, ...FORGET, ...HIDDEN, ...CREATE,
    ], (step) => {
      if (step.op === 'seed') {
        if (step.value === null) localStorage.removeItem(step.key as string);
        else localStorage.setItem(step.key as string, step.value as string);
        return true;
      }
      if (step.op === 'full') { rig.setFull(step.on === true); return true; }
      return false;
    }, async (step) => {
      answers = [...((step.answers as unknown[] | undefined) ?? [])];
      sent = [];
      const reach = step.op === 'sync' || step.op === 'ensure' || step.op === 'hidden' || step.op === 'follow';
      const input = reach ? { facts: facts() } : undefined;
      // Recorded on the step itself, so the store before stands even when the call throws.
      step.before = view();
      // The store's own key order (the stands and moves are read in it).
      step.keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k): k is string => k !== null);
      let ret: unknown;
      try {
        switch (step.op) {
          case 'list': ret = profiles.listProfiles(); break;
          case 'alId': ret = profiles.getProfileAlId(step.id as string); break;
          case 'ensure': ret = profiles.ensureProfilesInitialized(step.current as string | null); break;
          case 'sync': profiles.syncIdentityRegistry(); ret = null; break;
          case 'stands': ret = { ids: profiles.listProfileStandIds(), orphans: profiles.listOrphanProfileSnapshots() }; break;
          case 'switch': profiles.switchProfile(step.target as string); ret = null; break;
          case 'join':
            // The joined profile as text too: the file sorts object members, the store keeps their order.
            step.pText = j(step.p);
            ret = profiles.placeJoinedProfile(step.p as never);
            break;
          case 'main': ret = profiles.putAwayMainIdentity(); break;
          case 'secret': ret = profiles.ensureProfileAccountSecret(step.id as string, () => 'made-secret'); break;
          case 'follow': ret = profiles.followActiveProfileDevice(step.prev as string, step.next as string); break;
          case 'forget':
            if (step.separated === undefined) profiles.forgetProfileHere(step.id as string);
            else profiles.forgetProfileHere(step.id as string, step.separated as boolean);
            ret = null;
            break;
          case 'hidden': profiles.setProfileHidden(step.id as string, step.hidden as boolean); ret = null; break;
          case 'create': ret = await profiles.createSeparatedProfile(step.name as string, 'eudi-h', caller); break;
          case 'delete': await profiles.deleteProfile(step.id as string, 'eudi-h', caller); ret = null; break;
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      } catch (e) {
        if (e instanceof Error && e.message.startsWith('people vectors:')) throw e;
        ret = { throws: (e as Error).name, message: (e as Error).message };
      }
      await new Promise((res) => setTimeout(res, 20));
      return { ...(input ? { in: input } : {}), ret: ret === undefined ? null : j(ret), extra: { view: view(), sent } };
    });
    g.fetch = realFetch;
    return { about: 'the profiles — the list as read, a profile\'s AL-ID, the start, the identity registry and key store following the profiles, the put-away stands and orphans, a switch, a profile joined, the main identity put away, a profile\'s account secret, the active entry following its device, a profile forgotten, hidden, created and deleted (card 2; cover 4455 piece 5460)', scenarios };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const problems: string[] = [];
  const has = (op: string, f: (s: Record<string, unknown>) => boolean, what: string) => { if (!steps.some((s) => s.op === op && f(s))) problems.push(`account-profiles: ${what}`); };
  const thrown = (s: Record<string, unknown>, m: string) => typeof s.ret === 'string' && s.ret.includes(`"message":"${m}"`);
  has('list', (s) => typeof s.ret === 'string' && s.ret.includes('"deviceId":"X1"'), 'no old field was moved');
  has('ensure', (s) => typeof s.ret === 'string' && s.ret.includes('Persönlich'), 'no legacy entry');
  has('sync', (s) => j((s.view as Record<string, unknown>)?.aregoland_identities ?? '').includes('Pia'), 'no record from a stand');
  has('stands', (s) => typeof s.ret === 'string' && s.ret.includes('Gefundenes Profil'), 'no orphan without a name');
  has('stands', (s) => thrown(s, "name.trim is not a function"), 'no orphan name that is no text');
  has('switch', (s) => thrown(s, 'unknown_profile'), 'no unknown target');
  has('switch', (s) => thrown(s, 'profile_storage_full'), 'no full switch');
  has('join', (s) => s.ret === 'true', 'no profile joined');
  has('create', (s) => thrown(s, 'server_separate_failed'), 'no refused create');
  has('delete', (s) => thrown(s, 'server_unlink_failed'), 'no refused delete');
  has('delete', (s) => thrown(s, 'cannot_delete_active_profile'), 'no active delete');
  return problems;
}
