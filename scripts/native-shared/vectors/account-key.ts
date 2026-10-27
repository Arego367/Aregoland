/**
 * Account key vectors (N2, 3642o, card 2 rest part 5, 3906e): the stored
 * account key `aregoland_account_key` and its rules as the web app runs them,
 * written by the web app's own functions in `src/app/lib/account-key.ts` —
 *
 *   * reading the record over every shape the key can hold (only well-formed
 *     successions kept, the last 16), the public key and the chain;
 *   * the retired keys' private halves (one per public key, the last 16) and
 *     finding an own key by its fingerprint;
 *   * the fresh-pairing marker, which two keys are the same identity, the
 *     shape a received record needs;
 *   * the convergence rule (oldest wins, a tie by the public key; a device
 *     that changed its key, a retired one, a key past the 14-day window);
 *   * the guard after the awaits, the chain kept on the same key, the union;
 *   * the derivation of a stable secret (HKDF-SHA-256, 1450);
 *   * the flows that write: a received key over the pot (`mergeAccountKey`),
 *     the issuer's key after a removal (`adoptAccountKeyFromIssuer`), the
 *     rotation at a removal, making the first key.
 *
 * Four key pairs and four successions between them were made once with
 * WebCrypto and are fixed here; what the flows sign inside the run is
 * deterministic (`installEnv` seeds keys and nonces).
 *
 * After every step: the answer, whether it threw, the events the page heard
 * and the exact stored strings of every key involved. Built in a process of
 * its own (`isolated.ts`). Since 3906e the rules are adapters over the core's
 * account card (part `accountKey`, start module): the committed file is the
 * web app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_key.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const DAY = 86_400_000;
const T0 = FIXED_NOW;
const iso = (t: number) => new Date(t).toISOString();

export const A = {"keys":[{"publicKeyJwk":{"key_ops":["verify"],"ext":true,"kty":"EC","x":"wCTmBXtypkGNAk9D_Dxng9e1vJwr1S3oiGasPgaAulE","y":"A_LzEzhsuUvmQcO4TlsD1bliToOiPQgTacD9MsdSRqQ","crv":"P-256"},"privateKeyJwk":{"key_ops":["sign"],"ext":true,"kty":"EC","x":"wCTmBXtypkGNAk9D_Dxng9e1vJwr1S3oiGasPgaAulE","y":"A_LzEzhsuUvmQcO4TlsD1bliToOiPQgTacD9MsdSRqQ","crv":"P-256","d":"dyuN1uciragq3KnjSXRrdOQRpAgVXVyn17BIYymA-Qs"}},{"publicKeyJwk":{"key_ops":["verify"],"ext":true,"kty":"EC","x":"VEdp7omnRGEykZt8lSGrSv6ud_Tp9s7o1c22ClTc1Cc","y":"nCbJe1zuidMsKOf4Rv3iZOxunolXO8Zes_9vyOcf3-s","crv":"P-256"},"privateKeyJwk":{"key_ops":["sign"],"ext":true,"kty":"EC","x":"VEdp7omnRGEykZt8lSGrSv6ud_Tp9s7o1c22ClTc1Cc","y":"nCbJe1zuidMsKOf4Rv3iZOxunolXO8Zes_9vyOcf3-s","crv":"P-256","d":"y-BFlC4PeGUz6MRLF-MTTnNIZzv9soGX7m0wyYnhIXo"}},{"publicKeyJwk":{"key_ops":["verify"],"ext":true,"kty":"EC","x":"E7l0ZKPK3VsVbcqGpjtayN9sWnP1j1aF2Bf6-vO4RWw","y":"2Z5qCtSvbpIQJZAhHtKh1syMBXuWY2aZRagRjvfkW9k","crv":"P-256"},"privateKeyJwk":{"key_ops":["sign"],"ext":true,"kty":"EC","x":"E7l0ZKPK3VsVbcqGpjtayN9sWnP1j1aF2Bf6-vO4RWw","y":"2Z5qCtSvbpIQJZAhHtKh1syMBXuWY2aZRagRjvfkW9k","crv":"P-256","d":"pX9kOl4xnP1BUsFlzPRiBIKMYIQB1ruW48HPwV05L9Y"}},{"publicKeyJwk":{"key_ops":["verify"],"ext":true,"kty":"EC","x":"4seDkR97F8TROOk25r1SFffw7_Ew_vKG4nTdy-SCikE","y":"BSIgeLmXvlFgIEfT6N3zKZiNcpJYuGM9MlBUHg9F-yE","crv":"P-256"},"privateKeyJwk":{"key_ops":["sign"],"ext":true,"kty":"EC","x":"4seDkR97F8TROOk25r1SFffw7_Ew_vKG4nTdy-SCikE","y":"BSIgeLmXvlFgIEfT6N3zKZiNcpJYuGM9MlBUHg9F-yE","crv":"P-256","d":"H5nmxHK66SZmabmmUVBKPLcyYt0cMZMyMFGLpLDEO3M"}}],"fps":["99a484003eb81c6258f020d5","6ed514d4c9eae8b25dd68015","b1bfb4dd99d39dd226000b9b","e8353c8cc2448da9acc12821"],"s":{"rot12":{"v":1,"kind":"rotate","prev":{"kty":"EC","crv":"P-256","x":"wCTmBXtypkGNAk9D_Dxng9e1vJwr1S3oiGasPgaAulE","y":"A_LzEzhsuUvmQcO4TlsD1bliToOiPQgTacD9MsdSRqQ"},"next":{"kty":"EC","crv":"P-256","x":"VEdp7omnRGEykZt8lSGrSv6ud_Tp9s7o1c22ClTc1Cc","y":"nCbJe1zuidMsKOf4Rv3iZOxunolXO8Zes_9vyOcf3-s"},"at":"2026-10-01T00:00:00.000Z","prevSig":"U4291HH3Z5DHjBZ/+uSHhAbAthsI8wJ7N9C9PY+5JJk+wmLOsM+UU7KqRkwr7AM6Ab6kG+CH41Uj61hAS/obQA==","nextSig":"QJnJxudQIcYmwD3hCGCvaCtT/y2DiyM1ou4Go1rwOoHb2UL3qYjHMZoxHBh2dp1BRLzsM46uxWt5eJXlt+cPjg=="},"rot23":{"v":1,"kind":"rotate","prev":{"kty":"EC","crv":"P-256","x":"VEdp7omnRGEykZt8lSGrSv6ud_Tp9s7o1c22ClTc1Cc","y":"nCbJe1zuidMsKOf4Rv3iZOxunolXO8Zes_9vyOcf3-s"},"next":{"kty":"EC","crv":"P-256","x":"E7l0ZKPK3VsVbcqGpjtayN9sWnP1j1aF2Bf6-vO4RWw","y":"2Z5qCtSvbpIQJZAhHtKh1syMBXuWY2aZRagRjvfkW9k"},"at":"2026-10-02T00:00:00.000Z","prevSig":"T6ltAyZtzPZA632BFgp7DJxzo/GblJAeJqeezULHQX1h+ka31RBe+wnNM1mj3sx2Xzm7RcPTaVffU+vPUhnsXw==","nextSig":"62T7cA9UaETwFQMM3ClCSZC74W1LCZ/FkF+plyoGwYcqTpSgDN+ooiwCclbXls3i2GbGV39qGAUncr9a6cuY1Q=="},"merge43":{"v":1,"kind":"merge","prev":{"kty":"EC","crv":"P-256","x":"4seDkR97F8TROOk25r1SFffw7_Ew_vKG4nTdy-SCikE","y":"BSIgeLmXvlFgIEfT6N3zKZiNcpJYuGM9MlBUHg9F-yE"},"next":{"kty":"EC","crv":"P-256","x":"E7l0ZKPK3VsVbcqGpjtayN9sWnP1j1aF2Bf6-vO4RWw","y":"2Z5qCtSvbpIQJZAhHtKh1syMBXuWY2aZRagRjvfkW9k"},"at":"2026-10-03T00:00:00.000Z","prevSig":"eT4dI/CNAWg7xAnUmEKhhwPr4Y85VSCIUT2ovBZCnGCHlxKiFXjRRTVcoFcD3fgZWYpm5jI6c7QEBX7QDbToTA==","nextSig":"0yqMCQ3UnoFyzGWE1LZd60J4kT8ddNTt0WS5Tr4E/+AMVSGOhAf+hUpq0DxfM+bfU1sft/eqVyVz4r5xDZkATQ=="},"rot14":{"v":1,"kind":"rotate","prev":{"kty":"EC","crv":"P-256","x":"wCTmBXtypkGNAk9D_Dxng9e1vJwr1S3oiGasPgaAulE","y":"A_LzEzhsuUvmQcO4TlsD1bliToOiPQgTacD9MsdSRqQ"},"next":{"kty":"EC","crv":"P-256","x":"4seDkR97F8TROOk25r1SFffw7_Ew_vKG4nTdy-SCikE","y":"BSIgeLmXvlFgIEfT6N3zKZiNcpJYuGM9MlBUHg9F-yE"},"at":"2026-10-04T00:00:00.000Z","prevSig":"8CkdKrXI51D2hH4uEs9jAaeJyy/BcPWLK35s+alN1eax2nOIBGS+9PMybHf3ei417MSH4/DQKyN4jYPLCcd9Yw==","nextSig":"2oK+DeTUE1gcLptadL5TrwoJDvuWPE2bj/zBj+AV+wQQPo2ZaDZ8m5CxWs/x/UU1iJqYAF3jIxdJR9J5HJW7Rw=="}}} as {
  keys: Array<{ publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }>;
  fps: string[];
  s: Record<'rot12' | 'rot23' | 'merge43' | 'rot14', Record<string, unknown>>;
};
const [K0, K1, K2, K3] = A.keys;
const { rot12, rot23, merge43, rot14 } = A.s;
const rec = (k: { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }, createdAt: string, extra: Record<string, unknown> = {}) =>
  ({ publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt, ...extra });
const pub = (k: { publicKeyJwk: JsonWebKey }) => k.publicKeyJwk;

const KEYS = [
  'aregoland_account_key',
  'aregoland_account_key_retired',
  'aregoland_account_key_lineage',
  'aregoland_device_sync_needs_initial',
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

const events: Array<{ type: string }> = [];
function installEvents(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.dispatchEvent;
  g.dispatchEvent = (e: Event) => { events.push({ type: e.type }); return true; };
  return () => { g.dispatchEvent = had; };
}

const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null || typeof value === 'string' ? value : JSON.stringify(value) });
const stored = (v: unknown) => raw('aregoland_account_key', v);
const BROKEN_SUCC = [null, 5, 'x', {}, { ...rot12, v: 2 }, { ...rot12, kind: 'swap' }, { ...rot12, prev: [] }, { ...rot12, prev: { x: 1, y: 'y' } },
  { ...rot12, next: rot12.prev }, { ...rot12, at: 5 }, { ...rot12, prevSig: '' }, { ...rot12, nextSig: null }, { ...rot12, v: '1' }];
const SHAPES: unknown[] = [null, '', 'kaputt', 'null', '5', '"s"', '[]', '{}', '[{"publicKeyJwk":1}]',
  rec(K0, iso(T0)), { ...rec(K0, iso(T0)), createdAt: 5 }, { ...rec(K0, iso(T0)), privateKeyJwk: '' }, { ...rec(K0, iso(T0)), publicKeyJwk: 0 },
  { lineage: [rot12], z: 1, ...rec(K1, iso(T0)) }, rec(K1, iso(T0), { lineage: [...BROKEN_SUCC, rot12] }), rec(K1, iso(T0), { lineage: 'x' }),
  rec(K1, iso(T0), { lineage: Array.from({ length: 20 }, (_, i) => ({ ...rot12, at: iso(T0 + i) })) }),
  { publicKeyJwk: 'text', privateKeyJwk: [1], createdAt: '' },
];

const SCENARIOS: Scenario[] = [
  {
    name: 'read-every-shape',
    steps: SHAPES.flatMap((v) => [typeof v === 'string' || v === null ? stored(v) : stored(v), { op: 'record' }, { op: 'publicJwk' }, { op: 'lineage' }]),
  },
  {
    name: 'retired-and-marker',
    steps: [
      { op: 'awaiting' }, raw('aregoland_device_sync_needs_initial', '1'), { op: 'awaiting' }, raw('aregoland_device_sync_needs_initial', 'true'), { op: 'awaiting' },
      raw('aregoland_device_sync_needs_initial', null),
      { op: 'keepRetired', rec: null }, { op: 'keepRetired', rec: { publicKeyJwk: pub(K0) } }, { op: 'keepRetired', rec: rec(K0, iso(T0)) },
      { op: 'keepRetired', rec: { ...rec(K0, iso(T0)), publicKeyJwk: { ...pub(K0), ext: false, key_ops: [] } } },
      { op: 'keepRetired', rec: rec(K1, iso(T0)) },
      { op: 'find', fp: A.fps[0] }, { op: 'find', fp: A.fps[1] }, { op: 'find', fp: A.fps[3] }, { op: 'find', fp: '' },
      stored(rec(K3, iso(T0))), { op: 'find', fp: A.fps[3] },
      raw('aregoland_account_key_retired', 'kaputt'), { op: 'keepRetired', rec: rec(K2, iso(T0)) }, { op: 'find', fp: A.fps[2] },
      raw('aregoland_account_key_retired', '{"a":1}'), { op: 'keepRetired', rec: rec(K2, iso(T0)) },
      raw('aregoland_account_key_retired', '[5,"s",{}]'), { op: 'keepRetired', rec: rec(K2, iso(T0)) }, { op: 'find', fp: A.fps[1] },
      raw('aregoland_account_key_retired', '[null]'), { op: 'keepRetired', rec: rec(K2, iso(T0)) },
      raw('aregoland_account_key_retired', JSON.stringify(Array.from({ length: 16 }, (_, i) => ({ publicKeyJwk: { kty: 'EC', crv: 'P-256', x: `x${i}`, y: 'y' }, privateKeyJwk: { d: `d${i}` } })))),
      { op: 'keepRetired', rec: rec(K2, iso(T0)) },
    ],
  },
  {
    name: 'rules',
    steps: [
      ...[[pub(K0), pub(K0)], [pub(K0), { ...pub(K0), ext: false, d: 'x' }], [pub(K0), pub(K1)], [null, null], [{}, {}], ['a', 'b'], [{ kty: 'EC' }, { kty: 'EC', x: undefined }],
        [{ x: 1 }, { x: '1' }], [{ y: 'Y', x: 'X' }, { x: 'X', y: 'Y' }], [undefined, pub(K0)]].map(([a, b]) => ({ op: 'matches', a, b })),
      ...[undefined, null, 0, 'x', {}, rec(K0, iso(T0)), { ...rec(K0, iso(T0)), createdAt: 1 }, { ...rec(K0, iso(T0)), privateKeyJwk: null }, { publicKeyJwk: 1, privateKeyJwk: 1, createdAt: '' }]
        .map((incoming) => ({ op: 'shape', incoming })),
      // older wins; a tie by the canonical public key; a time that does not read.
      ...[
        [rec(K1, iso(T0 - DAY)), rec(K0, iso(T0)), false],
        [rec(K1, iso(T0)), rec(K0, iso(T0 - DAY)), false],
        [rec(K1, iso(T0)), rec(K0, iso(T0)), false],
        [rec(K0, iso(T0)), rec(K1, iso(T0)), false],
        [rec(K1, 'kaputt'), rec(K0, iso(T0)), false],
        [rec(K0, 'kaputt'), rec(K1, 'x'), false],
        [rec(K1, iso(T0 - 20 * DAY)), rec(K0, iso(T0 - 15 * DAY)), false],
        [rec(K1, iso(T0 - 20 * DAY)), rec(K0, iso(T0 - 14 * DAY)), false],
        [rec(K1, iso(T0 - 20 * DAY)), rec(K0, iso(T0 - 14 * DAY + 1)), false],
        [rec(K1, iso(T0 - DAY)), rec(K0, iso(T0 + DAY)), false],
        [rec(K1, iso(T0 - DAY)), rec(K0, iso(T0), { lineage: [rot12] }), false],
        [rec(K1, iso(T0 - DAY)), rec(K0, iso(T0)), true],
        [rec(K1, iso(T0 + DAY)), rec(K0, iso(T0), { lineage: [rot12] }), true],
        [rec(K1, '2026-10-20'), rec(K0, '2026-10-21T00:00:00+02:00'), false],
      ].map(([incoming, local, localRetired]) => ({ op: 'converge', incoming, local, localRetired })),
      { op: 'stillIs', local: null },
      stored(rec(K1, iso(T0), { lineage: [rot12] })),
      { op: 'stillIs', local: null },
      { op: 'stillIs', local: rec(K1, iso(T0), { lineage: [rot12] }) },
      { op: 'stillIs', local: { lineage: [rot12], createdAt: iso(T0), publicKeyJwk: { ...pub(K1), ext: false } } },
      { op: 'stillIs', local: rec(K1, iso(T0 + 1), { lineage: [rot12] }) },
      { op: 'stillIs', local: rec(K1, iso(T0)) },
      { op: 'stillIs', local: rec(K0, iso(T0), { lineage: [rot12] }) },
      { op: 'stillIs', local: rec(K1, iso(T0), { lineage: [{ ...rot12, nextSig: 'other' }] }) },
      // The chain kept on the same key.
      { op: 'chained', head: pub(K2), own: undefined, offered: [rot12, rot23] },
      { op: 'chained', head: pub(K2), own: [rot23], offered: [rot12, rot23] },
      { op: 'chained', head: pub(K2), own: [], offered: [rot12, merge43, rot14] },
      { op: 'chained', head: pub(K1), own: [], offered: [rot23, rot14] },
      { op: 'chained', head: pub(K0), own: [], offered: [rot12] },
      { op: 'chained', head: pub(K1), own: [], offered: [rot12, { ...rot12, prev: pub(K1), next: pub(K0), prevSig: 'p', nextSig: 'q' }] },
      { op: 'chained', head: pub(K2), own: Array.from({ length: 15 }, (_, i) => ({ ...rot14, prevSig: `o${i}` })), offered: [rot12, rot23] },
      { op: 'chained', head: pub(K2), own: Array.from({ length: 16 }, (_, i) => ({ ...rot14, prevSig: `o${i}` })), offered: [rot23] },
      { op: 'union', a: undefined, b: undefined },
      { op: 'union', a: [rot12, rot23], b: [rot23, merge43] },
      { op: 'union', a: [rot12, { ...rot12, at: 'other' }], b: [] },
      { op: 'union', a: Array.from({ length: 10 }, (_, i) => ({ ...rot12, prevSig: `a${i}` })), b: Array.from({ length: 10 }, (_, i) => ({ ...rot12, prevSig: `b${i}` })) },
      // Derived secrets.
      { op: 'derive', info: 'group-move', len: 32 },
      stored(rec(K0, iso(T0))),
      ...[['group-move', 32], ['group-move', 16], ['other', 32], ['', 32], ['x', 0], ['x', 65], ['x', 64], ['x', 1.5], ['x', -1], ['Ünïcödé', 8]].map(([info, len]) => ({ op: 'derive', info, len })),
      stored({ ...rec(K0, iso(T0)), privateKeyJwk: { ...K0.privateKeyJwk, d: '' } }), { op: 'derive', info: 'x', len: 8 },
      stored({ ...rec(K0, iso(T0)), privateKeyJwk: { ...K0.privateKeyJwk, d: 5 } }), { op: 'derive', info: 'x', len: 8 },
      // Writes as they are built.
      { op: 'save', rec: rec(K0, iso(T0)) },
      { op: 'save', rec: { z: 1, ...rec(K0, iso(T0), { lineage: [rot12] }), a: [1.5, 1e21, -0] }, lineage: [rot23] },
      { op: 'save', rec: rec(K0, iso(T0)), lineage: [] },
    ],
  },
  {
    name: 'merge-over-the-pot',
    steps: [
      // No own key: a well-formed pair is taken.
      { op: 'merge', incoming: null }, { op: 'merge', incoming: { ...rec(K0, iso(T0)), createdAt: 5 } },
      { op: 'merge', incoming: { ...rec(K0, iso(T0)), privateKeyJwk: K1.privateKeyJwk } },
      { op: 'merge', incoming: rec(K0, iso(T0 - DAY)) }, { op: 'record' },
      // Same key: only links that lead to our key.
      { op: 'merge', incoming: rec(K0, iso(T0 - DAY), { lineage: [rot23] }) },
      { op: 'merge', incoming: rec(K0, iso(T0 - DAY), { lineage: [rot12] }) }, { op: 'record' },
      // A younger foreign key loses (ours is announced again), an older one wins with a merge link.
      { op: 'merge', incoming: rec(K3, iso(T0)) }, { op: 'record' },
      { op: 'merge', incoming: rec(K3, iso(T0 - 2 * DAY)) }, { op: 'record' },
      // Ours has a chain now: no foreign key any more.
      { op: 'merge', incoming: rec(K1, iso(T0 - 9 * DAY)) }, { op: 'record' },
      // A retired key never comes back.
      stored(rec(K2, iso(T0), { lineage: [rot12, rot23] })), raw('aregoland_account_key_lineage', null),
      { op: 'merge', incoming: rec(K0, iso(T0 - 30 * DAY), { lineage: [rot12] }) },
      { op: 'merge', incoming: rec(K1, iso(T0 - 30 * DAY)) }, { op: 'record' },
      // Past the window.
      stored(rec(K0, iso(T0 - 15 * DAY))), { op: 'merge', incoming: rec(K3, iso(T0 - 20 * DAY)) }, { op: 'record' },
      // A successor over the pot is refused.
      stored(rec(K0, iso(T0 - DAY))), { op: 'merge', incoming: rec(K1, iso(T0 - 2 * DAY), { lineage: [rot12] }) }, { op: 'record' },
    ],
  },
  {
    name: 'adopt-rotate-ensure',
    steps: [
      { op: 'adopt', incoming: rec(K1, iso(T0)) },
      { op: 'adopt', incoming: rec(K1, iso(T0), { lineage: [rot23] }) },
      { op: 'adopt', incoming: rec(K1, iso(T0), { lineage: [rot12] }) }, { op: 'record' },
      stored(rec(K0, iso(T0 - DAY))),
      { op: 'adopt', incoming: rec(K1, iso(T0), { lineage: [rot12] }) }, { op: 'record' },
      { op: 'adopt', incoming: rec(K1, iso(T0), { lineage: [rot12] }) },
      // Two honest successors of K0: K1 (ours) and K3 (the issuer's).
      { op: 'adopt', incoming: rec(K3, iso(T0), { lineage: [rot14] }) }, { op: 'record' },
      raw('aregoland_account_key', null), raw('aregoland_account_key_retired', null), raw('aregoland_account_key_lineage', null),
      { op: 'rotate' },
      { op: 'ensure' }, { op: 'record' }, { op: 'ensure' },
      { op: 'rotate', now: T0 + DAY }, { op: 'record' },
      raw('aregoland_account_key', null), raw('aregoland_device_sync_needs_initial', '1'), { op: 'ensure' },
      { op: 'deriveFrom', info: 'x', len: 8 },
    ],
  },
];

export async function build() {
  const env = installEnv('account-key-vectors-3906');
  const restoreClock = installClock();
  const restoreEvents = installEvents();
  try {
    const K = await import('../../../src/app/lib/account-key');
    const L = await import('../../../src/app/lib/account-key-lineage');
    const R = K.accountKeyRulesForVectors;

    const after = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const text = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      L.resetAccountKeyLineageForTests();
      clock = T0;
      const out = [];
      for (const step of sc.steps) {
        if (typeof step.now === 'number') clock = step.now;
        events.length = 0;
        let ret: unknown = null;
        let error: string | null = null;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, step.value as string);
              if (step.key === 'aregoland_account_key_lineage') L.resetAccountKeyLineageForTests();
              break;
            case 'record': ret = text(R.loadStored()); break;
            case 'publicJwk': ret = text(K.getAccountPublicKeyJwk()); break;
            case 'lineage': ret = text(K.getAccountKeyLineage()); break;
            case 'awaiting': ret = R.isAwaitingInitialSync(); break;
            case 'keepRetired': R.keepRetiredPrivate(step.rec as never); break;
            case 'find': ret = text(await K.findOwnAccountKeyByFingerprint(step.fp as string)); break;
            case 'matches': ret = K.accountPublicKeyMatches(step.a as never, step.b as never); break;
            case 'shape': ret = R.wellShaped(step.incoming as never); break;
            case 'converge': ret = R.convergeVerdict(step.incoming as never, step.local as never, step.localRetired as boolean); break;
            case 'stillIs': ret = R.storedStillIs(step.local as never); break;
            case 'chained': ret = text(R.chainedLineage(step.head as never, step.own as never, step.offered as never)); break;
            case 'union': ret = text(R.unionLineage(step.a as never, step.b as never)); break;
            case 'derive': case 'deriveFrom': {
              const b = await K.deriveFromAccountKey(step.info as string, step.len as number);
              ret = b ? Array.from(b) : null;
              break;
            }
            case 'save':
              ret = R.saveStored((step.lineage === undefined ? step.rec : { ...(step.rec as object), lineage: step.lineage }) as never);
              break;
            case 'merge': ret = await R.mergeAccountKey(step.incoming as never); break;
            case 'adopt': ret = await K.adoptAccountKeyFromIssuer(step.incoming as never); break;
            case 'rotate': ret = text(await K.rotateAccountKeyForRemoval()); break;
            case 'ensure': ret = text(await K.ensureAccountKey()); break;
            default: throw new Error(`account-key vectors: no op ${step.op}`);
          }
        } catch {
          error = 'threw';
        }
        await new Promise((r) => setTimeout(r, 0));
        // The file sorts members; the records and keys as they crossed are kept as their own text.
        const wire: Record<string, string> = {};
        for (const k of ['rec', 'incoming', 'local', 'a', 'b', 'head', 'own', 'offered', 'lineage'] as const) {
          if (k in step && step[k] !== undefined) wire[`${k}Text`] = JSON.stringify(step[k]);
        }
        out.push({ ...step, ...wire, ret: ret === undefined ? null : ret, error, events: [...events], after: after() });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    localStorage.clear();
    L.resetAccountKeyLineageForTests();
    return { about: 'the stored account key and its rules (card 2, 3906e)', scenarios };
  } finally {
    restoreEvents();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('account-key: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps);
  for (const v of ['announce', 'refuse', 'take']) if (!steps.some((s) => s.op === 'converge' && s.ret === v)) problems.push(`account-key: no convergence verdict ${v}`);
  if (!steps.some((s) => s.op === 'merge' && s.ret === true)) problems.push('account-key: no key was merged');
  if (!steps.some((s) => s.op === 'adopt' && s.ret === true)) problems.push('account-key: no key was adopted');
  return problems;
}
