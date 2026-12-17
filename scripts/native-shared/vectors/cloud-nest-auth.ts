/**
 * Nest sign-in vectors (N2, 3835k, card 10): how the app signs in to its own
 * Nest, written by the web app's own functions (`nest/nest-auth.ts`) —
 *
 *   * always the signature (5124): the open health call and what its answer
 *     means (sig 1 remembered for good, a readable „no" asked again after 10
 *     minutes and signed all the same, unreachable / not ok / unreadable →
 *     sign) — the clear token never goes out, not even at a first contact;
 *   * the request signature with the clock offset a `401` with `X-Nest-Time`
 *     sets (and the one repeat), the repeat after a dead keep-alive line;
 *   * always sealed (4308, 5130): every request but the open health goes
 *     inside the envelope (`POST /nest/sealed`), whatever the health said —
 *     6116co: the envelope v2 to the Nest's own key (each stand-in has one,
 *     known to the app as after its checked health), opened and answered
 *     like the Nest's door, and `calls` records the request as it went
 *     inside (`sealed: true`) with its `X-Nest-Sig2` time (`sig2`, the
 *     signature itself is random) — no `Authorization` line any more; the
 *     old list of sealing origins means nothing any more;
 *   * the unreachable backoff: 30 s doubling to 15 minutes, held calls
 *     counted, `force`, any answer ends it, going online resets it, and the
 *     two diagnostics lines (the Nest named `nest#<n>`).
 *
 * The Nests are stand-ins (`fetch` answers per call); every request the web
 * sent is recorded (`calls`) with its sign-in line, so are the
 * diagnostics lines and the stored signed origins. Since 3835k these are
 * adapters over the core, so writing this file runs the core — and the
 * committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_cloud_nest_auth.rs`).
 */
// @ts-expect-error — the daemon is plain JavaScript without types.
import * as daemon from '../../../daemon/nest/nest-byte-crypto.js';
import { FIXED_NOW, installEnv } from './env';
import { openStandInRequest, sealStandInAnswer, standInNest, type StandInNest } from '../../../src/app/lib/testmode/nest-v2-standin';

const SEC = 1000;
const MIN = 60 * SEC;
const T0 = FIXED_NOW;
const KEY = 'aregoland_nest_signed_origins';
const SEALED_KEY = 'aregoland_nest_sealed_origins';
const TOKEN = 'tok-AbC_123';
const SEAL2_KEY = 'aregoland_nest_seal2';

/** The time part of a `Nest-Sig2` line (`Nest-Sig2 t=<ms>`); its `s` is a fresh ECDSA signature each time. */
const sig2Time = (line: string | undefined): string | null => (line ? line.slice(0, line.indexOf(',s=')) : null);

type Answer = { status?: number; body?: string; headers?: Record<string, string>; fail?: true };
type Step = Record<string, unknown> & { op: string; now: number };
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

const SIG = { status: 200, body: '{"ok":true,"sig":1}' };
const OLD = { status: 200, body: '{"ok":true}' };
const SEAL = { status: 200, body: '{"ok":true,"sig":1,"seal":1}' };
const OK = { status: 200, body: '{"x":1}' };
const DOWN: Answer = { fail: true };
const A = 'http://192.168.1.20:7443';
const B = 'https://nest.example:7443';

