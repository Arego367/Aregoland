/**
 * House traffic vectors (N2, 4009c; card 6 part 2d-3 „house API, traffic"):
 * the house's own sends — the full sync and everything else that leaves a
 * house through `/space-sync` (the dead house's bar, the fan-out to the
 * addressed member's further devices, the seal, the notice and report marks,
 * the soft block's answer), the member's ask for the founder's state, the
 * once-per-five-minutes ask on opening a house, the founder's reader lists of
 * the restricted channels with their signed hash — and the three answers to
 * „Wer sieht den Termin?" (`event-visibility.ts`), written by the web app's
 * own functions in `spaces-api.ts` and `event-visibility.ts`.
 *
 * The frame is `house-invites.json`'s: each case is one web function with its
 * arguments as JSON text, the moment it ran, the server's answers in order
 * (`null` = `fetch` threw), the strings signed, the requests sent, the answer
 * `ret`. The 1:1 seal needs a live session, so the writer seals for the web
 * (`house-traffic-seal.ts`): `seals` = [sender, recipient, the payload as
 * JSON] in the order asked, the envelope `{stub, to, n}` (or `null` for a
 * recipient in `noSeal`). The fan-out's posts run beside the call and are
 * fire-and-forget: `siblingRequests` holds them sorted by recipient, the
 * addressed device's request stands in `requests`.
 *
 * Since 4009c these functions are adapters over the core
 * (`core/src/cards/house/server/traffic.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_traffic.rs`).
 */
import { register } from 'node:module';
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const SPACES = 'aregoland_spaces';
const RESET = [SPACES, 'aregoland_space_deaths', 'aregoland_al_id'];

type Answer = { status: number; text: string } | null;
interface Captured { method: string; path: string; headers: Array<[string, string]>; body: string }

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
  return raw.map(([k, v]) => [k.toLowerCase(), v]);
}
const relative = (url: string) => url.replace(/^[a-z]+:\/\/[^/]+/i, '');
const ok = (body: unknown, status = 200): Answer => ({ status, text: JSON.stringify(body) });
const bad = (status: number, body?: unknown): Answer => ({ status, text: body === undefined ? '' : JSON.stringify(body) });
const raw = (status: number, text: string): Answer => ({ status, text });

let hooked = false;
function hookSeal() {
  if (hooked) return;
  hooked = true;
  const stub = new URL('./house-traffic-seal.ts', import.meta.url).href;
  // tsx may hand the alias on as written or already as a path: any import of
  // the module but the stand-in's own goes to the stand-in.
  const hooks = `const STUB = ${JSON.stringify(stub)}; export async function resolve(s, c, n) { if (/(^|\\/)space-sync-crypto(\\.ts)?$/.test(s) && c.parentURL !== STUB) return { url: STUB, shortCircuit: true }; return n(s, c); }`;
  register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}

