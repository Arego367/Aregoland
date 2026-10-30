/**
 * House rights vectors (N2, 4010a; card 6 part 3a „members, roles, ACL" —
 * the small rules): written by the web app's own functions.
 *
 * * `bans` — the house ban calls of `space-bans.ts` (set, the house's list,
 *   the own list, lift; the signed string of a ban; the notice a banned
 *   person reads out of an answer) and the admission ticket of
 *   `space-admission.ts`. Each case is one web function with its arguments as
 *   JSON text (`args`, absent = `undefined`), the moment it ran (`at`), the
 *   session token it read, the server's answers in order (`answers`:
 *   `{status, text}`, `null` = `fetch` threw) and what came out: the strings
 *   signed with their signatures (`signed`), the requests sent (`requests`:
 *   method, path relative to the server base, headers, body — the body and
 *   every JSON header as sorted JSON, 3642l) and the answer `ret` (JSON text).
 *   The admission ticket is a run of calls on one fresh memory (`calls`).
 * * `rules` — what a founder publishes as the house's reader lists
 *   (`founderAclsOf` and the five lists of `spaces-domain.ts` /
 *   `space-helper.ts` it is made of), the presence watch list of house members
 *   (`houseMemberWatch`), the sender check of a circle message
 *   (`isGroupMessageSenderAuthorized`) and the guardians this device knows of
 *   a child (`localGuardiansOfChild`, `isOwnChildData`, `isMyChild`). Each case
 *   names its function, its arguments (`args`, each JSON text) and its answer (`ret`,
 *   JSON text, or `throws <name>`); what the function asked of other files
 *   stands with it (`asked`: the role matrix, the account mapping of a sender,
 *   the facts of the child) in the order it asked.
 *
 * Since 4010a these functions are adapters over the core (`core/src/cards/
 * house/server/{bans,admission}.rs`, `core/src/cards/house/rights.rs`), so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_house_rights.rs`).
 * The ECDSA signatures come from the writer's deterministic nonce
 * (`env.ts`): verify them, do not expect to reproduce them.
 */
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

type Answer = { status: number; text: string } | null;
interface Captured { method: string; path: string; headers: Array<[string, string]>; body: string }

/** JSON with every object's members sorted (the wire's JSON values, 3642l). */
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])]));
  }
  return v;
}
const sortedText = (t: string) => {
  try { return JSON.stringify(sorted(JSON.parse(t))); } catch { return t; }
};

function headersOf(h: HeadersInit | undefined): Array<[string, string]> {
  const raw: Array<[string, string]> = !h ? [] : h instanceof Headers ? [...h.entries()]
    : Array.isArray(h) ? h.map(([k, v]) => [k, v]) : Object.entries(h).map(([k, v]) => [k, String(v)]);
  return raw.map(([k, v]) => [k.toLowerCase(), k.toLowerCase() === 'x-aregoland-pubkey' ? sortedText(v) : v]);
}

const relative = (url: string) => url.replace(/^[a-z]+:\/\/[^/]+/i, '');
const ok = (body: unknown, status = 200): Answer => ({ status, text: JSON.stringify(body) });
const bad = (status: number, body?: unknown): Answer => ({ status, text: body === undefined ? '' : JSON.stringify(body) });
const raw = (status: number, text: string): Answer => ({ status, text });

