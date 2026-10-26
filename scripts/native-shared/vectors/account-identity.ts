/**
 * Account identity vectors (N2, 3642 second part of card 2; card 2 „Identität",
 * 2.7.x „Geräte"): the stored identity record and its rules as the web app runs
 * them, written by the web app's own functions in `src/app/auth/identity.ts` —
 *
 *   * `loadIdentity` over every shape the key can hold (the legacy
 *     `aregolandId` lift, a stub without a device id, the device id as a name,
 *     `isMainDevice` from the election, member order, broken JSON);
 *   * `createIdentity` (the record a new software identity is stored as);
 *   * the guardian fields in the record (`setKindStatus`, `removeVerwalter`,
 *     `setVerwalterConfirmed`, the readers) over good and broken records;
 *   * the display name (`setOwnDisplayName`, `clearOwnDisplayName`);
 *   * the AL-ID mirror, the own device name, the EUDI anchor's local half;
 *   * the main-device election — the pure rules over device lists and the
 *     cached choice a registry answer leaves (`listLinkedDevices`), and
 *     `resolveCloudDeviceMode`;
 *   * linking this device under an anchor (`addThisDeviceToEudi`) and the
 *     staged link (`resumeStagedLink`, `discardStagedLink`) with the server's
 *     answers stood in by a `fetch` of this file.
 *
 * After every step: the answer, the events the page heard, the child lock's
 * session flag and the exact stored strings of every key involved. Records
 * leave as TEXT (`JSON.stringify`) where their member order matters — this
 * file sorts object members.
 *
 * Built in a process of its own (`isolated.ts`): it drives module state
 * (session token, the child lock's flag, the registry caches).
 *
 * Since 3642 (card 2 part 2) these functions are adapters over the core's
 * account card (`identity` part, start module), so writing this file runs the
 * core — and the committed file is the web app's behaviour from before the
 * switch, which the core must keep (`core/tests/vectors_account_identity.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;

const KEYS = [
  'aregoland_identity',
  'aregoland_identity_link_staged',
  'aregoland_elected_main_device',
  'aregoland_own_device_order',
  'aregoland_al_id',
  'aregoland_own_device_name',
  'aregoland_eudi_hash',
  'aregoland_fsk',
  'aregoland_device_trusted',
] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

/** The server as `fetch` sees it in one step: path → [status, body] or 'drop' (no answer). */
type Answers = Record<string, [number, unknown] | 'drop'>;
let answers: Answers = {};
const asked: string[] = [];
function installFetch(): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const p = url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '');
    const key = Object.keys(answers).find((k) => p === k || p.startsWith(`${k}/`));
    asked.push(p);
    const a = key ? answers[key] : undefined;
    if (!a || a === 'drop') throw new TypeError('fetch failed');
    return new Response(JSON.stringify(a[1]), { status: a[0], headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return () => { globalThis.fetch = real; };
}

const events: Array<{ type: string; detail?: unknown }> = [];
function installEvents(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.dispatchEvent;
  g.dispatchEvent = (e: Event & { detail?: unknown }) => {
    events.push(e.detail === undefined ? { type: e.type } : { type: e.type, detail: e.detail });
    return true;
  };
  return () => { g.dispatchEvent = had; };
}

// ── device ids and records ──────────────────────────────────────────────────
const ME = '0123456789abcdef01234567';
const OTHER = 'fedcba9876543210fedcba98';
const THIRD = 'aaaabbbbccccddddeeeeffff';
const G1 = '111111111111111111111111';
const G2 = '222222222222222222222222';
const G3 = '333333333333333333333333';
const JWK = '{"kty":"EC","crv":"P-256","x":"AAAA","y":"BBBB","ext":true}';
const rec = (extra = '') => `{"deviceId":"${ME}","displayName":"Ada","publicKeyJwk":${JWK},"createdAt":"2026-01-01T00:00:00.000Z","keyMaterial":"software","keyType":"jwk"${extra}}`;

const row = (id: string, created: string, extra: Record<string, unknown> = {}) =>
  ({ device_id: id, is_separated: false, created_at: created, last_seen_at: created, ...extra });
const dev = (deviceId: string, createdAt: unknown, extra: Record<string, unknown> = {}) =>
  ({ deviceId, isSeparated: false, createdAt, ...extra });

const existing = (extra: Record<string, unknown> = {}) => ({
  deviceId: OTHER, alId: null, fskLevel: 12, profile: { displayName: 'Cleo' },
  isChild: false, guardianIds: [], callsEnabled: true, maxCallParticipants: 2, ...extra,
});

const BROKEN = ['', 'null', '0', '5', 'true', '[1,2]', '"text"', 'kaputt', '{', '{}', '{"deviceId":""}', '{"deviceId":5}', '{"deviceId":null}'];

const SCENARIOS: Scenario[] = [
  {
    name: 'load-every-shape',
    steps: [
      { op: 'load' },
      ...BROKEN.flatMap((value) => [{ op: 'raw', key: 'aregoland_identity', value }, { op: 'load' }]),
      { op: 'raw', key: 'aregoland_identity', value: rec() },
      { op: 'load' },
      // 376: the legacy member is lifted once and written back.
      { op: 'raw', key: 'aregoland_identity', value: `{"aregolandId":"${ME}","displayName":"Ada","publicKeyJwk":${JWK},"createdAt":"2026-01-01T00:00:00.000Z"}` },
      { op: 'load' },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_identity', value: `{"deviceId":"","aregolandId":"${ME}","b":1}` },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_identity', value: '{"aregolandId":5}' },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_identity', value: `["${ME}"]` },
      { op: 'load' },
      // 961: a device id as the name is taken out once.
      { op: 'raw', key: 'aregoland_identity', value: rec().replace('"Ada"', `"${ME}"`) },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_identity', value: rec().replace('"Ada"', '" 0123456789AB "') },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_identity', value: rec().replace('"Ada"', '"AC-12-34"') },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_identity', value: rec().replace('"Ada"', '"AC-1234"') },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_identity', value: rec().replace('"Ada"', '5') },
      { op: 'load' },
      // 717: isMainDevice is computed, any stored value is replaced in place.
      { op: 'raw', key: 'aregoland_identity', value: rec(',"isMainDevice":"ja","z":1').replace('{"deviceId"', '{"isMainDevice":false,"deviceId"') },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_elected_main_device', value: OTHER },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_elected_main_device', value: ME },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_elected_main_device', value: '' },
      { op: 'load' },
      // JavaScript's member order, repeated names, escapes and lone halves.
      { op: 'raw', key: 'aregoland_identity', value: `{"b":1,"2":"x","deviceId":"${ME}","1":true,"deviceId":"${OTHER}","s":"\\ud83d","t":"😀\\u2028","n":1e21,"m":-0}` },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_identity', value: ` \n{"deviceId":"${ME}","displayName":"\\u0041da"}\t` },
      { op: 'load' },
    ],
  },
  {
    name: 'create',
    steps: [
      { op: 'create', name: '  Ada  ', now: T0 },
      { op: 'load' },
      { op: 'create', name: '', now: T0 + MIN },
      { op: 'create', name: '\u00a0\u2028', now: T0 + 2 * MIN },
      // createIdentity keeps a typed device id (only the link path drops it).
      { op: 'create', name: ME, now: T0 + 3 * MIN },
      { op: 'load' },
    ],
  },
  {
    name: 'guardians',
    steps: [
      { op: 'verwalter' }, { op: 'confirmed' }, { op: 'confirmedByServer' }, { op: 'wasEver', id: G1 },
      { op: 'setKind', id: G1 }, { op: 'setConfirmed', value: true }, { op: 'removeVerwalter', id: G1 },
      { op: 'raw', key: 'aregoland_identity', value: rec(',"guardian_confirmed":false') },
      { op: 'confirmed' }, { op: 'confirmedByServer' },
      { op: 'setKind', id: G1 },
      { op: 'confirmed' }, { op: 'confirmedByServer' },
      { op: 'setKind', id: G1 },
      { op: 'setKind', id: G2 },
      { op: 'setKind', id: G3 },
      { op: 'verwalter' }, { op: 'wasEver', id: G3 }, { op: 'wasEver', id: '' }, { op: 'wasEver', id: THIRD },
      { op: 'setConfirmed', value: true }, { op: 'setConfirmed', value: true }, { op: 'confirmedByServer' },
      { op: 'setConfirmed', value: false }, { op: 'confirmed' },
      { op: 'removeVerwalter', id: G1 },
      { op: 'removeVerwalter', id: THIRD },
      { op: 'removeVerwalter', id: G2 },
      { op: 'verwalter' }, { op: 'wasEver', id: G1 }, { op: 'wasEver', id: G2 },
      { op: 'setKind', id: '' },
      { op: 'raw', key: 'aregoland_identity', value: `{"deviceId":"${ME}","guardians":"${G1}","guardians_seen":[1,"${G2}"],"is_child":"no"}` },
      { op: 'verwalter' }, { op: 'wasEver', id: G1 }, { op: 'wasEver', id: G2 },
      { op: 'setKind', id: G1 },
      { op: 'raw', key: 'aregoland_identity', value: `{"deviceId":"${ME}","guardians":[5,null,"${G1}"]}` },
      { op: 'verwalter' }, { op: 'setKind', id: G2 }, { op: 'removeVerwalter', id: G1 },
      ...['kaputt', '', 'null', '"s"', '5', `["${G1}"]`, '{}'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_identity', value },
        { op: 'verwalter' }, { op: 'confirmed' }, { op: 'confirmedByServer' }, { op: 'wasEver', id: G1 },
        { op: 'setConfirmed', value: true },
        { op: 'setKind', id: G1 },
        { op: 'removeVerwalter', id: G1 },
        { op: 'unsavedReset' },
      ]),
      { op: 'raw', key: 'aregoland_identity', value: null },
      { op: 'confirmed' }, { op: 'confirmedByServer' }, { op: 'wasEver', id: G1 },
    ],
  },
  {
    name: 'display-name',
    steps: [
      { op: 'setName', name: 'Bob' },
      { op: 'clearName' },
      { op: 'raw', key: 'aregoland_identity', value: rec() },
      { op: 'setName', name: '  Bob  ' },
      { op: 'setName', name: ' \t ' },
      { op: 'setName', name: null },
      { op: 'clearName' },
      { op: 'clearName' },
      { op: 'raw', key: 'aregoland_identity', value: `{"deviceId":"${ME}"}` },
      { op: 'clearName' },
      ...['kaputt', 'null', '"s"', '5', '[1]', '{}'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_identity', value },
        { op: 'setName', name: 'Cleo' },
        { op: 'raw', key: 'aregoland_identity', value },
        { op: 'clearName' },
      ]),
    ],
  },
  {
    name: 'small-records',
    steps: [
      { op: 'alId' },
      { op: 'saveAlId', value: 'AL-1' },
      { op: 'saveAlId', value: 'AL-1' },
      { op: 'alId' },
      { op: 'saveAlId', value: '  ' },
      { op: 'saveAlId', value: 5 },
      { op: 'saveAlId', value: null },
      { op: 'saveAlId', value: ' AL-2 ' },
      { op: 'alId' },
      { op: 'raw', key: 'aregoland_al_id', value: ' \n' },
      { op: 'alId' },
      { op: 'deviceName' },
      { op: 'setDeviceName', name: '  Laptop ' },
      { op: 'deviceName' },
      { op: 'setDeviceName', name: '' },
      { op: 'setDeviceName', name: null },
      { op: 'raw', key: 'aregoland_own_device_name', value: '   ' },
      { op: 'deviceName' },
      { op: 'raw', key: 'aregoland_own_device_name', value: ' Tablet\u3000' },
      { op: 'deviceName' },
      { op: 'eudi' },
      { op: 'register', hash: '  ', server: { '/eudi/register': [200, { ok: true }] } },
      { op: 'register', hash: ' H-anker-1 ', server: { '/eudi/register': [200, { ok: true }] } },
      { op: 'eudi' },
      { op: 'raw', key: 'aregoland_identity', value: rec() },
      { op: 'register', hash: 'H-anker-2', server: { '/eudi/register': [409, { error: 'taken' }] } },
      { op: 'register', hash: 'H-anker-2', server: {} },
      { op: 'eudi' },
    ],
  },
  {
    name: 'election',
    steps: [
      { op: 'elect', devices: [] },
      { op: 'elect', devices: [dev(ME, '2026-01-02T00:00:00.000Z', { isSeparated: true }), dev(OTHER, '2026-01-01T00:00:00.000Z', { isStorageDevice: true })] },
      { op: 'elect', devices: [dev(OTHER, '2026-01-02T00:00:00.000Z'), dev(ME, '2026-01-02T00:00:00.000Z'), dev(THIRD, '2026-01-03T00:00:00Z')] },
      { op: 'elect', devices: [dev(OTHER, '2026-01-02T01:00:00+02:00'), dev(ME, '2026-01-01T23:30:00Z'), dev(THIRD, '2026-01-01')] },
      { op: 'elect', devices: [dev(OTHER, 'kaputt'), dev(ME, undefined), dev(THIRD, '2026-01-01T00:00:00.000Z')] },
      { op: 'elect', devices: [dev(THIRD, 'kaputt'), dev(ME, null), dev(OTHER, '')] },
      { op: 'elect', devices: [dev(THIRD, '1970-01-01T00:00:00.000Z'), dev(OTHER, '1969-12-31T23:59:59.999Z')] },
      { op: 'elect', devices: [{ isSeparated: false, createdAt: '2025-01-01' }, dev(ME, '2026-01-01')] },
      { op: 'order', devices: [] },
      { op: 'order', devices: [dev(OTHER, '2026-01-02T00:00:00.000Z'), dev(ME, '2026-01-02T00:00:00.000Z'), dev(THIRD, '2026-01-01T00:00:00Z'), dev(G1, '2025-01-01', { isSeparated: 1 }), dev(G2, '2025-01-01', { isStorageDevice: 'ja' })] },
      { op: 'order', devices: [dev(THIRD, 'kaputt'), dev(ME, '2026-01-01T00:00:00.000Z'), dev(OTHER, 'kaputt'), dev(G1, '1970-01-01T00:00:00.000Z')] },
      { op: 'orderCached' }, { op: 'elected' },
      ...['kaputt', '[1,"a",null,"b"]', '{"a":1}', '"x"', '[]'].flatMap((value) => [{ op: 'raw', key: 'aregoland_own_device_order', value }, { op: 'orderCached' }]),
      { op: 'raw', key: 'aregoland_own_device_order', value: null },
      // A registry answer leaves the choice — only when it names this device.
      { op: 'raw', key: 'aregoland_identity', value: rec() },
      { op: 'raw', key: 'aregoland_eudi_hash', value: 'H-anker' },
      { op: 'token', token: 'tok-1' },
      { op: 'list', server: { '/identity/list': [200, { linked_identities: [row(OTHER, '2026-01-01T00:00:00.000Z'), row(THIRD, '2025-01-01T00:00:00.000Z')] }] } },
      { op: 'list', server: { '/identity/list': [200, { linked_identities: [row(ME, '2026-01-02T00:00:00.000Z'), row(OTHER, '2026-01-01T00:00:00.000Z'), row(THIRD, '2025-01-01T00:00:00.000Z', { is_separated: true })] }] } },
      { op: 'load' },
      { op: 'list', server: { '/identity/list': [200, { linked_identities: [row(ME, '2026-01-02T00:00:00.000Z'), row(OTHER, '2026-01-01T00:00:00.000Z'), row(G1, '2026-01-03T00:00:00.000Z')] }] } },
      { op: 'list', server: { '/identity/list': [200, { linked_identities: [row(ME, '2026-01-02T00:00:00.000Z'), row(OTHER, '2026-01-03T00:00:00.000Z', { is_storage_device: true })] }] } },
      { op: 'load' },
      { op: 'list', server: { '/identity/list': [200, { linked_identities: [row(ME, '2026-01-02T00:00:00.000Z', { is_separated: true, profile_root: ME }), row(OTHER, '2026-01-01T00:00:00.000Z')] }] } },
      { op: 'list', server: { '/identity/list': [200, { linked_identities: [] }] } },
      { op: 'list', server: { '/identity/list': [500, {}] } },
      { op: 'list', server: { '/identity/list': [200, { linked_identities: [row(ME, '2026-01-02T00:00:00.000Z', { is_storage_device: true })] }] } },
      { op: 'list', server: { '/identity/list': [200, { linked_identities: [row(ME, '2026-01-02T00:00:00.000Z', { is_storage_device: true }), row(OTHER, '2027-01-01T00:00:00.000Z')] }] } },
      { op: 'orderCached' }, { op: 'elected' },
      // resolveCloudDeviceMode.
      { op: 'cloudMode', device: dev(THIRD, '', { cloudDeviceMode: 'storage' }) },
      { op: 'cloudMode', device: dev(OTHER, '', { cloudDeviceMode: 'mirror' }) },
      { op: 'cloudMode', device: dev(THIRD, '', { cloudDeviceMode: 'other', isStorageDevice: true }) },
      { op: 'cloudMode', device: dev(OTHER, '') },
      { op: 'cloudMode', device: dev(ME, '') },
      { op: 'raw', key: 'aregoland_elected_main_device', value: null },
      { op: 'cloudMode', device: dev(ME, '') },
      { op: 'cloudMode', device: dev(OTHER, '') },
      { op: 'cloudMode', device: { isSeparated: false } },
      { op: 'raw', key: 'aregoland_identity', value: null },
      { op: 'cloudMode', device: dev(ME, '') },
      { op: 'cloudMode', device: { isSeparated: false } },
      { op: 'raw', key: 'aregoland_identity', value: `{"aregolandId":"${ME}","displayName":"${OTHER}"}` },
      { op: 'cloudMode', device: dev(ME, '') },
      { op: 'raw', key: 'aregoland_identity', value: `{"aregolandId":"${ME}","displayName":"${OTHER}"}` },
      { op: 'raw', key: 'aregoland_elected_main_device', value: OTHER },
      { op: 'cloudMode', device: dev(ME, '') },
    ],
  },
  {
    name: 'link-and-staged',
    steps: [
      { op: 'raw', key: 'aregoland_guardian_anchors', value: `[{"id":"${G1}","updatedAt":"2026-01-01T00:00:00.000Z"}]` },
      // A first device of an account: no identity before; a child with two
      // claimed guardians, one of them anchored here.
      {
        op: 'link', hash: ' H-kind ', now: T0, deviceName: 'Mein Handy',
        existing: existing({ isChild: true, guardianIds: [G1, G2], profile: { displayName: '  Kim  ' } }),
        server: { '/identity/link': [200, { linked_identities: [{ device_id: '@new', is_separated: false, created_at: 'x', last_seen_at: 'x', eudi_verified: false }] }] },
      },
      { op: 'load' }, { op: 'verwalter' },
      // The server says no: nothing replaced, the name comes back.
      { op: 'raw', key: 'aregoland_own_device_name', value: 'Altes Handy' },
      { op: 'link', hash: 'H-zwei', now: T0 + MIN, existing: existing(), server: { '/identity/link': [500, { error: 'x' }] } },
      // No answer: the staged identity stays for the next try.
      { op: 'link', hash: 'H-drei', now: T0 + 2 * MIN, existing: existing({ profile: { displayName: ME } }), server: { '/identity/link': 'drop' } },
      { op: 'raw', key: 'aregoland_own_device_name', value: null },
      { op: 'link', hash: 'H-drei', now: T0 + 3 * MIN, existing: existing({ profile: { displayName: ME } }), server: { '/identity/link': 'drop' } },
      // The same anchor again: the staged identity is used, not a new one.
      { op: 'link', hash: 'H-drei', now: T0 + 4 * MIN, existing: existing({ profile: { displayName: 'Dora' }, isChild: true, guardianIds: [G2] }), server: { '/identity/link': [200, {}] } },
      { op: 'load' }, { op: 'verwalter' },
      // A staged link of another anchor: the server never took it.
      { op: 'link', hash: 'H-vier', now: T0 + 5 * MIN, existing: existing(), server: { '/identity/link': 'drop' } },
      { op: 'resume', now: T0 + 6 * MIN, server: { '/whoami': [404, {}] } },
      { op: 'resume', now: T0 + 6 * MIN, server: { '/whoami': [500, {}] } },
      { op: 'resume', now: T0 + 6 * MIN, server: { '/whoami': [200, {}], '/eudi/recover': [429, {}] } },
      { op: 'discard' },
      { op: 'resume', now: T0 + 7 * MIN, server: {} },
      // Staged, then adopted at the next start.
      { op: 'link', hash: 'H-fuenf', now: T0 + 8 * MIN, existing: existing(), server: { '/identity/link': 'drop' } },
      { op: 'resume', now: T0 + 9 * MIN, server: { '/whoami': [200, {}], '/eudi/recover': [200, { found: true, device_id: OTHER, fsk_level: 16, profile: { displayName: 'Eva' }, is_child: true, guardian_1: G1, guardian_2: null }] } },
      { op: 'load' }, { op: 'verwalter' },
      // A staged link of another anchor that the server holds: finished first.
      { op: 'link', hash: 'H-sechs', now: T0 + 10 * MIN, existing: existing(), server: { '/identity/link': 'drop' } },
      { op: 'link', hash: 'H-sieben', now: T0 + 11 * MIN, existing: existing(), server: { '/whoami': [200, {}], '/eudi/recover': [200, { found: true, device_id: OTHER, fsk_level: 0, profile: null }], '/identity/link': [200, {}] } },
      { op: 'load' },
      // Broken staged records are dropped when read.
      ...['kaputt', 'null', '{"hash":"H","identity":{"deviceId":5,"publicKeyJwk":{}}}', '{"hash":5,"identity":{"deviceId":"x","publicKeyJwk":{}}}', '{"hash":"H","identity":{"deviceId":"x","publicKeyJwk":0}}', '{"hash":"H","identity":"x"}'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_identity_link_staged', value },
        { op: 'resume', now: T0 + 12 * MIN, server: {} },
      ]),
      { op: 'raw', key: 'aregoland_identity_link_staged', value: `{"identity":{"deviceId":"${THIRD}","publicKeyJwk":{"kty":"EC"},"keyType":"android-keystore","keystoreAlias":"alias-1"},"attestationChain":"nein","hash":"H-acht","z":1}` },
      { op: 'resume', now: T0 + 13 * MIN, server: { '/whoami': [200, {}], '/eudi/recover': [200, { found: true, device_id: OTHER, fsk_level: 6, profile: { displayName: 'Fay' } }] } },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_identity_link_staged', value: `{"hash":"H-neun","identity":{"deviceId":"${THIRD}","publicKeyJwk":{"kty":"EC"},"keyType":"android-keystore","keystoreAlias":"alias-2"},"attestationChain":["c1","c2"]}` },
      { op: 'discard' },
      { op: 'discard' },
    ],
  },
];

