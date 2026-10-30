/**
 * House sync line vectors (N2, 4008a; card 6 part 2c „sync line, wake"):
 * what decides around a house sync on its way in and out — written by the
 * web app's own functions:
 *
 * * `gated` — `syncLeavesGatedFieldsOpen` (3004) with the caller's `may`
 *   (`may`: field → answer, JSON text).
 * * `reply` — the house line's login (`attachSpaceSocketAuth`, 1273) on a
 *   socket that never opens: each frame in `frames` handed to the checker it
 *   returns; recorded are its answers, whether the socket was closed, how
 *   often the room was entered (`ready`), whether it warned, and the session
 *   token after (`getSessionToken()`).
 * * `normalize`, `mayWake`, `isMessage` — the wake preference and the message
 *   test; `select` — `selectSpaceWakeTargets`.
 * * `wake` — `wakeSpaceMembers` on a living house with a signing key and a
 *   fresh quota (`cap` = `freeSpaceWakeSlots()` before the call); the stored
 *   pointer `aregoland_space_wake_cursor` after it is the record.
 * * `publish`, `reassert`, `incoming` — the own preference into the roster,
 *   and a member's from the line (`applyIncomingWakePref`); the houses after,
 *   and the screens' event. `myId` is the device id `hausIdentity` gave.
 * * `admit` — `admitSpaceSync` (1536) with real signed proofs and node grants
 *   (`house-line-fixtures.json`, made once — ECDSA is randomized). `asked`
 *   is what the web's checks answered the core's questions for this input
 *   (need key → answer), so the core's replay has them.
 *
 * Every step is one web function with its arguments as JSON text (absent =
 * `undefined`) and its answer `ret` (JSON text, or the error it threw);
 * `dates` is what `Date.parse` gave for a text that is not in the form
 * `toISOString` writes. Since 4008a these functions are adapters over the
 * core, so writing this file runs the core — the committed file is the web
 * app's behaviour from before the switch (`core/tests/vectors_house_line.rs`).
 *
 * The envelope (`space-sync-crypto.ts`) and the `auth` frame carry
 * randomized crypto; they are held by `core/tests/attack_house_line.rs` and
 * the real-seal smokes (`space-sync-sender-binding`, `olm-one-to-one`).
 */
import { type Scenario, type Step, T0, MIN, DAY, j, play, problemsOf, text, throws, withRig } from './people';
import { readFileSync } from 'node:fs';

const FX = JSON.parse(readFileSync(new URL('./house-line-fixtures.json', import.meta.url), 'utf8'));

const iso = (ms: number) => new Date(ms).toISOString();
const SPACES = 'aregoland_spaces';
const CURSOR = 'aregoland_space_wake_cursor';

const S = FX.space;
const F = FX.founder.id;
const F_PC = FX.founder.pc;
const M = FX.member.id;
const M_TAB = FX.member.tablet;
const ME = FX.me.id;
const ME_PC = FX.me.pc;
const X = FX.stranger.id;
const NODE = FX.node;

const step = (op: string, args: Record<string, unknown>, extra: Record<string, unknown> = {}): Step => {
  const out: Step = { op, ...extra };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};
/** A value with a `__proto__` member of its own, as `JSON.parse` makes it. */
const proto = (t: string) => JSON.parse(t);

// ── the gated fields (3004) ────────────────────────────────────────────────

const ALL = { identity: true, tags: true, visibility: true, features: true, restrictReactions: true, joinIdentity: true, founderGoneAction: true };
const NONE = Object.fromEntries(Object.keys(ALL).map((k) => [k, false]));
const HOUSE = {
  name: 'Haus', description: 'Beschreibung', template: 'school', color: '#123456', tags: ['a', 'b'], visibility: 'listed',
  features: { chat: true, news: false }, restrictReactions: true, joinIdentityRequirement: 'realName', founderGoneAction: 'dissolve',
  members: [{ deviceId: F }], version: 3,
};
const gated = (local: unknown, incoming: unknown, may: Record<string, boolean>, strictlyNewer: unknown = true) =>
  step('gated', { args: { local, incoming, strictlyNewer }, may });

