/**
 * House member continue — the flow around the core's statement (N2 follow-up
 * 5202d; card 6 6.141 part 3, 3301/3301cs/3347/3510bh): written by the web
 * app's own `space-member-continue.ts` for the rules that stayed in the file
 * after 4010t/4010z/4010aa:
 *
 *   * a member's own soft block in this house stops the continuation (which
 *     block counts: this house, active, not run out);
 *   * the founder's and the member's one-copy-at-a-time guards and the sender
 *     check (two copies in flight: the second is left to the first);
 *   * what the founder asks the server (`/space-member-continue/verify`: the
 *     signed string, the statement without its bundle) and how its answer
 *     reads (ok, refused, unconfirmed);
 *   * the founder's own continuation and the seat move: the server's answers
 *     mapped (unreachable, refused, an unknown house anchored first and asked
 *     again, the swing back when the hand-over does not hold here), the
 *     records signed anew as the new founder, the members told;
 *   * the seat moves before a device leaves the account: which houses failed,
 *     which only for want of a network.
 *
 * The server and the hand-over's approval check (it needs the server's key)
 * are stood in: the server's answers are the step's, the hand-over check is
 * answered at the core's door, and so is the sister device's hand-over in the
 * founder's name (it needs the founder's account-signed device list; its
 * signing is held by its own vectors). Every step records its answer, the server
 * calls (path and body keys), the strings signed, the members the house went
 * to, the houses after (founder, roster ids, grants) and the bindings. Since
 * 5202d these rules run in the core (`core/src/cards/house/continue_flow.rs`),
 * so writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_house_member_continue_flow.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = k === 'now' ? v : j(v);
  return out;
};
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

const SP = 'space-5202d';
const SO = 'space-5202d-other';
const SD = 'space-5202d-dead';

const BLOCKS: Scenario = {
  name: 'an own soft block stops the continuation',
  steps: [
    step('member'),
    ...[
      [],
      [{ scope_target: SP, status: 'active', expires_at: '2099-01-01T00:00:00Z' }],
      [{ scope_target: SP, status: 'lifted', expires_at: '2099-01-01T00:00:00Z' }],
      [{ scope_target: SP, status: 'active', expires_at: '2026-10-21T12:00:00.000Z' }],
      [{ scope_target: SP, status: 'active', expires_at: '2026-10-21T12:00:00.001Z' }],
      [{ scope_target: SO, status: 'active', expires_at: '2099-01-01T00:00:00Z' }],
      [{ scope_target: SO, status: 'active', expires_at: '2099-01-01T00:00:00Z' }, { scope_target: SP, status: 'active', expires_at: '2099-01-01T00:00:00Z' }],
      [{ scope_target: SP, status: 'active', expires_at: 4102444800000 }],
      [{ scope_target: SP, status: 'active' }],
      'down',
    ].map((blocks) => step('start', { blocks })),
  ],
};

const GUARDS: Scenario = {
  name: 'one copy at a time, and only from the old id',
  steps: [
    step('founder'),
    step('apply', { sender: 'M' }),
    step('apply', { sender: 'X' }),
    step('apply', { sender: '' }),
    step('apply', { sender: 'M', noOld: true }),
    step('applyTwice', { sender: 'M' }),
    step('member'),
    step('answeredTwice'),
  ],
};

const VERIFY: Scenario = {
  name: 'what the founder asks the server, and how its answer reads',
  steps: [
    step('founder'),
    ...[
      { status: 200, json: { ok: true } },
      { status: 200, json: { ok: 'yes' } },
      { status: 200, json: {} },
      { status: 403, json: { ok: true } },
      { status: 403, json: { error: 'not_same_person' } },
      { status: 403, json: { error: 'not_allowed' } },
      { status: 400, json: { error: 'invalid_statement' } },
      { status: 400, json: { error: 'statement_expired' } },
      { status: 400, json: { error: 'NOT_ALLOWED' } },
      { status: 400, json: { error: 7 } },
      { status: 503, json: null },
      'broken-json',
      'offline',
    ].map((verify) => step('apply', { sender: 'M', verify })),
  ],
};

const FOUNDER: Scenario = {
  name: 'the founder continues under another of his identities',
  steps: [
    step('founder'),
    step('founderContinue', { to: 'profile-none' }),
    step('founderContinue', { server: ['offline'] }),
    step('founderContinue', { server: [{ status: 403, json: { error: 'not_anchor' } }] }),
    step('founderContinue', { server: [{ status: 500, json: {} }] }),
    step('founderContinue', { server: [{ status: 404, json: { error: 'unknown_space' } }, 'offline'] }),
    step('founderContinue', { server: [{ status: 404, json: { error: 'unknown_space' } }, { status: 404, json: { error: 'unknown_space' } }] }),
    step('founderContinue', { server: [{ status: 200, json: { ok: true, approval: { v: 1 } } }, { status: 200, json: { ok: true, approval: { v: 1 } } }], handOver: false }),
    step('founderContinue', { server: [{ status: 200, json: { ok: true } }] }),
    step('founderContinue', { server: [{ status: 200, json: { ok: true, approval: { v: 1 } } }], handOver: true }),
  ],
};

const SEATS: Scenario = {
  name: 'the founder seat moves to this device',
  steps: [
    step('seatDevice'),
    step('seatHere', { space: SP, server: ['offline'] }),
    step('seatHere', { space: SP, server: [{ status: 403, json: { error: 'not_founder_account' } }] }),
    step('seatHere', { space: SP, server: [{ status: 404, json: { error: 'unknown_space' } }] }),
    step('seatHere', { space: SP, server: [{ status: 200, json: { ok: true, approval: { v: 1 } } }], handOver: false }),
    step('seatsFrom', { server: { [SP]: ['offline'], [SO]: [{ status: 403, json: { error: 'nope' } }] } }),
    step('seatsFrom', { server: { [SP]: ['offline'], [SO]: ['offline'] } }),
    step('seatsFrom', { server: { [SP]: [{ status: 200, json: { ok: true, approval: { v: 1 } } }], [SO]: [{ status: 200, json: { ok: true, approval: { v: 1 } } }] }, handOver: true }),
    step('seatHere', { space: SP, server: [] }),
  ],
};

export const SCENARIOS = [BLOCKS, GUARDS, VERIFY, FOUNDER, SEATS];

interface Keys { deviceId: string; publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const cont = await import('../../../src/app/lib/space-member-continue');
  const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
  const accountKey = await import('../../../src/app/lib/account-key');
  const cert = await import('../../../src/app/lib/account-key-cert');
  const keysStore = await import('../../../src/app/lib/identities/keys');
  const registry = await import('../../../src/app/lib/identities/registry');
  const haus = await import('../../../src/app/lib/identities/haus-identity');
  const { loadIdentity } = await import('../../../src/app/auth/identity');
  const ls = globalThis.localStorage;
  const g = globalThis as Record<string, unknown>;

  const makeKeys = async (): Promise<Keys> => {
    const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    return { deviceId: await deriveDeviceIdFromJwk(kp.publicKeyJwk), publicKeyJwk: kp.publicKeyJwk, privateKeyJwk: kp.privateKeyJwk! };
  };
  const people: Record<string, Keys> = {};
  for (const k of ['M', 'P', 'F', 'Q', 'F2', 'X', 'O']) people[k] = await makeKeys();
  const label = (s: string) => { for (const [k, p] of Object.entries(people)) if (s === p.deviceId) return `@${k}`; return s; };
  const T0 = '2026-01-01T00:00:00.000Z';
  const asPage = (k: Keys, name: string) => JSON.stringify({ deviceId: k.deviceId, displayName: name, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt: T0, keyType: 'jwk', isMainDevice: true });
  const founderRow = (id: string) => ({ deviceId: id, displayName: 'Fritz', role: 'founder', roles: ['founder'], joinedAt: T0, updatedAt: T0 });
  const memberRow = (id: string, extra: Record<string, unknown> = {}) => ({
    deviceId: id, displayName: 'Anna Muster', role: 'admin', roles: ['admin', 'Kassenwart'], joinedAt: T0, updatedAt: T0,
    points: 42, alId: 'AL-ANNA-0001', alIdAt: T0, roleGrant: { fake: true }, ...extra,
  });
  const house = (founder: string, member: string, extra: Record<string, unknown> = {}) => ({
    id: SP, name: 'Sonnenweg', founderId: founder, members: [founderRow(founder), memberRow(member), { deviceId: people.O.deviceId, displayName: 'Olga', role: 'member', roles: ['member'], joinedAt: T0 }, { deviceId: '', displayName: 'Leer', role: 'member', joinedAt: T0 }],
    removedMembers: [], channels: [{ id: 'ch-1', name: 'Allgemein', isGlobal: true }], rooms: [], createdAt: T0, ...extra,
  });

  // The server and the soft-block list: the step's answers, every call recorded.
  let blocks: unknown = [];
  let verify: unknown = { status: 200, json: { ok: true } };
  let server: Record<string, unknown[]> = {};
  const calls: unknown[] = [];
  const reply = (a: unknown): Response => {
    if (a === 'offline') throw new Error('offline');
    if (a === 'broken-json') return { ok: true, status: 200, json: async () => { throw new SyntaxError('x'); } } as unknown as Response;
    const r = a as { status: number; json: unknown };
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json, text: async () => JSON.stringify(r.json) } as unknown as Response;
  };
  const realFetch = g.fetch;
  g.fetch = async (url: unknown, init?: { body?: string }) => {
    const u = String(url);
    const path = u.replace(/^https?:\/\/[^/]+/, '').replace(/\?.*$/, '');
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(init?.body ?? '{}'); } catch { /* none */ }
    if (path.includes('/soft-blocks')) {
      calls.push([path]);
      if (blocks === 'down') return reply({ status: 503, json: {} });
      return reply({ status: 200, json: { blocks, suggestion: {} } });
    }
    if (path.endsWith('/space-member-continue/verify')) {
      const st = body.statement as Record<string, unknown> | undefined;
      calls.push([path, Object.keys(body), st ? Object.keys(st) : null]);
      return reply(verify);
    }
    if (path.includes('space-founder-continue')) {
      const sp = String(body.space_id ?? '');
      calls.push([path, label(String(body.old_id ?? '')), label(String(body.new_id ?? '')), 'old_signature' in body]);
      const q = server[sp] ?? server['*'] ?? [];
      return reply(q.length ? q.shift() : { status: 500, json: {} });
    }
    calls.push([path]);
    return reply({ status: 500, json: {} });
  };

  // The core's door: the hand-over check answered by the step; the house sends and signatures observed.
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
  const realQuery = proto.query;
  let handOver: boolean | null = null;
  /** The sister device's hand-over in the founder's name (it needs the account-signed device list; its own vectors hold it). */
  let transfer = false;
  const sentTo: unknown[] = [];
  proto.query = function (card: unknown, q: string) {
    try {
      const o = JSON.parse(q) as { roles?: { q?: string }; sync?: { q?: string; recipientId?: string } };
      if (handOver !== null && o.roles?.q === 'verifyFounderTransfer') return JSON.stringify(JSON.stringify(handOver));
      if (transfer && o.roles?.q === 'createFounderTransfer') {
        const args = JSON.parse((o.roles as { args?: string }).args ?? '{}') as { spaceId?: string; newFounderId?: string };
        return JSON.stringify(JSON.stringify({ v: 1, space_id: args.spaceId, new_founder_id: args.newFounderId, transferred_at: '2026-10-21T12:00:00.000Z', signature: 'stand-in' }));
      }
      if (o.sync?.q === 'buildSyncPayload') sentTo.push(o.sync.recipientId === undefined ? null : label(JSON.parse(o.sync.recipientId)));
    } catch { /* not ours */ }
    return realQuery.call(this, card, q);
  };
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  const signed: string[] = [];
  Object.defineProperty(subtle, 'sign', {
    configurable: true, writable: true,
    value: async (algorithm: unknown, key: CryptoKey, data: BufferSource) => {
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      signed.push(new TextDecoder().decode(bytes));
      return (envSign as (...a: unknown[]) => Promise<ArrayBuffer>).call(subtle, algorithm, key, data);
    },
  });

  // Devices: the member (M with profile P), the founder (F with profile Q), a sister device F2 of F's account.
  const becomeDevice = async (k: Keys, name: string, profile?: { id: string; keys: Keys; alId: string; nick: string }) => {
    ls.clear();
    ls.setItem('aregoland_identity', asPage(k, name));
    ls.setItem('aregoland_eudi_hash', `hash-${name}`);
    ls.setItem('aregoland_al_id', `AL-${name.toUpperCase()}-0001`);
    await accountKey.ensureAccountKey();
    await cert.ensureAccountKeyCert({ allowTouch: true });
    if (profile) {
      keysStore.writeIdentityKeys({ identityId: profile.id, deviceId: profile.keys.deviceId, publicKeyJwk: profile.keys.publicKeyJwk, privateKeyJwk: profile.keys.privateKeyJwk, eudiHash: `hash-${name}`, profileRoot: profile.keys.deviceId, accountSecret: null } as never);
      registry.putIdentity({ id: profile.id, deviceIds: [profile.keys.deviceId], alId: profile.alId, nickname: profile.nick, avatar: null, createdAt: T0, hidden: false } as never);
    }
  };
  // The member's statement, made once on the member's device.
  await becomeDevice(people.M, 'Anna', { id: 'profile-P', keys: people.P, alId: 'AL-PIA-0007', nick: 'Pia' });
  ls.setItem('aregoland_spaces', JSON.stringify([house(people.F.deviceId, people.M.deviceId)]));
  const stmt = (await cont.buildContinueStatement({ spaceId: SP, from: loadIdentity()!, to: haus.ownIdentityForDevice(people.P.deviceId)! }))!;
  const memberStore = new Map(Array.from({ length: ls.length }, (_, i) => ls.key(i)!).map((k) => [k, ls.getItem(k)!]));
  const restore = (m: Map<string, string>) => { ls.clear(); for (const [k, v] of m) ls.setItem(k, v); };
  let founderStore: Map<string, string> | null = null;
  let seatStore: Map<string, string> | null = null;

  const housesNow = () => (JSON.parse(ls.getItem('aregoland_spaces') ?? '[]') as Array<Record<string, unknown>>).map((h) => ({
    id: h.id, founderId: label(String(h.founderId ?? '')),
    members: ((h.members as Array<Record<string, unknown>>) ?? []).map((m) => [label(String(m.deviceId ?? '')), m.role ?? null, !!m.roleGrant && !(m.roleGrant as { fake?: boolean }).fake]),
    removed: ((h.removedMembers as Array<Record<string, unknown>>) ?? []).map((m) => label(String(m.deviceId ?? ''))),
    handOver: !!h.founderTransfer, alIdGrant: !!h.alIdGrant, fskGrant: !!h.fskGrant, roleMatrix: !!h.roleMatrix,
  }));

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    calls.length = 0; signed.length = 0; sentTo.length = 0;
    blocks = a.blocks !== undefined ? val(a.blocks) : [];
    verify = a.verify !== undefined ? val(a.verify) : { status: 200, json: { ok: true } };
    const sv = a.server !== undefined ? val(a.server) : [];
    server = Array.isArray(sv) ? { '*': [...sv] } : Object.fromEntries(Object.entries(sv as Record<string, unknown[]>).map(([k, v]) => [k, [...v]]));
    handOver = a.handOver !== undefined ? (val(a.handOver) as boolean) : null;
    transfer = st.op === 'seatHere' || st.op === 'seatsFrom';
    let ret: unknown = null;
    let show = false;
    try {
      switch (st.op) {
        case 'member': restore(memberStore); break;
        case 'founder': {
          if (!founderStore) {
            await becomeDevice(people.F, 'Fritz', { id: 'profile-Q', keys: people.Q, alId: 'AL-QUIN-0003', nick: 'Quin' });
            founderStore = new Map(Array.from({ length: ls.length }, (_, i) => ls.key(i)!).map((k) => [k, ls.getItem(k)!]));
          }
          restore(founderStore);
          ls.setItem('aregoland_spaces', JSON.stringify([house(people.F.deviceId, people.M.deviceId, { alId: 'AL-H-SONNE', fskLevels: [18] })]));
          break;
        }
        case 'seatDevice': {
          if (!seatStore) {
            // F2: another device of F's account (its account key is F's, the device list names both).
            restore(founderStore ?? new Map());
            if (!founderStore) await becomeDevice(people.F, 'Fritz');
            const acct = ls.getItem('aregoland_account_key');
            const certF = ls.getItem('aregoland_account_key_cert');
            void certF;
            ls.clear();
            ls.setItem('aregoland_identity', asPage(people.F2, 'Fritz'));
            ls.setItem('aregoland_eudi_hash', 'hash-Fritz');
            if (acct) ls.setItem('aregoland_account_key', acct);
            await cert.ensureAccountKeyCert({ allowTouch: true });
            ls.setItem('aregoland_device_sync_known_devices', JSON.stringify([people.F.deviceId, people.F2.deviceId]));
            seatStore = new Map(Array.from({ length: ls.length }, (_, i) => ls.key(i)!).map((k) => [k, ls.getItem(k)!]));
          }
          restore(seatStore);
          const own = { memberDevices: { devices: [{ deviceId: people.F2.deviceId }] } };
          ls.setItem('aregoland_spaces', JSON.stringify([
            house(people.F.deviceId, people.M.deviceId, { members: [{ ...founderRow(people.F.deviceId), ...own }, memberRow(people.M.deviceId)] }),
            { ...house(people.F.deviceId, people.M.deviceId, { members: [{ ...founderRow(people.F.deviceId), ...own }, memberRow(people.M.deviceId)] }), id: SO, name: '' },
            { ...house(people.F.deviceId, people.M.deviceId), id: SD, name: 'Tot' },
            { ...house(people.X.deviceId, people.F.deviceId), id: 'space-5202d-foreign', name: 'Fremd' },
          ]));
          ls.setItem('aregoland_space_deaths', JSON.stringify({ [SD]: { v: 1, space_id: SD } }));
          break;
        }
        case 'start': {
          ls.removeItem('aregoland_space_continue_pending');
          ret = await cont.startSpaceContinuation(SP, 'profile-P');
          break;
        }
        case 'apply': {
          const sender = val(a.sender) as string;
          const msg = a.noOld !== undefined ? { ...stmt, old: undefined } : stmt;
          ls.removeItem('aregoland_space_continue_applied');
          ls.setItem('aregoland_spaces', JSON.stringify([house(people.F.deviceId, people.M.deviceId)]));
          ret = await cont.applyIncomingSpaceContinuation(msg as never, people[sender]?.deviceId ?? sender);
          show = true;
          break;
        }
        case 'applyTwice': {
          ls.removeItem('aregoland_space_continue_applied');
          ls.setItem('aregoland_spaces', JSON.stringify([house(people.F.deviceId, people.M.deviceId)]));
          ret = await Promise.all([cont.applyIncomingSpaceContinuation(stmt, people.M.deviceId), cont.applyIncomingSpaceContinuation(stmt, people.M.deviceId)]);
          show = true;
          break;
        }
        case 'answeredTwice': {
          const done = { kind: 'space-member-continued', space_id: SP, old_id: people.M.deviceId, new_id: people.P.deviceId, at: stmt.at, status: 'refused', reason: 'blocked' };
          ls.setItem('aregoland_space_continue_pending', JSON.stringify([{ spaceId: SP, toIdentityId: 'profile-P', message: stmt }]));
          ret = await Promise.all([cont.applyIncomingSpaceContinued(done as never, people.F.deviceId), cont.applyIncomingSpaceContinued(done as never, people.F.deviceId)]);
          ret = { both: ret, pending: cont.listPendingContinuations().map((p) => p.refused ?? 'open') };
          break;
        }
        case 'founderContinue': {
          const to = a.to !== undefined ? (val(a.to) as string) : 'profile-Q';
          ls.setItem('aregoland_spaces', JSON.stringify([house(people.F.deviceId, people.M.deviceId, { alId: 'AL-H-SONNE' })]));
          registry.leaveBinding('haus', SP, 'Sonnenweg');
          ret = await cont.startFounderContinuation(SP, to);
          ret = { ret, binding: registry.bindingFor('haus', SP)?.identityId ?? null };
          show = true;
          break;
        }
        case 'seatHere': {
          ret = await cont.moveFounderSeatHere(val(a.space) as string);
          show = true;
          break;
        }
        case 'seatsFrom': {
          ret = await cont.moveFounderSeatsFrom(people.F.deviceId);
          show = true;
          break;
        }
        default: throw new Error(`house-member-continue-flow vectors: no op ${st.op}`);
      }
    } finally {
      handOver = null;
      transfer = false;
    }
    for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0));
    const back = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'string' ? label(x) : x)));
    return {
      ret: text(back({
        ret,
        calls,
        signed: signed.map((s) => s.split('|')[0]),
        sentTo,
        ...(show ? { houses: housesNow() } : {}),
      })),
    };
  };
  return {
    run,
    restore: () => {
      proto.query = realQuery;
      g.fetch = realFetch;
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    },
  };
}