export async function build() {
  const env = installEnv('account-identity-vectors-3642');
  const restoreClock = installClock();
  const restoreFetch = installFetch();
  const restoreEvents = installEvents();
  try {
    const I = await import('../../../src/app/auth/identity');
    const lock = await import('../../../src/app/lib/child-lock');
    const token = await import('../../../src/app/auth/session-token');

    const stored = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const text = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      lock.setChildStatusUnsaved(false);
      token.clearSessionToken();
      const out = [];
      for (const step of sc.steps) {
        if (typeof step.now === 'number') clock = step.now;
        answers = (step.server as Answers | undefined) ?? {};
        asked.length = 0;
        events.length = 0;
        let ret: unknown = null;
        let error: string | null = null;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, step.value as string);
              break;
            case 'load': ret = text(I.loadIdentity()); break;
            case 'create': ret = text(await I.createIdentity(step.name as string)); break;
            case 'verwalter': ret = text(I.getVerwalter()); break;
            case 'confirmed': ret = I.hasConfirmedVerwalter(); break;
            case 'confirmedByServer': ret = I.isVerwalterConfirmedByServer(); break;
            case 'wasEver': ret = I.wasEverVerwalter(step.id as string); break;
            case 'setConfirmed': I.setVerwalterConfirmed(step.value as boolean); break;
            case 'setKind': ret = I.setKindStatus(step.id as string); break;
            case 'removeVerwalter': I.removeVerwalter(step.id as string); break;
            case 'unsavedReset': lock.setChildStatusUnsaved(false); break;
            case 'setName': I.setOwnDisplayName(step.name as string); break;
            case 'clearName': I.clearOwnDisplayName(); break;
            case 'alId': ret = I.loadAlId(); break;
            case 'saveAlId': I.saveAlId(step.value); break;
            case 'deviceName': ret = { name: I.getOwnDeviceName(), fallback: I.defaultDeviceName() }; break;
            case 'setDeviceName': I.setOwnDeviceName(step.name as string); break;
            case 'eudi': ret = I.getEudiHash(); break;
            case 'register': await I.registerEudiHash(step.hash as string); break;
            case 'elect': ret = I.electMainDeviceId(step.devices as never); break;
            case 'order': ret = I.ownDeviceOrder(step.devices as never); break;
            case 'orderCached': ret = I.getOwnDeviceOrder(); break;
            case 'elected': ret = I.getElectedMainDeviceId(); break;
            case 'token': token.setSessionToken(step.token as string); break;
            case 'list': ret = await I.listLinkedDevices(); break;
            case 'cloudMode': ret = I.resolveCloudDeviceMode(step.device as never); break;
            case 'link': {
              // The server's echo of the new device carries its id (`@new`).
              const realFetch = globalThis.fetch;
              globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
                const r = await realFetch(input, init);
                const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
                if (url.includes('/identity/link') && r.ok) {
                  const body = JSON.parse(init?.body as string) as { device_id: string };
                  const data = await r.clone().json() as { linked_identities?: Array<{ device_id: string }> };
                  for (const d of data.linked_identities ?? []) if (d.device_id === '@new') d.device_id = body.device_id;
                  return new Response(JSON.stringify(data), { status: r.status, headers: { 'Content-Type': 'application/json' } });
                }
                return r;
              }) as typeof fetch;
              try {
                ret = text(await I.addThisDeviceToEudi(step.hash as string, step.existing as never, step.deviceName as string | undefined));
              } finally {
                globalThis.fetch = realFetch;
              }
              break;
            }
            case 'resume': ret = await I.resumeStagedLink(); break;
            case 'discard': I.discardStagedLink(); break;
            default: throw new Error(`account-identity vectors: no op ${step.op}`);
          }
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
        }
        out.push({
          ...step,
          ret: ret === undefined ? null : ret,
          error,
          asked: [...asked],
          events: [...events],
          after: { store: stored(), childUnsaved: lock.isChildStatusUnsaved() },
        });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    localStorage.clear();
    lock.setChildStatusUnsaved(false);
    token.clearSessionToken();
    return { about: 'the stored identity record and its rules, the election, the staged link (card 2, 3642)', scenarios };
  } finally {
    restoreEvents();
    restoreFetch();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('account-identity: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (!steps.some((s) => s.op === 'link' && s.error === null)) problems.push('account-identity: no link went through');
  if (!steps.some((s) => s.op === 'resume' && s.ret === 'adopted')) problems.push('account-identity: no staged link was adopted');
  return problems;
}