const GATED: Scenario = {
  name: 'the founder-only fields of a newer sync (syncLeavesGatedFieldsOpen)',
  steps: [
    gated(HOUSE, { ...HOUSE, name: 'Anders' }, NONE, false),
    gated(undefined, { ...HOUSE, name: 'Anders' }, NONE),
    gated(null, { ...HOUSE, name: 'Anders' }, NONE),
    gated(HOUSE, { ...HOUSE, name: 'Anders' }, ALL),
    gated(HOUSE, { ...HOUSE, name: 'Anders' }, { ...ALL, identity: false }),
    gated(HOUSE, { ...HOUSE }, NONE),
    gated(HOUSE, { name: 'Haus' }, NONE),
    gated(HOUSE, {}, NONE),
    gated(HOUSE, { name: null, description: undefined }, NONE),
    gated({ ...HOUSE, name: 5 }, { ...HOUSE, name: 7 }, NONE),
    gated({ ...HOUSE, name: 5 }, { ...HOUSE, name: '' }, NONE),
    gated({ ...HOUSE, template: undefined }, { ...HOUSE, template: 'community' }, NONE),
    gated({ ...HOUSE, color: undefined }, { ...HOUSE, color: '' }, { ...ALL, identity: false }),
    gated(HOUSE, { ...HOUSE, description: 'neu' }, { ...ALL, identity: false }),
    gated(HOUSE, { ...HOUSE, tags: ['a'] }, { ...ALL, tags: false }),
    gated(HOUSE, { ...HOUSE, tags: ['b', 'a'] }, { ...ALL, tags: false }),
    gated({ ...HOUSE, tags: 'a,b' }, { ...HOUSE, tags: [] }, { ...ALL, tags: false }),
    gated({ ...HOUSE, tags: undefined }, { ...HOUSE, tags: {} }, { ...ALL, tags: false }),
    gated(HOUSE, { ...HOUSE, tags: ['a', 'b'] }, NONE),
    gated(HOUSE, { ...HOUSE, visibility: 'private' }, { ...ALL, visibility: false }),
    gated({ ...HOUSE, visibility: undefined }, { ...HOUSE, visibility: 'private' }, { ...ALL, visibility: false }),
    gated(HOUSE, { ...HOUSE, features: { chat: true, news: true } }, { ...ALL, features: false }),
    gated(HOUSE, { ...HOUSE, features: { news: false, chat: true } }, { ...ALL, features: false }),
    gated({ ...HOUSE, features: undefined }, { ...HOUSE, features: {} }, { ...ALL, features: false }),
    gated({ ...HOUSE, features: { subrooms: false } }, { ...HOUSE, features: { rooms: false } }, { ...ALL, features: false }),
    gated({ ...HOUSE, features: 'x' }, { ...HOUSE, features: 7 }, { ...ALL, features: false }),
    gated(HOUSE, { ...HOUSE, restrictReactions: false }, { ...ALL, restrictReactions: false }),
    gated({ ...HOUSE, restrictReactions: 'yes' }, { ...HOUSE, restrictReactions: false }, { ...ALL, restrictReactions: false }),
    gated(HOUSE, { ...HOUSE, restrictReactions: 'true' }, { ...ALL, restrictReactions: false }),
    gated(HOUSE, { ...HOUSE, joinIdentityRequirement: 'displayName' }, { ...ALL, joinIdentity: false }),
    gated({ ...HOUSE, joinIdentityRequirement: undefined }, { ...HOUSE, joinIdentityRequirement: 'displayName' }, { ...ALL, joinIdentity: false }),
    gated(HOUSE, { ...HOUSE, founderGoneAction: 'transfer' }, { ...ALL, founderGoneAction: false }),
    gated({ ...HOUSE, founderGoneAction: 'x' }, { ...HOUSE, founderGoneAction: 'transfer' }, { ...ALL, founderGoneAction: false }),
    gated(HOUSE, { ...HOUSE, founderGoneAction: 'Dissolve' }, { ...ALL, founderGoneAction: false }),
    gated(HOUSE, { ...HOUSE, version: 9, members: [] }, NONE),
    gated(HOUSE, null, ALL),
    gated(HOUSE, null, NONE),
    gated(HOUSE, 'Haus', NONE),
    gated('Haus', { ...HOUSE }, NONE),
    gated(HOUSE, { ...HOUSE, name: 'Anders' }, NONE, 1),
    gated(HOUSE, { ...HOUSE, name: 'Anders' }, NONE, 0),
    gated(HOUSE, proto('{"__proto__": {"name": "p"}, "name": "Haus2"}'), NONE),
    gated(HOUSE, { ...HOUSE, name: 'Haus\u{1F3E0}' }, { ...ALL, identity: false }),
  ],
};

// ── the house line's login (1273) ──────────────────────────────────────────

const reply = (frames: unknown[]) => step('reply', { frames });
const TOKEN = 'tok-4008-abc';
const LOGIN: Scenario = {
  name: 'the house line login (attachSpaceSocketAuth)',
  steps: [
    // The line logs in as this device, whose token is the page's.
    { op: 'identity', deviceId: ME, now: T0 },
    reply([null]),
    reply([0, 5, '', 'auth_ok', [], true]),
    reply([{}]),
    reply([{ type: 5 }]),
    reply([{ type: 'auth_challenge', nonce: 'n1' }]),
    reply([{ type: 'auth_ok', proven: true }]),
    reply([{ type: 'auth_ok', proven: true, session_token: TOKEN, session_token_ttl_ms: 12 * 60 * MIN }]),
    reply([{ type: 'auth_ok', proven: true, session_token: TOKEN }]),
    reply([{ type: 'auth_ok', proven: true, session_token: '' }]),
    reply([{ type: 'auth_ok', proven: true, session_token: 42 }]),
    reply([{ type: 'auth_ok', proven: 'true', session_token: TOKEN }]),
    reply([{ type: 'auth_ok', proven: 1 }]),
    reply([{ type: 'auth_ok', proven: false }]),
    reply([{ type: 'auth_ok' }]),
    reply([{ type: 'auth_error', reason: 'x' }]),
    reply([{ type: 'join_ok' }, { type: 'message', body: 'hallo' }]),
    reply([{ type: 'auth_challenge' }, { type: 'auth_ok', proven: true, session_token: TOKEN }, { type: 'message' }, { type: 'auth_ok', proven: true }]),
    reply([{ type: 'AUTH_OK', proven: true }]),
    reply([proto('{"__proto__": {"type": "auth_ok"}, "proven": true}')]),
  ],
};

