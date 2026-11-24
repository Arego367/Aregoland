/**
 * The small house syncs — the rules that stayed beside the core (N2 follow-up
 * 5202f; card 6 6.47/6.87/6.98/6.111): written by the web app's own
 * `space-helper.ts`, `space-room-rights-sync.ts`, `space-removal-sync.ts`
 * and `space-death-sync.ts`:
 *
 *   * the network helper: when this device relays (switched on, and on mobile
 *     data only when allowed), the login it sends, the signed subscription
 *     string and its messages, which houses it subscribes and unsubscribes,
 *     the retry backoff after a refused subscription, the reconnect delay;
 *   * room rights: who gets a change or a request, and when a change is
 *     tried again (not after a refusal, three rounds, only to a member still
 *     there);
 *   * the removal notice's one answer a minute;
 *   * which pending server purges of closed houses run, and which go.
 *
 * Every step records its answer, the frames the helper's socket sent, the
 * house sends (target, and the answer the step gave them), the timers armed
 * by these files, the server purges asked and the pending purges after. The
 * socket, the house sends and the server purge are stood in at their doors
 * (a stand-in WebSocket, the core's `sendSpaceSync`/`purgeSpaceOnServer`
 * questions answered by the step). Since 5202f these rules run in the core
 * (`core/src/cards/house/syncs_small.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_syncs_small.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = k === 'now' ? v : j(v);
  return out;
};
const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

const S1 = 'space-5202f-a';
const S2 = 'space-5202f-b';
const S3 = 'space-5202f-c';
const T0 = Date.UTC(2026, 9, 21, 12, 0, 0);

const RELAY: Scenario = {
  name: 'when this device relays',
  steps: [
    step('as', { who: 'F' }), step('houses'),
    step('active', {}),
    step('helper', { space: S1, enabled: true }), step('active', {}),
    step('cellular', { on: true }), step('active', {}),
    step('helper', { space: S1, mobileData: true }), step('active', {}),
    step('helper', { space: S2, enabled: true }), step('active', {}),
    step('cellular', { on: false }), step('active', {}),
    step('helper', { space: S1, enabled: false }), step('active', {}),
  ],
};

const SOCKET: Scenario = {
  name: 'the helper line',
  steps: [
    step('as', { who: 'F' }), step('houses'),
    step('helper', { space: S1, enabled: true }), step('helper', { space: S2, enabled: true }),
    step('start'), step('open'), step('frame', { msg: { type: 'auth_ok' } }),
    step('frame', { msg: { type: 'helper_sub_error', space_id: S1 } }), step('fire'),
    step('frame', { msg: { type: 'helper_sub_error' } }), step('fire'),
    step('frame', { msg: { type: 'helper_sub_error', space_id: S2 } }), step('fire'),
    step('frame', { msg: { type: 'helper_sub_ok' } }),
    step('frame', { msg: { type: 'helper_sub_error', space_id: S2 } }), step('fire'),
    step('helper', { space: S2, enabled: false }), step('reconcile'),
    step('helper', { space: S3, enabled: true }), step('reconcile'),
    step('frame', { msg: 'kein json' }),
    step('close'), step('fire'), step('open'),
    step('stop'),
    step('as', { who: 'F', fsk: 16, noName: true }), step('start'), step('open'), step('stop'),
  ],
};

const BACKOFF: Scenario = {
  name: 'the retry backoff runs out at five minutes',
  steps: [
    step('as', { who: 'F' }), step('houses'), step('helper', { space: S1, enabled: true }),
    step('start'), step('open'), step('frame', { msg: { type: 'auth_ok' } }),
    ...Array.from({ length: 8 }, () => [step('frame', { msg: { type: 'helper_sub_error', space_id: S1 } }), step('fire')]).flat(),
    step('stop'),
  ],
};

const ROOMS: Scenario = {
  name: 'room rights: who gets a change, and again when',
  steps: [
    step('as', { who: 'F' }), step('houses'),
    step('request', { space: S1 }),
    step('request', { space: S2 }),
    step('set', { space: S1, answer: { ok: true } }),
    step('set', { space: S1, answer: { ok: false, reason: 'rejected', status: 403 } }),
    step('set', { space: S1, answer: { ok: false, reason: 'network' } }),
    step('fire', { answer: { ok: false, reason: 'no-seal' } }),
    step('fire', { answer: { ok: false, reason: 'network' } }),
    step('fire', { answer: { ok: false, reason: 'network' } }),
    step('fire', { answer: { ok: false, reason: 'network' } }),
    step('set', { space: S1, answer: { ok: false, reason: 'network' } }),
    step('leaves', { space: S1, who: 'A' }),
    step('fire', { answer: { ok: true } }),
    step('as', { who: 'X' }), step('request', { space: S1 }),
  ],
};

const REMOVAL: Scenario = {
  name: 'the removal notice: one answer a minute',
  steps: [
    step('as', { who: 'F' }), step('houses'), step('removed', { who: 'B' }),
    step('answer', { peer: 'B', space: S1, now: T0 }),
    step('answer', { peer: 'B', space: S1, now: T0 + 30_000 }),
    step('answer', { peer: 'B', space: S1, now: T0 + 59_999 }),
    step('answer', { peer: 'B', space: S1, now: T0 + 60_000 }),
    step('answer', { peer: 'B', space: S2, now: T0 + 60_001 }),
    step('answer', { peer: 'A', space: S1, now: T0 + 60_002 }),
    step('answer', { peer: '', space: S1, now: T0 + 200_000 }),
    step('answer', { peer: 'B', space: '', now: T0 + 200_000 }),
    step('answer', { peer: 'B', space: S1 }),
  ],
};

const PURGES: Scenario = {
  name: 'which pending server purges run',
  steps: [
    step('as', { who: 'F' }), step('houses'),
    step('deaths', { spaces: [S1, S2] }), step('pending', { spaces: [S1, S2, S3] }),
    step('purge', { answers: { [S1]: 'done', [S2]: 'retry' } }),
    step('purge', { answers: { [S2]: 'refused' } }),
    step('pending', { spaces: [S1, S2] }),
    step('purge', { only: S2, answers: { [S2]: 'retry' } }),
    step('as', { who: 'A' }), step('houses'),
    step('pending', { spaces: [S1, S2] }), step('closedHere', { space: S2 }),
    step('purge', { answers: { [S2]: 'done' } }),
    step('as', { who: 'F', touch: true }),
    step('pending', { spaces: [S1] }),
    step('purge', { answers: { [S1]: 'done' } }),
    step('purge', { interactive: true, answers: { [S1]: 'done' } }),
    step('as', { who: null }),
    step('pending', { spaces: [S1] }),
    step('purge', { answers: { [S1]: 'done' } }),
  ],
};

export const SCENARIOS = [RELAY, SOCKET, BACKOFF, ROOMS, REMOVAL, PURGES];

interface Person { deviceId: string; idPub: JsonWebKey; idPriv: JsonWebKey; acctPub: JsonWebKey; acctPriv: JsonWebKey }

async function rigOps() {
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards();
  const helper = await import('../../../src/app/lib/space-helper');
  const rights = await import('../../../src/app/lib/space-room-rights-sync');
  const removalSync = await import('../../../src/app/lib/space-removal-sync');
  const deathSync = await import('../../../src/app/lib/space-death-sync');
  const deaths = await import('../../../src/app/lib/space-death');
  const { createSpaceRemoval } = await import('../../../src/app/lib/space-removal');
  const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
  const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
  const ls = globalThis.localStorage;
  const g = globalThis as Record<string, unknown>;

  const person = async (): Promise<Person> => {
    const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), idPub: id.publicKeyJwk, idPriv: id.privateKeyJwk!, acctPub: acct.publicKeyJwk, acctPriv: acct.privateKeyJwk! };
  };
  const people: Record<string, Person> = {};
  for (const k of ['F', 'A', 'B', 'X']) people[k] = await person();
  const label = (s: string) => { for (const [k, p] of Object.entries(people)) if (s === p.deviceId) return `@${k}`; return s; };
  const id = (k: unknown) => (typeof k === 'string' && people[k] ? people[k].deviceId : k as string);

  // The stand-in socket: every frame it sends is recorded.
  const frames: unknown[] = [];
  let socket: { onopen?: () => void; onmessage?: (e: { data: unknown }) => void; onclose?: () => void; readyState: number } | null = null;
  class StandInSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(public url: string) { frames.push(['open-socket']); socket = this as never; }
    send(t: string) {
      let o: Record<string, unknown> = {};
      try { o = JSON.parse(t); } catch { /* raw */ }
      if (typeof o.signature === 'string') o.signature = 'sig';
      if (o.publicKeyJwk) o.publicKeyJwk = label(Object.entries(people).find(([, p]) => JSON.stringify(p.idPub) === JSON.stringify(o.publicKeyJwk))?.[1].deviceId ?? 'other');
      frames.push(['sent', o]);
    }
    close() { frames.push(['closed']); }
  }
  const realWs = g.WebSocket;
  g.WebSocket = StandInSocket;
  const nav = g.navigator as { connection?: { type?: string } };
  const realConnection = nav.connection;

  // The house sends and the server purge, answered at the core's door.
  const sends: unknown[] = [];
  let sendAnswer: unknown = { ok: true };
  const purgesAsked: unknown[] = [];
  let purgeAnswers: Record<string, string> = {};
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
  const realQuery = proto.query;
  proto.query = function (card: unknown, q: string) {
    try {
      const o = JSON.parse(q) as { server?: { q?: string; targetUserId?: string; spaceId?: string; answers?: Record<string, unknown> } };
      if (o.server?.q === 'sendSpaceSync') {
        sends.push([label(JSON.parse(o.server.targetUserId ?? 'null')), JSON.parse(o.server.spaceId ?? 'null'), sendAnswer]);
        return JSON.stringify(JSON.stringify(sendAnswer));
      }
      if (o.server?.q === 'purgeSpaceOnServer') {
        const sp = JSON.parse(o.server.spaceId ?? 'null') as string;
        purgesAsked.push(sp);
        return JSON.stringify(JSON.stringify(purgeAnswers[sp] ?? 'retry'));
      }
    } catch { /* not ours */ }
    return realQuery.call(this, card, q);
  };

  // Timers armed by these four files: recorded and held; `fire` runs them.
  const files = ['space-helper', 'space-room-rights-sync', 'space-removal-sync', 'space-death-sync'];
  const ours = () => { const line = ((new Error().stack ?? '').split('\n')[3] ?? ''); return files.find((f) => line.includes(`${f}.ts`)) ?? null; };
  const timers: unknown[] = [];
  let held: { id: number; fn: () => void }[] = [];
  let nextId = 1;
  const realST = g.setTimeout as typeof setTimeout;
  const realCT = g.clearTimeout as typeof clearTimeout;
  g.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
    const who = ours();
    if (!who) return realST(fn, ms, ...(rest as []));
    const tid = nextId++;
    timers.push([who, ms ?? 0]);
    held.push({ id: tid, fn });
    return { __held: tid } as never;
  }) as never;
  g.clearTimeout = ((t: unknown) => {
    const tid = (t as { __held?: number } | null)?.__held;
    if (tid !== undefined) { held = held.filter((h) => h.id !== tid); return; }
    return realCT(t as never);
  }) as never;

  const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => realST(r, 0)); };
  let me: Person | null = null;
  const actAs = async (who: string | null, o: { fsk?: number; noName?: boolean; touch?: boolean } = {}) => {
    for (const k of ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert', 'aregoland_fsk']) ls.removeItem(k);
    me = who ? people[who] : null;
    if (!me) return;
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: me.deviceId, publicKeyJwk: me.idPub, privateKeyJwk: me.idPriv, keyType: 'jwk', ...(o.noName ? {} : { displayName: who }), createdAt: '2026-01-01T00:00:00.000Z' }));
    ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: me.acctPub, privateKeyJwk: me.acctPriv, createdAt: '2026-01-01T00:00:00.000Z' }));
    await ensureAccountKeyCert({ allowTouch: false });
    if (o.fsk !== undefined) ls.setItem('aregoland_fsk', JSON.stringify({ level: o.fsk, verified: true }));
    if (o.touch) ls.setItem('aregoland_identity', JSON.stringify({ ...JSON.parse(ls.getItem('aregoland_identity')!), keyType: 'webauthn' }));
  };
  const house = (sid: string, extra: Record<string, unknown> = {}) => ({
    id: sid, name: sid, founderId: people.F.deviceId, createdAt: '2026-10-01T09:00:00.000Z', channels: [], rooms: [{ id: 'room-1', spaceId: sid, name: 'Garten', creatorId: people.F.deviceId, memberIds: [], createdAt: '2026-10-01T09:00:00.000Z' }],
    members: [
      { deviceId: people.F.deviceId, role: 'founder', roles: ['founder'], joinedAt: '2026-10-01T09:00:00.000Z' },
      { deviceId: people.A.deviceId, role: 'admin', roles: ['admin'], joinedAt: '2026-10-01T09:00:00.000Z' },
      { deviceId: people.B.deviceId, role: 'member', roles: ['member'], joinedAt: '2026-10-01T09:00:00.000Z' },
      { deviceId: 'aregoland', role: 'member', roles: ['member'], joinedAt: '2026-10-01T09:00:00.000Z' },
      { deviceId: '', role: 'member', roles: ['member'], joinedAt: '2026-10-01T09:00:00.000Z' },
    ], ...extra,
  });
  let houses: Record<string, unknown>[] = [];
  const writeHouses = () => ls.setItem('aregoland_spaces', JSON.stringify(houses));

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    frames.length = 0; sends.length = 0; timers.length = 0; purgesAsked.length = 0;
    if (a.answer !== undefined) sendAnswer = val(a.answer);
    let ret: unknown = null;
    let pending = false;
    switch (st.op) {
      case 'as': await actAs(val(a.who) as string | null, { fsk: val(a.fsk) as number | undefined, noName: a.noName !== undefined, touch: a.touch !== undefined }); break;
      case 'houses': {
        houses = [house(S1), house(S2, { founderId: people.X.deviceId, members: [{ deviceId: people.X.deviceId, role: 'founder', roles: ['founder'], joinedAt: '2026-10-01T09:00:00.000Z' }, { deviceId: people.B.deviceId, role: 'member', roles: ['member'] }, { deviceId: people.B.deviceId, role: 'member' }] }), house(S3)];
        writeHouses();
        break;
      }
      case 'helper': {
        const sp = val(a.space) as string;
        if (a.enabled !== undefined) helper.setHelperEnabled(sp, val(a.enabled) as boolean);
        if (a.mobileData !== undefined) helper.setHelperMobileData(sp, val(a.mobileData) as boolean);
        break;
      }
      case 'cellular': nav.connection = val(a.on) ? { type: 'cellular' } : { type: 'wifi' }; break;
      case 'active': ret = { active: helper.listActiveHelperSpaces(), relay: [S1, S2, S3].map((s) => helper.shouldRelay(s)) }; break;
      case 'start': helper.startHelperRelay(JSON.parse(ls.getItem('aregoland_identity')!)); break;
      case 'open': if (socket) { socket.readyState = 1; socket.onopen?.(); } break;
      case 'frame': {
        const msg = val(a.msg);
        socket?.onmessage?.({ data: typeof msg === 'string' ? msg : JSON.stringify(msg) });
        break;
      }
      case 'close': if (socket) { socket.readyState = 3; socket.onclose?.(); } break;
      case 'reconcile': helper.reconcileHelperRelay(); break;
      case 'stop': helper.stopHelperRelay(); break;
      case 'fire': {
        const now = held;
        held = [];
        ret = now.length;
        for (const h of now) h.fn();
        break;
      }
      case 'request': rights.requestRoomRights(val(a.space) as string); break;
      case 'set': {
        ret = !!(await rights.setMemberRoomRights(val(a.space) as string, 'room-1', people.B.deviceId, { canSee: true, canUpload: true, canDelete: false }));
        break;
      }
      case 'leaves': {
        const sp = val(a.space) as string;
        houses = houses.map((h) => (h.id === sp ? { ...h, members: (h.members as { deviceId: string }[]).filter((m) => m.deviceId !== id(val(a.who))) } : h));
        writeHouses();
        break;
      }
      case 'removed': {
        const r = await createSpaceRemoval({ spaceId: S1, removedDeviceId: id(val(a.who)), founderId: people.F.deviceId, allowTouch: false });
        if (r) removalSync.rememberSpaceRemoval(r);
        ret = !!r;
        break;
      }
      case 'answer': {
        removalSync.answerWithSpaceRemoval(id(val(a.peer)), val(a.space) as string, st.now as number | undefined);
        break;
      }
      case 'deaths': {
        for (const sp of val(a.spaces) as string[]) {
          const d = await deaths.createSpaceDeath({ spaceId: sp, allowTouch: false, founderId: people.F.deviceId });
          if (d) deaths.recordSpaceDeath(d);
        }
        pending = true;
        break;
      }
      case 'pending': for (const sp of val(a.spaces) as string[]) deaths.setPurgePending(sp); pending = true; break;
      case 'closedHere': deaths.rememberClosedSpace(val(a.space) as string, 'Zu', 0); break;
      case 'purge': {
        purgeAnswers = (val(a.answers) as Record<string, string>) ?? {};
        const out = await deathSync.flushSpacePurges({ ...(a.only !== undefined ? { onlySpaceId: val(a.only) as string } : {}), ...(a.interactive !== undefined ? { interactive: true } : {}) });
        ret = [...out.entries()];
        pending = true;
        break;
      }
      default: throw new Error(`house-syncs-small vectors: no op ${st.op}`);
    }
    await settle();
    const back = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'string' ? label(x) : x)));
    return { ret: text(back({ ret, frames, sends, timers, purgesAsked, ...(pending ? { pending: deaths.pendingSpacePurges() } : {}) })) };
  };
  return {
    run,
    restore: () => {
      proto.query = realQuery;
      g.setTimeout = realST;
      g.clearTimeout = realCT;
      g.WebSocket = realWs;
      nav.connection = realConnection;
      helper.stopHelperRelay();
    },
  };
}