export async function build() {
  hookSeal();
  const env = installEnv('house-traffic-4009');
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
  const realWarn = console.warn;
  const subtle = globalThis.crypto.subtle;
  const envSign = subtle.sign;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { setSessionToken } = await import('../../../src/app/auth/session-token');
    const api = await import('../../../src/app/lib/spaces-api');
    const vis = await import('../../../src/app/lib/event-visibility');
    const ls = globalThis.localStorage;

    const me = p256FromScalar(pattern(32, 160));
    const founder = p256FromScalar(pattern(32, 161));
    const ME = await deriveDeviceIdFromJwk(me.publicJwk);
    const FOUNDER = await deriveDeviceIdFromJwk(founder.publicJwk);
    const auth = { signingKey: { keyType: 'jwk', privateKeyJwk: me.privateJwk }, publicKeyJwk: me.publicJwk };
    const brokenAuth = { signingKey: { keyType: 'jwk', privateKeyJwk: { kty: 'EC' } }, publicKeyJwk: me.publicJwk };
    const identity = JSON.stringify({ deviceId: ME, displayName: 'Vektor', privateKeyJwk: me.privateJwk, publicKeyJwk: me.publicJwk, createdAt: '2026-10-21T12:00:00.000Z' });
    const TOKEN = 'd4e2f1a3'.repeat(8);
    const S = 'space-4009-c';
    const S2 = 'space 4009/ü?&';
    const M = 'member-4009-m';
    const A = 'device-4009-a';
    const B = 'device-4009-b';

    const cases: Array<Record<string, unknown>> = [];
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

    const add = async (
      name: string, op: string, args: Record<string, unknown>, answers: Answer[],
      run: () => Promise<unknown> | unknown,
      o: {
        at?: number; token?: string | null; dead?: string[]; spaces?: unknown; noSeal?: string[];
        noIdentity?: boolean; siblingAnswers?: Record<string, Answer>;
      } = {},
    ) => {
      for (const k of RESET) ls.removeItem(k);
      ls.removeItem('aregoland_identity');
      if (!o.noIdentity) ls.setItem('aregoland_identity', identity);
      if (o.spaces !== undefined) ls.setItem(SPACES, typeof o.spaces === 'string' ? o.spaces : JSON.stringify(o.spaces));
      if (o.dead) ls.setItem('aregoland_space_deaths', JSON.stringify(Object.fromEntries(o.dead.map((d) => [d, { at: '2026-10-01T00:00:00.000Z' }]))));
      setSessionToken(o.token === undefined ? TOKEN : o.token);
      clock = o.at ?? FIXED_NOW;
      const requests: Captured[] = [];
      const siblingRequests: Captured[] = [];
      const signed: Array<[string, string]> = [];
      const seals: Array<[string, string, string]> = [];
      let n = 0;
      let sealN = 0;
      g.__houseTrafficSeal = (my: string, to: string, payload: unknown) => {
        seals.push([my, to, JSON.stringify(payload)]);
        if ((o.noSeal ?? []).includes(to)) return null;
        return { stub: true, to, n: ++sealN };
      };
      g.fetch = async (input: string | URL, init: RequestInit = {}) => {
        const req: Captured = {
          method: (init.method ?? 'GET').toUpperCase(),
          path: relative(String(input)),
          headers: headersOf(init.headers),
          body: typeof init.body === 'string' ? sortedText(init.body) : '',
        };
        let to = '';
        try { to = String(JSON.parse(String(init.body)).target_user_id ?? ''); } catch { /* not a sync */ }
        const isSibling = req.path === '/space-sync' && o.siblingAnswers !== undefined && to in o.siblingAnswers;
        let a: Answer | undefined;
        if (isSibling) { siblingRequests.push(req); a = o.siblingAnswers![to]; }
        else { requests.push(req); a = answers[n++]; }
        if (a === undefined) throw new Error(`house-traffic vectors: ${name} sent more than scripted`);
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
      console.warn = () => {};
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      // The fan-out runs beside the call: let it settle.
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      console.warn = realWarn;
      g.fetch = realFetch;
      Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
      if (n !== answers.length) throw new Error(`house-traffic vectors: ${name} [ret ${ret}, seals ${seals.length}] used ${n} of ${answers.length} answers`);
      siblingRequests.sort((x, y) => (x.body < y.body ? -1 : x.body > y.body ? 1 : 0));
      cases.push({
        name, op, args: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)])),
        at: clock, token: o.token === undefined ? TOKEN : o.token, dead: o.dead ?? [], identity: !o.noIdentity,
        spaces: o.spaces === undefined ? null : typeof o.spaces === 'string' ? o.spaces : JSON.stringify(o.spaces),
        noSeal: o.noSeal ?? [], siblingAnswers: o.siblingAnswers ?? null,
        answers, signed, seals, requests, siblingRequests, ret,
      });
    };

    // ── sendSpaceSync ────────────────────────────────────────────────────
    const payload = { space_id: S, kind: 'full', name: 'Haus', n: 1, nested: { b: 2, a: [1, 'x'] } };
    const house = (members: unknown[]) => [{ id: 'other', members: [] }, { id: S, name: 'Haus', members }];
    const fanHouse = house([
      { deviceId: ME },
      { deviceId: M, memberDevices: { devices: [{ deviceId: A }, { deviceId: M }, { deviceId: B }, { deviceId: ME }, { deviceId: A }, { deviceId: '' }, { deviceId: 7 }] } },
      { deviceId: FOUNDER },
    ]);
    const sync = (_target: string, _p: unknown, _opts?: Record<string, unknown>) =>
      add.bind(null) as unknown as never; void sync;
    const ss = async (name: string, target: string, p: Record<string, unknown>, answers: Answer[], opts: Record<string, unknown> | undefined, o: Parameters<typeof add>[5] = {}) =>
      add(name, 'sendSpaceSync', { targetUserId: target, payload: p, opts }, answers, () => api.sendSpaceSync(target, p as { space_id: string }, opts as never), o);

    await ss('sync: ok', FOUNDER, payload, [ok({ ok: true })], undefined);
    await ss('sync: ok 204', FOUNDER, payload, [bad(204)], undefined);
    await ss('sync: ok, no token', FOUNDER, payload, [ok({})], undefined, { token: null });
    await ss('sync: dead house', FOUNDER, payload, [], undefined, { dead: [S] });
    await ss('sync: dead house, allowDead', FOUNDER, payload, [ok({})], { allowDead: true }, { dead: [S] });
    await ss('sync: dead other house', FOUNDER, payload, [ok({})], undefined, { dead: ['other'] });
    await ss('sync: no identity', FOUNDER, payload, [], undefined, { noIdentity: true });
    await ss('sync: no seal', FOUNDER, payload, [], undefined, { noSeal: [FOUNDER] });
    await ss('sync: notice', FOUNDER, payload, [ok({})], { notice: true });
    await ss('sync: report', FOUNDER, payload, [ok({})], { report: true });
    await ss('sync: notice and report', FOUNDER, payload, [ok({})], { notice: true, report: true, allowDead: false });
    await ss('sync: notice not true', FOUNDER, payload, [ok({})], { notice: 1, report: 'yes' });
    await ss('sync: odd house id', FOUNDER, { space_id: S2, x: 1 }, [ok({})], undefined);
    await ss('sync: long house id', FOUNDER, { space_id: 'h'.repeat(40) }, [bad(413)], undefined);
    await ss('sync: 413', FOUNDER, payload, [bad(413, { error: 'too_large' })], undefined);
    await ss('sync: 401', FOUNDER, payload, [bad(401)], undefined);
    await ss('sync: 500', FOUNDER, payload, [raw(500, 'oops')], undefined);
    await ss('sync: fetch throws', FOUNDER, payload, [null], undefined);
    await ss('sync: 403 ban', FOUNDER, payload, [bad(403, { error: 'banned' })], undefined);
    await ss('sync: 403 no json', FOUNDER, payload, [raw(403, 'nope')], undefined);
    await ss('sync: 403 empty', FOUNDER, payload, [raw(403, '')], undefined);
    await ss('sync: 403 null', FOUNDER, payload, [raw(403, 'null')], undefined);
    await ss('sync: soft block', FOUNDER, payload, [bad(403, { error: 'soft_blocked', scope: 'channel', scope_target: 'ch-1', expires_at: '2026-11-01T00:00:00.000Z', reason: 'spam' })], undefined);
    await ss('sync: soft block, fields missing', FOUNDER, payload, [bad(403, { error: 'soft_blocked' })], undefined);
    await ss('sync: soft block, odd fields', FOUNDER, payload, [bad(403, { error: 'soft_blocked', scope: 12, scope_target: null, expires_at: true, reason: { a: 1 }, extra: 'x' })], undefined);
    await ss('sync: soft block, arrays and floats', FOUNDER, payload, [bad(403, { error: 'soft_blocked', scope: [1, 'a', null], scope_target: 0.1, expires_at: 1e21, reason: -0 })], undefined);
    await ss('sync: soft block on 200 is ok', FOUNDER, payload, [ok({ error: 'soft_blocked' })], undefined);
    await ss('sync: soft block on 401', FOUNDER, payload, [bad(401, { error: 'soft_blocked' })], undefined);
    // the fan-out (1221)
    await ss('fan-out: to the member', M, payload, [ok({})], undefined, { spaces: fanHouse, siblingAnswers: { [A]: ok({}), [B]: ok({}) } });
    await ss('fan-out: found by a further device', A, payload, [ok({})], undefined, { spaces: fanHouse, siblingAnswers: { [M]: ok({}), [B]: ok({}) } });
    await ss('fan-out: noFanout', M, payload, [ok({})], { noFanout: true }, { spaces: fanHouse });
    await ss('fan-out: to my own id', ME, payload, [], undefined, { spaces: house([{ deviceId: ME, memberDevices: { devices: [{ deviceId: A }, { deviceId: ME }] } }]), siblingAnswers: { [A]: ok({}) } });
    await ss('fan-out: to my own id, no siblings', ME, payload, [], undefined, { spaces: fanHouse });
    await ss('fan-out: to my own id, noFanout', ME, payload, [ok({})], { noFanout: true }, { spaces: fanHouse });
    await ss('fan-out: a sibling not sealed', M, payload, [ok({})], undefined, { spaces: fanHouse, noSeal: [A], siblingAnswers: { [B]: ok({}) } });
    await ss('fan-out: a sibling refused, one offline', M, payload, [ok({})], undefined, { spaces: fanHouse, siblingAnswers: { [A]: bad(403, { error: 'soft_blocked' }), [B]: null } });
    await ss('fan-out: main not sealed', M, payload, [], undefined, { spaces: fanHouse, noSeal: [M], siblingAnswers: { [A]: ok({}), [B]: ok({}) } });
    await ss('fan-out: with flags', M, payload, [bad(403, { error: 'soft_blocked', scope: 'house' })], { notice: true, report: true }, { spaces: fanHouse, siblingAnswers: { [A]: ok({}), [B]: ok({}) } });
    await ss('fan-out: no token', M, payload, [ok({})], undefined, { token: null, spaces: fanHouse, siblingAnswers: { [A]: ok({}), [B]: ok({}) } });
    await ss('fan-out: dead house sends no sibling', M, payload, [], undefined, { dead: [S], spaces: fanHouse });
    await ss('fan-out: member unknown', 'nobody', payload, [ok({})], undefined, { spaces: fanHouse });
    await ss('fan-out: store broken', M, payload, [ok({})], undefined, { spaces: '{not json' });
    await ss('fan-out: store not a list', M, payload, [ok({})], undefined, { spaces: { id: S } });
    await ss('fan-out: rows odd', M, payload, [ok({})], undefined, { spaces: [null, 5, { id: S, members: [null, { deviceId: M, memberDevices: { devices: 'x' } }] }] });
    await ss('fan-out: members not a list', M, payload, [ok({})], undefined, { spaces: [{ id: S, members: { a: 1 } }] });
    await ss('fan-out: device rows odd', M, payload, [ok({})], undefined, { spaces: [{ id: S, members: [{ deviceId: M, memberDevices: { devices: [null, { deviceId: A }, 'B', { deviceId: null }] } }] }], siblingAnswers: { [A]: ok({}) } });

    // ── requestSpaceSyncFromFounder ──────────────────────────────────────
    const rq = (name: string, s: string, f: string, answers: Answer[], o: Parameters<typeof add>[5] = {}) =>
      add(name, 'requestSpaceSyncFromFounder', { spaceId: s, founderId: f }, answers, () => api.requestSpaceSyncFromFounder(s, f), o);
    await rq('ask founder: ok', S, FOUNDER, [ok({ ok: true })]);
    await rq('ask founder: odd house id', S2, FOUNDER, [bad(204)]);
    await rq('ask founder: refused', S, FOUNDER, [bad(403, { error: 'x' })]);
    await rq('ask founder: offline', S, FOUNDER, [null]);
    await rq('ask founder: no house id', '', FOUNDER, []);
    await rq('ask founder: no founder', S, '', []);
    await rq('ask founder: dead', S, FOUNDER, [], { dead: [S] });
    await rq('ask founder: no token', S, FOUNDER, [], { token: null });
    await rq('ask founder: no identity', S, FOUNDER, [], { noIdentity: true });
    await rq('ask founder: I am the founder', S, ME, []);

    // ── askHouseStateOnOpen: a run of opens, one module memory ───────────
    const opens = async (name: string, steps: Array<[string, string | undefined, number]>) => {
      const asked: Array<[string, string]> = [];
      const out: boolean[] = [];
      await add(name, 'askHouseStateOnOpen', { steps }, [], () => {
        for (const [s, f, now] of steps) out.push(api.askHouseStateOnOpen(s, f, now, async (a, b) => { asked.push([a, b]); return true; }));
        return { out, asked };
      });
    };
    const T = FIXED_NOW;
    const E = api.OPEN_ASK_EVERY_MS;
    await opens('opens: once per five minutes', [['open-1', FOUNDER, T], ['open-1', FOUNDER, T + 1], ['open-1', FOUNDER, T + E - 1], ['open-1', FOUNDER, T + E], ['open-1', FOUNDER, T + E + 1], ['open-1', FOUNDER, T + 2 * E]]);
    await opens('opens: per house', [['open-2', FOUNDER, T], ['open-3', FOUNDER, T], ['open-2', 'other', T + 10], ['open-3', FOUNDER, T + E]]);
    await opens('opens: nothing without ids', [['', FOUNDER, T], ['open-4', undefined, T], ['open-4', '', T], ['open-4', FOUNDER, T + 5]]);
    await opens('opens: the clock going back', [['open-5', FOUNDER, T], ['open-5', FOUNDER, T - 1], ['open-5', FOUNDER, T - E], ['open-5', FOUNDER, T - E - 1], ['open-5', FOUNDER, T]]);
    await opens('opens: odd moments', [['open-6', FOUNDER, 0], ['open-6', FOUNDER, E - 1], ['open-6', FOUNDER, E], ['open-7', FOUNDER, 0.5], ['open-7', FOUNDER, E + 0.4], ['open-7', FOUNDER, E + 0.5]]);

    // ── publishSpaceChannelAcl ───────────────────────────────────────────
    const acl = (name: string, s: string, gid: string, acls: unknown, version: number, answers: Answer[], o: Parameters<typeof add>[5] = {}, a: unknown = auth) =>
      add(name, 'publishSpaceChannelAcl', { spaceId: s, gruenderId: gid, acls, version, auth: a === auth ? 'me' : 'broken' }, answers, () => api.publishSpaceChannelAcl(s, gid, acls as never, version, a as never), o);
    const lists = [{ channel_id: 'ch-b', reader_ids: ['z', 'a', 'm'] }, { channel_id: 'ch-a', reader_ids: [] }, { channel_id: 'ch-c', reader_ids: ['b', 'b'] }];
    await acl('acl: ok', S, ME, lists, 1793400000000, [ok({ ok: true })]);
    await acl('acl: odd house id', S2, ME, lists, 1, [ok({})]);
    await acl('acl: empty', S, ME, [], 2, [ok({})]);
    await acl('acl: no token', S, ME, lists, 3, [ok({})], { token: null });
    await acl('acl: refused', S, ME, lists, 4, [bad(413, { error: 'too_large' })]);
    await acl('acl: 400', S, ME, lists, 5, [raw(400, '')]);
    await acl('acl: offline', S, ME, lists, 6, [null]);
    await acl('acl: odd lists', S, ME, [{ channel_id: '', reader_ids: ['a'] }, { channel_id: 7, reader_ids: [3, 'b', 1] }, { channel_id: 'x' }, { reader_ids: ['q'] }, { channel_id: 'ü', reader_ids: ['é', 'e'] }, { channel_id: 'B', reader_ids: null }, { channel_id: 'a', reader_ids: ['1', '10', '9'] }], 7, [ok({})]);
    await acl('acl: same channel twice', S, ME, [{ channel_id: 'c', reader_ids: ['b'] }, { channel_id: 'c', reader_ids: ['a'] }], 8, [ok({})]);
    await acl('acl: version odd', S, ME, lists, 0.5, [ok({})]);
    await acl('acl: version negative', S, ME, lists, -3, [ok({})]);
    await acl('acl: version big', S, ME, lists, 1e21, [ok({})]);
    await acl('acl: another founder id', S, FOUNDER, lists, 9, [ok({})]);
    await acl('acl: cannot sign', S, ME, lists, 10, [], {}, brokenAuth);
    await acl('acl: at another moment', S, ME, lists, 11, [ok({})], { at: FIXED_NOW + 12345 });
    await acl('acl: dead house still sends', S, ME, lists, 12, [ok({})], { dead: [S] });

    // ── event-visibility ─────────────────────────────────────────────────
    for (const p of [{}, { public: true }, { public: true, webPublic: true }, { public: false, webPublic: true }, { webPublic: true }, { public: 'true', webPublic: true }, { public: true, webPublic: 1 }, { public: 1 }, { public: true, webPublic: false }]) {
      await add(`visibility of ${JSON.stringify(p)}`, 'eventVisibilityOf', { post: p }, [], () => vis.eventVisibilityOf(p as never));
    }
    for (const v of ['members', 'guests', 'web', 'other', '']) {
      await add(`flags of ${v || 'empty'}`, 'eventVisibilityFlags', { visibility: v }, [], () => vis.eventVisibilityFlags(v as never));
    }

    return {
      note: 'Card 6 house traffic (4009c): every case is one web function of spaces-api.ts or event-visibility.ts with its arguments as JSON text (absent = undefined; auth: "me" = the test key, "broken" = a key that cannot sign), the moment it ran (at), the session token it read, the dead houses, whether an identity was laid, the house store (text or null), the server answers in order (null = fetch threw), the strings it signed with their signatures, what it sealed (sender, recipient, payload as JSON; the envelope is {stub:true,to,n} in the order sealed, null for a recipient in noSeal), the requests to the addressed device (path relative to the server base; body as sorted JSON), the fan-out\'s requests (siblingRequests, sorted by body, answered by siblingAnswers per recipient) and its answer ret (JSON text). askHouseStateOnOpen: one module memory per run of steps [house, founder, now]; ret = each answer and the asks made.',
      me: { id: ME, publicJwk: me.publicJwk },
      founder: { id: FOUNDER, publicJwk: founder.publicJwk },
      cases,
    };
  } finally {
    g.Date = RealDate;
    g.fetch = realFetch;
    console.warn = realWarn;
    delete g.__houseTrafficSeal;
    Object.defineProperty(subtle, 'sign', { configurable: true, writable: true, value: envSign });
    win.dispatchEvent = realDispatch;
    if (hadLocation) Object.defineProperty(g, 'location', hadLocation); else delete g.location;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!Array.isArray(doc.cases) || doc.cases.length < 90) problems.push('house-traffic: fewer cases than written');
  for (const c of doc.cases) {
    const reqs = c.requests as unknown[];
    const answers = c.answers as unknown[];
    if (reqs.length !== answers.length) problems.push(`house-traffic: ${c.name}: ${reqs.length} requests for ${answers.length} answers`);
  }
  return problems;
}