// ── the wake preference, the message test, the selection ───────────────────

const PREFS: Scenario = {
  name: 'the wake preference (normalizeSpaceWakePref, mayWake, isSpaceWakePrefMessage)',
  steps: [
    ...['all', 'mentions', 'muted', 'Alle', '', null, undefined, 5, true, {}, ['all']].map((value) => step('normalize', { value })),
    ...['all', 'mentions', 'muted', 'x', undefined, null].flatMap((pref) => ['important', 'chat', 'x', undefined].map((cls) => step('mayWake', { pref, cls }))),
    ...[{ kind: 'space-wake-pref' }, { kind: 'space-wake-pref', space_id: S }, { kind: 'space_wake_pref' }, { kind: null }, {}, null, undefined, 'space-wake-pref', 7, [], [{ kind: 'space-wake-pref' }]].map((payload) => step('isMessage', { payload })),
  ],
};

const devices = (...ids: string[]) => ({ devices: ids.map((deviceId) => ({ deviceId })) });
const ROSTER = [
  { deviceId: F, wake: 'all', memberDevices: devices(F, F_PC) },
  { deviceId: M, memberDevices: devices(M, M_TAB) },
  { deviceId: ME, wake: 'all', memberDevices: devices(ME, ME_PC) },
  { deviceId: 'dev-alle-1', wake: 'all' },
  { deviceId: 'dev-alle-2', wake: 'all' },
  { deviceId: 'dev-stumm', wake: 'muted' },
  { deviceId: 'dev-erw', wake: 'mentions' },
  { deviceId: 'dev-kaputt', wake: 'laut' },
];
const HOUSE_VIEW = { id: S, members: ROSTER, removedMembers: [] as unknown[] };
const select = (space: unknown, self: unknown, targets: unknown, cursor: unknown, cap?: unknown) => step('select', { space, selfDeviceId: self, targets, cursor, cap });
const everyone = ROSTER.map((m) => m.deviceId);

const SELECT: Scenario = {
  name: 'whom one event wakes (selectSpaceWakeTargets)',
  steps: [
    select(HOUSE_VIEW, ME, { important: [F, M] }, 0),
    select(HOUSE_VIEW, ME, { chat: everyone }, 0),
    select(HOUSE_VIEW, ME, { chat: everyone }, 1),
    select(HOUSE_VIEW, ME, { chat: everyone }, 2),
    select(HOUSE_VIEW, ME, { chat: everyone }, 7),
    select(HOUSE_VIEW, ME, { chat: everyone }, -1),
    select(HOUSE_VIEW, ME, { chat: everyone }, 2.7),
    select(HOUSE_VIEW, ME, { chat: everyone }, '1'),
    select(HOUSE_VIEW, ME, { chat: everyone }, null),
    select(HOUSE_VIEW, ME, { chat: everyone }, undefined),
    select(HOUSE_VIEW, ME, { chat: everyone }, 1e300),
    select(HOUSE_VIEW, ME, { chat: everyone }, 0, 10),
    select(HOUSE_VIEW, ME, { chat: everyone }, 0, 0),
    select(HOUSE_VIEW, ME, { chat: everyone }, 0, -3),
    select(HOUSE_VIEW, ME, { chat: everyone }, 0, 1),
    select(HOUSE_VIEW, ME, { important: everyone, chat: everyone }, 0, 20),
    select(HOUSE_VIEW, ME, { important: ['dev-erw'], chat: ['dev-alle-1', 'dev-alle-2'] }, 0),
    select(HOUSE_VIEW, ME, { important: ['dev-stumm', 'dev-kaputt', 'dev-erw'] }, 0, 5),
    select(HOUSE_VIEW, ME_PC, { important: [ME, ME_PC, F_PC, M_TAB] }, 0, 5),
    select(HOUSE_VIEW, ME, { important: [F_PC, F_PC, F, null, undefined, ''] }, 1, 5),
    select(HOUSE_VIEW, ME, { important: ['dev-fremd', 'dev-fremd'], chat: ['dev-fremd-2'] }, 0, 5),
    select(HOUSE_VIEW, 'dev-fremd', { important: ['dev-fremd', F] }, 0, 5),
    select({ ...HOUSE_VIEW, removedMembers: [{ deviceId: F_PC }, { deviceId: 'dev-alle-1' }, null, {}] }, ME, { important: everyone }, 0, 20),
    select({ ...HOUSE_VIEW, removedMembers: [{ deviceId: F }] }, ME, { important: [F, F_PC] }, 0, 5),
    select({ id: S }, ME, { important: [F] }, 0),
    select({ id: S, members: [null, {}, { deviceId: '' }, { deviceId: F }] }, ME, { important: [F] }, 0),
    select({ id: S, members: [{ deviceId: F }, { deviceId: 'x', memberDevices: devices(F) }] }, ME, { important: [F, 'x'] }, 0, 5),
    select({ id: S, members: [{ deviceId: F, wake: 'muted' }, { deviceId: F, wake: 'all' }] }, ME, { chat: [F] }, 0, 5),
    select(HOUSE_VIEW, ME, { important: 'ab' }, 0, 5),
    select(HOUSE_VIEW, ME, { important: { a: F } }, 0, 5),
    select(HOUSE_VIEW, ME, {}, 0),
    select(HOUSE_VIEW, ME, null, 0),
    select(null, ME, { important: [F] }, 0),
    select({ id: S, members: 'x' }, ME, { important: [F] }, 0),
    select({ id: S, members: {} }, ME, { important: [F] }, 0),
    select({ id: S, removedMembers: {} }, ME, { important: [F] }, 0),
    select({ id: S, members: [{ deviceId: 'b' }, { deviceId: 'A' }, { deviceId: 'a' }, { deviceId: 'ä' }, { deviceId: '10' }, { deviceId: '9' }] }, ME, { important: ['b', 'A', 'a', 'ä', '10', '9'] }, 3, 3),
    select({ id: S, members: [{ deviceId: 'p', memberDevices: devices('p', 'p2', 'p3') }, { deviceId: 'q' }] }, ME, { important: ['p', 'q'] }, 1, 4),
  ],
};

