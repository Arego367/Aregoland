/**
 * House founder and anchor vectors (N2, 4011a; card 6 part 4, slice a —
 * „Gründer, Anker"): written by the web app's own functions in
 * `space-founder-gone.ts` (the founder's choice for when the founder account
 * is gone), `space-founder-gone-status.ts` (the server's word that a house
 * stands without its founder, `aregoland_space_founder_gone`),
 * `space-anchor-failure.ts` (why the founder anchor at the server failed,
 * `aregoland_space_anchor_failed`) and `space-founder-sibling.ts` (the
 * founder's second device is neither a second founder nor a member, 3278e).
 *
 * Two kinds of record in one file:
 *
 *   * `scenarios` — the stores, with the harness of `people.ts`: before each
 *     scenario the store is empty, the clock moves one minute per step, every
 *     step records its answer (`ret`, JSON text, or the error's name), the
 *     events fired and the stored texts after (`after.store`, `after.shelf`);
 *   * `cases` — the founder-sibling rules: each names its function (`fn`), its
 *     arguments (`args`, each JSON text, absent = `undefined`), the moment
 *     (`now`) and its answer (`ret`; `dropFounderSiblingEntries` answers the
 *     indices of the members it keeps, `null` = the same list). The device
 *     list proofs are signed for real (card 2's chain, `env.ts`' deterministic
 *     nonce).
 *
 * Since 4011a these functions are adapters over the core
 * (`core/src/cards/house/founder_end.rs`), so writing this file runs the core
 * — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_founder_end.rs`).
 */
import { installEnv, FIXED_NOW } from './env';
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, withRig } from './people';

export const KEYS = ['aregoland_space_anchor_failed', 'aregoland_space_founder_gone'] as const;

const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const A = 'aregoland_space_anchor_failed';
const G = 'aregoland_space_founder_gone';
const AT = '2026-10-01T10:00:00.000Z';
const END = '2026-11-30T10:00:00.000Z';

// ── the founder's choice ───────────────────────────────────────────────────

const ACTION: Scenario = {
  name: 'the founder gone choice',
  steps: [undefined, null, 'dissolve', 'transfer', 'Dissolve', ' dissolve', '', 0, 1, true, ['dissolve'], { dissolve: 1 }]
    .map((value) => ({ op: 'goneAction', ...(value === undefined ? {} : { value: j(value) }) })),
};

// ── the founder-gone state ─────────────────────────────────────────────────

const GONE: Scenario = {
  name: 'the founder gone state',
  steps: [
    { op: 'gone', id: 's1' },
    { op: 'allGone' },
    { op: 'markGone', id: 's1', at: j(AT), ends: j(END) },
    { op: 'gone', id: 's1' },
    // The same state again: nothing written, nothing fired.
    { op: 'markGone', id: 's1', at: j(AT), ends: j(END) },
    { op: 'markGone', id: 's1', at: j(AT), ends: j(null) },
    { op: 'markGone', id: 's1', at: j(AT) },
    { op: 'markGone', id: 's1', at: j(AT), ends: j(END) },
    { op: 'markGone', id: 's2', at: j('2026-10-02T10:00:00.000Z') },
    { op: 'markGone', id: '', at: j(AT), ends: j(END) },
    { op: 'markGone', id: 's3', at: j(''), ends: j(END) },
    { op: 'markGone', id: 's3', ends: j(END) },
    { op: 'allGone' },
    { op: 'gone', id: 's2' },
    { op: 'gone', id: '' },
    { op: 'gone', id: 'nope' },
    { op: 'gone', id: 'toString' },
    { op: 'gone', id: '__proto__' },
    { op: 'markGone', id: '__proto__', at: j(AT), ends: j(END) },
    { op: 'gone', id: '__proto__' },
    { op: 'markGone', id: 'constructor', at: j(AT), ends: j(END) },
    { op: 'gone', id: 'constructor' },
    { op: 'clearGone', id: 'constructor' },
    { op: 'clearGone', id: 'toString' },
    { op: 'clearGone', id: 's1' },
    { op: 'clearGone', id: 's1' },
    { op: 'clearGone', id: '' },
    { op: 'clearGone', id: 'nope' },
    { op: 'allGone' },
    // What a full device does: the write waits on the shelf, the reader sees it.
    { op: 'full', on: true },
    { op: 'markGone', id: 's4', at: j(AT), ends: j(END) },
    { op: 'gone', id: 's4' },
    { op: 'full', on: false },
    ...['kaputt', '', 'null', '5', '"text"', '[]', '[1]', 'true', j({ s1: 'abc', s2: 5, s3: null, s4: [1], s5: { founderGoneAt: AT, graceEndsAt: END, extra: 1 } }), j({ 2: { founderGoneAt: AT }, b: { founderGoneAt: AT }, 1: { founderGoneAt: AT } })]
      .flatMap((value) => [
        raw(G, value),
        ...['s1', 's2', 's3', 's5', '1'].map((id) => ({ op: 'gone', id })),
        { op: 'allGone' },
        { op: 'markGone', id: 's1', at: j(AT), ends: j(END) },
        raw(G, value),
        { op: 'markGone', id: 's5', at: j(AT), ends: j(END) },
        { op: 'markGone', id: 's5', at: j(AT) },
        raw(G, value),
        { op: 'clearGone', id: 's3' },
        { op: 'clearGone', id: 'b' },
      ]),
    // Stamps of another type, as a peer's sync could hand them on.
    raw(G, j({ s1: { founderGoneAt: 5, graceEndsAt: null } })),
    { op: 'markGone', id: 's1', at: j(5) },
    { op: 'markGone', id: 's1', at: j(5), ends: j(null) },
    { op: 'markGone', id: 's1', at: j('5') },
  ],
};

