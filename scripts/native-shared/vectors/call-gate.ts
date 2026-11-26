/**
 * The live line's call gate and its dedupe (4931g; `src/app/lib/p2p-manager.ts`,
 * `dispatchCallSignal`, `isNewCallSignal`, `noteCallFrameOpened`,
 * `noteCallFrameUnopened`, `noteCallSendHeld`, `sendCallSignal`;
 * 448bs/454ar/454cn/538x/666d/3721/4881): what becomes of an incoming call
 * signal (the calls rule for the peer — dropped, passing, its lookup
 * throwing —, an offer before the proven session and its resend after it,
 * twins by nonce, signals without one, the window of 128 nonces, a new
 * offer ending our decline echo, a restart not); a relay copy and its twin
 * (the frame's tail kept, 64 per room, a copy that never opened said the
 * first three times and then every tenth); an outgoing signal (no line, no
 * session, the unproven ECDH line, relay and direct, only one of them,
 * neither) and the once-in-10-s note of why it did not take the relay.
 *
 * The methods run on the real manager's prototype; the calls rule is played
 * at the core's door, the clock and timers are played, the call trail is
 * read after each step. Replayed by the core in
 * `core/tests/vectors_call_gate.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';

export async function build() {
  const env = installEnv('call-gate-4931g');
  const g = globalThis as Record<string, unknown>;
  const realDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  const realSet = globalThis.setTimeout;
  const realClear = globalThis.clearTimeout;
  const realNow = Date.now;
  // The manager logs to the console; the writer's stdout is its JSON.
  const realLog = console.log;
  const realWarn = console.warn;
  const realError = console.error;
  console.log = () => undefined;
  console.warn = () => undefined;
  console.error = () => undefined;
  let clock = 1_800_000_000_000;
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let nextTimer = 1;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    const gate: { drop: unknown } = { drop: false };
    for (const path of ['../../../src/app/lib/core/wasm/aregoland_core.js', '../../../src/app/lib/core/wasm/aregoland_cards.js']) {
      const mod = await import(path);
      const proto = (mod as { AppCore: { prototype: { query: (c: unknown, q: string) => string } } }).AppCore.prototype;
      const real = proto.query;
      proto.query = function (card: unknown, q: string) {
        const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
        if (o.menschen?.q === 'gate' && o.menschen.kind === 'dropIncoming') {
          if (gate.drop === 'throw') throw new Error('played: the calls rule throws');
          return JSON.stringify(gate.drop);
        }
        return real.call(this, card, q);
      };
    }
    const M = await import('../../../src/app/lib/p2p-manager');
    const D = await import('../../../src/app/lib/call-diagnostics');
    D.setCallDiagnosticsEnabled(true);
    (globalThis as Record<string, unknown>).setTimeout = (fn: () => void, ms: number) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id; };
    (globalThis as Record<string, unknown>).clearTimeout = (id: number) => { timers.delete(id); };
    Date.now = () => clock;
    const trail = () => D.callDiagnosticsTrail(0).split(' › ').filter((l) => l.startsWith('Anruf-Signal'));
    const steps: Array<Record<string, unknown>> = [];
    const ROOM = [ME, P].sort().join(':');

    const manager = () => {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      m.seenCallNonces = new Map();
      m.openedCallFrames = new Map();
      m.unopenedCallFrames = new Map();
      m.callSendNotes = new Map();
      m.peerForRoom = () => P;
      const log: unknown[] = [];
      m.declineEcho = { stop: (r: string) => log.push(['echoStop', r === ROOM]), start: (r: string, s: { nonce?: string }) => log.push(['echoStart', r === ROOM, !!s.nonce]) };
      m.callSignalCb = (r: string, s: { action: string; nonce?: string }) => log.push(['delivered', r === ROOM, s.action, s.nonce ?? null]);
      return { m, log };
    };

    // ── incoming signals on one line ───────────────────────────────────────
    const inbound = async (name: string, script: Array<[Record<string, unknown>, boolean, unknown?]>) => {
      const { m, log } = manager();
      D.clearCallDiagnostics();
      for (const [signal, session, drop] of script) {
        gate.drop = drop ?? false;
        (m.dispatchCallSignal as (c: unknown, s: unknown) => void).call(m, { roomId: ROOM, signalSession: session ? {} : null }, signal);
      }
      gate.drop = false;
      const seen = [...((m.seenCallNonces as Map<string, Set<string>>).get(ROOM) ?? [])];
      steps.push({ name, fn: 'inbound', script: J(script), log: J(log), seen: J([seen.length, seen.slice(0, 3), seen.slice(-3)]) });
    };
    const sig = (action: string, nonce?: string, extra: Record<string, unknown> = {}) => ({ _t: 'call', action, callType: 'audio', ...(nonce !== undefined ? { nonce } : {}), ...extra });
    await inbound('an offer and its answer', [[sig('offer', 'n1'), true], [sig('ice', 'n2'), true]]);
    await inbound('a twin', [[sig('offer', 'n1'), true], [sig('offer', 'n1'), true]]);
    await inbound('no nonce, twice', [[sig('ice'), true], [sig('ice'), true]]);
    await inbound('an empty nonce', [[sig('ice', ''), true], [sig('ice', ''), true]]);
    await inbound('an offer before the session, then after it', [[sig('offer', 'n1'), false], [sig('offer', 'n1'), false], [sig('offer', 'n1'), true], [sig('offer', 'n1'), true]]);
    await inbound('an answer before the session', [[sig('answer', 'n3'), false]]);
    await inbound('an offer before the session only', [[sig('offer', 'n5'), false]]);
    await inbound('an offer before the session, its nonce later', [[sig('offer', 'n6'), false], [sig('ice', 'n6'), true]]);
    await inbound('a restart offer', [[sig('offer', 'n1', { restart: true }), true]]);
    await inbound('the calls rule drops', [[sig('offer', 'n1'), true, true], [sig('offer', 'n1'), true]]);
    await inbound('the calls rule throws', [[sig('offer', 'n1'), true, 'throw']]);
    await inbound('dropped before the session', [[sig('offer', 'n1'), false, true]]);
    {
      const many: Array<[Record<string, unknown>, boolean]> = [];
      for (let i = 0; i < 131; i++) many.push([sig('ice', `x${i}`), true]);
      many.push([sig('ice', 'x0'), true], [sig('ice', 'x3'), true], [sig('ice', 'x130'), true]);
      await inbound('the window of 128', many);
    }
    {
      // A room the identity is not in, a room without a peer.
      for (const [name, room] of [['a group room', 'group-abc'], ['me twice', `${ME}:${ME}`]] as const) {
        const { m, log } = manager();
        gate.drop = true;
        (m.dispatchCallSignal as (c: unknown, s: unknown) => void).call(m, { roomId: room, signalSession: {} }, sig('offer', 'n1'));
        gate.drop = false;
        steps.push({ name: `inbound on ${name}`, fn: 'inboundRoom', room, log: J(log) });
      }
    }

    // ── a relay copy and its twin ──────────────────────────────────────────
    const frames = async (name: string, script: (m: Record<string, unknown>) => void) => {
      const { m } = manager();
      timers.clear();
      D.clearCallDiagnostics();
      script(m);
      const waits = [...timers.values()].map((t) => t.ms);
      for (const t of [...timers.values()]) t.fn();
      timers.clear();
      steps.push({
        name, fn: 'frames', waits: J(waits),
        opened: J((m.openedCallFrames as Map<string, string[]>).get(ROOM) ?? null),
        unopened: J((m.unopenedCallFrames as Map<string, number>).get(ROOM) ?? null),
        trail: J(trail()),
      });
    };
    const long = 'A'.repeat(30) + 'B'.repeat(48);
    const c = { roomId: ROOM };
    const op = (m: Record<string, unknown>, raw: unknown) => (m.noteCallFrameOpened as (r: string, x: unknown) => void).call(m, ROOM, raw);
    const un = (m: Record<string, unknown>, raw: string, err: unknown) => (m.noteCallFrameUnopened as (c: unknown, r: string, e: unknown) => void).call(m, c, raw, err);
    await frames('a frame opened', (m) => op(m, long));
    await frames('a short frame', (m) => op(m, 'kurz'));
    await frames('no text', (m) => { op(m, 5); op(m, null); });
    await frames('65 frames', (m) => { for (let i = 0; i < 65; i++) op(m, `f${i}-${'z'.repeat(50)}`); });
    await frames('a copy whose twin opened', (m) => { un(m, long, new Error('bad mac')); op(m, long); });
    await frames('a copy that never opened', (m) => un(m, long, new Error('bad mac')));
    await frames('a named error', (m) => un(m, long, new TypeError('x')));
    await frames('a long message', (m) => un(m, long, new Error('m'.repeat(100))));
    await frames('no error object', (m) => un(m, long, 'kaputt'));
    await frames('an object thrown', (m) => un(m, long, { code: 7 }));
    await frames('25 copies lost', (m) => { for (let i = 0; i < 25; i++) un(m, `${i}-${long}`, new Error('lost')); });

    // ── an outgoing signal ─────────────────────────────────────────────────
    const send = async (name: string, conn: Record<string, unknown> | null, ways: { joined: boolean; relayOk: boolean; ready: boolean; directThrows?: boolean; sealThrows?: boolean; loads?: boolean }, signal: Record<string, unknown>) => {
      const { m, log } = manager();
      D.clearCallDiagnostics();
      const out: unknown[] = [];
      if (conn) conn.channel = { send: (x: string) => { if (ways.directThrows) throw new Error('closed'); out.push(['direct', x]); } };
      m.conns = new Map(conn ? [[ROOM, conn]] : []);
      m.ensureSignalSessionLoaded = async (cc: Record<string, unknown>) => { log.push(['loadSession']); if (ways.loads) cc.signalSession = {}; };
      m.encryptForRelay = async (_c: unknown, text: string, t: string) => { if (ways.sealThrows) throw new Error('seal failed'); return `${t}|sealed`; };
      m.mux = { isRoomJoined: () => ways.joined, sendToRoom: (_r: string, frame: unknown) => { out.push(['relay', typeof frame]); return ways.relayOk; } };
      m.isEncryptionReady = () => ways.ready;
      const s = { ...signal };
      const ret = await (m.sendCallSignal as (r: string, s: unknown) => Promise<boolean>).call(m, ROOM, s);
      steps.push({ name, fn: 'send', conn: J(conn ? { session: !!conn.signalSession, key: !!conn.sessionKey } : null), ways: J(ways), signal: J(signal), ret: J(ret), nonce: !!(s as { nonce?: string }).nonce, out: J(out), log: J(log), trail: J(trail()) });
    };
    const both = { joined: true, relayOk: true, ready: true };
    await send('both ways', { signalSession: {} }, both, sig('offer'));
    await send('relay only', { signalSession: {} }, { joined: true, relayOk: true, ready: false }, sig('answer', 'k1'));
    await send('direct only', { signalSession: {} }, { joined: false, relayOk: false, ready: true }, sig('ice', 'k2'));
    await send('relay refused, direct', { signalSession: {} }, { joined: true, relayOk: false, ready: true }, sig('ice', 'k3'));
    await send('no way', { signalSession: {} }, { joined: false, relayOk: false, ready: false }, sig('ice', 'k4'));
    await send('direct throws, no relay', { signalSession: {} }, { joined: false, relayOk: false, ready: true, directThrows: true }, sig('ice', 'k5'));
    await send('no line', null, both, sig('ice', 'k6'));
    await send('no session, it loads', {}, { ...both, loads: true }, sig('offer', 'k7'));
    await send('no session, none loads', {}, both, sig('offer', 'k8'));
    await send('only the ECDH line', { sessionKey: {} }, both, sig('offer', 'k9'));
    await send('sealing fails', { signalSession: {} }, { ...both, sealThrows: true }, sig('ice', 'k10'));
    await send('a decline', { signalSession: {} }, both, sig('hangup', undefined, { reason: 'rejected' }));
    await send('a decline with its nonce', { signalSession: {} }, both, sig('hangup', 'k11', { reason: 'rejected' }));
    await send('a plain hangup', { signalSession: {} }, both, sig('hangup'));

    // ── the send-held note ─────────────────────────────────────────────────
    {
      const { m } = manager();
      D.clearCallDiagnostics();
      const held = (action: string, why: string) => (m.noteCallSendHeld as (r: string, s: unknown, w: string) => void).call(m, ROOM, { action }, why);
      const marks: unknown[] = [];
      const mark = (label: string) => marks.push([label, trail().length, (m.callSendNotes as Map<string, number>).size]);
      held('offer', 'kein Weg offen'); mark('first');
      held('offer', 'kein Weg offen'); mark('again at once');
      clock += 9_999; held('offer', 'kein Weg offen'); mark('9.999 s');
      clock += 1; held('offer', 'kein Weg offen'); mark('10 s');
      held('ice', 'kein Weg offen'); mark('another action');
      held('offer', 'keine Sitzung'); mark('another reason');
      for (let i = 0; i < 70; i++) held(`a${i}`, 'x');
      mark('70 more');
      held('offer', 'keine Sitzung'); mark('the first again');
      held('a0', 'x'); mark('the oldest given way');
      steps.push({ name: 'held notes', fn: 'held', marks: J(marks), keys: J([...(m.callSendNotes as Map<string, number>).keys()].slice(0, 3)) });
    }
    return { note: 'the live line\'s call gate and dedupe (4931g): each step methods of the real manager on a played clock, what was delivered, kept, sent and said in the call trail.', steps };
  } finally {
    (globalThis as Record<string, unknown>).setTimeout = realSet;
    (globalThis as Record<string, unknown>).clearTimeout = realClear;
    Date.now = realNow;
    console.log = realLog;
    console.warn = realWarn;
    console.error = realError;
    g.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; log?: string; trail?: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`call-gate: no step where ${what}`); };
  any('a twin was dropped', steps.some((s) => s.name === 'a twin' && (s.log ?? '').split('delivered').length === 2));
  any('a lost copy was said', steps.some((s) => s.fn === 'frames' && (s.trail ?? '').includes('entsiegelt')));
  if (steps.length < 30) problems.push(`call-gate: only ${steps.length} steps`);
  return problems;
}
