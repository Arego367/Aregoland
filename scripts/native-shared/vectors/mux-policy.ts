/**
 * The shared signaling line's policy (4454c, card 0 part `line`): what the
 * web's `SignalingMux` (`src/app/lib/signaling-mux.ts`) decides, case by case —
 *
 *   * the reconnect wait after a drop (the step by the count, jittered half
 *     fixed, half random) and the count after it;
 *   * the wait for a `join` without an answer (1847);
 *   * the follow-up after a `full` refusal (1902): the step, and the end;
 *   * a `join_rejected`: the one fresh signature after `proof_required`
 *     (1378), the reason kept, whether it is followed up;
 *   * `retryRejected` — whether an occasion sends a refused room's join;
 *   * `retryUnproven` — which rooms an occasion joins again (3536e/3536t);
 *   * the `mux Anlass` line an occasion writes (3536t) and `joinState` (3489);
 *   * which room handler a frame goes to (the one-room fallback).
 *
 * Each case sets the mux's own fields (TypeScript's `private` is no barrier at
 * run time), calls the method the class runs, and records what came out: the
 * timer it set with its delay, the joins it sent, the connection probe's
 * lines, the fields after. Since 4454c the class asks the core for these
 * decisions (`core/src/cards/app/line.rs`, `mux*` questions) and keeps its
 * fields, sockets, locks and timers; the committed file is the web's
 * behaviour from before the switch (`core/tests/vectors_mux_policy.rs`).
 */
import { installEnv } from './env';

type Rec = Record<string, unknown>;
type Mux = Record<string, any>;

const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const PEER = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const PEER2 = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const ROOM = [ME, PEER].sort().join(':');
const ROOM2 = [ME, PEER2].sort().join(':');
const FOREIGN = [PEER, PEER2].sort().join(':');

class FakeWS extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  readyState = 1;
  sent: string[] = [];
  constructor(public url = 'wss://vector/ws-signal') { super(); }
  send(d: string) { this.sent.push(d); }
  close() { this.readyState = 3; }
}