export async function build() {
  return withRig('house-member-continue-flow-5202d', [], async (rig) => {
    const g = globalThis as Record<string, unknown>;
    const realLocation = g.location;
    g.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
    const { run, restore } = await rigOps();
    try {
      const played = await play(rig, SCENARIOS, () => false, async (st) => run(st));
      return {
        note: "Card 6 member continue flow (5202d): the rules of space-member-continue.ts beside the core's statement — the own soft block, the one-copy guards and the sender check, the server's same-person question and its answer, the founder's own continuation and the seat move with the server's answers mapped and the records signed anew, the seat moves before a device leaves. Each step: its answer, the server calls (path, ids, whether the old side signed; the verify body's keys), the prefixes of the strings signed, the members the house went to, the houses after. Device ids as @<letter> (M member, P its profile, F founder, Q his profile, F2 his other device, O a member, X a stranger).",
        sources: ['src/app/lib/space-member-continue.ts'],
        scenarios: played,
      };
    } finally {
      restore();
      g.location = realLocation;
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-member-continue-flow', [
    ['no continuation was blocked', (s) => s.op === 'start' && typeof s.ret === 'string' && s.ret.startsWith('{"ret":"blocked"')],
    ['no founder continuation was done', (s) => s.op === 'founderContinue' && typeof s.ret === 'string' && s.ret.includes('"ret":"done"')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
