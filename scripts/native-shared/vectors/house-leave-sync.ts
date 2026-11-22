/**
 * House leave sync vectors (N2 follow-up 5202c; card 6 6.99/6.141, 3386/4007u/
 * 4350f/4895): written by the web app's own `space-leave-sync.ts` around the
 * parts cover 4011d already moved — the rules that stayed in the file:
 *
 *   * which parked request travels to the own devices (not one signed as a
 *     further identity) and which own id posts it (the signer, else a device
 *     the roster named for the leaver);
 *   * the send clock: the bound of one post, the early tries after a start or
 *     a login, the resend interval (the delays the timers were armed with);
 *   * a death ending a parked request (only the request of that house, and
 *     only a death the founder the request names signed);
 *   * the carried copies for the own Nest: the receipt id, the order the
 *     roster's keys are tried in, when and to whom an order is laid, which
 *     carried orders are dropped;
 *   * the applier's one answer a minute, its role in the version bump and the
 *     remaining members the new roster goes to after an applied leave.
 *
 * The applier's decision itself (4011d, `decideIncomingSpaceLeave`) is handed
 * in at the core's door, so the follow-ups are seen for any decision. Every
 * step records its answer and what it set off: the posts, the answers, the
 * timers' delays, the orders per target, the version bumps and the roster
 * sends. Since 5202c these rules run in the core
 * (`core/src/cards/house/leave_sync.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_leave_sync.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = k === 'now' ? v : j(v);
  return out;
};
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

const S = 'space-5202-leave';
const S2 = 'space-5202-other';
const PENDING = 'aregoland_space_leave_pending';
const T0 = Date.UTC(2026, 9, 21, 12, 0, 0);
const NEST = 'AC-GERD-NEST-0000-0000-0000-0001';

// People by letter: F founder, A admin, G the member who leaves, O a plain
// member, P a Haus profile (further identity) on G's device, X a stranger.
const POSTER: Scenario = {
  name: 'who posts a parked request',
  steps: [
    step('dev', { who: 'G' }),
    step('poster', { from: 'G', memberDevices: ['G'] }),
    step('poster', { from: 'G' }),
    step('poster', { from: 'X', memberDevices: ['X', 'G'] }),
    step('poster', { from: 'X', memberDevices: ['X'] }),
    step('poster', { from: 'X' }),
    step('poster', { from: 'X', memberDevices: ['', 'O', 'G', 'P'] }),
    step('poster', { from: '', memberDevices: [] }),
    step('further', { who: 'P' }),
    step('poster', { from: 'P', memberDevices: ['G'] }),
    step('poster', { from: 'X', memberDevices: ['P', 'G'] }),
    step('dev', { who: null }),
    step('poster', { from: 'G', memberDevices: ['G'] }),
  ],
};

const RECEIPT: Scenario = {
  name: 'the carried copy\'s receipt',
  steps: [
    step('receipt', { spaceId: S, leftAt: T0 }),
    step('receipt', { spaceId: S, leftAt: 1.5 }),
    step('receipt', { spaceId: S, leftAt: '17' }),
    step('receipt', { spaceId: S, leftAt: 'gestern' }),
    step('receipt', { spaceId: S, leftAt: null }),
    step('receipt', { spaceId: S }),
    step('receipt', { spaceId: S, leftAt: -0 }),
    step('receipt', { spaceId: S, leftAt: 1e21 }),
    step('receipt', { spaceId: '', leftAt: 5 }),
    step('receipt', { spaceId: 'Zürich 🏠', leftAt: 5 }),
  ],
};

const KEYS: Scenario = {
  name: 'the order the roster\'s keys are tried in',
  steps: [
    step('rosterKey', { rows: 'none', device: 'F' }),
    step('rosterKey', { rows: 'own-bundle', device: 'F' }),
    step('rosterKey', { rows: 'own-member-devices', device: 'F' }),
    step('rosterKey', { rows: 'device-bundle', device: 'F2' }),
    step('rosterKey', { rows: 'member-devices-list', device: 'F2' }),
    step('rosterKey', { rows: 'wrong-first', device: 'F' }),
    step('rosterKey', { rows: 'all-wrong', device: 'F' }),
    step('rosterKey', { rows: 'own-bundle', device: 'X' }),
    step('rosterKey', { rows: 'sister-own-key', device: 'F2' }),
    step('rosterKey', { rows: 'no-house', device: 'F' }),
    step('rosterKey', { rows: 'two-rows', device: 'F' }),
  ],
};

const CARRY: Scenario = {
  name: 'the carried copies for the own Nest',
  steps: [
    step('dev', { who: 'G' }), step('houses'),
    step('park', { entries: [{ from: 'G', targets: ['F', 'A'] }] }),
    step('carry', { spaceId: S }),
    step('nest'),
    step('carry', { spaceId: S }),
    step('carry', { spaceId: S }),
    step('park', { entries: [{ from: 'G', targets: ['F', 'A', 'X', '', 'G'] }] }),
    step('carry', { spaceId: S }),
    step('drop', { spaceId: S }),
    step('park', { entries: [{ from: 'G', targets: ['F'] }] }),
    step('drop', { spaceId: S }),
    step('order', { target: 'A', receipt: 'leave:space-5202-leave:1' }),
    step('order', { target: 'A', receipt: 'leave:space-5202-other:1' }),
    step('order', { target: 'F', receipt: 'chat:1' }),
    step('drop', { spaceId: S }),
    step('park', { entries: [{ from: 'G', targets: ['F', 'A'], leftAt: T0 + 5 }] }),
    step('drop', { spaceId: S }),
    step('park', { entries: [] }),
    step('drop', { spaceId: S }),
    step('drop', { spaceId: S2 }),
    step('park', { entries: [{ from: 'G', targets: ['F', 'A'] }] }),
    step('carry', { spaceId: S }),
    step('park', { entries: [{ from: 'S9', memberDevices: ['S9', 'G'], targets: ['F'], leftAt: T0 + 1 }] }),
    step('carry', { spaceId: S }),
    step('park', { entries: [{ from: 'S9', memberDevices: ['S9'], targets: ['F'], leftAt: T0 + 2 }] }),
    step('carry', { spaceId: S }),
    step('park', { entries: [{ from: 'S9', targets: ['F'], leftAt: T0 + 3 }] }),
    step('carry', { spaceId: S }),
    step('further', { who: 'P' }),
    step('park', { entries: [{ from: 'P', memberDevices: ['G'], targets: ['F'], leftAt: T0 + 4 }] }),
    step('carry', { spaceId: S }),
    step('park', { entries: [{ from: 'G', targets: ['F', 'X', 'N', 'G', ''], leftAt: T0 + 5 }] }),
    step('carry', { spaceId: S }),
    step('park', { entries: [{ from: 'G', targets: ['F', 'F'], leftAt: T0 + 6 }] }),
    step('carry', { spaceId: S }),
    step('order', { target: 'A', receipt: 'leave:space-5202-leave:1792584000007' }),
    step('park', { entries: [{ from: 'G', targets: ['A', 'F'], leftAt: T0 + 7 }] }),
    step('carry', { spaceId: S }),
    step('remove', { target: 'F', receipt: 'leave:space-5202-leave:1792584000008' }),
    step('park', { entries: [{ from: 'G', targets: ['F'], leftAt: T0 + 8 }] }),
    step('carry', { spaceId: S }),
    step('noNest'),
    step('park', { entries: [{ from: 'G', targets: ['O'], leftAt: T0 + 9 }] }),
    step('carry', { spaceId: S }),
    step('nest'),
    step('dev', { who: null }),
    step('carry', { spaceId: S }),
  ],
};

const TRAVEL: Scenario = {
  name: 'which parked requests travel to the own devices',
  steps: [
    step('dev', { who: 'G' }), step('further', { who: 'P' }),
    step('park', { entries: [{ from: 'G', targets: ['F'] }, { from: 'P', targets: ['F'], space: S2 }, { from: '', targets: ['F'], space: 'space-c' }, { from: 'X', targets: ['F'], space: 'space-d' }] }),
    step('mirror'),
  ],
};

const CLOCK: Scenario = {
  name: 'the send clock',
  steps: [
    step('dev', { who: 'G' }), step('houses'),
    step('park', { entries: [] }),
    step('resends'),
    step('park', { entries: [{ from: 'G', targets: ['F', 'A'] }] }),
    step('resends'),
    step('send', { now: T0 + 60_000 }),
    step('timing', { postTimeoutMs: 50, earlyRetriesMs: [40, 80] }),
    step('resends'),
    step('send', { now: T0 + 120_000 }),
    step('timing', { earlyRetriesMs: [] }),
    step('resends'),
    step('timing', { postTimeoutMs: 20_000, earlyRetriesMs: [15_000, 45_000, 120_000] }),
    step('resends'),
  ],
};

const DEATH: Scenario = {
  name: 'a death ends a parked request',
  steps: [
    step('dev', { who: 'G' }), step('houses'),
    step('park', { entries: [] }),
    step('death', { space: S, envelope: S, signer: 'F' }),
    step('park', { entries: [{ from: 'G', targets: ['F', 'A'] }] }),
    step('death', { space: S, envelope: S, signer: 'O' }),
    step('death', { space: S2, envelope: S, signer: 'F' }),
    step('death', { space: S2, envelope: S2, signer: 'F' }),
    step('death', { space: S, envelope: S2, signer: 'F' }),
    step('death', { space: S, envelope: S, signer: 'F', noMsgSpace: true }),
    step('death', { space: S, envelope: S, signer: 'F' }),
    step('death', { space: S, envelope: S, signer: 'F' }),
  ],
};

const APPLIED: Scenario = {
  name: 'after a leave is decided on the applier\'s device',
  steps: [
    step('dev', { who: 'F' }), step('houses'),
    step('apply', { decision: 'apply', sender: 'G', now: T0 }),
    step('apply', { decision: 'confirmed-again', sender: 'G', now: T0 + 30_000 }),
    step('apply', { decision: 'confirmed-again', sender: 'G', now: T0 + 59_999 }),
    step('apply', { decision: 'confirmed-again', sender: 'G', now: T0 + 60_000 }),
    step('apply', { decision: 'confirmed-again', sender: 'S9', now: T0 + 60_001 }),
    step('apply', { decision: 'confirmed-again', sender: 'G', now: T0 + 60_001 }),
    step('apply', { decision: 'ignored', sender: 'G', now: T0 + 200_000 }),
    step('houses'),
    step('apply', { decision: 'apply', sender: 'G', now: T0 + 300_000, extra: ['aregoland', 'nodev', 'F2row'] }),
    step('dev', { who: 'A' }), step('houses'),
    step('apply', { decision: 'apply', sender: 'G', now: T0 + 400_000, myRow: 'A' }),
    step('houses'),
    step('apply', { decision: 'apply', sender: 'G', now: T0 + 500_000, myRow: 'none' }),
    step('houses'),
    step('apply', { decision: 'apply', sender: 'G', now: T0 + 600_000, myRow: 'Arole' }),
  ],
};

export const SCENARIOS = [POSTER, RECEIPT, KEYS, CARRY, TRAVEL, CLOCK, DEATH, APPLIED];

interface Person { deviceId: string; publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
  const accountKey = await import('../../../src/app/lib/account-key');
  const cert = await import('../../../src/app/lib/account-key-cert');
  const sync = await import('../../../src/app/lib/space-leave-sync');
  const queue = await import('../../../src/app/lib/delivery-queue');
  const { createSpaceDeath } = await import('../../../src/app/lib/space-death');
  const { loadSpaces } = await import('../../../src/app/lib/spaces-domain');
  queue.initDeliveryQueueSync();

  const make = async (): Promise<Person> => {
    const pair = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    return { deviceId: await deriveDeviceIdFromJwk(pair.publicKeyJwk), publicKeyJwk: pair.publicKeyJwk, privateKeyJwk: pair.privateKeyJwk! };
  };
  const people: Record<string, Person> = {};
  for (const k of ['F', 'F2', 'A', 'G', 'O', 'P', 'X']) people[k] = await make();
  const id = (k: unknown): unknown => (typeof k === 'string' && people[k] ? people[k].deviceId : k);
  const ids = (v: unknown): unknown => (Array.isArray(v) ? v.map(id) : v);

  // The wire, the timers, the core's door: recorded.
  const posts: unknown[] = [];
  const answers: unknown[] = [];
  sync.leaveTransport.post = async (from: string, target: string, payload: unknown) => { posts.push([from, target, payload]); return true; };
  sync.leaveTransport.answer = async (to: string, done: unknown) => { answers.push([to, done]); return undefined; };
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { query: (c: unknown, q: string) => string; act: (c: unknown, a: string) => string } } }).AppCore.prototype;
  const realQuery = proto.query;
  const realAct = proto.act;
  let decision: unknown = null;
  const bumps: unknown[] = [];
  const rosterTo: unknown[] = [];
  const potSends: unknown[] = [];
  proto.query = function (card: unknown, q: string) {
    try {
      const o = JSON.parse(q) as { roles?: { q?: string }; sync?: { q?: string; recipientId?: string } };
      if (decision && o.roles?.q === 'decideIncomingSpaceLeave') return JSON.stringify(JSON.stringify(decision));
      if (o.sync?.q === 'buildSyncPayload') rosterTo.push(o.sync.recipientId === undefined ? null : JSON.parse(o.sync.recipientId));
    } catch { /* not ours */ }
    return realQuery.call(this, card, q);
  };
  proto.act = function (card: unknown, a: string) {
    try {
      const o = JSON.parse(a) as { gossip?: { op?: string; a?: string } };
      if (o.gossip?.op === 'versionIncrement') bumps.push(JSON.parse(o.gossip.a!));
      if (a.includes('"space_leave_pending"')) {
        const inner = Object.values(o)[0] as { op?: string; pot?: string; ids?: unknown; id?: unknown; item?: { spaceId?: unknown } };
        if (inner?.pot === 'space_leave_pending') potSends.push([inner.op ?? null, inner.ids ?? inner.id ?? inner.item?.spaceId ?? null]);
      }
    } catch { /* not ours */ }
    return realAct.call(this, card, a);
  };
  const g = globalThis as Record<string, unknown>;
  const realST = g.setTimeout as typeof setTimeout;
  const realSI = g.setInterval as typeof setInterval;
  const timers: unknown[] = [];
  const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => realST(r, 0)); };
  /** The timer is armed by `space-leave-sync.ts` itself (its direct caller), not by a module it calls. */
  const ours = () => ((new Error().stack ?? '').split('\n')[3] ?? '').includes('space-leave-sync');
  /** The call with every timer of a second or more recorded (by its delay) and never run. */
  const timed = async <T>(fn: () => Promise<T> | T): Promise<T> => {
    g.setTimeout = ((f: () => void, ms?: number, ...rest: unknown[]) => {
      // Only this file's timers: other modules' (the sync engine's write-behind) race the step.
      if ((ms ?? 0) >= 40 && ours()) { timers.push(['timeout', ms]); return realST(() => {}, 0); }
      return realST(f, ms, ...(rest as []));
    }) as never;
    g.setInterval = ((f: () => void, ms?: number) => {
      if (!ours()) return realSI(f, ms);
      timers.push(['interval', ms]);
      return realSI(() => {}, 1 << 30);
    }) as never;
    try {
      const out = await fn();
      await settle();
      return out;
    } finally {
      g.setTimeout = realST;
      g.setInterval = realSI;
    }
  };

  const row = (k: string, role: string, extra: Record<string, unknown> = {}) => ({
    deviceId: people[k].deviceId, displayName: k, role, roles: [role], joinedAt: '2026-10-01T10:00:00.000Z', ...extra,
  });
  const keyed = (k: string) => ({ signalBundle: { publicKeyJwk: people[k].publicKeyJwk, bundle: {} } });
  const roster = () => [
    row('F', 'founder', keyed('F')), row('A', 'admin', { ...keyed('A'), roleGrant: { fake: true } }),
    row('G', 'member', { memberDevices: { devices: [{ deviceId: 'S9' }] } }), row('O', 'member'),
  ];
  const house = (members: unknown[], sp = S) => ({ id: sp, name: 'Haus', founderId: people.F.deviceId, removedMembers: [], channels: [], rooms: [], createdAt: '2026-10-01T09:00:00.000Z', members });
  const leave = (o: { from?: string; leftAt?: number; space?: string }) => ({
    v: 1, space_id: o.space ?? S, member_id: people.G.deviceId, device_id: id(o.from ?? 'G'), founder_id: people.F.deviceId, left_at: o.leftAt ?? T0,
    identity_public_key_jwk: {}, account_key_jwk: {}, account_key_cert: 'c', account_signature: 's',
  });
  const entry = (e: Record<string, unknown>) => {
    const sp = (e.space as string | undefined) ?? S;
    return {
      spaceId: sp, ...(e.memberDevices !== undefined ? { memberDevices: ids(e.memberDevices) } : {}), spaceName: 'Haus',
      leave: leave({ from: e.from as string, leftAt: e.leftAt as number | undefined, space: sp }),
      targets: ids(e.targets), parkedAt: T0, triesUntil: T0 + 7 * 86_400_000, runDays: [],
    };
  };
  const label = (x: string) => { for (const [k, p] of Object.entries(people)) if (x === p.deviceId) return `@${k}`; return x; };
  const ordersNow = () => Object.fromEntries(queue.targetsWithOrders().map(label).sort().map((t) => [t, queue.loadOrders(people[t.slice(1)]?.deviceId ?? t).map((o) => ({
    receipt: o.receipt, family: o.family, carry: !!o.carry, carryFrom: o.carry?.from ?? null, triesUntil: o.triesUntil ?? null,
  })).sort((a, b) => (a.receipt < b.receipt ? -1 : 1))]));
  const rosterKeyRows = (kind: string, device: string): unknown => {
    const F = people.F; const F2 = people.F2; const X = people.X;
    const base = { deviceId: F.deviceId, displayName: 'F', role: 'founder', roles: ['founder'] };
    switch (kind) {
      case 'none': return { members: [base] };
      case 'own-bundle': return { members: [{ ...base, signalBundle: { publicKeyJwk: F.publicKeyJwk } }] };
      case 'own-member-devices': return { members: [{ ...base, memberDevices: { identityPublicKeyJwk: F.publicKeyJwk } }] };
      case 'device-bundle': return { members: [{ ...base, memberDevices: { devices: [{ deviceId: F2.deviceId }] }, deviceBundles: { [F2.deviceId]: { publicKeyJwk: F2.publicKeyJwk } } }] };
      case 'member-devices-list': return { members: [{ ...base, memberDevices: { devices: [{ deviceId: F2.deviceId, publicKeyJwk: F2.publicKeyJwk }] } }] };
      case 'wrong-first': return { members: [{ ...base, signalBundle: { publicKeyJwk: X.publicKeyJwk }, memberDevices: { identityPublicKeyJwk: F.publicKeyJwk, devices: [{ deviceId: F.deviceId, publicKeyJwk: X.publicKeyJwk }] }, deviceBundles: { [F.deviceId]: { publicKeyJwk: F.publicKeyJwk } } }] };
      case 'all-wrong': return { members: [{ ...base, signalBundle: { publicKeyJwk: X.publicKeyJwk }, memberDevices: { identityPublicKeyJwk: X.publicKeyJwk } }] };
      case 'sister-own-key': return { members: [{ ...base, signalBundle: { publicKeyJwk: F2.publicKeyJwk }, memberDevices: { identityPublicKeyJwk: F2.publicKeyJwk, devices: [{ deviceId: F2.deviceId }] } }] };
      case 'no-house': return null;
      case 'two-rows': return { members: [{ deviceId: X.deviceId, memberDevices: { devices: [{ deviceId: F.deviceId, publicKeyJwk: X.publicKeyJwk }] } }, { ...base, signalBundle: { publicKeyJwk: F.publicKeyJwk } }] };
      default: throw new Error(`house-leave-sync vectors: no rows ${kind} for ${device}`);
    }
  };
  const name = (jwk: unknown) => {
    for (const [k, p] of Object.entries(people)) if (JSON.stringify(p.publicKeyJwk) === JSON.stringify(jwk)) return k;
    return jwk === null ? null : 'other';
  };

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    posts.length = 0; answers.length = 0; timers.length = 0; bumps.length = 0; rosterTo.length = 0; potSends.length = 0;
    let ret: unknown = null;
    let orders = false;
    switch (st.op) {
      case 'dev': {
        const who = val(a.who) as string | null;
        for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) localStorage.removeItem(k);
        if (who) {
          const p = people[who];
          localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, displayName: who, publicKeyJwk: p.publicKeyJwk, privateKeyJwk: p.privateKeyJwk, createdAt: '2026-01-01T00:00:00.000Z', keyType: 'jwk', isMainDevice: true }));
          await accountKey.ensureAccountKey();
          await cert.ensureAccountKeyCert({ allowTouch: true });
        }
        break;
      }
      case 'further': {
        const p = people[val(a.who) as string];
        localStorage.setItem(`aregoland_identity_keys_haus-${val(a.who)}`, JSON.stringify({ identityId: `haus-${val(a.who)}`, deviceId: p.deviceId, publicKeyJwk: p.publicKeyJwk, privateKeyJwk: p.privateKeyJwk, eudiHash: 'h', profileRoot: 'r' }));
        break;
      }
      case 'houses': localStorage.setItem('aregoland_spaces', JSON.stringify([house(roster()), house(roster(), S2)])); break;
      case 'nest': localStorage.setItem('aregoland_own_nest_card', JSON.stringify({ v: 1, nestId: NEST, at: '2026-01-01T00:00:00.000Z', sig: 'c2ln' })); break;
      case 'park': localStorage.setItem(PENDING, JSON.stringify((val(a.entries) as Record<string, unknown>[]).map(entry))); break;
      case 'poster': ret = sync.leavePoster({ from: id(val(a.from)) as string, ...(a.memberDevices !== undefined ? { memberDevices: ids(val(a.memberDevices)) as string[] } : {}) }); break;
      case 'receipt': ret = sync.leaveCarryReceipt(val(a.spaceId) as string, val(a.leftAt) as number); break;
      case 'rosterKey': ret = name(await sync.rosterDeviceKey(rosterKeyRows(val(a.rows) as string, val(a.device) as string) as never, id(val(a.device)) as string)); break;
      case 'carry': {
        const sp = val(a.spaceId) as string;
        const p = sync.pendingLeaveOf(sp);
        ret = p ? await sync.carryLeaveForOwnNest(p, loadSpaces().find((s) => s.id === sp) ?? null) : 'no-request';
        orders = true;
        break;
      }
      case 'remove': ret = queue.removeOrders(id(val(a.target)) as string, [val(a.receipt) as string]).length; orders = true; break;
      case 'noNest': localStorage.removeItem('aregoland_own_nest_card'); break;
      case 'drop': await sync.dropLeaveCarries(val(a.spaceId) as string); orders = true; break;
      case 'order': {
        const target = id(val(a.target)) as string;
        const receipt = val(a.receipt) as string;
        ret = queue.enqueueOrder('relay', null, target, receipt, { source: 'space-leave', spaceId: S });
        orders = true;
        break;
      }
      case 'mirror': {
        // The pot comes up with what travels; an answer ends a request at the own devices too.
        sync.initSpaceLeaveSync();
        const done = { kind: 'space-leave-done', space_id: S, member_id: people.G.deviceId, left_at: T0 };
        sync.applyIncomingSpaceLeaveDone(done as never, S, people.F.deviceId);
        sync.applyIncomingSpaceLeaveDone({ ...done, space_id: S2 } as never, S2, people.F.deviceId);
        sync.applyIncomingSpaceLeaveDone({ ...done, space_id: 'space-d' } as never, 'space-d', people.F.deviceId);
        ret = sync.listPendingLeaves().map((p) => p.spaceId);
        break;
      }
      case 'timing': {
        if (a.postTimeoutMs !== undefined) sync.leaveTiming.postTimeoutMs = val(a.postTimeoutMs) as number;
        if (a.earlyRetriesMs !== undefined) sync.leaveTiming.earlyRetriesMs = val(a.earlyRetriesMs) as number[];
        break;
      }
      case 'resends': {
        await timed(() => sync.startSpaceLeaveResends());
        sync.stopSpaceLeaveResends();
        break;
      }
      case 'send': ret = await timed(() => sync.sendPendingLeaves(st.now as number)); break;
      case 'death': {
        const signer = val(a.signer) as string;
        const space = val(a.space) as string;
        // The death as the named founder signs it (the signer's device for a moment).
        const keep = new Map(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [k, localStorage.getItem(k)!]));
        const p = people[signer];
        for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert']) localStorage.removeItem(k);
        localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, displayName: signer, publicKeyJwk: p.publicKeyJwk, privateKeyJwk: p.privateKeyJwk, createdAt: '2026-01-01T00:00:00.000Z', keyType: 'jwk', isMainDevice: true }));
        await accountKey.ensureAccountKey();
        await cert.ensureAccountKeyCert({ allowTouch: true });
        const death = await createSpaceDeath({ spaceId: space, allowTouch: true, founderId: p.deviceId });
        localStorage.clear();
        for (const [k, v] of keep) localStorage.setItem(k, v);
        const msg = a.noMsgSpace !== undefined ? { kind: 'space-death', death } : { kind: 'space-death', space_id: space, death };
        ret = await sync.endLeaveByDeath(msg as never, val(a.envelope) as string);
        ret = { ended: ret, left: sync.listPendingLeaves().map((x) => x.spaceId) };
        orders = true;
        break;
      }
      case 'apply': {
        const kind = val(a.decision) as string;
        const sender = id(val(a.sender)) as string;
        const now = st.now as number;
        const extra = (val(a.extra) as string[] | undefined) ?? [];
        const members = roster();
        for (const e of extra) {
          if (e === 'aregoland') members.push({ deviceId: 'aregoland', displayName: 'A', role: 'member', roles: ['member'], joinedAt: '2026-10-01T10:00:00.000Z' } as never);
          if (e === 'nodev') members.push({ deviceId: '', displayName: 'Leer', role: 'member', roles: ['member'], joinedAt: '2026-10-01T10:00:00.000Z' } as never);
          if (e === 'F2row') members.push({ deviceId: people.F2.deviceId, displayName: 'F2', role: 'member', roles: ['member'], joinedAt: '2026-10-01T10:00:00.000Z', memberDevices: { devices: [{ deviceId: people.F.deviceId }] } } as never);
        }
        const left = members.find((m) => m.deviceId === people.G.deviceId)!;
        const kept = members.filter((m) => m !== left);
        const updated = { ...house(kept), removedMembers: [{ deviceId: left.deviceId, removedAt: '2026-10-21T12:00:00.000Z' }] };
        const myRowKind = (val(a.myRow) as string | undefined) ?? 'F';
        const myRow = myRowKind === 'none' ? null
          : myRowKind === 'Arole' ? { ...kept.find((m) => m.deviceId === people.A.deviceId)!, role: undefined }
          : kept.find((m) => m.deviceId === people[myRowKind].deviceId) ?? null;
        decision = kind === 'apply' ? { result: 'apply', spaces: JSON.stringify([updated, house(roster(), S2)]), updated, leftRow: left, myRow } : { result: kind };
        const msg = { kind: 'space-leave', space_id: S, leave: leave({ from: 'G' }) };
        try {
          ret = await timed(() => sync.applyIncomingSpaceLeave(msg as never, S, sender, now));
        } finally {
          decision = null;
        }
        break;
      }
      default: throw new Error(`house-leave-sync vectors: no op ${st.op}`);
    }
    await settle();
    const back = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => {
      if (typeof x === 'string') for (const [k, p] of Object.entries(people)) if (x === p.deviceId) return `@${k}`;
      return x;
    }));
    return {
      ret: text(back({
        ret,
        posts: posts.map((p) => { const [f, t, m] = p as [string, string, { kind: string; space_id: string; leave: { device_id: string } }]; return [f, t, m.kind, m.space_id, m.leave?.device_id]; }),
        answers,
        timers,
        bumps,
        rosterTo,
        potSends,
        ...(orders ? { orders: ordersNow() } : {}),
        pending: (JSON.parse(localStorage.getItem(PENDING) ?? '[]') as { spaceId: string; targets: string[] }[]).map((p) => [p.spaceId, p.targets]),
      })),
    };
  };
  return { run, restore: () => { proto.query = realQuery; proto.act = realAct; } };
}