// ── the anchor failures ────────────────────────────────────────────────────

const fail = (id: string, name: unknown, reason: unknown, status?: unknown, code?: unknown): Step => ({
  op: 'noteFailure', id, ...(name === undefined ? {} : { name: j(name) }), reason: j(reason),
  ...(status === undefined ? {} : { status: j(status) }), ...(code === undefined ? {} : { code: j(code) }),
});

const ANCHOR: Scenario = {
  name: 'the anchor failures',
  steps: [
    { op: 'failure', id: 's1' },
    { op: 'failures' },
    fail('s1', 'Sonnenweg', 'nicht_erreichbar'),
    { op: 'failure', id: 's1' },
    fail('s1', undefined, 'fremd', 403, 'not_founder'),
    fail('s1', '', 'uhr_falsch', 401, 'timestamp_skew'),
    fail('s1', 'Neuer Name', 'abgelehnt', 0, ''),
    { op: 'failure', id: 's1' },
    fail('s2', undefined, 'zu_jung', 403, 'fsk_zu_niedrig'),
    fail('s3', 'Drei', 'nicht_erreichbar', '500', 7),
    fail('', 'Leer', 'fremd'),
    fail('s4', 'Vier', 5),
    { op: 'failures' },
    { op: 'failure', id: 's4' },
    { op: 'failure', id: '' },
    { op: 'failure', id: 'toString' },
    { op: 'failure', id: '__proto__' },
    fail('__proto__', 'Proto', 'fremd'),
    { op: 'failure', id: '__proto__' },
    fail('toString', 'Name', 'fremd'),
    { op: 'failure', id: 'toString' },
    { op: 'clearFailure', id: 'toString' },
    { op: 'clearFailure', id: 'valueOf' },
    { op: 'clearFailure', id: 's1' },
    { op: 'clearFailure', id: 's1' },
    { op: 'clearFailure', id: '' },
    { op: 'failures' },
    { op: 'full', on: true },
    fail('s5', 'Fünf', 'nicht_erreichbar', 503),
    { op: 'failure', id: 's5' },
    { op: 'failures' },
    { op: 'full', on: false },
    ...['kaputt', '', 'null', '5', '"text"', '[]', '[{"reason":"fremd","spaceId":"x"}]', 'true',
      j({ s1: 'abc', s2: 5, s3: null, s4: [1], s5: { spaceId: 's5', reason: 'fremd', firstAt: AT, attempts: '3', spaceName: 'Alt' }, s6: { reason: 7, spaceId: 's6' }, s7: { reason: 'fremd' } }),
      j({ b: { spaceId: 'b', reason: 'fremd', firstAt: '2026-10-03T00:00:00.000Z' }, 2: { spaceId: '2', reason: 'fremd', firstAt: '2026-10-01T00:00:00.000Z' }, a: { spaceId: 'a', reason: 'fremd' }, 1: { spaceId: '1', reason: 'fremd', firstAt: 5 }, c: { spaceId: 'c', reason: 'fremd', firstAt: '2026-10-01T00:00:00.000Z' }, d: { spaceId: 'd', reason: 'fremd', firstAt: { x: 1 } }, e: { spaceId: 'e', reason: 'fremd', firstAt: [3, 'b'] }, f: { spaceId: 'f', reason: 'fremd', firstAt: null } }),
    ].flatMap((value) => [
      raw(A, value),
      ...['s1', 's2', 's3', 's5', 's6', 's7', '0'].map((id) => ({ op: 'failure', id })),
      { op: 'failures' },
      fail('s5', undefined, 'abgelehnt', 400),
      raw(A, value),
      fail('s1', 'Eins', 'fremd'),
      raw(A, value),
      { op: 'clearFailure', id: 's3' },
      { op: 'clearFailure', id: 'b' },
    ]),
    // A stored entry with numbers and other types around it.
    raw(A, j({ s1: { spaceId: 's1', reason: 'fremd', firstAt: 7, attempts: 2.5, spaceName: 0 } })),
    fail('s1', undefined, 'fremd'),
    raw(A, j({ s1: { spaceId: 's1', reason: 'fremd', attempts: null, firstAt: null } })),
    fail('s1', undefined, 'fremd'),
    raw(A, j({ s1: { spaceId: 's1', reason: 'fremd', attempts: true, firstAt: false } })),
    fail('s1', undefined, 'fremd'),
    raw(A, j({ s1: { spaceId: 's1', reason: 'fremd', attempts: [1], firstAt: '' } })),
    fail('s1', undefined, 'fremd'),
  ],
};

