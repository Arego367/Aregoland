/**
 * Nest auth flow vectors (N2 follow-up 5200g; card 10 „Nest — signed and
 * sealed requests", 2916f, 2949f, 3361, 4307h, 4308, 5130): written by the
 * web app's own `nest-auth.ts`.
 *
 * Recorded: whether a Nest keeps content sealed at rest — said now,
 * remembered for good, a „no" asked again after five minutes, an answer that
 * is not readable, a Nest without the sealed door whose open health says it
 * cannot seal, the 64 remembered origins —; a request's single retry (a dead
 * line once, twice, with the health down too, a request cut by its caller)
 * and the hand-over a 401 `unauthorized` starts; and the sealed envelope's
 * checks (a head of the wrong form, another key, an answer to another
 * request, a status out of range, headers that are no text, an answer
 * without a body). Each with what came back and the requests seen.
 *
 * 6116co: the envelope is v2 — each stand-in Nest has a key of its own the
 * app knows (as after its checked health); its door opens the request and
 * seals the answer under the request's answer key. `envelopes` are answers
 * opened as the app opens them (`openV2Answer`): only a head `v: 2` under the
 * right key opens. The v1 envelope under the account token is gone.
 *
 * Since 5200g the file is an adapter over the core (card 10 part
 * `nestAuthFlow`), so writing this file runs the core — the committed file is
 * the web app's behaviour from before the switch
 * (`core/tests/vectors_nest_auth_flow.rs`).
 */
import { FIXED_NOW, installEnv } from './env';
import { openStandInRequest, sealStandInAnswer, standInNest, type StandInNest } from '../../../src/app/lib/testmode/nest-v2-standin';

const T0 = FIXED_NOW;
const MIN = 60_000;
type Answer = { status: number; body?: unknown; text?: string } | 'throw';
const REST_KEY = 'aregoland_nest_rest_origins';
const SEAL2_KEY = 'aregoland_nest_seal2';

// `health`: the sealed health's answer; `plainHealth`: the open one; `noDoor`: no sealed door.
interface RestStep { name: string; port: number; health?: Answer; plainHealth?: Answer; noDoor?: boolean; after?: number; stored?: string | null }
const REST: RestStep[] = [
  { name: 'says rest', port: 1, health: { status: 200, body: { ok: true, rest: 1 } } },
  { name: 'remembered, says no now', port: 1, health: { status: 200, body: { ok: true } } },
  { name: 'says no', port: 2, health: { status: 200, body: { ok: true, rest: 0 } } },
  { name: 'no again within 5 min', port: 2, after: 4 * MIN, health: { status: 200, body: { ok: true, rest: 1 } } },
  { name: 'asked again after 5 min', port: 2, after: 6 * MIN, health: { status: 200, body: { ok: true, rest: 1 } } },
  { name: 'rest as text', port: 3, health: { status: 200, body: { rest: '1' } } },
  { name: 'body no object', port: 4, health: { status: 200, text: '5' } },
  { name: 'body not readable', port: 5, health: { status: 200, text: 'kaputt' } },
  { name: 'body null', port: 6, health: { status: 200, text: 'null' } },
  { name: 'no door, open health cannot seal', port: 7, noDoor: true, plainHealth: { status: 200, body: { ok: true } } },
  { name: 'no door, open health seals', port: 8, noDoor: true, plainHealth: { status: 200, body: { ok: true, seal: 1 } } },
  { name: 'no door, open health down', port: 9, noDoor: true, plainHealth: { status: 500 } },
  { name: 'no door, open health no JSON', port: 10, noDoor: true, plainHealth: { status: 200, text: 'x' } },
  { name: 'no door, open health throws', port: 11, noDoor: true, plainHealth: 'throw' },
  { name: 'health throws', port: 12, health: 'throw' },
  { name: 'health 500', port: 13, health: { status: 500 }, plainHealth: { status: 200, body: { seal: 1 } } },
  { name: 'stored list broken', port: 14, stored: 'kaputt', health: { status: 200, body: { rest: 1 } } },
  { name: 'stored list of other things', port: 15, stored: JSON.stringify(['http://192.168.1.50:15', 5, null, 'x']), health: { status: 200, body: { rest: 0 } } },
  { name: 'stored list is no list', port: 16, stored: JSON.stringify({ a: 1 }), health: { status: 200, body: { rest: 1 } } },
  { name: 'the 64 kept', port: 17, stored: JSON.stringify(Array.from({ length: 64 }, (_, i) => `http://10.0.0.${i}:1`)), health: { status: 200, body: { rest: 1 } } },
];