export async function build() {
  const env = installEnv('mux-policy-vectors-4454');
  const g = globalThis as Record<string, any>;
  const saved: Array<[string, PropertyDescriptor | undefined]> = ['window', 'document', 'WebSocket', 'location', 'setTimeout', 'clearTimeout'].map((k) => [k, Object.getOwnPropertyDescriptor(g, k)]);
  const realSetTimeout = g.setTimeout;
  const realClearTimeout = g.clearTimeout;
  const realRandom = Math.random;
  const realNow = Date.now;
  try {
    const win = new EventTarget() as EventTarget & Rec;
    const doc = new EventTarget() as EventTarget & Rec;
    doc.visibilityState = 'visible';
    doc.documentElement = { lang: 'de', setAttribute() {}, classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} } };
    Object.defineProperty(g, 'window', { value: win, configurable: true, writable: true });
    Object.defineProperty(g, 'document', { value: doc, configurable: true, writable: true });
    Object.defineProperty(g, 'location', { value: new URL('https://app.aregoland.eu/'), configurable: true, writable: true });
    win.location = g.location;
    g.WebSocket = FakeWS;
    env.storage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Vektor', publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } }));

    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const diag = await import('../../../src/app/lib/diagnostics');
    diag.setProbeEnabled('connection', true);
    const { SignalingMux } = await import('../../../src/app/lib/signaling-mux');
    const { ownIdentityForRoom } = await import('../../../src/app/lib/identities/haus-identity');

    // ── the stand-ins every case runs under ────────────────────────────────
    let timers: Array<{ ms: number }> = [];
    // Only the mux's own timers: the probe's write-behind is the diagnostics' business.
    const fakeSet = (_fn: () => void, ms?: number) => {
      if (/signaling-mux/.test((new Error().stack ?? '').split('\n')[2] ?? '')) timers.push({ ms: ms ?? 0 });
      return 1 as unknown as ReturnType<typeof setTimeout>;
    };
    /** The fields a decision reads, as they stood before the call. */
    const snapshot = (m: Mux): Rec => ({
      rooms: [...m.rooms.keys()],
      mayJoin: Object.fromEntries([...m.rooms.keys(), ROOM, ROOM2, FOREIGN].map((r) => [r, !!ownIdentityForRoom(r)])),
      joined: [...m.joinedRooms],
      rejections: [...m.rejections],
      reproved: [...m.reproved],
      pending: [...m.pendingJoins].map(([r, e]: [string, { attempts: number; timer?: unknown }]) => [r, e.attempts]),
      retries: [...m.rejectedRetries].map(([r, e]: [string, { attempts: number; timer?: unknown }]) => [r, e.attempts, e.timer !== undefined]),
      signing: [...m.signingJoins].map(([r, e]: [string, { at: number }]) => [r, e.at]),
      reconnectAttempts: m.reconnectAttempts,
      reconnectPlanned: m.reconnectTimer !== undefined,
      readyState: m.ws ? m.ws.readyState : null,
      suspended: !!m.suspended,
      destroyed: !!m.destroyed,
      lock: m.lineLock ? { state: m.lineState, asked: !!m.lineAsked } : null,
      fullRetryDelaysMs: [...m.fullRetryDelaysMs],
    });
    const lines = (): string[] => diag.getProbeText('connection', 'v').split('\n').filter((l) => / mux /.test(l)).map((l) => l.replace(/^.*?( mux )/, 'mux ').trim());
    /** One case: fresh mux with its fields, the call, what came out. */
    const run = (fields: (m: Mux, ws: FakeWS) => void, call: (m: Mux, ws: FakeWS) => unknown, opts: { random?: number; now?: number; fullRetryDelaysMs?: number[] } = {}): Rec => {
      const m = new SignalingMux({ lineLock: null, fullRetryDelaysMs: opts.fullRetryDelaysMs }) as unknown as Mux;
      const ws = new FakeWS();
      m.ws = ws;
      const joins: string[] = [];
      m.sendJoin = (room: string) => { joins.push(room); };
      fields(m, ws);
      const before = snapshot(m);
      diag.clearProbe('connection');
      timers = [];
      g.setTimeout = fakeSet;
      g.clearTimeout = () => {};
      Math.random = () => opts.random ?? 0.5;
      Date.now = () => opts.now ?? realNow();
      let ret: unknown;
      try {
        ret = call(m, ws);
      } finally {
        g.setTimeout = realSetTimeout;
        g.clearTimeout = realClearTimeout;
        Math.random = realRandom;
        Date.now = realNow;
      }
      const out: Rec = {
        before,
        random: opts.random ?? 0.5,
        now: opts.now ?? realNow(),
        ret: ret === undefined ? null : ret,
        timers: timers.map((t) => t.ms),
        joins,
        lines: lines(),
        reconnectAttempts: m.reconnectAttempts,
        rejections: Object.fromEntries(m.rejections),
        reproved: [...m.reproved].sort(),
        pending: Object.fromEntries([...m.pendingJoins].map(([r, e]: [string, { attempts: number }]) => [r, e.attempts])),
        retries: Object.fromEntries([...m.rejectedRetries].map(([r, e]: [string, { attempts: number }]) => [r, e.attempts])),
      };
      m.destroyed = true;
      return out;
    };
    const room1 = (m: Mux) => m.rooms.set(ROOM, { onSignal() {} });

    // 1 — the reconnect wait.
    const reconnect: Rec[] = [];
    for (const attempts of [0, 1, 2, 3, 4, 5, 9]) {
      for (const random of [0, 0.25, 0.999]) {
        reconnect.push({ attempts, random, ...run((m) => { room1(m); m.reconnectAttempts = attempts; }, (m) => m.scheduleReconnect(), { random }) });
      }
    }
    reconnect.push({ attempts: 0, random: 0.5, label: 'no room: nothing planned', ...run(() => {}, (m) => m.scheduleReconnect()) });

    // 2 — the wait for a join's answer.
    const joinRetry: Rec[] = [];
    for (const attempts of [null, 0, 1, 2, 3, 7]) {
      for (const random of [0, 0.6]) {
        joinRetry.push({ attempts, random, ...run((m) => { room1(m); if (attempts !== null) m.pendingJoins.set(ROOM, { attempts }); }, (m, ws) => m.awaitJoinAnswer(ROOM, ws), { random }) });
      }
    }

    // 3 — the follow-up after `full`.
    const fullRetry: Rec[] = [];
    for (const delays of [undefined, [5, 7]]) {
      for (const attempts of [null, 0, 1, 2, 3, 4, 5, 6]) {
        fullRetry.push({ attempts, delays: delays ?? null, ...run((m) => { room1(m); if (attempts !== null) m.rejectedRetries.set(ROOM, { attempts }); }, (m) => m.scheduleRejectedRetry(ROOM), { random: 0.3, fullRetryDelaysMs: delays }) });
      }
    }
    fullRetry.push({ attempts: null, delays: null, label: 'no line', ...run((m) => { room1(m); m.ws = null; }, (m) => m.scheduleRejectedRetry(ROOM)) });

    // 4 — a join_rejected frame.
    const rejected: Rec[] = [];
    const reasons: unknown[] = ['proof_required', 'full', 'not_a_member', 'rejected', undefined, null, 7, ''];
    for (const reason of reasons) {
      for (const state of ['registered', 'reproved', 'unregistered', 'no room field']) {
        rejected.push({
          reason: reason === undefined ? '(absent)' : reason, state,
          ...run((m) => {
            if (state !== 'unregistered') m.rooms.set(ROOM, { onSignal() {}, onRejected: (r: string) => { m.__heard = r; } });
            if (state === 'reproved') m.reproved.add(ROOM);
            m.pendingJoins.set(ROOM, { attempts: 1 });
          }, (m) => {
            const msg: Rec = { type: 'join_rejected' };
            if (state !== 'no room field') msg.room = ROOM;
            if (reason !== undefined) msg.reason = reason;
            m.dispatch(msg);
            return m.__heard ?? null;
          }, { random: 0.1 }),
        });
      }
    }

    // 5 — retryRejected on an occasion.
    const retryRejected: Rec[] = [];
    const rr: Array<[string, (m: Mux) => void]> = [
      ['full, nothing open', (m) => { room1(m); m.rejections.set(ROOM, 'full'); }],
      ['full, join on its way', (m) => { room1(m); m.rejections.set(ROOM, 'full'); m.pendingJoins.set(ROOM, { attempts: 0 }); }],
      ['full, follow-up running', (m) => { room1(m); m.rejections.set(ROOM, 'full'); m.rejectedRetries.set(ROOM, { attempts: 1, timer: 3 }); }],
      ['full, follow-up ended', (m) => { room1(m); m.rejections.set(ROOM, 'full'); m.rejectedRetries.set(ROOM, { attempts: 5 }); }],
      ['a lasting no', (m) => { room1(m); m.rejections.set(ROOM, 'not_a_member'); }],
      ['not refused', (m) => { room1(m); }],
      ['joined', (m) => { room1(m); m.rejections.set(ROOM, 'full'); m.joinedRooms.add(ROOM); }],
      ['not registered', (m) => { m.rejections.set(ROOM, 'full'); }],
      ['line not open', (m) => { room1(m); m.rejections.set(ROOM, 'full'); m.ws.readyState = 0; }],
      ['destroyed', (m) => { room1(m); m.rejections.set(ROOM, 'full'); m.destroyed = true; }],
    ];
    for (const [label, f] of rr) retryRejected.push({ label, ...run(f, (m) => m.retryRejected(ROOM)) });

    // 6 — retryUnproven on an occasion.
    const NOW = realNow();
    const unproven: Rec[] = [];
    const ur: Array<[string, (m: Mux) => void]> = [
      ['proof_required again', (m) => { room1(m); m.rejections.set(ROOM, 'proof_required'); m.reproved.add(ROOM); }],
      ['stuck, no answer', (m) => { room1(m); }],
      ['signing fresh', (m) => { room1(m); m.signingJoins.set(ROOM, { at: NOW - 29_999 }); }],
      ['signing stuck', (m) => { room1(m); m.signingJoins.set(ROOM, { at: NOW - 30_000 }); }],
      ['signing stuck and proof_required', (m) => { room1(m); m.signingJoins.set(ROOM, { at: NOW - 60_000 }); m.rejections.set(ROOM, 'proof_required'); }],
      ['a spoken no stays', (m) => { room1(m); m.rejections.set(ROOM, 'full'); }],
      ['joined', (m) => { room1(m); m.joinedRooms.add(ROOM); m.rejections.set(ROOM, 'proof_required'); }],
      ['join on its way', (m) => { room1(m); m.pendingJoins.set(ROOM, { attempts: 0 }); }],
      ['a room of two others', (m) => { m.rooms.set(FOREIGN, { onSignal() {} }); }],
      ['three rooms in order', (m) => {
        m.rooms.set(ROOM2, { onSignal() {} }); m.rooms.set(FOREIGN, { onSignal() {} }); room1(m);
        m.rejections.set(ROOM, 'proof_required'); m.signingJoins.set(ROOM2, { at: NOW - 40_000 });
      }],
      ['line not open', (m) => { room1(m); m.ws.readyState = 3; }],
      ['destroyed', (m) => { room1(m); m.destroyed = true; }],
    ];
    for (const [label, f] of ur) unproven.push({ label, ...run(f, (m) => m.retryUnproven('Netz zurück'), { now: NOW }) });

    // 7 — the occasion's line.
    const occasion: Rec[] = [];
    const oc: Array<[string, (m: Mux, ws: FakeWS) => void]> = [
      ['all standing', (m) => { room1(m); m.joinedRooms.add(ROOM); }],
      ['no rooms', () => {}],
      ['open, one not in', (m) => { room1(m); m.rooms.set(ROOM2, { onSignal() {} }); m.joinedRooms.add(ROOM); }],
      ['refusals counted by reason', (m) => {
        room1(m); m.rooms.set(ROOM2, { onSignal() {} }); m.rooms.set(FOREIGN, { onSignal() {} });
        m.rejections.set(ROOM, 'full'); m.rejections.set(ROOM2, 'proof_required'); m.rejections.set(FOREIGN, 'full');
        m.pendingJoins.set(ROOM2, { attempts: 0 }); m.signingJoins.set(FOREIGN, { at: 1 });
      }],
      ['a joined room\'s old reason not counted', (m) => { room1(m); m.rooms.set(ROOM2, { onSignal() {} }); m.joinedRooms.add(ROOM); m.rejections.set(ROOM, 'full'); }],
      ['connecting', (m, ws) => { room1(m); ws.readyState = 0; }],
      ['closed, rebuild planned', (m, ws) => { room1(m); ws.readyState = 3; m.reconnectTimer = 5; }],
      ['closed', (m, ws) => { room1(m); ws.readyState = 3; }],
      ['no socket', (m) => { room1(m); m.ws = null; }],
      ['suspended', (m) => { room1(m); m.joinedRooms.add(ROOM); m.suspended = true; }],
      ['with a lock, asked', (m) => { room1(m); m.lineLock = 'x'; m.lineState = 'elsewhere'; m.lineAsked = true; }],
      ['with a lock', (m) => { room1(m); m.lineLock = 'x'; m.lineState = 'held'; }],
    ];
    for (const [label, f] of oc) occasion.push({ label, ...run(f, (m) => m.noteOccasion('Entsperrt')) });

    // 8 — joinState.
    const joinState: Rec[] = [];
    const js: Array<[string, (m: Mux) => void]> = [
      ['joined', (m) => { room1(m); m.joinedRooms.add(ROOM); m.rejections.set(ROOM, 'full'); }],
      ['refused', (m) => { room1(m); m.rejections.set(ROOM, 'full'); m.pendingJoins.set(ROOM, { attempts: 0 }); }],
      ['on its way', (m) => { room1(m); m.pendingJoins.set(ROOM, { attempts: 0 }); }],
      ['registered', (m) => { room1(m); }],
      ['nothing', () => {}],
      ['an empty reason', (m) => { room1(m); m.rejections.set(ROOM, ''); }],
    ];
    for (const [label, f] of js) joinState.push({ label, ...run(f, (m) => m.joinState(ROOM)) });

    // 9 — which handler a frame goes to.
    const route: Rec[] = [];
    for (const room of [ROOM, ROOM2, '', null, 5, '(absent)']) {
      for (const count of [0, 1, 2]) {
        route.push({
          room, count,
          ...run((m) => {
            const all = [ROOM, ROOM2];
            for (let i = 0; i < count; i++) m.rooms.set(all[i], { onSignal() {}, __name: all[i] });
          }, (m) => (m.roomHandler(room === '(absent)' ? undefined : room) as Rec | undefined)?.__name ?? null),
        });
      }
    }

    // 5984g: the line's own gates (`mux-care.ts`) — wake, ensure, boot, the
    // reconnect count's reset points, resume, the Web Lock, reconnect, probe
    // and the hanging connect — over every combination of their facts.
    const mc = await import('../../../src/app/lib/mux-care');
    const B = [false, true];
    const RS = [null, 0, 1, 2, 3];
    const J = (v: unknown) => JSON.stringify(v);
    const care: Record<string, Rec[]> = { wake: [], ensure: [], boot: [], resets: [], resume: [], askLock: [], dropLock: [], stale: [], reconnect: [], probe: [], connectDrop: [] };
    for (const destroyed of B) for (const rooms of [0, 1, 3]) for (const readyState of RS) care.wake.push({ destroyed, rooms, readyState, ret: J(mc.muxWake({ destroyed, rooms, readyState })) });
    for (const destroyed of B) for (const readyState of RS) for (const planned of B) care.ensure.push({ destroyed, readyState, planned, ret: J(mc.muxEnsure({ destroyed, readyState, planned })) });
    for (const destroyed of B) for (const suspended of B) for (const rooms of [0, 2]) for (const listening of B) for (const lock of B) for (const held of B) care.boot.push({ destroyed, suspended, rooms, listening, lock, held, ret: J(mc.muxBoot({ destroyed, suspended, rooms, listening, lock, held })) });
    for (const at of ['joined', 'closeLine', 'kill', 'wake', 'open', 'close', 'connectTimeout', '']) care.resets.push({ at, ret: J(mc.muxResets(at)) });
    for (const suspended of B) for (const why of ['occasion', 'pageshow'] as const) for (const visible of [undefined, false, true]) for (const persisted of [undefined, false, true]) care.resume.push({ suspended, why, visible: visible ?? null, persisted: persisted ?? null, ret: J(mc.muxResume({ suspended, why, visible, persisted })) });
    for (const destroyed of B) for (const suspended of B) for (const asked of B) for (const lock of B) care.askLock.push({ destroyed, suspended, asked, lock, ret: J(mc.muxAskLock({ destroyed, suspended, asked, lock })) });
    for (const destroyed of B) for (const lock of B) for (const rooms of [0, 1]) care.dropLock.push({ destroyed, lock, rooms, ret: J(mc.muxDropLock({ destroyed, lock, rooms })) });
    for (const hold of [undefined, 0, 1, 2]) for (const current of [0, 1, 2]) care.stale.push({ hold: hold ?? null, current, ret: J(mc.muxStale({ hold, current })) });
    for (const destroyed of B) for (const rooms of [0, 1, 4]) care.reconnect.push({ destroyed, rooms, ret: J(mc.muxReconnectGate({ destroyed, rooms })) });
    for (const destroyed of B) for (const readyState of RS) for (const pongPending of B) care.probe.push({ destroyed, readyState, pongPending, ret: J(mc.muxProbe({ destroyed, readyState, pongPending })) });
    for (const destroyed of B) for (const same of B) for (const readyState of RS) care.connectDrop.push({ destroyed, same, readyState, ret: J(mc.muxConnectDrop({ destroyed, same, readyState })) });

    return {
      about: "the shared signaling line's policy (4454c, card 0 part `line`): reconnect wait, join answer wait, follow-up after `full`, join_rejected, occasion retries, the occasion line, join state, the frame's room; and the line's own gates (5984g)",
      rooms: { ROOM, ROOM2, FOREIGN, now: NOW },
      reconnect, joinRetry, fullRetry, rejected, retryRejected, unproven, occasion, joinState, route, care,
    };
  } finally {
    g.setTimeout = realSetTimeout;
    g.clearTimeout = realClearTimeout;
    Math.random = realRandom;
    Date.now = realNow;
    for (const [k, d] of saved) { if (d) Object.defineProperty(g, k, d); else delete g[k]; }
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.fullRetry.some((c) => c.ret === false)) bad.push('mux-policy: the follow-up after full never ends');
  if (!doc.rejected.some((c) => (c.joins as string[]).length === 1 && c.reason === 'proof_required')) bad.push('mux-policy: no fresh signature after proof_required');
  // 5984g: each gate grid answers every way it can, or it proves nothing.
  const answers = (k: string) => new Set((doc.care[k] ?? []).map((r) => r.ret)).size;
  for (const [k, n] of [['wake', 3], ['boot', 4], ['ensure', 2], ['resets', 2], ['resume', 2], ['askLock', 2], ['dropLock', 2], ['stale', 2], ['reconnect', 2], ['probe', 2], ['connectDrop', 2]] as const) {
    if (answers(k) !== n) bad.push(`mux-policy: the ${k} grid answers ${answers(k)} ways, not ${n}`);
  }
  return bad;
}