export const SCENARIOS = [ACTION, GONE, ANCHOR];

/** The JSON text a step hands in as a value, parsed (absent = `undefined`). */
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  const GA = await import('../../../src/app/lib/space-founder-gone');
  const GS = await import('../../../src/app/lib/space-founder-gone-status');
  const AF = await import('../../../src/app/lib/space-anchor-failure');
  return async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    switch (st.op) {
      case 'goneAction': return { ret: text(GA.normalizeFounderGoneAction(val(a.value))) };
      case 'gone': return { ret: text(GS.founderGoneFor(a.id as string)) };
      case 'allGone': return { ret: text(GS.allFounderGone()) };
      case 'markGone': GS.markFounderGone(a.id as string, val(a.at) as string, val(a.ends) as string | null); return { ret: null };
      case 'clearGone': GS.clearFounderGone(a.id as string); return { ret: null };
      case 'failure': return { ret: text(AF.loadSpaceAnchorFailure(a.id as string)) };
      case 'failures': return { ret: text(AF.loadSpaceAnchorFailures()) };
      case 'noteFailure': AF.noteSpaceAnchorFailure(a.id as string, val(a.name) as string, val(a.reason) as never, val(a.status) as number, val(a.code) as string); return { ret: null };
      case 'clearFailure': AF.clearSpaceAnchorFailure(a.id as string); return { ret: null };
      default: throw new Error(`people vectors: no op ${st.op}`);
    }
  };
}

// ── the founder's sibling device ───────────────────────────────────────────

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