// ── the stored pointer, the own preference in the roster ───────────────────

const AT = (min: number) => T0 + min * MIN;
const wake = (space: unknown, targets: unknown, now: number) => step('wake', { space, targets }, { now });
const roster = (members: unknown[], more: Record<string, unknown> = {}) => j([{ id: S, name: 'Haus', founderId: F, members, ...more }, { id: 'haus-2', members: [{ deviceId: ME }] }]);
const raw = (key: string, value: string | null, now: number) => ({ op: 'raw', key, value, now });
const identity = (deviceId: string | null, now: number) => ({ op: 'identity', deviceId, now });

const POINTER: Scenario = {
  name: 'the roaming pointer (wakeSpaceMembers)',
  steps: [
    wake(HOUSE_VIEW, { chat: everyone }, AT(0)),
    wake(HOUSE_VIEW, { chat: everyone }, AT(2)),
    wake(HOUSE_VIEW, { chat: everyone }, AT(4)),
    wake(HOUSE_VIEW, { important: ['dev-stumm'] }, AT(6)),
    wake({ ...HOUSE_VIEW, id: 'haus-2' }, { important: [F] }, AT(8)),
    raw(CURSOR, '{"haus-4008-line": "3"}', AT(9)),
    wake(HOUSE_VIEW, { chat: everyone }, AT(10)),
    raw(CURSOR, '{"haus-4008-line": 999999}', AT(11)),
    wake(HOUSE_VIEW, { chat: everyone }, AT(12)),
    raw(CURSOR, '{"haus-4008-line": {"x": 1}}', AT(13)),
    wake(HOUSE_VIEW, { chat: everyone }, AT(14)),
    raw(CURSOR, '[1,2]', AT(15)),
    wake(HOUSE_VIEW, { chat: everyone }, AT(16)),
    raw(CURSOR, 'kaputt', AT(17)),
    wake(HOUSE_VIEW, { chat: everyone }, AT(18)),
    raw(CURSOR, '"text"', AT(19)),
    wake(HOUSE_VIEW, { chat: everyone }, AT(20)),
    raw(CURSOR, '{"haus-4008-line": null, "andere": 4}', AT(21)),
    wake(HOUSE_VIEW, { important: everyone }, AT(22)),
    raw(CURSOR, '{"haus-4008-line": -5}', AT(23)),
    wake(HOUSE_VIEW, { chat: everyone }, AT(24)),
  ],
};

const OLD = iso(T0 - DAY);
const OWN: Scenario = {
  name: 'the own preference in the roster (publishSpaceWakePref, reassertSpaceWakePref)',
  steps: [
    identity(ME_PC, AT(0)),
    raw(SPACES, roster([{ deviceId: F }, { deviceId: ME, memberDevices: devices(ME, ME_PC), lastSeen: OLD }, { deviceId: M, lastSeen: iso(T0 - MIN) }]), AT(0)),
    step('publish', { spaceId: S, wake: 'muted' }, { now: AT(1) }),
    step('publish', { spaceId: S, wake: 'muted' }, { now: AT(1) }),
    step('publish', { spaceId: S, wake: 'all' }, { now: AT(2) }),
    step('reassert', { spaceId: S, localPref: 'all' }, { now: AT(3) }),
    step('reassert', { spaceId: S, localPref: 'mentions' }, { now: AT(4) }),
    step('publish', { spaceId: 'haus-unbekannt', wake: 'all' }, { now: AT(5) }),
    step('publish', { spaceId: '', wake: 'all' }, { now: AT(6) }),
    step('publish', { spaceId: 'haus-2', wake: 'all' }, { now: AT(7) }),
    raw(SPACES, roster([{ deviceId: F }, { deviceId: ME_PC }]), AT(8)),
    step('reassert', { spaceId: S, localPref: 'mentions' }, { now: AT(9) }),
    step('reassert', { spaceId: S, localPref: 'muted' }, { now: AT(10) }),
    raw(SPACES, roster([{ deviceId: ME_PC, wake: 'muted', wakeAt: iso(AT(100)) }]), AT(11)),
    step('publish', { spaceId: S, wake: 'all' }, { now: AT(12) }),
    raw(SPACES, roster([{ deviceId: ME_PC, wake: 'muted', wakeAt: 'Wed, 21 Oct 2026 11:30:00 GMT' }]), AT(13)),
    step('publish', { spaceId: S, wake: 'all' }, { now: AT(14) }),
    raw(SPACES, roster([{ deviceId: ME_PC, wakeAt: 'kaputt' }]), AT(15)),
    step('publish', { spaceId: S, wake: 'all' }, { now: AT(16) }),
    raw(SPACES, roster([{ deviceId: ME_PC }], { members: 'x' }), AT(17)),
    step('publish', { spaceId: S, wake: 'all' }, { now: AT(18) }),
    raw(SPACES, '{"nicht": "liste"}', AT(19)),
    step('publish', { spaceId: S, wake: 'all' }, { now: AT(20) }),
    raw(SPACES, 'kaputt', AT(21)),
    step('reassert', { spaceId: S, localPref: 'all' }, { now: AT(22) }),
    identity(null, AT(23)),
    raw(SPACES, roster([{ deviceId: ME_PC }]), AT(23)),
    step('publish', { spaceId: S, wake: 'all' }, { now: AT(24) }),
  ],
};