// `answers`: what the request itself gets, in order; `healthDown`: the health reaches nothing.
interface RetryStep { name: string; port: number; answers: Answer[]; healthDown?: boolean; abort?: boolean }
const RETRY: RetryStep[] = [
  { name: 'answers', port: 30, answers: [{ status: 200, body: { ok: 1 } }] },
  { name: 'dead line once', port: 31, answers: ['throw', { status: 200, body: { ok: 2 } }] },
  { name: 'dead line twice', port: 32, answers: ['throw', 'throw'] },
  { name: 'health down too', port: 33, healthDown: true, answers: ['throw', { status: 200 }] },
  { name: 'cut by its caller', port: 34, abort: true, answers: ['throw', { status: 200 }] },
  { name: '401 unauthorized', port: 35, answers: [{ status: 401, body: { error: 'unauthorized' } }, { status: 200 }] },
  { name: '401 other', port: 36, answers: [{ status: 401, body: { error: 'nope' } }, { status: 200 }] },
  { name: '401 no JSON', port: 37, answers: [{ status: 401, text: 'x' }, { status: 200 }] },
  { name: '403', port: 38, answers: [{ status: 403, body: { error: 'unauthorized' } }] },
];

// Sealed answers the door gives back: `head` over the answer, `wrongKey`, `raw`.
interface SealStep { name: string; port: number; head?: Record<string, unknown>; body?: string; wrongKey?: boolean; raw?: number }
const SEALED: SealStep[] = [
  { name: 'right', port: 50, head: { status: 200, headers: { 'x-nest-size': '7', 'content-type': 'text/plain' } }, body: 'hallo' },
  { name: 'another request', port: 51, head: { id: 'other', status: 200 }, body: 'x' },
  { name: 'status 199', port: 52, head: { status: 199 } },
  { name: 'status 600', port: 53, head: { status: 600 } },
  { name: 'status as text', port: 54, head: { status: '200' } },
  { name: 'status 200.5', port: 55, head: { status: 200.5 } },
  { name: 'headers not text', port: 56, head: { status: 200, headers: { a: 5, b: null, c: 'ok', 'bad header': 'x' } }, body: 'b' },
  { name: 'headers a list', port: 57, head: { status: 200, headers: ['a'] }, body: 'b' },
  { name: '204 with a body', port: 58, head: { status: 204 }, body: 'x' },
  { name: 'head v 1', port: 59, head: { v: 1, status: 200 } },
  { name: 'another key', port: 60, head: { status: 200 }, wrongKey: true },
  { name: 'door refuses', port: 61, raw: 401 },
  { name: 'door busy', port: 62, raw: 429 },
];