async function siblingCases(): Promise<{ people: Record<string, unknown>; cases: Array<Record<string, unknown>> }> {
  const env = installEnv('house-founder-end-4011a');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  const clock = FIXED_NOW;
  g.Date = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  let cluster: unknown = null;
  const realFetch = g.fetch;
  g.fetch = async (url: unknown) => {
    if (String(url).includes('/identity/list') && cluster) return { ok: true, status: 200, json: async () => ({ linked_identities: cluster }) } as Response;
    return { ok: false, status: 500, json: async () => ({}) } as Response;
  };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const dev = await import('../../../src/app/lib/space-member-devices');
    const sib = await import('../../../src/app/lib/space-founder-sibling');
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import('../../../src/app/auth/crypto');
    const { setSessionToken } = await import('../../../src/app/auth/session-token');
    const ls = globalThis.localStorage;
    const CERT_DOMAIN = 'aregoland-account-key-cert:v1:';
    const canonicalPub = (jwk: JsonWebKey) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
    interface Device { deviceId: string; publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey; accountKeyCert: string }
    interface Account { pub: JsonWebKey; priv: JsonWebKey }
    const account = async (): Promise<Account> => {
      const a = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { pub: a.publicKeyJwk, priv: a.privateKeyJwk! };
    };
    const device = async (acct: Account): Promise<Device> => {
      const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      const deviceId = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
      const accountKeyCert = await signData({ privateKeyJwk: kp.privateKeyJwk } as never, CERT_DOMAIN + canonicalPub(acct.pub));
      return { deviceId, publicKeyJwk: kp.publicKeyJwk, privateKeyJwk: kp.privateKeyJwk!, accountKeyCert };
    };
    const FA = await account();
    const F = await device(FA);
    const F2 = await device(FA);
    const F3 = await device(FA);
    const OA = await account();
    const O = await device(OA);
    const O2 = await device(OA);
    const SP = 'space-4011-sibling';
    const actAs = (d: Device, a: Account, roster: Device[]) => {
      ls.setItem('aregoland_identity', JSON.stringify({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk, displayName: 'V', isMainDevice: true, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: a.pub, privateKeyJwk: a.priv, createdAt: '2026-01-01T00:00:00.000Z' }));
      ls.setItem('aregoland_account_key_cert', JSON.stringify({ pub: canonicalPub(a.pub), sig: d.accountKeyCert }));
      ls.setItem('aregoland_eudi_hash', 'a'.repeat(64));
      ls.setItem('aregoland_account_devices', JSON.stringify(Object.fromEntries([d, ...roster].map((x) => [x.deviceId, {
        deviceId: x.deviceId, publicKeyJwk: x.publicKeyJwk, isMain: x === d, updatedAt: '2026-08-01T00:00:00.000Z', accountKeyCert: x.accountKeyCert,
      }]))));
    };
    setSessionToken('token-4011a');
    ls.setItem('aregoland_spaces', JSON.stringify([{ id: SP, name: 'Haus', founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: 'founder', roles: ['founder'] }] }]));
    const listed = (...ds: Device[]) => ds.map((x) => ({ device_id: x.deviceId, is_separated: false }));
    actAs(F, FA, [F2, F3]);
    cluster = listed(F, F2, F3);
    const proof = (await dev.buildOwnMemberDevices(SP))?.proof;
    actAs(O, OA, [O2]);
    cluster = listed(O, O2);
    const foreign = (await dev.buildOwnMemberDevices(SP))?.proof;
    cluster = null;
    if (!proof || !foreign) throw new Error('house-founder-end vectors: no device list proof');
    for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_account_devices', 'aregoland_eudi_hash', 'aregoland_spaces']) ls.removeItem(k);

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown) => {
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: argText(args), now: clock, ret });
    };

    // ── which founder stands behind the pinned device ──────────────────────
    const row = (d: Device | string | number, extra: Record<string, unknown> = {}) => ({ deviceId: typeof d === 'object' ? d.deviceId : d, role: 'member', ...extra });
    const behind = (label: string, input: Record<string, unknown>) =>
      add(`behind: ${label}`, 'founderBehindPinnedSibling', input, () => sib.founderBehindPinnedSibling(input as never));
    const members = [row(F, { role: 'founder', memberDevices: proof }), row(O)];
    const forge = (p: Record<string, unknown>, k: string, v: unknown) => ({ ...p, [k]: v });
    await behind('the pinned device is a sibling of the founder', { spaceId: SP, pinnedFounderId: F2.deviceId, incomingFounderId: F.deviceId, incomingMembers: members, now: FIXED_NOW });
    await behind('the clock default', { spaceId: SP, pinnedFounderId: F3.deviceId, incomingFounderId: F.deviceId, incomingMembers: members });
    await behind('nothing pinned', { spaceId: SP, pinnedFounderId: undefined, incomingFounderId: F.deviceId, incomingMembers: members, now: FIXED_NOW });
    await behind('pinned empty', { spaceId: SP, pinnedFounderId: '', incomingFounderId: F.deviceId, incomingMembers: members, now: FIXED_NOW });
    await behind('the same founder', { spaceId: SP, pinnedFounderId: F.deviceId, incomingFounderId: F.deviceId, incomingMembers: members, now: FIXED_NOW });
    await behind('no incoming founder', { spaceId: SP, pinnedFounderId: F2.deviceId, incomingFounderId: '', incomingMembers: members, now: FIXED_NOW });
    await behind('the incoming founder no text', { spaceId: SP, pinnedFounderId: F2.deviceId, incomingFounderId: 5, incomingMembers: members, now: FIXED_NOW });
    await behind('the members no list', { spaceId: SP, pinnedFounderId: F2.deviceId, incomingFounderId: F.deviceId, incomingMembers: { a: 1 }, now: FIXED_NOW });
    await behind('the founder without an entry', { spaceId: SP, pinnedFounderId: F2.deviceId, incomingFounderId: F.deviceId, incomingMembers: [row(O), null, 'x'], now: FIXED_NOW });
    await behind('the founder entry without a list', { spaceId: SP, pinnedFounderId: F2.deviceId, incomingFounderId: F.deviceId, incomingMembers: [null, row(F)], now: FIXED_NOW });
    await behind('the list without the pinned device', { spaceId: SP, pinnedFounderId: O.deviceId, incomingFounderId: F.deviceId, incomingMembers: members, now: FIXED_NOW });
    await behind('the devices no list', { spaceId: SP, pinnedFounderId: F2.deviceId, incomingFounderId: F.deviceId, incomingMembers: [row(F, { memberDevices: forge(proof as never, 'devices', 'x') })], now: FIXED_NOW });
    await behind('a list proof of another account', { spaceId: SP, pinnedFounderId: O2.deviceId, incomingFounderId: F.deviceId, incomingMembers: [row(F, { memberDevices: foreign })], now: FIXED_NOW });
    await behind('a forged signature', { spaceId: SP, pinnedFounderId: F2.deviceId, incomingFounderId: F.deviceId, incomingMembers: [row(F, { memberDevices: forge(proof as never, 'sig', (foreign as { sig: string }).sig) })], now: FIXED_NOW });
    await behind('a stranger slipped into the list', { spaceId: SP, pinnedFounderId: O.deviceId, incomingFounderId: F.deviceId, incomingMembers: [row(F, { memberDevices: forge(proof as never, 'devices', [...(proof as { devices: unknown[] }).devices, { deviceId: O.deviceId, publicKeyJwk: O.publicKeyJwk, accountKeyCert: O.accountKeyCert }]) })], now: FIXED_NOW });
    await behind('another house', { spaceId: 'space-other', pinnedFounderId: F2.deviceId, incomingFounderId: F.deviceId, incomingMembers: members, now: FIXED_NOW });
    await behind('a proof from the future', { spaceId: SP, pinnedFounderId: F2.deviceId, incomingFounderId: F.deviceId, incomingMembers: members, now: FIXED_NOW - 6 * 60_000 });
    await behind('the proof a text', { spaceId: SP, pinnedFounderId: F2.deviceId, incomingFounderId: F.deviceId, incomingMembers: [row(F, { memberDevices: 'proof' })], now: FIXED_NOW });
    await behind('a device entry null', { spaceId: SP, pinnedFounderId: F2.deviceId, incomingFounderId: F.deviceId, incomingMembers: [row(F, { memberDevices: forge(proof as never, 'devices', [null, ...(proof as { devices: unknown[] }).devices]) })], now: FIXED_NOW });

    // ── the founder's own devices leave the roster ─────────────────────────
    const drop = (label: string, list: unknown, founderId: unknown) =>
      add(`drop: ${label}`, 'dropFounderSiblingEntries', { members: list, founderId }, () => {
        const out = sib.dropFounderSiblingEntries(list as never, founderId as never);
        return out === list ? null : out.map((m) => (list as unknown[]).indexOf(m));
      });
    const listOf = (...ids: unknown[]) => ({ devices: ids.map((deviceId) => (deviceId === null ? null : { deviceId })) });
    await drop('the siblings go', [row('f', { memberDevices: listOf('f2', 'f3') }), row('f2'), row('m'), row('f3'), row('f2')], 'f');
    await drop('no founder id', [row('f', { memberDevices: listOf('f2') }), row('f2')], undefined);
    await drop('an empty founder id', [row('f', { memberDevices: listOf('f2') }), row('f2')], '');
    await drop('the founder without a list', [row('f'), row('f2')], 'f');
    await drop('the founder not in the roster', [row('m'), row('f2')], 'f');
    await drop('an empty list', [row('f', { memberDevices: listOf() }), row('f2')], 'f');
    await drop('the list names the founder itself', [row('f', { memberDevices: listOf('f') }), row('m')], 'f');
    await drop('entries without id', [row('f', { memberDevices: listOf(null, '', 'f2') }), row('f2'), row('')], 'f');
    await drop('the devices a text', [row('f', { memberDevices: { devices: 'f2' } }), row('f2')], 'f');
    await drop('the devices an object', [row('f', { memberDevices: { devices: { 0: 'f2' } } }), row('f2')], 'f');
    await drop('the devices null', [row('f', { memberDevices: { devices: null } }), row('f2')], 'f');
    await drop('the list a text', [row('f', { memberDevices: 'f2' }), row('f2')], 'f');
    await drop('a null member before the founder', [null, row('f', { memberDevices: listOf('f2') })], 'f');
    await drop('a null member after the founder', [row('f', { memberDevices: listOf('f2') }), null, row('f2')], 'f');
    await drop('a null member, no siblings', [row('f'), null], 'f');
    await drop('primitives in the roster', [row('f', { memberDevices: listOf('f2') }), 5, 'f2', row('f2')], 'f');
    await drop('numbers as ids', [row(7 as never, { memberDevices: listOf(8, 9) }), row(8 as never), row('8')], 7);
    await drop('the members no list', { a: 1 }, 'f');
    await drop('the members a text', 'ff', 'f');
    await drop('the members null', null, 'f');
    await drop('the members null, no founder', null, '');
    await drop('the founder twice, the first counts', [row('f', { memberDevices: listOf('a') }), row('f', { memberDevices: listOf('b') }), row('a'), row('b')], 'f');

    return {
      people: Object.fromEntries(Object.entries({ F, F2, F3, O, O2 }).map(([k, p]) => [k, { id: p.deviceId, publicJwk: p.publicKeyJwk }])),
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function build() {
  const scenarios = await withRig('house-founder-end-4011a', KEYS, async (rig) => {
    const op = await rigOps();
    const common = commonOps(rig, () => ({}));
    return play(rig, SCENARIOS, common, op);
  });
  const { people, cases } = await siblingCases();
  return {
    note: 'Card 6 founder and anchor (4011a). scenarios: each starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined), its answer ret (JSON text, or the error it threw), the events and the stored texts after. cases: the founder-sibling rules of space-founder-sibling.ts with their arguments (args, each JSON text), the moment (now) and the answer (ret, JSON text or "throws <name>"; dropFounderSiblingEntries answers the indices it keeps, null = the same list).',
    sources: ['src/app/lib/space-founder-gone.ts', 'src/app/lib/space-founder-gone-status.ts', 'src/app/lib/space-anchor-failure.ts', 'src/app/lib/space-founder-sibling.ts'],
    scenarios,
    people,
    cases,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems = problemsOf(doc as never, 'house-founder-end', [
    ['a founder-gone mark', (s) => s.op === 'markGone'],
    ['an anchor failure', (s) => s.op === 'noteFailure'],
    ['the failures listed', (s) => s.op === 'failures' && s.ret !== '[]'],
  ]);
  if (!Array.isArray(doc.cases) || doc.cases.length < 40) problems.push('house-founder-end: fewer sibling cases than written');
  if (!doc.cases.some((c) => c.fn === 'founderBehindPinnedSibling' && typeof c.ret === 'string' && c.ret.startsWith('"'))) problems.push('house-founder-end: no founder found behind a sibling');
  return problems;
}