const msg = (over: Record<string, unknown>) => ({ kind: 'space-wake-pref', space_id: S, device_id: M, wake: 'muted', wake_at: iso(T0), ...over });
const incoming = (payload: unknown, sender: unknown, now = T0) => step('incoming', { payload, senderDeviceId: sender }, { now });
const ROSTER_IN = roster([{ deviceId: F }, { deviceId: M, memberDevices: devices(M, M_TAB) }, { deviceId: ME }]);

const INCOMING: Scenario = {
  name: 'a member\'s preference from the line (applyIncomingWakePref)',
  steps: [
    identity(ME, T0),
    raw(SPACES, ROSTER_IN, T0),
    incoming(msg({}), M),
    incoming(msg({}), M),
    incoming(msg({ wake: 'all', wake_at: iso(T0 + MIN) }), M_TAB, T0 + MIN),
    incoming(msg({ wake: 'laut', wake_at: iso(T0 + 2 * MIN) }), M, T0 + 2 * MIN),
    incoming(msg({ wake: 'all', wake_at: iso(T0 + DAY) }), M, T0 + 3 * MIN),
    incoming(msg({ wake: 'muted', wake_at: iso(T0 + 4 * MIN) }), M, T0 + 4 * MIN),
    incoming(msg({ device_id: F, wake_at: iso(T0 + 5 * MIN) }), M, T0 + 5 * MIN),
    incoming(msg({ device_id: ME, wake_at: iso(T0 + 5 * MIN) }), ME, T0 + 5 * MIN),
    incoming(msg({ device_id: 'dev-neu' }), 'dev-neu'),
    incoming(msg({}), ''),
    incoming(msg({ device_id: '' }), M),
    incoming(msg({ device_id: 7 }), M),
    incoming(msg({ space_id: '' }), M),
    incoming(msg({ space_id: 'haus-unbekannt' }), M),
    incoming(msg({ wake_at: 'kaputt' }), M),
    incoming(msg({ wake_at: 12345 }), M),
    incoming(msg({ wake_at: '1970-01-01T00:00:00.000Z' }), M),
    incoming(msg({ wake_at: 'Wed, 21 Oct 2026 13:30:00 GMT' }), F, T0 + 6 * MIN),
    incoming(msg({ device_id: F, wake_at: '2026-10-22' }), F, T0 + 7 * MIN),
    incoming(msg({ device_id: F, wake_at: iso(T0 + 8 * MIN + 4 * MIN) }), F, T0 + 8 * MIN),
    incoming(null, M),
    incoming('x', M),
    raw(SPACES, roster([{ deviceId: M }], { members: 'x' }), T0),
    incoming(msg({ wake_at: iso(T0 + 9 * MIN) }), M, T0 + 9 * MIN),
    incoming(msg({ device_id: F, wake_at: iso(T0 + 9 * MIN) }), M, T0 + 9 * MIN),
  ],
};

// ── what may come into a house (1536) ──────────────────────────────────────

const P = FX.proofs;
const G = FX.grants;
const LOCAL = { members: [{ deviceId: F, role: 'founder' }, { deviceId: M, memberDevices: P.member }, { deviceId: ME, memberDevices: P.mine }], founderId: F };
const BASE = { spaceId: S, myDeviceId: ME, myAccountKeyJwk: FX.me.accountKeyJwk, localSpace: LOCAL, incomingMembers: LOCAL.members, hasOwnJoinIntent: false, now: T0 };
const admit = (over: Record<string, unknown>) => step('admit', { input: { ...BASE, ...over } });
const FIRST = { localSpace: undefined, myDeviceId: ME_PC };