export async function build() {
  return withRig('house-syncs-small-5202f', [], async (rig) => {
    const g = globalThis as Record<string, unknown>;
    const realLocation = g.location;
    g.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
    if (!g.navigator) g.navigator = {};
    const { run, restore } = await rigOps();
    try {
      const played = await play(rig, SCENARIOS, () => false, async (st) => run(st));
      return {
        note: "Card 6 small house syncs (5202f): the rules of space-helper.ts, space-room-rights-sync.ts, space-removal-sync.ts and space-death-sync.ts beside the core — when the network helper relays, its login, subscription string and messages, which houses it subscribes and drops, its retry backoff and reconnect; who gets a room-rights change or request and when a change goes again; the removal notice's answer a minute; which pending server purges run. Each step: its answer, the helper socket's frames, the house sends [target, house, the answer given], the timers these files armed [file, ms], the purges asked, the pending purges after. Device ids as @<letter>.",
        sources: ['src/app/lib/space-helper.ts', 'src/app/lib/space-room-rights-sync.ts', 'src/app/lib/space-removal-sync.ts', 'src/app/lib/space-death-sync.ts'],
        scenarios: played,
      };
    } finally {
      restore();
      g.location = realLocation;
    }
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'house-syncs-small', [
    ['no subscription went out', (s) => s.op === 'frame' && typeof s.ret === 'string' && s.ret.includes('"helper_sub"')],
    ['no change was tried again', (s) => s.op === 'set' && typeof s.ret === 'string' && s.ret.includes('"space-room-rights-sync",30000')],
    ['no purge ran', (s) => s.op === 'purge' && typeof s.ret === 'string' && s.ret.includes('"done"')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