const SCENARIOS: Scenario[] = [
  {
    name: 'signs-or-token',
    steps: [
      { op: 'fetch', now: T0, url: `${A}/nest/settings?x=1&y=ä`, method: 'get', answers: [SIG, OK] },
      { op: 'fetch', now: T0 + MIN, url: `${A}/nest/upload`, method: 'POST', answers: [OK] },
      { op: 'fetch', now: T0, url: `${B}/nest/settings`, answers: [OLD, OK] },
      { op: 'fetch', now: T0 + 9 * MIN, url: `${B}/nest/settings`, answers: [OK] },
      { op: 'fetch', now: T0 + 10 * MIN, url: `${B}/nest/settings`, answers: [SIG, OK] },
      { op: 'fetch', now: T0 + 11 * MIN, url: `${B}/nest/held/h`, answers: [OK] },
      { op: 'signs', now: T0, url: 'http://c.example', answers: [{ status: 500 }] },
      { op: 'signs', now: T0, url: 'http://c.example', answers: [{ status: 200, body: 'kein json' }] },
      { op: 'signs', now: T0, url: 'http://c.example', answers: [{ status: 200, body: 'null' }] },
      { op: 'signs', now: T0, url: 'http://c.example', answers: [{ status: 200, body: '[1]' }] },
      { op: 'signs', now: T0 + MIN, url: 'http://c.example', answers: [] },
      { op: 'signs', now: T0, url: 'http://d.example', answers: [{ status: 200, body: '{"sig":"1"}' }] },
      { op: 'signs', now: T0, url: 'http://e.example', answers: [DOWN] },
      { op: 'signs', now: T0, url: 'http://e.example', answers: [{ status: 200, body: '{"sig":1}' }] },
      { op: 'raw', now: T0, key: KEY, value: 'kaputt' },
      { op: 'signs', now: T0, url: `${A}/x`, answers: [SIG] },
      { op: 'raw', now: T0, key: KEY, value: '["http://f.example", 5, "http://f.example"]' },
      { op: 'signs', now: T0, url: 'http://f.example/y', answers: [] },
    ],
  },
  {
    name: 'sealed',
    steps: [
      { op: 'signs', now: T0, url: `${A}/nest/settings`, answers: [SEAL] },
      { op: 'seals', now: T0, url: `${A}/nest/settings` },
      { op: 'signs', now: T0 + 30 * MIN, url: `${A}/nest/settings`, answers: [] },
      { op: 'signs', now: T0, url: `${B}/nest/settings`, answers: [SIG] },
      { op: 'seals', now: T0, url: `${B}/nest/x` },
      { op: 'signs', now: T0 + 5 * MIN, url: `${B}/nest/settings`, answers: [] },
      { op: 'signs', now: T0 + 11 * MIN, url: `${B}/nest/settings`, answers: [OLD] },
      { op: 'fetch', now: T0 + 12 * MIN, url: `${B}/nest/settings`, answers: [OK] },
      { op: 'signs', now: T0 + 22 * MIN, url: `${B}/nest/settings`, answers: [DOWN] },
      { op: 'signs', now: T0 + 23 * MIN, url: `${B}/nest/settings`, answers: [SEAL] },
      { op: 'seals', now: T0 + 23 * MIN, url: `${B}/nest/x` },
      { op: 'signs', now: T0, url: 'http://g.example', answers: [{ status: 200, body: '{"seal":1}' }] },
      { op: 'seals', now: T0, url: 'http://g.example' },
      { op: 'raw', now: T0, key: SEALED_KEY, value: 'kaputt' },
      { op: 'seals', now: T0, url: `${A}/y` },
      { op: 'raw', now: T0, key: SEALED_KEY, value: `["${A}", 7]` },
      { op: 'seals', now: T0, url: `${A}/y` },
    ],
  },
  {
    name: 'signature-and-repeats',
    steps: [
      { op: 'signature', now: T0, method: 'PUT', url: `${A}/nest/upload/abc?piece=2#frag` },
      { op: 'fetch', now: T0, url: `${A}/nest/settings`, answers: [SIG, { status: 401, headers: { 'X-Nest-Time': String(T0 + 90 * SEC) } }, OK] },
      { op: 'signature', now: T0 + SEC, method: 'GET', url: `${A}/nest/held/h?n=00` },
      { op: 'fetch', now: T0 + 2 * SEC, url: `${A}/nest/settings`, answers: [{ status: 401, headers: { 'X-Nest-Time': 'abc' } }] },
      { op: 'fetch', now: T0 + 3 * SEC, url: `${A}/nest/settings`, answers: [{ status: 401, headers: { 'X-Nest-Time': '0' } }] },
      { op: 'fetch', now: T0 + 4 * SEC, url: `${A}/nest/settings`, answers: [{ status: 401, headers: { 'X-Nest-Time': ' 0x10 ' } }, OK] },
      { op: 'fetch', now: T0 + 5 * SEC, url: `${A}/nest/settings`, answers: [DOWN, OK] },
      { op: 'fetch', now: T0, url: `${B}/nest/settings`, answers: [DOWN, DOWN] },
      { op: 'fetch', now: T0, url: `${B}/nest/settings`, answers: [OLD, { status: 401, headers: { 'X-Nest-Time': String(T0) } }] },
    ],
  },
  {
    name: 'backoff',
    steps: [
      { op: 'fetch', now: T0, url: `${A}/nest/settings`, answers: [DOWN, DOWN] },
      { op: 'unreachable', now: T0, url: `${A}/nest/x` },
      { op: 'fetch', now: T0 + 10 * SEC, url: `${A}/nest/settings`, answers: [] },
      { op: 'fetch', now: T0 + 11 * SEC, url: `${A}/nest/settings`, answers: [] },
      { op: 'fetch', now: T0 + 12 * SEC, url: `${A}/nest/settings`, force: true, answers: [DOWN, DOWN] },
      { op: 'fetch', now: T0 + 30 * SEC, url: `${A}/nest/settings`, answers: [DOWN, DOWN] },
      { op: 'unreachable', now: T0 + 31 * SEC, url: `${A}/` },
      { op: 'fetch', now: T0 + 91 * SEC, url: `${A}/nest/settings`, answers: [DOWN, DOWN] },
      { op: 'fetch', now: T0 + 211 * SEC, url: `${A}/nest/settings`, answers: [DOWN, DOWN] },
      { op: 'fetch', now: T0 + 452 * SEC, url: `${A}/nest/settings`, answers: [DOWN, DOWN] },
      { op: 'fetch', now: T0 + 933 * SEC, url: `${A}/nest/settings`, answers: [DOWN, DOWN] },
      { op: 'fetch', now: T0 + 1834 * SEC, url: `${A}/nest/settings`, answers: [DOWN, DOWN] },
      { op: 'fetch', now: T0 + 2735 * SEC, url: `${A}/nest/settings`, answers: [{ status: 503 }] },
      { op: 'unreachable', now: T0 + 2735 * SEC, url: `${A}/nest/x` },
      { op: 'fetch', now: T0 + 2736 * SEC, url: `${B}/nest/settings`, answers: [DOWN, DOWN] },
      { op: 'fetch', now: T0 + 2736 * SEC, url: `${B}/nest/settings`, answers: [] },
      { op: 'reset', now: T0 + 2737 * SEC },
      { op: 'unreachable', now: T0 + 2737 * SEC, url: `${B}/nest/x` },
      { op: 'fetch', now: T0 + 2738 * SEC, url: `${B}/nest/settings`, answers: [OLD, OK] },
    ],
  },
];