const ADMIT: Scenario = {
  name: 'what may come into a house (admitSpaceSync)',
  steps: [
    admit({ senderDeviceId: F }),
    admit({ senderDeviceId: M }),
    admit({ senderDeviceId: M_TAB }),
    admit({ senderDeviceId: X }),
    admit({ senderDeviceId: '' }),
    admit({ senderDeviceId: undefined }),
    admit({ senderDeviceId: F, localSpace: { members: [{ deviceId: M }], founderId: F } }),
    admit({ senderDeviceId: F, localSpace: { founderId: F } }),
    admit({ senderDeviceId: X, localSpace: { members: [], founderId: '' } }),
    admit({ senderDeviceId: X, localSpace: { members: 'x', founderId: F } }),
    admit({ senderDeviceId: X, localSpace: { members: {}, founderId: F } }),
    // The house's node: a stored grant, a newer one in the packet, a withdrawal, a stranger's.
    admit({ senderDeviceId: NODE, localSpace: { ...LOCAL, nodeGrants: [G.active] } }),
    admit({ senderDeviceId: NODE, localSpace: { ...LOCAL, nodeGrants: [] } }),
    admit({ senderDeviceId: NODE, localSpace: LOCAL, incomingNodeGrants: [G.active] }),
    admit({ senderDeviceId: NODE, localSpace: { ...LOCAL, nodeGrants: [G.active] }, incomingNodeGrants: [G.withdrawn] }),
    admit({ senderDeviceId: NODE, localSpace: { ...LOCAL, nodeGrants: [G.withdrawn] }, incomingNodeGrants: [G.active] }),
    admit({ senderDeviceId: NODE, localSpace: LOCAL, incomingNodeGrants: [G.byStranger] }),
    admit({ senderDeviceId: NODE, localSpace: LOCAL, incomingNodeGrants: [G.otherHouse] }),
    admit({ senderDeviceId: NODE, localSpace: LOCAL, incomingNodeGrants: 'x' }),
    admit({ senderDeviceId: 'node-kurz', localSpace: { ...LOCAL, nodeGrants: [G.active] } }),
    admit({ senderDeviceId: NODE, localSpace: { members: [], nodeGrants: [G.active] } }),
    // A hand-over in the packet that no approval carries: refused.
    admit({ senderDeviceId: X, incomingTransfer: { v: 1, space_id: S, old_founder_id: F, new_founder_id: X, transferred_at: T0 } }),
    admit({ senderDeviceId: X, incomingChain: [] }),
    admit({ senderDeviceId: X, incomingChain: 'x' }),
    // A first sync.
    admit({ ...FIRST, senderDeviceId: F }),
    admit({ ...FIRST, senderDeviceId: F, hasOwnJoinIntent: true, ownJoinFounderId: F }),
    admit({ ...FIRST, senderDeviceId: F, hasOwnJoinIntent: true }),
    admit({ ...FIRST, senderDeviceId: F, hasOwnJoinIntent: false, ownJoinFounderId: F }),
    admit({ ...FIRST, senderDeviceId: X, hasOwnJoinIntent: true, ownJoinFounderId: F }),
    admit({ ...FIRST, senderDeviceId: F_PC, hasOwnJoinIntent: true, ownJoinFounderId: F, incomingMembers: [{ deviceId: F, memberDevices: P.founder }] }),
    admit({ ...FIRST, senderDeviceId: F_PC, hasOwnJoinIntent: true, ownJoinFounderId: F, incomingMembers: [{ deviceId: F, memberDevices: P.strangerNamesFounderPc }] }),
    admit({ ...FIRST, senderDeviceId: F_PC, hasOwnJoinIntent: true, ownJoinFounderId: F, incomingMembers: [{ deviceId: F, memberDevices: { devices: 'x' } }] }),
    admit({ ...FIRST, senderDeviceId: F_PC, hasOwnJoinIntent: true, ownJoinFounderId: F, incomingMembers: 'x' }),
    admit({ ...FIRST, senderDeviceId: NODE, hasOwnJoinIntent: true, ownJoinFounderId: F, incomingNodeGrants: [G.active] }),
    admit({ ...FIRST, senderDeviceId: NODE, hasOwnJoinIntent: true, ownJoinFounderId: F, incomingNodeGrants: [G.byStranger] }),
    admit({ ...FIRST, senderDeviceId: NODE, hasOwnJoinIntent: true, ownJoinFounderId: F }),
    // My own account's device.
    admit({ ...FIRST, senderDeviceId: F, incomingMembers: [{ deviceId: F }, { deviceId: ME, memberDevices: P.mine }] }),
    admit({ ...FIRST, senderDeviceId: F, incomingMembers: [{ deviceId: ME, memberDevices: P.mineOtherHouse }] }),
    admit({ ...FIRST, senderDeviceId: X, incomingMembers: [{ deviceId: X, memberDevices: P.strangerNamesMe }] }),
    admit({ ...FIRST, senderDeviceId: X, incomingMembers: [{ deviceId: X, memberDevices: P.forgedMine }] }),
    admit({ ...FIRST, senderDeviceId: X, incomingMembers: [{ deviceId: M, memberDevices: P.mine }] }),
    admit({ ...FIRST, senderDeviceId: X, incomingMembers: [...Array(8).fill({ deviceId: X, memberDevices: P.forgedMine }), { deviceId: ME, memberDevices: P.mine }] }),
    admit({ ...FIRST, senderDeviceId: X, incomingMembers: [...Array(7).fill({ deviceId: X, memberDevices: P.forgedMine }), { deviceId: ME, memberDevices: P.mine }] }),
    admit({ ...FIRST, senderDeviceId: F, myAccountKeyJwk: null, incomingMembers: [{ deviceId: ME, memberDevices: P.mine }] }),
    admit({ ...FIRST, senderDeviceId: F, myDeviceId: '', incomingMembers: [{ deviceId: ME, memberDevices: P.mine }] }),
    admit({ ...FIRST, senderDeviceId: F, myDeviceId: ME, incomingMembers: [{ deviceId: ME, memberDevices: P.mine }] }),
    admit({ ...FIRST, senderDeviceId: F, myAccountKeyJwk: 5, incomingMembers: [{ deviceId: ME, memberDevices: { ...P.mine, accountKeyJwk: 7 } }] }),
    admit({ ...FIRST, senderDeviceId: F, incomingMembers: [null, 'x', { deviceId: ME }, { deviceId: ME, memberDevices: { devices: {} } }] }),
    admit({ ...FIRST, senderDeviceId: F, incomingMembers: 'abc' }),
    admit({ ...FIRST, senderDeviceId: F, incomingMembers: {} }),
    admit({ ...FIRST, senderDeviceId: F, localSpace: null }),
  ],
};

