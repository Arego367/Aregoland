/**
 * Who is woken and how, part 2: the wake-back (4454aw, card 0 part
 * `delivery`): written by the web's own `delivery-wake.ts` —
 *
 *   * which wake-ups ask for a wake-back and how long the page waits first
 *     (`shouldWakeBack`, `isDeliveryWake`, `wakeBackGraceMs`);
 *   * which room a wake-up names (`resolveWakeupRoom`): the named room only
 *     when it is one of the rooms this device keeps (contacts, chats, recent
 *     calls; never a blocked peer's), a blinded room by its token, a nonce
 *     answered once;
 *   * the wake-back itself (`requestDeliveryFrom`): one entry per peer, the
 *     60 s block, a delayed first send, the answer grace, retries only for
 *     „gedrosselt", „Netzfehler", 429 and 5xx, 20.5 s apart per peer and
 *     12.5 s apart overall, given up after six tries or 15 minutes, dropped
 *     when the line already stands.
 *
 * Driven on a set clock with the module's own timers run by hand and the
 * server's answers scripted. Each step records the result, the server calls
 * (target, kind, time), the wake-back's diagnostic lines and the timers the
 * module armed. Since 4454aw the decisions are the core's; the committed file
 * is the web's behaviour from before (`core/tests/vectors_wake_back.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const ME = 'aaaa1111';
const P = (n: number) => `${String(n).repeat(4)}bbbb`.slice(0, 8);
const BLOCKED = 'dddd4444';
const room = (peer: string) => [ME, peer].sort().join(':');
const S = 1000;
const T0 = FIXED_NOW;

type Answer = number | 'throw' | 'hang';
type Step =
  | { op: 'answers'; set: Record<string, Answer[]> }
  | { op: 'req'; room: string; delayMs?: number; reached?: string }
  | { op: 'reach'; flag: string; value: boolean }
  | { op: 'advance'; by: number }
  | { op: 'pace'; spacing: number; perPeer: number; block?: number; grace?: number }
  | { op: 'reset' }
  | { op: 'identity'; on: boolean }
  | { op: 'should'; routing: unknown }
  | { op: 'resolve'; routing: unknown; blind?: string; twice?: boolean };

const STEPS: Step[] = [
  { op: 'should', routing: undefined }, { op: 'should', routing: { kind: 'deliver' } }, { op: 'should', routing: { kind: 'revoke' } },
  { op: 'should', routing: { kind: 'sync' } }, { op: 'should', routing: { kind: 'seen' } }, { op: 'should', routing: { kind: 'message' } },
  { op: 'should', routing: { kind: 'call', replayed: true } }, { op: 'should', routing: {} },
  // the plain wake-back and the 60 s block
  { op: 'answers', set: { [P(1)]: [200, 200], [P(2)]: [500, 200], [P(3)]: ['throw', 'throw', 'throw', 'throw', 'throw', 'throw', 'throw'], [P(4)]: [404], [P(6)]: ['hang', 'hang', 'hang', 'hang', 'hang', 'hang', 'hang', 'hang'], [P(7)]: [503, 503, 200], [P(8)]: [500, 200], [P(9)]: [200] } },
  { op: 'req', room: room(P(1)) }, { op: 'advance', by: 1 },
  { op: 'req', room: room(P(1)) },
  { op: 'advance', by: 61 * S }, { op: 'req', room: room(P(1)) }, { op: 'advance', by: 1 },
  // refused, retried
  { op: 'req', room: room(P(2)) }, { op: 'advance', by: 1 }, { op: 'advance', by: 21 * S }, { op: 'advance', by: 30 * S },
  // never reachable: retried until six tries
  { op: 'req', room: room(P(3)) }, { op: 'advance', by: 25 * S }, { op: 'advance', by: 25 * S }, { op: 'advance', by: 25 * S }, { op: 'advance', by: 25 * S }, { op: 'advance', by: 25 * S }, { op: 'advance', by: 25 * S },
  // a final no
  { op: 'req', room: room(P(4)) }, { op: 'advance', by: 1 },
  // delayed, and the line stood meanwhile
  { op: 'req', room: room(P(5)), delayMs: 2 * S, reached: 'p5' }, { op: 'reach', flag: 'p5', value: true }, { op: 'advance', by: 3 * S },
  // no answer at all
  { op: 'req', room: room(P(6)) }, { op: 'advance', by: 31 * S }, { op: 'advance', by: 31 * S }, { op: 'advance', by: 31 * S },
  { op: 'advance', by: 31 * S }, { op: 'advance', by: 31 * S }, { op: 'advance', by: 31 * S }, { op: 'advance', by: 31 * S },
  // two at once: the overall spacing
  { op: 'req', room: room(P(7)) }, { op: 'req', room: room(P(8)) }, { op: 'advance', by: 1 },
  { op: 'advance', by: 13 * S }, { op: 'advance', by: 13 * S }, { op: 'advance', by: 13 * S }, { op: 'advance', by: 13 * S },
  // not a wake-back
  { op: 'req', room: room(BLOCKED) }, { op: 'req', room: 'group-x' }, { op: 'req', room: `${ME}:${ME}` }, { op: 'req', room: '' },
  // no identity when the delayed send comes
  { op: 'req', room: room(P(9)), delayMs: 1 * S }, { op: 'identity', on: false }, { op: 'advance', by: 2 * S }, { op: 'identity', on: true },
  { op: 'req', room: room(P(9)) },
  // throttled by the wake-up's own 20 s, retried past it
  { op: 'pace', spacing: 12_500, perPeer: 20_500, block: 1000 },
  { op: 'answers', set: { [P(1)]: [200, 200] } },
  { op: 'advance', by: 5 * S }, { op: 'req', room: room(P(1)) }, { op: 'advance', by: 1 }, { op: 'advance', by: 2 * S }, { op: 'req', room: room(P(1)) }, { op: 'advance', by: 1 }, { op: 'advance', by: 25 * S },
  { op: 'reset' },
  // past the deadline: a slow pace, the 15 minutes run out
  { op: 'pace', spacing: 1000, perPeer: 400_000, grace: 1000 },
  { op: 'answers', set: { [P(2)]: [500, 500, 500, 500] } },
  { op: 'req', room: room(P(2)) }, { op: 'advance', by: 1 }, { op: 'advance', by: 401 * S }, { op: 'advance', by: 401 * S }, { op: 'advance', by: 401 * S },
  { op: 'reset' },
  // which room a wake-up names
  { op: 'resolve', routing: undefined }, { op: 'resolve', routing: {} },
  { op: 'resolve', routing: { room: room(P(1)) } }, { op: 'resolve', routing: { room: 'aaaa1111:zzzz9999' } }, { op: 'resolve', routing: { room: room(BLOCKED) } },
  { op: 'resolve', routing: { room: room(P(2)), rn: 'nonce-1' } }, { op: 'resolve', routing: { room: room(P(2)), rn: 'nonce-1' } },
  { op: 'resolve', routing: { rn: 'x' }, blind: room(P(3)) }, { op: 'resolve', routing: { rn: 'x' }, blind: 'aaaa1111:zzzz9999' },
  { op: 'resolve', routing: { room: room(P(1)), rn: 'nonce-2' }, twice: true },
  { op: 'resolve', routing: { room: 'aaaa1111:zzzz9999', rn: 'nonce-3' } }, { op: 'resolve', routing: { room: room(P(1)), rn: 'nonce-3' } },
];

export async function build() {
  const env = installEnv('wake-back-vectors-4454');
  const g = globalThis as Record<string, any>;
  const RealDate = Date;
  const realSet = g.setTimeout;
  const realClear = g.clearTimeout;
  const realFetch = g.fetch;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  // The wake-back's own timers, run by hand; every other module's run as they would.
  type Timer = { id: number; at: number; fn: () => void };
  let timers: Timer[] = [];
  let next = 1;
  let armed: number[] = [];
  let restoreAct = () => {};
  const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => realSet(r, 0)); };
  try {
    g.Date = ClockDate;
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const identity = { deviceId: ME, keyType: 'jwk', privateKeyJwk: null as unknown, publicKeyJwk: null as unknown };
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    identity.privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    identity.publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const setIdentity = () => localStorage.setItem('aregoland_identity', JSON.stringify(identity));
    setIdentity();
    localStorage.setItem('aregoland_chats', JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ id: P(n), name: `P${n}`, roomId: room(P(n)) })).concat([{ id: BLOCKED, name: 'B', roomId: room(BLOCKED) }])));
    localStorage.setItem('aregoland_blocked', JSON.stringify([BLOCKED]));
    const diag = await import('../../../src/app/lib/diagnostics');
    diag.setProbeEnabled('push', true);
    const wake = await import('../../../src/app/lib/delivery-wake');
    const { blindCallRoom } = await import('../../../src/app/lib/signal/call-room-token');

    let answers: Record<string, Answer[]> = {};
    let calls: Array<{ target: string; kind: string; at: number }> = [];
    g.fetch = async (_url: string, init?: { body?: string }) => {
      const body = JSON.parse(init?.body ?? '{}');
      calls.push({ target: body.target_device_id, kind: body.kind, at: clock });
      const a = (answers[body.target_device_id] ?? []).shift() ?? 200;
      if (a === 'throw') throw new Error('offline');
      if (a === 'hang') return new Promise(() => {});
      return { ok: a < 400, status: a, json: async () => ({}) };
    };
    g.setTimeout = (fn: () => void, ms?: number) => {
      if (!(String(new Error().stack).split('\n')[2] ?? '').includes('delivery-wake')) return realSet(fn, ms);
      const t = { id: next++, at: clock + Math.max(0, ms ?? 0), fn };
      timers.push(t);
      armed.push(Math.max(0, ms ?? 0));
      return t.id;
    };
    g.clearTimeout = (id: number) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1); else realClear(id);
    };
    const flags: Record<string, boolean> = {};
    // The wake-back's diagnostic lines as logged, unfolded: every `log` action the core gets.
    let lines: string[] = [];
    const { AppCore } = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
    const realAct = AppCore.prototype.act;
    restoreAct = () => { AppCore.prototype.act = realAct; };
    AppCore.prototype.act = function (card: unknown, action: string) {
      if (action.includes('"op":"log"') && action.includes('Rück-Weckruf')) {
        const find = (v: unknown): { ev: string; detail?: string } | null => {
          if (!v || typeof v !== 'object') return null;
          const o = v as Record<string, unknown>;
          if (o.op === 'log' && typeof o.ev === 'string') return o as { ev: string; detail?: string };
          for (const x of Object.values(o)) { const f = find(x); if (f) return f; }
          return null;
        };
        const a = find(JSON.parse(action));
        if (a) lines.push(`${a.ev} | ${a.detail ?? ''}`);
      }
      return realAct.call(this, card, action);
    };

    const steps = [];
    for (const s of STEPS) {
      calls = [];
      armed = [];
      lines = [];
      let result: unknown = null;
      const a = s as Record<string, any>;
      switch (s.op) {
        case 'answers': answers = { ...answers, ...JSON.parse(JSON.stringify(s.set)) }; break;
        case 'req': {
          const reached = s.reached;
          wake.requestDeliveryFrom(s.room, { delayMs: s.delayMs, alreadyReached: reached ? () => flags[reached] === true : undefined });
          await settle();
          break;
        }
        case 'reach': flags[s.flag] = s.value; break;
        case 'advance': {
          const until = clock + s.by;
          for (;;) {
            timers.sort((x, y) => x.at - y.at || x.id - y.id);
            const t = timers[0];
            if (!t || t.at > until) break;
            timers.shift();
            clock = t.at;
            t.fn();
            await settle();
          }
          clock = until;
          await settle();
          break;
        }
        case 'pace': wake.setWakeBackPaceForTests(s.spacing, s.perPeer, s.block, s.grace); break;
        case 'reset': wake.resetDeliveryWakeStateForTests(); timers = []; break;
        case 'identity': if (s.on) setIdentity(); else localStorage.removeItem('aregoland_identity'); break;
        case 'should': result = { wakeBack: wake.shouldWakeBack(a.routing), delivery: wake.isDeliveryWake(a.routing), graceMs: wake.wakeBackGraceMs(a.routing) }; break;
        case 'resolve': {
          let routing = a.routing;
          let blind: unknown = null;
          if (s.blind) { const b = await blindCallRoom(s.blind); routing = { ...routing, rn: b.rn, rt: b.rt }; blind = b; }
          if (s.twice) {
            const [x, y] = await Promise.all([wake.resolveWakeupRoom(routing), wake.resolveWakeupRoom(routing)]);
            result = [x, y];
          } else result = await wake.resolveWakeupRoom(routing);
          if (blind) a.routing = routing;
          break;
        }
      }
      steps.push({ args: JSON.stringify(s), now: clock, result, calls, lines, armed, timers: timers.length });
    }
    const chats = await import('../../../src/app/lib/chats');
    const world = { blocked: [BLOCKED], chatRooms: chats.loadPersistedChats().map((c) => c.roomId ?? null) };
    return { about: 'the wake-back (4454aw, card 0 part `delivery`)', me: ME, world, steps };
  } finally {
    g.Date = RealDate;
    g.setTimeout = realSet;
    g.clearTimeout = realClear;
    g.fetch = realFetch;
    restoreAct();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.steps.some((s) => s.lines.some((l: string) => l.includes('aufgegeben')))) bad.push('wake-back: nothing was ever given up');
  if (!doc.steps.some((s) => s.calls.length > 0)) bad.push('wake-back: nothing was ever sent');
  return bad;
}