/** `undefined` as the JSON text the core reads (`null` = left out). */
const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-rights-4010');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  let clock = FIXED_NOW;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now() { return clock; }
  } as DateConstructor;
  g.Date = PinnedDate;
  const hadLocation = Object.getOwnPropertyDescriptor(g, 'location');
  Object.defineProperty(g, 'location', { configurable: true, writable: true, value: { origin: 'https://app.aregoland.eu', protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu' } });
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  const realFetch = g.fetch;
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { setSessionToken } = await import('../../../src/app/auth/session-token');
    const bans = await import('../../../src/app/lib/space-bans');
    const admission = await import('../../../src/app/lib/space-admission');
    const acl = await import('../../../src/app/lib/space-acl');
    const domain = await import('../../../src/app/lib/spaces-domain');
    const helper = await import('../../../src/app/lib/space-helper');
    const matrix = await import('../../../src/app/lib/space-role-matrix-signature');
    const watch = await import('../../../src/app/lib/house-member-watch');
    const guard = await import('../../../src/app/lib/group-message-guard');
    const guardians = await import('../../../src/app/lib/space-child-guardians');
    const { loadIdentity, getVerwalter } = await import('../../../src/app/auth/identity');
    const { loadLinkedChildren } = await import('../../../src/app/lib/guardian-children');
    const { childDeviceAliases } = await import('../../../src/app/lib/child-device-aliases');
    const { getFamilyRound } = await import('../../../src/app/lib/family-round');
    const ls = globalThis.localStorage;

    const me = p256FromScalar(pattern(32, 150));
    const ME = await deriveDeviceIdFromJwk(me.publicJwk);
    const auth = { callerId: ME, signingKey: { keyType: 'jwk', privateKeyJwk: me.privateJwk }, publicKeyJwk: me.publicJwk };
    const TOKEN = 'c5e1f2a3'.repeat(8);
    const S = 'space-4010-a';
    const S2 = 'space 4010/ü?&';

    // ── bans and the admission ticket: server calls ──────────────────────────
    const serverCases: Array<Record<string, unknown>> = [];

    /** Scripted server, recording what was sent and signed. */
    const scripted = (name: string, answers: Answer[]) => {
      const requests: Captured[] = [];
      const signed: Array<[string, string]> = [];
      let n = 0;
      g.fetch = async (input: string | URL, init: RequestInit = {}) => {
        requests.push({
          method: (init.method ?? 'GET').toUpperCase(),
          path: relative(String(input)),
          headers: headersOf(init.headers),
          body: typeof init.body === 'string' ? sortedText(init.body) : '',
        });
        const a = answers[n++];
        if (a === undefined) throw new Error(`house-rights vectors: ${name} sent more than scripted`);
        if (a === null) throw new TypeError('Failed to fetch');
        return new Response(a.status === 204 ? null : a.text, { status: a.status, headers: { 'Content-Type': 'application/json' } });
      };
      Object.defineProperty(subtle, 'sign', {
        configurable: true, writable: true,
        value: async (algorithm: unknown, key: CryptoKey, data: BufferSource) => {
          const out = await (envSign as (...a: unknown[]) => Promise<ArrayBuffer>).call(subtle, algorithm, key, data);
          const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          signed.push([new TextDecoder().decode(bytes), Buffer.from(new Uint8Array(out)).toString('base64')]);
          return out;
        },
      });
      return {
        requests, signed,
        done: () => {
          g.fetch = realFetch;
          Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
          if (n !== answers.length) throw new Error(`house-rights vectors: ${name} used ${n} of ${answers.length} answers`);
        },
      };
    };

    /** One web function under scripted answers. `args` are recorded as given (JSON text). */
    const add = async (
      name: string, op: string, args: Record<string, unknown>, answers: Answer[],
      run: () => Promise<unknown> | unknown,
      o: { at?: number } = {},
    ) => {
      clock = o.at ?? FIXED_NOW;
      setSessionToken(TOKEN);
      const s = scripted(name, answers);
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      s.done();
      serverCases.push({
        name, op, args: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)])),
        at: clock, token: TOKEN, answers, signed: s.signed, requests: s.requests, ret,
      });
    };

    const input = { space_id: S, device_id: 'dev-banned', until: '2026-12-01T00:00:00.000Z', objection_contact: 'post@haus.de', set_by: ME };
    const inputs: Array<[string, typeof input | Record<string, unknown>]> = [
      ['dated', input],
      ['open-ended', { ...input, until: null }],
      ['contact to encode', { ...input, objection_contact: 'a b&c=d/ü?#' }],
      ['no contact', { ...input, objection_contact: '' }],
      ['odd house id', { ...input, space_id: S2 }],
    ];
    for (const [label, inp] of inputs) {
      await add(`ban canonical: ${label}`, 'spaceBanSetCanonical', { callerId: ME, input: inp, timestamp: FIXED_NOW }, [], () => bans.spaceBanSetCanonical(ME, inp as never, FIXED_NOW));
    }
    await add('ban canonical: until undefined', 'spaceBanSetCanonical', { callerId: ME, input: { ...input, until: undefined }, timestamp: 5 }, [], () => bans.spaceBanSetCanonical(ME, { ...input, until: undefined } as never, 5));
    const ban = { id: 'ban-1', space_id: S, banned_since: '2026-10-21T12:00:00.000Z', banned_until: null, objection_contact: '' };
    const set = (label: string, inp: Record<string, unknown>, answers: Answer[]) =>
      add(`ban set: ${label}`, 'setSpaceBan', { input: inp }, answers, () => bans.setSpaceBan(inp as never, auth as never));
    await set('ok', input, [ok({ ban })]);
    await set('open-ended ok', { ...input, until: null }, [ok({ ban })]);
    await set('ok without ban', input, [ok({ ok: true })]);
    await set('ok ban null', input, [ok({ ban: null })]);
    await set('200 not JSON', input, [raw(200, 'nope')]);
    await set('not the founder', input, [bad(403, { error: 'not_space_founder' })]);
    await set('403 other', input, [bad(403, { error: 'banned' })]);
    await set('403 no body', input, [bad(403)]);
    await set('no anchor', input, [bad(409, { error: 'target_no_anchor' })]);
    await set('409 other', input, [bad(409, { error: 'not_space_founder' })]);
    await set('409 null', { ...input, objection_contact: 'x y' }, [raw(409, 'null')]);
    await set('server error', input, [bad(500, { error: 'not_space_founder' })]);
    await set('offline', input, [null]);
    const listHouse = (label: string, answers: Answer[], opts?: Record<string, unknown>, space = S) =>
      add(`ban list: ${label}`, 'listSpaceBansForSpace', { spaceId: space, opts }, answers, () => bans.listSpaceBansForSpace(space, auth as never, opts as never));
    await listHouse('two', [ok({ bans: [ban, { ...ban, id: 'ban-2' }] })]);
    await listHouse('none', [ok({ bans: [] })]);
    await listHouse('include revoked', [ok({ bans: [ban] })], { includeRevoked: true });
    await listHouse('include revoked false', [ok({ bans: [] })], { includeRevoked: false }, S2);
    await listHouse('bans not a list', [ok({ bans: {} })]);
    await listHouse('body null', [raw(200, 'null')]);
    await listHouse('not JSON', [raw(200, '<html>')]);
    await listHouse('refused', [bad(403, { error: 'not_space_founder' })]);
    await listHouse('offline', [null]);
    const listUser = (label: string, answers: Answer[], device = ME) =>
      add(`own bans: ${label}`, 'listSpaceBansForUser', { deviceId: device }, answers, () => bans.listSpaceBansForUser(device, auth as never));
    await listUser('one', [ok({ bans: [{ space_id: S, banned_since: ban.banned_since, banned_until: '2027-01-01T00:00:00.000Z', objection_contact: null }] })]);
    await listUser('none', [ok({ bans: [] })]);
    await listUser('odd device id', [ok({ bans: [] })], 'a b&c');
    await listUser('no list', [ok({})]);
    await listUser('not JSON', [raw(200, '')]);
    await listUser('refused', [bad(401)]);
    await listUser('offline', [null]);
    const revoke = (label: string, answers: Answer[], id = 'ban-1') =>
      add(`ban lift: ${label}`, 'revokeSpaceBan', { id, revokedBy: ME }, answers, () => bans.revokeSpaceBan(id, ME, auth as never));
    await revoke('ok', [ok({ ok: true })]);
    await revoke('ok no body', [bad(204)]);
    await revoke('id to encode', [ok({})], 'ban/1 ü?');
    await revoke('not the founder', [bad(403, { error: 'not_space_founder' })]);
    await revoke('no anchor', [bad(409, { error: 'target_no_anchor' })]);
    await revoke('404', [bad(404, { error: 'not_space_founder' })]);
    await revoke('403 not JSON', [raw(403, 'x')]);
    await revoke('offline', [null]);
    const notices: Array<[string, unknown]> = [
      ['the error', { error: 'space_banned', banned_until: '2026-12-01T00:00:00.000Z', objection_contact: ' post@haus.de ' }],
      ['a row ban', { banned_until: null, objection_contact: 'AL-1' }],
      ['another error', { error: 'not_member' }],
      ['error null', { error: null, banned_until: '2026-12-01' }],
      ['unreadable end', { error: 'space_banned', banned_until: 'morgen', objection_contact: '   ' }],
      ['end a number', { banned_until: 5, objection_contact: 7 }],
      ['empty object', {}],
      ['null', null],
      ['a string', 'space_banned'],
      ['a number', 0],
      ['an array', []],
      ['end in other form', { banned_until: 'Tue, 01 Dec 2026 00:00:00 GMT' }],
    ];
    for (const [label, data] of notices) {
      await add(`ban notice: ${label}`, 'spaceBanNoticeFrom', { data }, [], () => bans.spaceBanNoticeFrom(data));
    }
    await add('ban notice: undefined', 'spaceBanNoticeFrom', {}, [], () => bans.spaceBanNoticeFrom(undefined));

    // The admission ticket: runs of calls on one fresh memory.
    const admissionRuns: Array<Record<string, unknown>> = [];
    const HOUR = 3600_000;
    const ticket = (space: string, exp: number) => ({ v: 1, space_id: space, device_id: 'dev-1', exp, signature: 'c2ln' });
    const runOf = async (name: string, calls: Array<{ space: string | undefined; at: number; answers: Answer[]; token?: string | null }>) => {
      admission.forgetSpaceAdmissionTickets();
      const out: Array<Record<string, unknown>> = [];
      for (const c of calls) {
        clock = c.at;
        const token = c.token === undefined ? TOKEN : c.token;
        // No house identity here: the house reads the main session token (`hausSessionToken`).
        setSessionToken(token);
        const s = scripted(name, c.answers);
        let ret: string | null;
        try {
          ret = J(await admission.spaceAdmissionTicket(c.space as string, c.at));
        } catch (e) {
          ret = `throws ${(e as Error).name}`;
        }
        s.done();
        out.push({ spaceId: J(c.space), at: c.at, token, answers: c.answers, requests: s.requests, ret });
      }
      admissionRuns.push({ name, calls: out });
    };
    const T0 = FIXED_NOW;
    await runOf('asked once, kept in memory', [
      { space: S, at: T0, answers: [ok({ ticket: ticket(S, T0 + HOUR) })] },
      { space: S, at: T0 + 10 * 60_000, answers: [] },
    ]);
    await runOf('renewed five minutes before its end', [
      { space: S, at: T0, answers: [ok({ ticket: ticket(S, T0 + HOUR) })] },
      { space: S, at: T0 + HOUR - 5 * 60_000, answers: [ok({ ticket: ticket(S, T0 + 2 * HOUR) })] },
      { space: S, at: T0 + HOUR - 5 * 60_000 + 1, answers: [] },
    ]);
    await runOf('refused drops the held one', [
      { space: S, at: T0, answers: [ok({ ticket: ticket(S, T0 + 6 * 60_000) })] },
      { space: S, at: T0 + 60_000 + 1, answers: [bad(403, { error: 'space_banned' })] },
      { space: S, at: T0 + 60_000 + 2, answers: [ok({ ticket: ticket(S, T0 + HOUR) })] },
    ]);
    await runOf('a bad ticket keeps the held one', [
      { space: S, at: T0, answers: [ok({ ticket: ticket(S, T0 + 6 * 60_000) })] },
      { space: S, at: T0 + 60_000 + 1, answers: [ok({ ticket: ticket('other', T0 + HOUR) })] },
      { space: S, at: T0 + 30_000, answers: [] },
    ]);
    await runOf('another house is its own', [
      { space: S, at: T0, answers: [ok({ ticket: ticket(S, T0 + HOUR) })] },
      { space: S2, at: T0, answers: [ok({ ticket: ticket(S2, T0 + HOUR) })] },
      { space: S2, at: T0 + 1, answers: [] },
    ]);
    await runOf('no session asks nobody', [{ space: S, at: T0, answers: [], token: null }]);
    await runOf('no house asks nobody', [{ space: '', at: T0, answers: [] }]);
    await runOf('offline', [{ space: S, at: T0, answers: [null] }]);
    await runOf('not JSON', [{ space: S, at: T0, answers: [raw(200, 'x')] }]);
    await runOf('no ticket', [{ space: S, at: T0, answers: [ok({})] }]);
    await runOf('body null', [{ space: S, at: T0, answers: [raw(200, 'null')] }]);
    const shapes: Array<[string, unknown]> = [
      ['v 2', { ...ticket(S, T0 + HOUR), v: 2 }],
      ['v "1"', { ...ticket(S, T0 + HOUR), v: '1' }],
      ['device not a string', { ...ticket(S, T0 + HOUR), device_id: 5 }],
      ['exp a string', { ...ticket(S, T0 + HOUR), exp: String(T0 + HOUR) }],
      ['no signature', { v: 1, space_id: S, device_id: 'd', exp: T0 + HOUR }],
      ['a list', [ticket(S, T0 + HOUR)]],
      ['null', null],
      ['extra members kept', { ...ticket(S, T0 + HOUR), extra: { a: [1] } }],
    ];
    for (const [label, t] of shapes) {
      await runOf(`ticket ${label}`, [{ space: S, at: T0, answers: [ok({ ticket: t })] }, { space: S, at: T0 + 1, answers: label === 'extra members kept' ? [] : [bad(500)] }]);
    }
    await runOf('a ticket already past is still handed out once', [
      { space: S, at: T0, answers: [ok({ ticket: ticket(S, T0 - 1) })] },
      { space: S, at: T0, answers: [bad(404)] },
    ]);

    // ── the rules ────────────────────────────────────────────────────────────
    const ruleCases: Array<Record<string, unknown>> = [];
    const rule = (name: string, fn: string, inputValue: unknown, run: () => unknown, asked: unknown[] = []) => {
      let ret: string | null;
      try {
        ret = J(run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      // The arguments as the adapter hands them over: each its own JSON text.
      const named = fn === 'founderAcls' ? { space: inputValue } : (inputValue as Record<string, unknown>);
      const args = Object.fromEntries(Object.entries(named).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
      ruleCases.push({ name, fn, args, ret, asked });
    };

    // The reader lists.
    const dev = (id: string) => ({ deviceId: id });
    const members = [
      { deviceId: 'f1', role: 'founder', memberDevices: { devices: [dev('f1'), dev('f2'), { deviceId: '' }, null] } },
      { deviceId: 'a1', role: 'admin', roles: ['admin', 'Lehrer'] },
      { deviceId: 'l1', role: 'Lehrer', memberDevices: { devices: [dev('l2'), dev('l1'), dev('f2')] } },
      { deviceId: 'm1', role: 'member' },
      { deviceId: 'g1', role: 'guest' },
      { deviceId: 'k1', roles: [], role: 'Mod' },
      { deviceId: 'd1', role: 'Mod', roleGrant: { issuer_id: 'a1' } },
      { deviceId: 'n1' },
      { deviceId: 'x1', roles: ['admin'], role: 'guest' },
      { deviceId: 'y1', role: 'founder', roles: ['Lehrer'] },
    ];
    const customRoles = [
      { id: 'r1', name: 'Lehrer', permissions: { moderateCalls: true } },
      { id: 'r2', name: 'Mod', permissions: { moderateBlocks: true, moderateCalls: false } },
      { id: 'r3', name: 'admin', permissions: { moderateBlocks: true, moderateCalls: true } },
      { id: 'r4', name: 'guest', permissions: { moderateBlocks: true } },
    ];
    const channels = [
      { id: 'c-global', isGlobal: true },
      { id: 'c-public', public: true, readRoles: [] },
      { id: 'c-lehrer', readRoles: ['Lehrer'], excludedMemberIds: ['l1'] },
      { id: 'c-closed' },
      { id: 'c-empty', readRoles: [] },
      { id: 'c-member', readRoles: ['member', 'admin', 'founder'] },
      { id: 'c-public-false', public: false, isGlobal: false, readRoles: ['guest'] },
      { id: 'c-truthy', public: 1, isGlobal: 'yes', readRoles: ['Mod'] },
    ];
    for (const [label, mm, cc, cr] of [
      ['all', members, channels, customRoles],
      ['no custom roles', members, channels, undefined],
      ['no channels', members, [], customRoles],
      ['no members', [], channels, customRoles],
    ] as Array<[string, unknown[], unknown[], unknown[] | undefined]>) {
      for (const admin of [false, true]) {
        // The admin switch as the founder signs it (the role matrix's `admin` row).
        const roleMatrix = admin ? { founder_id: 'f1', matrix: JSON.stringify({ admin: ['moderateBlocks'], roles: [] }) } : undefined;
        const space = { id: S, founderId: 'f1', members: mm, channels: cc, ...(cr ? { customRoles: cr } : {}), ...(roleMatrix ? { roleMatrix } : {}) };
        const allows = matrix.roleMatrixAdminAllows(space as never, 'moderateBlocks');
        rule(`founder lists: ${label}${admin ? ', admin switch' : ''}`, 'founderAcls', space, () => acl.founderAclsOf(space as never), [['adminAllows', 'moderateBlocks', allows]]);
      }
    }
    const odd = { id: S, founderId: 'f1', members, channels: [{ id: 'c', readRoles: ['Lehrer'] }], customRoles: null };
    rule('founder lists: custom roles null', 'founderAcls', odd, () => acl.founderAclsOf(odd as never), [['adminAllows', 'moderateBlocks', false]]);
    rule('restricted: all', 'restrictedChannelAcls', { members, channels }, () => domain.computeRestrictedChannelAcls(members as never, channels as never));
    rule('restricted: excluded by id of a sibling stays', 'restrictedChannelAcls', { members, channels: [{ id: 'c', readRoles: ['Lehrer'], excludedMemberIds: ['l2'] }] },
      () => domain.computeRestrictedChannelAcls(members as never, [{ id: 'c', readRoles: ['Lehrer'], excludedMemberIds: ['l2'] }] as never));
    rule('restricted: members undefined', 'restrictedChannelAcls', { channels }, () => domain.computeRestrictedChannelAcls(undefined as never, channels as never));
    rule('restricted: channels undefined', 'restrictedChannelAcls', { members }, () => domain.computeRestrictedChannelAcls(members as never, undefined as never));
    rule('restricted: a null channel', 'restrictedChannelAcls', { members, channels: [null] }, () => domain.computeRestrictedChannelAcls(members as never, [null] as never));
    rule('restricted: a null member', 'restrictedChannelAcls', { members: [null], channels }, () => domain.computeRestrictedChannelAcls([null] as never, channels as never));
    rule('call: all', 'callAcl', { members }, () => domain.computeCallAcl(members as never));
    rule('call: none', 'callAcl', { members: [] }, () => domain.computeCallAcl([] as never));
    rule('call: undefined', 'callAcl', {}, () => domain.computeCallAcl(undefined as never));
    rule('call: devices not a list', 'callAcl', { members: [{ deviceId: 'a', memberDevices: { devices: 'xy' } }] }, () => domain.computeCallAcl([{ deviceId: 'a', memberDevices: { devices: 'xy' } }] as never));
    rule('call: no member id', 'callAcl', { members: [{ memberDevices: { devices: [dev('b')] } }, { deviceId: 'b' }] }, () => domain.computeCallAcl([{ memberDevices: { devices: [dev('b')] } }, { deviceId: 'b' }] as never));
    rule('call moderators: all', 'callModeratorAcl', { members, customRoles }, () => domain.computeCallModeratorAcl(members as never, customRoles as never));
    rule('call moderators: no custom', 'callModeratorAcl', { members, customRoles: [] }, () => domain.computeCallModeratorAcl(members as never, [] as never));
    rule('call moderators: a role without permissions', 'callModeratorAcl', { members, customRoles: [{ name: 'Lehrer' }] }, () => domain.computeCallModeratorAcl(members as never, [{ name: 'Lehrer' }] as never));
    for (const adminAllowed of [false, true]) {
      rule(`moderate: admin ${adminAllowed}`, 'moderateAcl', { members, customRoles, adminAllowed }, () => domain.computeModerateAcl(members as never, customRoles as never, adminAllowed));
    }
    rule('moderate: custom undefined', 'moderateAcl', { members, adminAllowed: true }, () => domain.computeModerateAcl(members as never, undefined as never, true));
    rule('moderate: truthy permission is not true', 'moderateAcl', { members, customRoles: [{ name: 'Mod', permissions: { moderateBlocks: 1 } }], adminAllowed: false },
      () => domain.computeModerateAcl(members as never, [{ name: 'Mod', permissions: { moderateBlocks: 1 } }] as never, false));
    rule('helpers: all', 'helperAcl', { members }, () => helper.computeHelperAcl(members as never));
    rule('helpers: none', 'helperAcl', { members: [{ deviceId: 'm', role: 'member' }] }, () => helper.computeHelperAcl([{ deviceId: 'm', role: 'member' }] as never));
    rule('helpers: roles a string', 'helperAcl', { members: [{ deviceId: 'm', roles: 'admin' }] }, () => helper.computeHelperAcl([{ deviceId: 'm', roles: 'admin' }] as never));
    for (const m of members) {
      rule(`may moderate calls: ${m.deviceId}`, 'memberCanModerateCalls', { member: m, customRoles }, () => domain.memberCanModerateCalls(m as never, customRoles as never));
      for (const adminAllowed of [false, true]) {
        rule(`may moderate blocks: ${m.deviceId}, admin ${adminAllowed}`, 'memberCanModerateBlocks', { member: m, customRoles, adminAllowed }, () => domain.memberCanModerateBlocks(m as never, customRoles as never, adminAllowed));
      }
    }
    rule('may moderate calls: a null role list entry', 'memberCanModerateCalls', { member: { roles: [null, 'Lehrer'] }, customRoles }, () => domain.memberCanModerateCalls({ roles: [null, 'Lehrer'] } as never, customRoles as never));
    rule('may moderate blocks: grant null', 'memberCanModerateBlocks', { member: { role: 'Mod', roleGrant: null }, customRoles, adminAllowed: false }, () => domain.memberCanModerateBlocks({ role: 'Mod', roleGrant: null } as never, customRoles as never, false));
    rule('may moderate blocks: grant issuer empty', 'memberCanModerateBlocks', { member: { role: 'Mod', roleGrant: { issuer_id: '' } }, customRoles, adminAllowed: false }, () => domain.memberCanModerateBlocks({ role: 'Mod', roleGrant: { issuer_id: '' } } as never, customRoles as never, false));

    // The presence watch list of house members.
    const watchRun = (name: string, sources: Array<Record<string, string> | 'throws'>) => {
      const owners = sources.map((_, i) => `owner-${i}`);
      sources.forEach((src, i) => watch.setHouseMemberWatch(owners[i], () => {
        if (src === 'throws') throw new Error('gone');
        return src;
      }));
      rule(`member watch: ${name}`, 'memberWatch', { lists: sources.filter((s) => s !== 'throws') }, () => watch.houseMemberWatch());
      for (const o of owners) watch.setHouseMemberWatch(o, null);
    };
    watchRun('none', []);
    watchRun('one house', [{ m1: S, m2: S }]);
    watchRun('first naming wins', [{ m1: S }, { m1: S2, m3: S2 }]);
    watchRun('a source that throws', ['throws', { m1: S }]);
    watchRun('empty id and house', [{ '': S, m2: '' }, { m2: S2 }]);
    watchRun('numbers first', [{ b: S, 10: S, 2: S, a: S }]);
    watchRun('cap at 50', [Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`x${i}`, S])), Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`y${i}`, S2]))]);
    watchRun('cap with doubles', [Object.fromEntries(Array.from({ length: 49 }, (_, i) => [`x${i}`, S])), { x0: S2, x1: S2, z: S2, w: S2 }]);
    watchRun('__proto__ id', [JSON.parse('{"__proto__": "space-p", "m": "s"}')]);

    // The sender of a circle message.
    const ref = (id: unknown) => ({ deviceId: id });
    const guards: Array<[string, Record<string, unknown>, Record<string, boolean> | undefined]> = [
      ['member, exact', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [ref('b'), ref('a')] }, undefined],
      ['no sender', { transportPeer: 'a', priorMembers: [ref('a')] }, undefined],
      ['empty sender', { transportPeer: '', senderDeviceId: '', priorMembers: [ref('')] }, undefined],
      ['no line', { transportPeer: null, senderDeviceId: 'a', priorMembers: [ref('a')] }, undefined],
      ['spoofed', { transportPeer: 'b', senderDeviceId: 'a', priorMembers: [ref('a'), ref('b')] }, undefined],
      ['removed', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [ref('b')] }, undefined],
      ['bootstrap brought', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [], broughtMembers: [ref('a')] }, undefined],
      ['bootstrap not brought', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [], broughtMembers: [ref('b')] }, undefined],
      ['bootstrap none brought', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [] }, undefined],
      ['bootstrap brought not a list', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [], broughtMembers: 'a' }, undefined],
      ['bootstrap barred', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [], broughtMembers: [ref('a')], allowBootstrap: false }, undefined],
      ['bootstrap allowed explicitly', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [], broughtMembers: [ref('a')], allowBootstrap: true }, undefined],
      ['bootstrap allow null', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [], broughtMembers: [ref('a')], allowBootstrap: null }, undefined],
      ['known group ignores brought', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [ref('b')], broughtMembers: [ref('a')] }, undefined],
      ['account match: second device', { transportPeer: 'a2', senderDeviceId: 'a2', priorMembers: [ref('b'), ref('a1'), ref('c')] }, { 'b|a2': false, 'a1|a2': true, 'c|a2': true }],
      ['account match: none', { transportPeer: 'a2', senderDeviceId: 'a2', priorMembers: [ref('b'), ref('a1')] }, { 'b|a2': false, 'a1|a2': false }],
      ['account match: bootstrap', { transportPeer: 'a2', senderDeviceId: 'a2', priorMembers: [], broughtMembers: [ref('a1')] }, { 'a1|a2': true }],
      ['account match: line still exact', { transportPeer: 'a1', senderDeviceId: 'a2', priorMembers: [ref('a1')] }, { 'a1|a2': true }],
      ['member ids not strings', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [ref(5), ref(null), ref('a')] }, undefined],
      ['a null member throws', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [null, ref('a')] }, undefined],
      ['a null member after the hit', { transportPeer: 'a', senderDeviceId: 'a', priorMembers: [ref('a'), null] }, undefined],
    ];
    for (const [label, args, table] of guards) {
      const asked: unknown[] = [];
      const matches = table && ((m: string, s: string) => {
        const k = `${m}|${s}`;
        const a = table[k];
        asked.push(['matches', m, s, a]);
        return a;
      });
      rule(`message guard: ${label}`, 'messageGuard', { ...args, matches: table ? true : undefined }, () => guard.isGroupMessageSenderAuthorized({ ...args, ...(matches ? { matches } : {}) } as never), asked);
    }

    // The guardians of a child, as this device knows them.
    const CHILD = 'kind-1';
    const ALIAS = 'kind-1-tablet';
    const worlds: Array<[string, Record<string, string>]> = [
      ['nobody', {}],
      ['the child itself', { aregoland_identity: JSON.stringify({ deviceId: CHILD, displayName: 'K', guardians: ['v1', 'v2'], createdAt: '2026-10-01T00:00:00.000Z' }) }],
      ['a guardian with a round', {
        aregoland_identity: JSON.stringify({ deviceId: 'v1', displayName: 'V', createdAt: '2026-10-01T00:00:00.000Z' }),
        aregoland_linked_children: JSON.stringify([{ childId: CHILD, displayName: 'K' }]),
        aregoland_family_round: JSON.stringify({ [CHILD]: { childId: CHILD, guardianIds: ['v2', 'v1', 'v3'], siblingIds: [], updatedAt: '2026-10-02T00:00:00.000Z' } }),
      }],
      ['a guardian without a round', {
        aregoland_identity: JSON.stringify({ deviceId: 'v1', displayName: 'V', createdAt: '2026-10-01T00:00:00.000Z' }),
        aregoland_linked_children: JSON.stringify([{ childId: CHILD, displayName: 'K' }]),
      }],
      ['a teacher', {
        aregoland_identity: JSON.stringify({ deviceId: 't1', displayName: 'T', createdAt: '2026-10-01T00:00:00.000Z' }),
        aregoland_linked_children: JSON.stringify([{ childId: 'other-kind', displayName: 'O' }]),
      }],
      ['a guardian with no identity', { aregoland_linked_children: JSON.stringify([{ childId: CHILD, displayName: 'K' }]) }],
    ];
    for (const [label, seed] of worlds) {
      for (const k of ['aregoland_identity', 'aregoland_linked_children', 'aregoland_family_round']) ls.removeItem(k);
      for (const [k, v] of Object.entries(seed)) ls.setItem(k, v);
      for (const child of [CHILD, ALIAS, '', 'other-kind']) {
        // What the functions read of other files, as the adapter asks it.
        const known = {
          me: loadIdentity()?.deviceId ?? null,
          aliases: child ? childDeviceAliases(child) : [],
          guardians: getVerwalter(),
          linked: loadLinkedChildren().map((c) => c.childId),
          round: child ? getFamilyRound(child)?.guardianIds ?? null : null,
        };
        const asked = [['facts', child, known]];
        rule(`guardians of ${child || '(none)'}: ${label}`, 'guardiansOf', { childId: child }, () => [...guardians.localGuardiansOfChild(child)], asked);
        rule(`own child data ${child || '(none)'}: ${label}`, 'isOwnChildData', { childId: child }, () => guardians.isOwnChildData(child), asked);
        rule(`my child ${child || '(none)'}: ${label}`, 'isMyChild', { childId: child }, () => guardians.isMyChild(child), asked);
      }
    }
    for (const k of ['aregoland_identity', 'aregoland_linked_children', 'aregoland_family_round']) ls.removeItem(k);

    return {
      note: 'Card 6 house rights (4010a). server: every case is one web function of space-bans.ts with its arguments as JSON text (absent = undefined), the moment it ran (at), the session token, the server answers in order (null = fetch threw), the strings it signed with their signatures, the requests it sent (path relative to the server base; body and JSON headers as sorted JSON) and its answer ret (JSON text). admission: runs of spaceAdmissionTicket calls on one fresh memory, each with its house (JSON text), moment, the house session token, answers, requests and answer. rules: one function of space-acl.ts / spaces-domain.ts / space-helper.ts / house-member-watch.ts / group-message-guard.ts / space-child-guardians.ts with its arguments (args, each JSON text), its answer ret (JSON text or "throws <name>") and what it asked of other files (asked) in order.',
      me: { id: ME, publicJwk: me.publicJwk },
      server: serverCases,
      admission: admissionRuns,
      rules: ruleCases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation); else delete g.location;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.server) || doc.server.length < 50) problems.push('house-rights: fewer server cases than written');
  if (!Array.isArray(doc.admission) || doc.admission.length < 15) problems.push('house-rights: fewer admission runs than written');
  if (!Array.isArray(doc.rules) || doc.rules.length < 150) problems.push('house-rights: fewer rule cases than written');
  for (const c of doc.server) {
    if ((c.requests as unknown[]).length !== (c.answers as unknown[]).length) problems.push(`house-rights: ${c.name}: requests and answers differ`);
  }
  return problems;
}