export const SCENARIOS: Scenario[] = [GATED, LOGIN, PREFS, SELECT, POINTER, OWN, INCOMING, ADMIT];

// ── the rig ─────────────────────────────────────────────────────────────────

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

/** The form `toISOString` writes, which the core reads itself (`sync/ask.rs` `iso_ms`). */
function coreReadsItself(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/.exec(s);
  if (!m) return false;
  const [mo, d, h, mi, se] = [m[2], m[3], m[4], m[5], m[6]].map(Number);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h <= 23 && mi <= 59 && se <= 59;
}

/** A socket that never opens: the login waits for `open`, `close` is counted. */
function quietSocket() {
  const ws = { readyState: 0, closed: 0, sent: [] as string[], addEventListener() {}, removeEventListener() {}, send(t: string) { ws.sent.push(t); }, close() { ws.closed += 1; } };
  return ws;
}

/** The checks `admitSpaceSync` asks of the web, recorded as the core asked them. */
async function askedFor(input: unknown): Promise<Record<string, unknown>> {
  const { houseLineAsync, houseText } = await import('../../../src/app/lib/core/house-core');
  const { verifyMemberDevices } = await import('../../../src/app/lib/space-member-devices');
  const { resolveIncomingFounderId } = await import('../../../src/app/lib/space-role-signature');
  const { activeNodeGrant, verifyIncomingNodeGrants } = await import('../../../src/app/lib/node-grant');
  const asked: Record<string, unknown> = {};
  const note = (fn: string, f: (...a: never[]) => unknown) => async (...a: unknown[]) => {
    const r = (await (f as (...x: unknown[]) => unknown)(...a)) ?? null;
    asked[JSON.stringify([fn, ...a.map((x) => (x === undefined ? null : JSON.stringify(x)))])] = r;
    return r;
  };
  await houseLineAsync<string>('admitSpaceSync', { input: houseText(input), at: houseText(Date.now()) }, {
    activeNodeGrant: note('activeNodeGrant', ((s: never, n: never) => !!activeNodeGrant(s, n)) as never),
    verifyIncomingNodeGrants: note('verifyIncomingNodeGrants', verifyIncomingNodeGrants as never),
    resolveIncomingFounderId: note('resolveIncomingFounderId', resolveIncomingFounderId as never),
    verifyMemberDevices: note('verifyMemberDevices', verifyMemberDevices as never),
  });
  return asked;
}

