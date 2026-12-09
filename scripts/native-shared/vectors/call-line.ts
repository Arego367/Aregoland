/**
 * The line states and incoming tracks of a 1:1 call (4932t;
 * `src/app/lib/call-manager.ts`, `setupPcCallbacks`, `lineSecured`;
 * 454d/5043/5285): which connection state becomes which machine event (and
 * when the direct way is looked for), when an ICE state lifts the call
 * (only on a secured line), when the line counts as secured (with and
 * without `connectionState`), and how incoming tracks are sorted into the
 * call's stream and the other side's screen.
 *
 * `setupPcCallbacks` and `lineSecured` are cut from the file and run as
 * they are on a stand-in manager over a fake peer connection; every step
 * is one scenario of operations, after each the calls made (`trace`).
 * Replayed by the core in `core/tests/vectors_call_line.rs`; written from
 * HEAD's web file and through the adapter over the core, the same.
 */
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/call-manager.ts';
type Op = unknown[];
type T = { id: string; kind: string; enabled: boolean; readyState: string; on: Record<string, Array<() => void>>; addEventListener: (k: string, f: () => void) => void };

export async function build() {
  const env = installEnv('call-line-4932t');
  for (const k of ['log', 'debug', 'info', 'warn'] as const) (console as unknown as Record<string, () => void>)[k] = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let log: unknown[] = [];
    class Stream {
      t: T[];
      constructor(t: T[] = []) { this.t = [...t]; }
      getTracks() { return this.t; }
      getVideoTracks() { return this.t.filter((x) => x.kind === 'video'); }
      addTrack(x: T) { this.t.push(x); }
    }
    const scope: Record<string, unknown> = {
      MediaStream: Stream,
      logCallDiag: () => {},
      tallyCandidate: () => false,
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      // 5984h: the call's own gates, as the manager imports them.
      ...(await import('../../../src/app/lib/call-care')),
    };
    for (const h of ['queueAsk', 'lineAsk']) {
      const c = cut(FILE, h);
      if (c.node) scope[h] = drive(c.text, scope, { strict: true, name: FILE }).value;
    }
    const ls = cut(FILE, 'lineSecured');
    if (!ls.node) throw new Error('call-line vectors: lineSecured is gone');
    scope.lineSecured = drive(ls.text, scope, { strict: true, name: FILE }).value;
    const setup = cut(FILE, 'setupPcCallbacks');
    if (!setup.node) throw new Error('call-line vectors: setupPcCallbacks is gone');
    const setupPc = drive(setup.text, scope, { strict: true, name: FILE }).value;

    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, pcInit: { conn?: string | null; ice?: string }, ops: Op[]) => {
      const tracks = new Map<string, T>();
      const tr = (id: string, kind: string): T => {
        if (!tracks.has(id)) {
          const t: T = { id, kind, enabled: true, readyState: 'live', on: {}, addEventListener: (k, f) => { (t.on[k] ??= []).push(f); } };
          tracks.set(id, t);
        }
        return tracks.get(id)!;
      };
      const pc: Record<string, unknown> = { iceConnectionState: pcInit.ice ?? 'new', getConfiguration: () => ({ iceServers: [] }) };
      if (pcInit.conn !== null) pc.connectionState = pcInit.conn ?? 'new';
      let state = 'connecting';
      const self: Record<string, unknown> = {
        getState: () => state, getCallType: () => 'audio', machine: { read: () => ({ isCaller: true }) },
        iceTally: { local: {}, remote: {}, turn: false }, timers: new Map(),
        ringingIce: [], answerIce: [], enqueueSignal: () => {},
        act: (ev: { e: string }) => { log.push(['act', ev.e]); return { cmds: [], runs: [] }; },
        lookForDirect: async () => { log.push(['lookForDirect']); },
        emitStreams: () => log.push(['emitStreams']),
        emitScreen: () => log.push(['emitScreen']),
      };
      (setupPc as (p: unknown) => void).call(self, pc);
      const trace: unknown[] = [];
      const ids = (s: unknown) => (s ? (s as Stream).getTracks().map((x) => x.id) : null);
      for (const op of ops) {
        log = [];
        const [k, ...a] = op as [string, ...unknown[]];
        if (k === 'conn') { pc.connectionState = a[0]; (pc.onconnectionstatechange as () => void)(); }
        else if (k === 'ice') { pc.iceConnectionState = a[0]; (pc.oniceconnectionstatechange as () => void)(); }
        else if (k === 'secured') log.push(['secured', (scope.lineSecured as (p: unknown) => boolean)(pc)]);
        else if (k === 'state') state = a[0] as string;
        else if (k === 'track') { const t = tr(a[0] as string, a[1] as string); (pc.ontrack as (e: unknown) => void)({ track: t, streams: a[2] === null ? [] : a[2] === undefined ? undefined : [{ id: a[2] }] }); }
        else if (k === 'ended') { (tracks.get(a[0] as string)!.on.ended ?? []).forEach((f) => f()); }
        else throw new Error(`op ${k}`);
        await Promise.resolve();
        trace.push({ op, calls: log, main: self.remoteMainStreamId ?? null, call: ids(self.remoteStream), screen: ids(self.remoteScreenStream) });
      }
      steps.push({ name, pc: J(pcInit), ops: J(ops), trace: J(trace) });
    };

    // ── the connection states ───────────────────────────────────────────────
    await add('every connection state', {}, ['new', 'connecting', 'connected', 'disconnected', 'connected', 'failed', 'closed', 'Connected', ''].map((s) => ['conn', s]));
    await add('disconnected while ended', {}, [['state', 'ended'], ['conn', 'disconnected']]);
    // ── the ICE states and the secured line ─────────────────────────────────
    for (const conn of ['connected', 'connecting', 'new', null] as Array<string | null>) {
      await add(`ICE states, connection ${conn ?? 'missing'}`, { conn }, [['secured'], ...['new', 'checking', 'connected', 'completed', 'disconnected', 'failed', 'closed'].flatMap((s) => [['ice', s], ['secured']])]);
    }
    // ── the incoming tracks ─────────────────────────────────────────────────
    await add('microphone and camera on one stream', {}, [['track', 'a1', 'audio', 's1'], ['track', 'v1', 'video', 's1']]);
    await add('a screen on another stream', {}, [['track', 'a1', 'audio', 's1'], ['track', 'v1', 'video', 's1'], ['track', 'v2', 'video', 's2'], ['ended', 'v2']]);
    await add('the screen line reused for the camera', {}, [['track', 'a1', 'audio', 's1'], ['track', 'v2', 'video', 's2'], ['track', 'v2', 'video', 's1']]);
    await add('video before the microphone', {}, [['track', 'v1', 'video', 's2'], ['track', 'a1', 'audio', 's1'], ['track', 'v3', 'video', 's2']]);
    await add('no stream id', {}, [['track', 'a1', 'audio', null], ['track', 'v1', 'video', 's9'], ['track', 'a2', 'audio', undefined], ['track', 'v2', 'video', null]]);
    await add('the microphone moves stream', {}, [['track', 'a1', 'audio', 's1'], ['track', 'v1', 'video', 's2'], ['track', 'a2', 'audio', 's2'], ['track', 'v3', 'video', 's1']]);
    await add('a stale screen end', {}, [['track', 'a1', 'audio', 's1'], ['track', 'v2', 'video', 's2'], ['track', 'v3', 'video', 's3'], ['ended', 'v2'], ['ended', 'v3']]);
    await add('an empty stream id', {}, [['track', 'a1', 'audio', ''], ['track', 'v1', 'video', 's1']]);

    // 5984h: the call's own gates (`call-care.ts`) over every combination of their facts.
    const cc = await import('../../../src/app/lib/call-care');
    const B = [false, true];
    const STATES = ['idle', 'ringing', 'incoming', 'connecting', 'active', 'ended', 'reconnecting'];
    const care: Record<string, Array<Record<string, unknown>>> = { live: [], iceOwn: [], iceTheirs: [], iceFlush: [], directPin: [], startGo: [], acceptWait: [], acceptGo: [], note: [] };
    for (const state of STATES) care.live.push({ state, ret: J(cc.callLive(state)) });
    for (const caller of B) for (const offer of B) care.iceOwn.push({ caller, offer, ret: J(cc.iceOwn({ caller, offer })) });
    for (const pc of B) for (const remote of B) care.iceTheirs.push({ pc, remote, ret: J(cc.iceTheirs({ pc, remote })) });
    for (const pc of B) for (const held of [0, 1, 64]) care.iceFlush.push({ pc, held, ret: J(cc.iceFlush({ pc, held })) });
    for (const gtk of B) care.directPin.push({ gtk, ret: J(cc.directPin({ gtk })) });
    for (const state of STATES) care.startGo.push({ state, ret: J(cc.startGo(state)) });
    for (const state of STATES) for (const pc of B) for (const ready of B) care.acceptWait.push({ state, pc, ready, ret: J(cc.acceptWait({ state, pc, ready })) });
    for (const state of STATES) for (const pc of B) care.acceptGo.push({ state, pc, ret: J(cc.acceptGo({ state, pc })) });
    for (const what of ['ring', 'connect', 'restartOffer', 'hangupHeard', 'hangupSent', 'reject', 'dropped', 'other']) for (const state of STATES) for (const flag of B) {
      const facts = { what, state, restart: flag, pc: !flag, reconnecting: flag };
      care.note.push({ ...facts, ret: J(cc.callNote(facts)) });
    }
    // 5984k: the caller's cap on waiting for a callee that accepted but is still coming.
    const numbers = { ringAcceptMaxMs: J(cc.ringAcceptMaxMs()) };
    return { note: 'the line states and incoming tracks (4932t): each step one scenario, after each operation the calls made and the streams; and the call\'s own gates (5984h).', steps, care, numbers };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ trace: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`call-line: no step where ${what}`); };
  any('a screen arrived', steps.some((s) => (s.trace ?? '').includes('"screen":["v2"]')));
  any('the line lifted the call', steps.some((s) => (s.trace ?? '').includes('"mediaConnected"')));
  if (steps.length < 12) problems.push(`call-line: only ${steps.length} steps`);
  const care = (doc as { care?: Record<string, Array<{ ret: string }>> }).care;
  for (const k of ['live', 'iceOwn', 'iceTheirs', 'iceFlush', 'directPin', 'startGo', 'acceptWait', 'acceptGo', 'note']) {
    if (new Set((care?.[k] ?? []).map((r) => r.ret)).size !== 2) problems.push(`call-line: the ${k} grid does not answer both ways`);
  }
  return problems;
}