export async function build() {
  const env = installEnv('cloud-nest-auth-vectors-3835');
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  let answers: Answer[] = [];
  // 5130/6116co: the envelope v2 is opened and answered like the Nest's door does, with each origin's own key.
  const nests = new Map<string, StandInNest>();
  const nestOf = async (origin: string): Promise<StandInNest> => {
    let n = nests.get(origin);
    if (!n) { n = await standInNest(`AC-VECTOR-AUTH-${nests.size + 1}`); nests.set(origin, n); }
    return n;
  };
  // The app knows A's and B's key, as after a checked health (the store is emptied per scenario).
  const knowKeys = async () => {
    localStorage.setItem(SEAL2_KEY, JSON.stringify({ [A]: (await nestOf(A)).key, [B]: (await nestOf(B)).key }));
  };
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    if (u.pathname === '/nest/sealed') {
      const opened = await openStandInRequest(await nestOf(u.origin), new Uint8Array(init?.body as Uint8Array));
      if (!opened) throw new Error('cloud-nest-auth vectors: the envelope did not open');
      const inner = opened.head as { id: string; method: string; path: string; headers: Record<string, string> };
      calls.push(JSON.stringify({ url: `${u.origin}${inner.path}`, method: inner.method, authorization: inner.headers.authorization ?? null, sig2: sig2Time(inner.headers['x-nest-sig2']), sealed: true }));
      const a = answers.shift() ?? { fail: true };
      if (a.fail) throw new TypeError('Failed to fetch');
      const back = await sealStandInAnswer(opened.answerKey, { id: inner.id, status: a.status ?? 200, headers: a.headers ?? {} }, new TextEncoder().encode(a.body ?? ''));
      return new Response(back as BlobPart, { status: 200 });
    }
    const h = (init?.headers ?? {}) as Record<string, string>;
    calls.push(JSON.stringify({ url, method: init?.method ?? 'GET', authorization: h.Authorization ?? null }));
    const a = answers.shift() ?? { fail: true };
    if (a.fail) throw new TypeError('Failed to fetch');
    return new Response(a.body ?? '', { status: a.status ?? 200, headers: a.headers ?? {} });
  }) as typeof fetch;
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const auth = await import('../../../src/app/lib/nest/nest-auth');
    const diag = await import('../../../src/app/lib/diagnostics');
    diag.setProbeEnabled('sync', true);
    const diagLines = () => diag.getProbeText('sync', 'Sync').split('\n').filter((l) => / nest (un)?reachable/.test(l)).map((l) => l.slice(l.indexOf('nest ')));
    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      await knowKeys();
      auth.resetNestReachability();
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        calls.length = 0;
        diag.clearProbe('sync');
        const s = step as Record<string, never>;
        answers = [...((s.answers as Answer[] | undefined) ?? [])];
        let ret: unknown;
        try {
          switch (step.op) {
            case 'fetch': {
              const res = await auth.nestFetch(s.url, { method: s.method }, TOKEN, s.force ? { force: true } : {});
              ret = { status: res.status };
              break;
            }
            case 'signs': ret = await auth.nestSigns(s.url); break;
            case 'seals': ret = await auth.nestSeals(s.url); break;
            case 'signature': {
              // 6116co: the only sign-in line, `X-Nest-Sig2`, checked as the Nest checks it — with the verifier alone.
              const line = await auth.nestSignature2(TOKEN, s.method, s.url);
              const u = new URL(s.url);
              ret = { line: sig2Time(line), verifies: daemon.signatureV2Matches(daemon.nestVerifierFromToken(TOKEN), line, String(s.method).toUpperCase(), `${u.pathname}${u.search}`, clock) };
              break;
            }
            case 'unreachable': ret = auth.nestUnreachable(s.url); break;
            case 'reset': auth.resetNestReachability(); ret = null; break;
            case 'raw': localStorage.setItem(s.key, s.value); ret = null; break;
            default: throw new Error(`cloud-nest-auth vectors: no op ${step.op}`);
          }
        } catch (e) {
          const err = e as Error & { retryAt?: number };
          ret = { throws: err.name, message: err.message, retryAt: err.retryAt ?? null };
        }
        out.push({ ...step, ret: ret === undefined ? null : ret, calls: [...calls], diag: diagLines(), after: localStorage.getItem(KEY) });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    clock = T0;
    return { about: 'signing in to the own Nest: always signed (5124) and sealed (4308, 5130), clock offset, the unreachable backoff (3835k, card 10)', scenarios };
  } finally {
    restoreClock();
    globalThis.fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('cloud-nest-auth: a scenario is missing');
  // 5124: the clear token never goes out — to no Nest, not even at a first contact.
  for (const sc of doc.scenarios) {
    for (const st of sc.steps) {
      for (const c of st.calls as string[]) {
        const call = JSON.parse(c) as { url: string; authorization: string | null };
        if (call.authorization?.startsWith('Bearer')) problems.push(`cloud-nest-auth: the clear token went out (${sc.name}, ${call.url})`);
        // 5130: nothing goes plain but the open health — not even at a first contact.
        const sealed = (call as { sealed?: boolean }).sealed === true;
        if (!sealed && new URL(call.url).pathname !== '/nest/health') problems.push(`cloud-nest-auth: a plain request went out (${sc.name}, ${call.url})`);
        if (!sealed && call.authorization) problems.push(`cloud-nest-auth: an Authorization line went plain (${sc.name}, ${call.url})`);
        // 6116co: the v1 line is gone — every sealed request carries only `X-Nest-Sig2`.
        if (sealed && (call.authorization || !(call as { sig2?: string | null }).sig2)) problems.push(`cloud-nest-auth: a sealed request without the v2 line alone (${sc.name}, ${call.url})`);
      }
    }
  }
  return problems;
}