async function rigOps() {
  const gatedM = await import('../../../src/app/lib/space-sync-gated-hold');
  const auth = await import('../../../src/app/lib/space-socket-auth');
  const D = await import('../../../src/app/lib/spaces-domain');
  const W = await import('../../../src/app/lib/space-wake');
  const A = await import('../../../src/app/lib/space-sync-admission');
  const Q = await import('../../../src/app/lib/signal/push-wakeup');
  const session = await import('../../../src/app/auth/session-token');
  const { loadIdentity } = await import('../../../src/app/auth/identity');
  const crypto = await import('../../../src/app/auth/crypto');
  const signer = await crypto.exportKeyPairAsJWK(await crypto.generateIdentityKeyPair());
  const realFetch = globalThis.fetch;
  return async (st: Step): Promise<{ ret: unknown; extra?: Record<string, unknown> }> => {
    const a = st as Record<string, unknown>;
    const dates: Record<string, number | null> = {};
    const DateNow = Date as unknown as { parse: (s: unknown) => number };
    const realParse = DateNow.parse;
    DateNow.parse = (s: unknown) => {
      const ms = realParse.call(Date, s);
      const t = String(s);
      if (!coreReadsItself(t)) dates[t] = Number.isNaN(ms) ? null : ms;
      return ms;
    };
    const done = (ret: unknown, extra: Record<string, unknown> = {}) => ({ ret, extra: { ...extra, ...(Object.keys(dates).length ? { dates } : {}) } });
    const myId = () => loadIdentity()?.deviceId ?? null;
    try {
      switch (st.op) {
        case 'gated': {
          const may = val(a.may) as Record<string, boolean>;
          return done(text(gatedM.syncLeavesGatedFieldsOpen({ ...(val(a.args) as object), may: (f: string) => may[f] } as never)));
        }
        case 'reply': {
          session.clearSessionToken();
          const ws = quietSocket();
          let ready = 0;
          let warned = 0;
          const warn = console.warn;
          const realSetTimeout = globalThis.setTimeout;
          console.warn = () => { warned += 1; };
          (globalThis as { setTimeout: unknown }).setTimeout = () => 0;
          try {
            const check = auth.attachSpaceSocketAuth(ws as never, { deviceId: myId() ?? ME } as never, () => { ready += 1; });
            const rets = (val(a.frames) as unknown[]).map((f) => check(f));
            return done(text(rets), { closed: ws.closed, ready, warned, token: session.getSessionToken() });
          } finally {
            console.warn = warn;
            (globalThis as { setTimeout: unknown }).setTimeout = realSetTimeout;
          }
        }
        case 'normalize': return done(text(D.normalizeSpaceWakePref(val(a.value))));
        case 'mayWake': return done(text(D.mayWake(val(a.pref) as never, val(a.cls) as never)));
        case 'isMessage': return done(text(W.isSpaceWakePrefMessage(val(a.payload))));
        case 'select': {
          const args = [val(a.space), val(a.selfDeviceId), val(a.targets), val(a.cursor)] as never[];
          return done(text(a.cap === undefined ? W.selectSpaceWakeTargets(...(args as [never, never, never, never])) : W.selectSpaceWakeTargets(...(args as [never, never, never, never]), val(a.cap) as number)));
        }
        case 'wake': {
          Q.resetSpaceWakeBudgetForTests();
          const cap = Q.freeSpaceWakeSlots();
          globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;
          try {
            W.wakeSpaceMembers({ deviceId: ME, publicKeyJwk: signer.publicKeyJwk, privateKeyJwk: signer.privateKeyJwk } as never, val(a.space) as never, val(a.targets) as never);
          } finally {
            globalThis.fetch = realFetch;
          }
          return done(null, { cap });
        }
        case 'publish':
        case 'reassert': {
          globalThis.fetch = (async () => new Response('{}', { status: 500 })) as typeof fetch;
          const id = myId();
          try {
            if (st.op === 'publish') W.publishSpaceWakePref(val(a.spaceId) as string, val(a.wake) as never);
            else W.reassertSpaceWakePref(val(a.spaceId) as string, val(a.localPref) as never);
          } finally {
            globalThis.fetch = realFetch;
          }
          return done(null, { myId: id });
        }
        case 'incoming': {
          const id = myId();
          W.applyIncomingWakePref(val(a.payload) as never, val(a.senderDeviceId) as string);
          return done(null, { myId: id });
        }
        case 'admit': {
          const input = val(a.input);
          const ret = await A.admitSpaceSync(input as never);
          return done(text(ret), { asked: await askedFor(input) });
        }
        default: throw new Error(`people vectors: no op ${st.op}`);
      }
    } catch (e) {
      if (Object.keys(dates).length) (st as Record<string, unknown>).dates = dates;
      if (st.op === 'publish' || st.op === 'reassert' || st.op === 'incoming') (st as Record<string, unknown>).myId = myId();
      throw e;
    } finally {
      DateNow.parse = realParse;
    }
  };
}

export async function build() {
  return withRig('house-line-4008a', [SPACES, CURSOR], async (rig) => {
    const { commonOps } = await import('./people');
    const op = await rigOps();
    const common = commonOps(rig, () => ({ displayName: 'Ich', publicKeyJwk: FX.me.accountKeyJwk }));
    const played = await play(rig, SCENARIOS, common, op);
    return {
      note: 'Card 6 house sync line (4008a): every step is one web function with its arguments as JSON text (absent = undefined) and its answer ret (JSON text, or the error it threw); after = the houses and the wake pointer stored; dates = Date.parse of every text the call read that is not in the toISOString form (null = NaN); myId = this device in the house; asked = the answers of the signature checks to the core (need key → answer).',
      sources: ['src/app/lib/space-sync-admission.ts', 'src/app/lib/space-sync-gated-hold.ts', 'src/app/lib/space-wake.ts', 'src/app/lib/space-socket-auth.ts', 'src/app/lib/spaces-domain.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-line', [
    ['no malformed input threw', (s) => throws(s)],
    ['no gated field held the version', (s) => s.op === 'gated' && s.ret === 'true'],
    ['no gated field let the version through', (s) => s.op === 'gated' && s.ret === 'false'],
    ['no member was admitted', (s) => s.op === 'admit' && typeof s.ret === 'string' && s.ret.includes('"reason":"member"')],
    ['no own account device was admitted', (s) => s.op === 'admit' && typeof s.ret === 'string' && s.ret.includes('"own-account-device"')],
    ['no house node was admitted', (s) => s.op === 'admit' && typeof s.ret === 'string' && s.ret.includes('"house-node"')],
    ['no first sync on the join intent', (s) => s.op === 'admit' && typeof s.ret === 'string' && s.ret.includes('"anchoredFounderId"')],
    ['no stranger was refused', (s) => s.op === 'admit' && typeof s.ret === 'string' && s.ret.includes('"not-a-member"')],
    ['no login came through', (s) => s.op === 'reply' && (s as { ready?: number }).ready === 1],
  ]);
}