export async function build() {
  const env = installEnv('nest-auth-flow-vectors-5200g');
  const realFetch = globalThis.fetch;
  let clock = T0;
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) { if (args.length === 0) super(clock); else super(...(args as [number])); }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const calls: string[] = [];
  const token = 'token-5200g';
  // 6116co: one stand-in identity per Nest origin; the app knows its key (laid back per step).
  const nests = new Map<string, StandInNest>();
  const nestOf = async (origin: string): Promise<StandInNest> => {
    let n = nests.get(origin);
    if (!n) { n = await standInNest(`AC-VECTOR-FLOW-${nests.size + 1}`); nests.set(origin, n); }
    return n;
  };
  const knowKey = async (origin: string) => {
    let all: Record<string, unknown> = {};
    try { all = JSON.parse(localStorage.getItem(SEAL2_KEY) || '{}') as Record<string, unknown>; } catch { all = {}; }
    all[origin] = (await nestOf(origin)).key;
    localStorage.setItem(SEAL2_KEY, JSON.stringify(all));
  };
  const otherKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const respond = (a: Answer) => {
    if (a === 'throw') throw new TypeError('Failed to fetch');
    return new Response(a.text !== undefined ? a.text : a.body === undefined ? null : JSON.stringify(a.body), { status: a.status });
  };
  let world: {
    health?: Answer; plainHealth?: Answer; noDoor?: boolean; answers?: Answer[]; healthDown?: boolean;
    sealed?: SealStep;
  } = {};
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(url);
    if (u.pathname === '/nest/health') {
      calls.push('open health');
      if (world.healthDown) throw new TypeError('Failed to fetch');
      return respond(world.plainHealth ?? { status: 200, body: { ok: true, sig: 1, seal: 1 } });
    }
    if (u.pathname !== '/nest/sealed') { calls.push(`plain ${u.pathname}`); return new Response(null, { status: 404 }); }
    if (world.noDoor) { calls.push('sealed (no door)'); return new Response(null, { status: 404 }); }
    const opened = await openStandInRequest(await nestOf(u.origin), new Uint8Array(init?.body as Uint8Array));
    if (!opened) return new Response(null, { status: 401 });
    const inner = opened.head as { id: string; path: string };
    calls.push(`sealed ${inner.path}`);
    const s = world.sealed;
    if (s) {
      if (s.raw) return new Response(null, { status: s.raw });
      const head = { id: inner.id, ...s.head } as { id: unknown; status: number; headers?: Record<string, string> };
      return new Response(await sealStandInAnswer(s.wrongKey ? await otherKey() : opened.answerKey, head, new TextEncoder().encode(s.body ?? '')) as BlobPart, { status: 200 });
    }
    const a = inner.path === '/nest/health' ? world.health ?? { status: 200, body: { rest: 1 } } : (world.answers ?? []).shift() ?? { status: 599 };
    if (a === 'throw') throw new TypeError('Failed to fetch');
    const body = a.text !== undefined ? new TextEncoder().encode(a.text) : a.body === undefined ? new Uint8Array(0) : new TextEncoder().encode(JSON.stringify(a.body));
    return new Response(await sealStandInAnswer(opened.answerKey, { id: inner.id, status: a.status, headers: {} }, body) as BlobPart, { status: 200 });
  }) as typeof fetch;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const auth = await import('../../../src/app/lib/nest/nest-auth');
    const { openV2Answer } = await import('../../../src/app/lib/nest/nest-seal2');
    const errName = (e: unknown) => (e as Error)?.name ?? String(e);

    const rest = [];
    for (const s of REST) {
      calls.length = 0;
      clock += s.after ?? MIN;
      if (s.stored !== undefined) { if (s.stored === null) localStorage.removeItem(REST_KEY); else localStorage.setItem(REST_KEY, s.stored); }
      world = { health: s.health, plainHealth: s.plainHealth, noDoor: s.noDoor };
      auth.resetNestReachability();
      const origin = `http://192.168.1.50:${s.port}`;
      await knowKey(origin);
      let ret: unknown;
      try { ret = await auth.nestTakesRest(`${origin}/x`, token); } catch (e) { ret = { throws: errName(e) }; }
      rest.push({ name: s.name, ret, known: auth.nestKnownRest(origin), stored: localStorage.getItem(REST_KEY), calls: [...calls] });
    }

    const retry = [];
    for (const s of RETRY) {
      calls.length = 0;
      clock += MIN;
      world = { answers: [...s.answers], healthDown: s.healthDown };
      auth.resetNestReachability();
      await knowKey(`http://192.168.1.51:${s.port}`);
      const ctl = new AbortController();
      if (s.abort) ctl.abort();
      let ret: unknown;
      try {
        const res = await auth.nestFetch(`http://192.168.1.51:${s.port}/nest/settings`, { signal: s.abort ? ctl.signal : undefined }, token);
        ret = { status: res.status, body: await res.text() };
      } catch (e) { ret = { throws: errName(e) }; }
      retry.push({ name: s.name, ret, calls: [...calls] });
    }

    const sealed = [];
    for (const s of SEALED) {
      calls.length = 0;
      clock += MIN;
      world = { sealed: s };
      auth.resetNestReachability();
      await knowKey(`http://192.168.1.52:${s.port}`);
      let ret: unknown;
      try {
        const res = await auth.nestFetch(`http://192.168.1.52:${s.port}/nest/objects`, {}, token);
        ret = { status: res.status, body: await res.text(), headers: Object.fromEntries(res.headers.entries()) };
      } catch (e) { ret = { throws: errName(e) }; }
      sealed.push({ name: s.name, ret, calls: [...calls] });
    }

    // 6116co: answers opened as the app opens a Nest's answer to its v2 request (`openV2Answer`).
    const { cardsWasm } = await import('../../../src/app/lib/core/app-core');
    const answerKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const sealAnswer = async (k: CryptoKey, headText: string, body: Uint8Array): Promise<Uint8Array> => {
      const front = (await cardsWasm()).nest_envelope_front(headText);
      const plain = new Uint8Array([...front, ...body]);
      const iv = new Uint8Array(12).fill(7);
      return new Uint8Array([...iv, ...new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, plain))]);
    };
    const env2 = [];
    for (const [name, head, k] of [
      ['right', { v: 2, id: 'a' }, answerKey], ['v 1', { v: 1 }, answerKey], ['no v', { id: 'a' }, answerKey], ['a list', [1], answerKey],
      ['a text', 'x', answerKey], ['null', null, answerKey], ['another key', { v: 2 }, await otherKey()],
    ] as Array<[string, unknown, CryptoKey]>) {
      const o = await openV2Answer(answerKey, await sealAnswer(k, JSON.stringify(head), new TextEncoder().encode('body')));
      env2.push({ name, ret: o ? { head: o.head, body: new TextDecoder().decode(o.body) } : null });
    }
    const cut = await openV2Answer(answerKey, (await sealAnswer(answerKey, JSON.stringify({ v: 2 }), new TextEncoder().encode('b'))).subarray(0, 20));
    env2.push({ name: 'cut', ret: cut });
    return { about: 'the Nest auth flow (5200g, card 10): rest at rest said and remembered, a request\'s single retry and the 401 hand-over, the sealed envelope\'s checks', rest, retry, sealed, envelopes: env2 };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    globalThis.fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!doc.rest.some((r) => r.ret === 'yes')) problems.push('nest-auth-flow: no Nest said rest');
  if (!doc.sealed.some((s) => (s.ret as { status?: number }).status === 200)) problems.push('nest-auth-flow: no sealed answer opened');
  if (doc.envelopes.filter((e) => e.ret !== null).length !== 1) problems.push('nest-auth-flow: an envelope of the wrong form opened');
  return problems;
}
