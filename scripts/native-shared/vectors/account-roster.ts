/**
 * Account device roster vectors (N2, 3642o, card 2 rest part 3, 3906c): the
 * own account's device list `aregoland_account_devices` and its rules as the
 * web app runs them, written by the web app's own functions in
 * `src/app/lib/account-devices.ts` and `src/app/lib/device-profile.ts` —
 *
 *   * reading the list (past the catch-up shelf on purpose, 1409z) over every
 *     shape the key can hold;
 *   * this device's own entry (`ensureSelf`, `announceSelfDevice`): built from
 *     the identity and the own profile, re-stamped only on a real change;
 *   * a received entry (`mergeDevice`): self-certification, the future stamp,
 *     the two lanes (core by `updatedAt`, profile by `profileAt`), the kept
 *     certificates and bundle, the own profile and device name mirrored;
 *   * the own profile (`refreshOwnDeviceProfile`, `getOwnDeviceProfile`,
 *     `sanitizeDeviceProfile`, the numbered name suggestion);
 *   * renaming (`renameAccountDevice`, `applyPeerDeviceName`), forgetting
 *     (`forgetAccountDevice`, `recordPairedAccountDevice`), pruning against the
 *     registry (`pruneUnlinked`) and counting (`ownAccountDeviceCount`);
 *   * the share stamp (`getShareUpdatedAt`, strictly rising, 1531s);
 *   * the device list's labels (`resolveDeviceLabels`: by id, „Device N" for
 *     one without a name, a second equal name numbered), whether a profile
 *     shows anything (`hasDeviceProfile`) and this device's kind from the
 *     browser's user agent (`detectDeviceKind`) — added in 5461.
 *
 * After every step: the answer, whether it threw, the events the page heard
 * and the exact stored strings of every key involved. Built in a process of
 * its own (`isolated.ts`). Since 3906c these functions are adapters over the
 * core's account card (part `roster`, start module): the committed file is the
 * web app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_roster.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;
const iso = (t: number) => new Date(t).toISOString();

const K0 = { id: 'b57a6da772ba97ca36a7c4a6', jwk: {"kty": "EC", "crv": "P-256", "x": "ikDuEfH1wIVukQVBsgqXnM4S-spgxKTZoHSArj9F4_A", "y": "oyk9QzaK2lkX-wGSbBL3GB_FwxIE8qZit9zS3_DMqhY", "ext": true} };
const K1 = { id: '76440e38104750fdf8c41a14', jwk: {"kty": "EC", "crv": "P-256", "x": "7ltNOiShB7F8uCWOqe5nzHTHz6mP5pBt_ryCHl2Lt7g", "y": "HKjJhbx6_gSq9oE6PjAnRlZDK9L17mLVwN8ShrIGiwA", "ext": true} };
const K2 = { id: '27ef52af6ed664300ad1f49a', jwk: {"kty": "EC", "crv": "P-256", "x": "L8PJ2S6bTn2GZXtehJykKIdB0szzxdRSihmFDcx41aA", "y": "hjsKGIfGo062yPEol1DYskFgNTUUV1Uip6fvng0OE0U", "ext": true} };
const K3 = { id: '5a7dadbd7ea08a21a4670aba', jwk: {"kty": "EC", "crv": "P-256", "x": "DGzOzeUsvxwxguM7A5y4LmHeaV4taX9rFPpdyjHxBQY", "y": "yVQerDlDEVdPvNF7vr7eeaLlAYmw-fhQEOWva5zGI0M", "ext": true} };

const KEYS = [
  'aregoland_account_devices',
  'aregoland_account_devices_share_at',
  'aregoland_own_device_profile',
  'aregoland_own_device_name',
  'aregoland_identity',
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

type Answers = Record<string, [number, unknown] | 'drop'>;
let answers: Answers = {};
function installFetch(): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const p = url.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '');
    const key = Object.keys(answers).find((k) => p === k || p.startsWith(`${k}/`));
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

const identity = (k: { id: string; jwk: unknown }, extra = '') =>
  `{"deviceId":"${k.id}","displayName":"Ada","publicKeyJwk":${JSON.stringify(k.jwk)},"createdAt":"2026-01-01T00:00:00.000Z","keyMaterial":"software","keyType":"jwk"${extra}}`;
const dev = (k: { id: string; jwk: unknown }, updatedAt: string, extra: Record<string, unknown> = {}) =>
  ({ deviceId: k.id, publicKeyJwk: k.jwk, isMain: false, updatedAt, ...extra });
const row = (id: string, extra: Record<string, unknown> = {}) =>
  ({ device_id: id, is_separated: false, created_at: '2026-01-01T00:00:00.000Z', last_seen_at: '2026-01-01T00:00:00.000Z', ...extra });
const listed = (...rows: unknown[]) => ({ '/identity/list': [200, { linked_identities: rows }] as [number, unknown] });

const SHAPES: Array<string | null> = [null, '', 'kaputt', 'null', '5', '"s"', '[]', '[1,{"deviceId":"x"}]', '{}', '{"a":null}', '{"b":1,"2":{"deviceId":"z"},"a":{"deviceId":"y"}}'];

const SCENARIOS: Scenario[] = [
  {
    name: 'read-every-shape',
    steps: [
      ...SHAPES.flatMap((value) => [{ op: 'raw', key: 'aregoland_account_devices', value }, { op: 'list' }]),
      ...[null, '', 'kaputt', 'null', '[]', '{"name":" Mein \\u0007 Handy\\t ","kind":"ios","shell":"app","appVersion":"1.2","profileAt":"2026-01-01T00:00:00.000Z"}',
        '{"name":"x","profileAt":"kaputt"}', '{"name":"x"}', `{"name":"x","profileAt":"${iso(T0 + 11 * MIN)}"}`, `{"name":"x","profileAt":"${iso(T0 + 9 * MIN)}"}`,
        `{"name":"${'n'.repeat(70)}","kind":"toaster","shell":"web","appVersion":"${'v'.repeat(50)}","profileAt":"2026-01-01T00:00:00.000Z"}`,
        '{"name":5,"kind":5,"appVersion":["1"],"profileAt":"2026-01-01T00:00:00.000Z"}',
        '{"name":"\\u00a0\\u2028A\\u3000\\ufeffB\\u0085","profileAt":"2026-01-01T00:00:00Z"}'].flatMap((value) => [{ op: 'raw', key: 'aregoland_own_device_profile', value }, { op: 'ownProfile' }]),
      { op: 'shareAt' }, { op: 'shareAt' },
      { op: 'raw', key: 'aregoland_account_devices_share_at', value: '' }, { op: 'shareAt', now: T0 + MIN },
    ],
  },
  {
    name: 'self-entry',
    steps: [
      { op: 'ensure' },
      { op: 'raw', key: 'aregoland_identity', value: identity(K0) },
      { op: 'ensure' }, { op: 'list' }, { op: 'ensure', now: T0 + MIN }, { op: 'announce' }, { op: 'announce' },
      { op: 'raw', key: 'aregoland_own_device_profile', value: '{"name":"Laptop","kind":"linux","shell":"browser","appVersion":"w1","profileAt":"2026-01-01T00:00:00.000Z"}' },
      { op: 'ensure', now: T0 + 2 * MIN }, { op: 'list' },
      { op: 'raw', key: 'aregoland_elected_main_device', value: K1.id },
      { op: 'ensure', now: T0 + 3 * MIN }, { op: 'list' },
      // A stamp that stands in the future of the clock still rises strictly.
      { op: 'raw', key: 'aregoland_account_devices_share_at', value: iso(T0 + 60 * MIN) },
      { op: 'raw', key: 'aregoland_elected_main_device', value: null },
      { op: 'ensure', now: T0 + 4 * MIN },
      { op: 'raw', key: 'aregoland_account_devices_share_at', value: 'zzz' },
      { op: 'raw', key: 'aregoland_elected_main_device', value: K1.id },
      { op: 'ensure', now: T0 + 5 * MIN },
      { op: 'raw', key: 'aregoland_account_devices', value: `{"${K0.id}":null}` },
      { op: 'raw', key: 'aregoland_account_devices_share_at', value: null },
      { op: 'ensure', now: T0 + 6 * MIN }, { op: 'list' },
      { op: 'raw', key: 'aregoland_account_devices', value: `{"${K0.id}":5,"x":{"deviceId":"x"}}` },
      { op: 'ensure', now: T0 + 7 * MIN }, { op: 'list' },
      { op: 'raw', key: 'aregoland_account_devices', value: '[]' },
      { op: 'ensure', now: T0 + 8 * MIN }, { op: 'list' },
    ],
  },
  {
    name: 'merge',
    steps: [
      { op: 'raw', key: 'aregoland_identity', value: identity(K0) },
      { op: 'ensure' },
      // Refused: no fields, a forged id, a stamp far ahead, broken shapes.
      ...[null, 5, 'x', [], {}, { deviceId: K1.id }, dev(K1, ''), { ...dev(K1, iso(T0)), publicKeyJwk: null },
        { ...dev(K1, iso(T0)), deviceId: K2.id }, dev(K1, iso(T0 + 11 * MIN)), { ...dev(K1, iso(T0)), publicKeyJwk: K2.jwk },
        { ...dev(K1, iso(T0)), publicKeyJwk: { kty: 'EC' } }].map((device) => ({ op: 'merge', device })),
      // Taken; its certificates and bundle ride along, an empty profile is not written.
      { op: 'merge', device: dev(K1, iso(T0 - MIN), { isMain: 'ja', accountKeyCert: 'cert-1', sealCert: { sig: 's1', jwk: {} }, signalBundle: { accountSig: 'b1' }, name: '', kind: 'android', profileAt: iso(T0 - MIN), extra: 1 }) },
      { op: 'list' },
      { op: 'merge', device: dev(K1, iso(T0 - MIN)) },
      { op: 'merge', device: dev(K1, iso(T0 - 2 * MIN), { isMain: true }) },
      // A newer core without certificates keeps the old ones.
      { op: 'merge', device: dev(K1, iso(T0), { isMain: true }) },
      { op: 'list' },
      // A newer profile only: the core stays.
      { op: 'merge', device: dev(K1, iso(T0 - 5 * MIN), { isMain: false, name: '  Pixel  ', kind: 'android', shell: 'app', appVersion: '9 (90)', profileAt: iso(T0 + MIN) }), now: T0 + 2 * MIN },
      { op: 'list' },
      { op: 'merge', device: dev(K1, iso(T0 - 5 * MIN), { name: 'Alt', profileAt: iso(T0) }), now: T0 + 2 * MIN },
      { op: 'merge', device: dev(K1, iso(T0 + MIN), { accountKeyCert: 'cert-2', sealCert: { sig: 's2' }, name: 'Neu', profileAt: 'kaputt' }), now: T0 + 2 * MIN },
      { op: 'list' },
      // The own entry renamed by a sibling: the own profile and name follow.
      { op: 'merge', device: dev(K0, iso(T0 + MIN), { name: 'Von woanders', kind: 'linux', profileAt: iso(T0 + 2 * MIN) }), now: T0 + 3 * MIN },
      { op: 'ownProfile' }, { op: 'list' },
      { op: 'merge', device: dev(K0, iso(T0 + 3 * MIN), { profileAt: iso(T0 + 3 * MIN) }), now: T0 + 4 * MIN },
      // A legacy record with members missing: what is kept stays missing.
      { op: 'raw', key: 'aregoland_account_devices', value: `{"${K2.id}":{"deviceId":"${K2.id}","name":"Bestand"}}` },
      { op: 'merge', device: dev(K2, iso(T0 - MIN), { name: 'Neu', profileAt: iso(T0) }), now: T0 + 4 * MIN },
      { op: 'list' },
      { op: 'raw', key: 'aregoland_account_devices', value: `{"${K2.id}":{"deviceId":"${K2.id}","updatedAt":"2027-01-01T00:00:00.000Z","publicKeyJwk":{"kty":"EC"}}}` },
      { op: 'merge', device: dev(K2, iso(T0)), now: T0 + 4 * MIN },
      { op: 'merge', device: dev(K2, iso(T0), { kind: 'ios', profileAt: iso(T0) }), now: T0 + 4 * MIN },
      { op: 'list' },
      { op: 'raw', key: 'aregoland_account_devices', value: '[1]' },
      { op: 'merge', device: dev(K3, iso(T0)), now: T0 + 4 * MIN },
      { op: 'list' },
    ],
  },
  {
    name: 'own-profile-and-names',
    steps: [
      { op: 'refresh' },
      { op: 'raw', key: 'aregoland_identity', value: identity(K0) },
      { op: 'raw', key: 'aregoland_account_devices', value: JSON.stringify({ [K1.id]: dev(K1, iso(T0), { name: 'Linux' }), [K2.id]: dev(K2, iso(T0), { name: ' linux 2 ' }), x: { deviceId: 'x', name: 5 } }) },
      { op: 'refresh' }, { op: 'ownProfile' }, { op: 'list' },
      { op: 'refresh', now: T0 + MIN },
      { op: 'raw', key: 'aregoland_own_device_profile', value: '{"name":"  ","kind":"linux","profileAt":"2026-01-01T00:00:00.000Z"}' },
      { op: 'refresh', now: T0 + 2 * MIN }, { op: 'ownProfile' },
      { op: 'rename', id: K0.id, name: '  Mein   PC  ', now: T0 + 3 * MIN }, { op: 'ownProfile' }, { op: 'list' },
      { op: 'rename', id: K0.id, name: 'Mein PC', now: T0 + 4 * MIN },
      { op: 'rename', id: K1.id, name: '\u0007', now: T0 + 4 * MIN },
      { op: 'rename', id: K3.id, name: 'Fremd', now: T0 + 4 * MIN },
      { op: 'rename', id: '', name: 'Leer', now: T0 + 4 * MIN },
      { op: 'rename', id: K1.id, name: 'x'.repeat(80), now: T0 + 5 * MIN }, { op: 'list' },
      { op: 'peerName', id: K1.id, name: 'Vom Verwalter', at: iso(T0 + 4 * MIN), now: T0 + 6 * MIN },
      { op: 'peerName', id: K1.id, name: 'Vom Verwalter', at: iso(T0 + 7 * MIN), now: T0 + 6 * MIN },
      { op: 'peerName', id: K1.id, name: 'Später', at: iso(T0 + 30 * MIN), now: T0 + 6 * MIN },
      { op: 'peerName', id: K1.id, name: '', at: iso(T0 + 7 * MIN), now: T0 + 6 * MIN },
      { op: 'peerName', id: K1.id, name: 'Kaputt', at: 'kaputt', now: T0 + 6 * MIN },
      { op: 'peerName', id: K3.id, name: 'Fremd', at: iso(T0 + 7 * MIN), now: T0 + 6 * MIN },
      { op: 'peerName', id: K0.id, name: 'Kind-PC', at: iso(T0 + 7 * MIN), now: T0 + 8 * MIN },
      { op: 'ownProfile' }, { op: 'list' },
    ],
  },
  {
    name: 'forget-prune-count',
    steps: [
      { op: 'raw', key: 'aregoland_identity', value: identity(K0) },
      { op: 'raw', key: 'aregoland_eudi_hash', value: 'H-anker' },
      { op: 'token', token: 'tok-1' },
      { op: 'ensure' },
      { op: 'merge', device: dev(K1, iso(T0)) }, { op: 'merge', device: dev(K2, iso(T0)) },
      { op: 'count', server: listed(row(K0.id), row(K3.id), row('aaaabbbbccccddddeeeeffff', { is_storage_device: true })) },
      { op: 'count', server: listed(row(K1.id)) },
      { op: 'count', server: { '/identity/list': 'drop' } },
      { op: 'prune', server: { '/identity/list': 'drop' } },
      { op: 'prune', server: listed(row(K1.id)) },
      { op: 'prune', server: listed(row(K0.id), row(K1.id)) }, { op: 'list' },
      { op: 'forget', id: K0.id }, { op: 'forget', id: '' }, { op: 'forget', id: K1.id }, { op: 'forget', id: K1.id }, { op: 'list' },
      // A forgotten device does not come back by the sync — only by a proven pairing.
      { op: 'merge', device: dev(K1, iso(T0 + MIN)) },
      { op: 'paired', id: K1.id, jwk: K1.jwk, now: T0 + 2 * MIN }, { op: 'list' },
      { op: 'paired', id: K3.id, jwk: K1.jwk, now: T0 + 2 * MIN },
      { op: 'paired', id: '', jwk: K1.jwk },
    ],
  },
  {
    name: 'labels-and-kind',
    steps: [
      { op: 'labels', devices: [] },
      { op: 'labels', devices: [{ deviceId: 'b' }, { deviceId: 'a', profile: null }, { deviceId: 'B', profile: {} }, { deviceId: 'c', profile: { name: '' } }] },
      { op: 'labels', devices: [{ deviceId: 'd2', profile: { name: ' Pixel ' } }, { deviceId: 'd1', profile: { name: 'pixel' } }, { deviceId: 'd3', profile: { name: 'PIXEL' } }, { deviceId: 'd4', profile: { name: '   ' } }] },
      // An own name equal to a numbered word, and the numbered word twice.
      { op: 'labels', devices: [{ deviceId: 'x1' }, { deviceId: 'x2', profile: { name: 'Device 1' } }, { deviceId: 'x3', profile: { name: 'device 1' } }] },
      // The same id twice keeps its first place and takes the later label.
      { op: 'labels', devices: [{ deviceId: 'k', profile: { name: 'Alt' } }, { deviceId: 'j', profile: { name: 'Alt' } }, { deviceId: 'k', profile: { name: 'Neu' } }] },
      { op: 'labels', devices: [{ deviceId: 'u1', profile: { name: '\u00c4rger' } }, { deviceId: 'u2', profile: { name: '\u00e4rger' } }, { deviceId: 'u3', profile: { name: '\u0130stanbul' } }, { deviceId: 'u4', profile: { name: 'i\u0307stanbul' } }, { deviceId: 'u5', profile: { name: '\u00a0\ufeffZ\u2028' } }] },
      { op: 'labels', devices: [{ deviceId: 'n', profile: { name: 5 } }] },
      { op: 'labels', devices: [{ deviceId: 'n', profile: { kind: 'ios', name: null } }, { deviceId: 'm', profile: { name: false } }] },
      ...[undefined, null, {}, { name: '' }, { name: 'A' }, { kind: 'ios' }, { appVersion: '1' }, { shell: 'app', profileAt: 'x' }, { name: 0, kind: '', appVersion: null }, 5, 'x', [], [1]]
        .map((profile) => (profile === undefined ? { op: 'has' } : { op: 'has', profile })),
      ...[
        '', 'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 'Mozilla/5.0 (iPad; CPU OS 16_0)', 'ipod touch',
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'Mozilla/5.0 (X11; Linux x86_64)', 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)',
        'Mozilla/5.0 (X11; FreeBSD amd64)', 'mozilla (x11)', 'LINUX ANDROID', 'MAC OS X', 'mac os  x', 'Mac OS X Windows', 'Android Windows iPhone', 'Andro\u0131d', '\uff21ndroid', 'Node.js/22', 'crosby',
      ].flatMap((ua) => [{ op: 'kind', ua, touch: 0 }, { op: 'kind', ua, touch: 5 }]),
      { op: 'kind', ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', touch: 1 },
      { op: 'kind', ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', touch: 2 },
      { op: 'kind', ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' },
      { op: 'kind', ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', touch: '3' },
      { op: 'kind' },
    ],
  },
];

export async function build() {
  const env = installEnv('account-roster-vectors-3906');
  const restoreClock = installClock();
  const restoreFetch = installFetch();
  const restoreEvents = installEvents();
  try {
    const R = await import('../../../src/app/lib/account-devices');
    const P = await import('../../../src/app/lib/device-profile');
    const realNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const token = await import('../../../src/app/auth/session-token');

    const stored = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const text = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      token.clearSessionToken();
      clock = T0;
      const out = [];
      for (const step of sc.steps) {
        if (typeof step.now === 'number') clock = step.now;
        answers = (step.server as Answers | undefined) ?? {};
        events.length = 0;
        let ret: unknown = null;
        let error: string | null = null;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, step.value as string);
              break;
            case 'token': token.setSessionToken(step.token as string); break;
            case 'list': ret = text(R.getAccountRoster()); break;
            case 'ownProfile': ret = text(R.getOwnDeviceProfile()); break;
            case 'shareAt': ret = R.getShareUpdatedAt(); break;
            case 'ensure': ret = text(R.ensureSelf()); break;
            case 'announce': R.announceSelfDevice(); break;
            case 'merge': ret = await R.mergeDevice(step.device as never); break;
            case 'refresh': await R.refreshOwnDeviceProfile(); break;
            case 'rename': ret = R.renameAccountDevice(step.id as string, step.name as string); break;
            case 'peerName': ret = R.applyPeerDeviceName(step.id as string, step.name as string, step.at as string); break;
            case 'forget': ret = R.forgetAccountDevice(step.id as string); break;
            case 'paired': ret = await R.recordPairedAccountDevice(step.id as string, step.jwk as JsonWebKey); break;
            case 'prune': await R.pruneUnlinked(); break;
            case 'count': ret = await R.ownAccountDeviceCount(); break;
            case 'labels': ret = text([...P.resolveDeviceLabels(step.devices as never)]); break;
            case 'has': ret = P.hasDeviceProfile(step.profile as never); break;
            case 'kind': {
              // The browser's user agent and touch points (no shell in the writer).
              const nav = 'ua' in step ? { userAgent: step.ua, ...('touch' in step ? { maxTouchPoints: step.touch } : {}) } : undefined;
              Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true, writable: true });
              try { ret = P.detectDeviceKind(); } finally {
                if (realNav) Object.defineProperty(globalThis, 'navigator', realNav); else delete (globalThis as { navigator?: unknown }).navigator;
              }
              break;
            }
            default: throw new Error(`account-roster vectors: no op ${step.op}`);
          }
        } catch {
          error = 'threw';
        }
        // The forgotten-set and the import side effects settle before the store is read.
        await new Promise((r) => setTimeout(r, 0));
        // The file sorts members; what a received entry or key looked like on the
        // wire is kept as its own text (the core keeps JavaScript's member order).
        const wire = step.op === 'merge' ? { deviceText: JSON.stringify(step.device) }
          : step.op === 'paired' ? { jwkText: JSON.stringify(step.jwk) } : {};
        out.push({ ...step, ...wire, ret: ret === undefined ? null : ret, error, events: [...events], after: stored() });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    localStorage.clear();
    token.clearSessionToken();
    return { about: 'the own account device roster and its rules (card 2, 3906c)', scenarios };
  } finally {
    restoreEvents();
    restoreFetch();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('account-roster: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (!steps.some((s) => s.op === 'merge' && s.ret === true)) problems.push('account-roster: no entry was merged');
  if (!steps.some((s) => s.op === 'merge' && s.ret === false)) problems.push('account-roster: no entry was refused');
  return problems;
}