export async function build() {
  return withRig('house-leave-sync-5202c', [], async (rig) => {
    const { run, restore } = await rigOps();
    try {
      const played = await play(rig, SCENARIOS, () => false, run);
      return {
        note: "Card 6 house leave sync (5202c): the rules of space-leave-sync.ts beside the core's leave part — who posts a parked request, the carried copy's receipt, the order the roster's keys are tried in, when and to whom a copy for the own Nest is laid and which are dropped, which requests travel to the own devices, the send clock (the timers' delays), a death ending a request, and after a decision: the answer a minute, the role of the version bump and the members the new roster goes to. Device ids appear as @<letter> (F founder, F2 a founder sister device, A admin, G the leaver, O a member, P a Haus profile on G's device, X a stranger).",
        sources: ['src/app/lib/space-leave-sync.ts'],
        scenarios: played,
      };
    } finally {
      restore();
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-leave-sync', [
    ['no copy was carried', (s) => s.op === 'carry' && typeof s.ret === 'string' && s.ret.startsWith('{"ret":2')],
    ['no resend was armed', (s) => s.op === 'resends' && typeof s.ret === 'string' && s.ret.includes('"interval",300000')],
    ['no answer was throttled', (s) => s.op === 'apply' && typeof s.ret === 'string' && s.ret.includes('"answers":[]') && s.ret.includes('confirmed-again')],
    ['no roster went out', (s) => s.op === 'apply' && typeof s.ret === 'string' && s.ret.includes('"rosterTo":["@A"')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
