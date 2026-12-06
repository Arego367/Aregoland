/**
 * The call fan-out over a contact's devices (4932f;
 * `src/app/lib/call-orchestrator.ts`, 506/568/666/739ae/2943/2958kl/3006a/
 * 3795): one call over one manager per target device — the start (guards,
 * the one shared microphone: the first target the stream, the others clones,
 * a cancel during the prompt), incoming signals for rooms without manager,
 * the one state (first answer wins, the others hung up; incoming; ringing;
 * all over), what the UI hears (states only on change, streams of the shown
 * room only, rooms, ringing as soon as any target rings), the trail line and
 * the ring lengthening on a locked device's acceptance.
 *
 * The class is cut from the file and run as it is over fake managers (their
 * state callbacks fire at once, as the real ones do, so a hang-up inside a
 * promotion re-enters). Every step is one scenario: a list of operations
 * (`ops`), and after each the callbacks heard and the manager calls made
 * (`trace`). Replayed by the core in `core/tests/vectors_fan_out.rs`;
 * written from HEAD's web file and through the adapter over the core, the
 * same.
 */
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/call-orchestrator.ts';
type Op = unknown[];

export async function build() {
  const env = installEnv('fan-out-4932f');
  for (const k of ['log', 'debug', 'info', 'warn'] as const) (console as unknown as Record<string, () => void>)[k] = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const { getPeerIdFromRoomId } = await import('../../../src/app/lib/app-helpers');
    let log: unknown[] = [];
    let targets: Array<{ roomId: string; deviceId: string }> = [];
    let grant: ((v: unknown) => void) | null = null;
    let deny: ((e: unknown) => void) | null = null;
    const fakes = new Map<string, Fake>();
    class Stream {
      constructor(public tag: string) {}
      getTracks() { return [{ stop: () => log.push(['stopTrack', this.tag]), clone: () => ({ clone: true }) }]; }
    }
    let current: { managers: Map<string, unknown> } | null = null;
    class Fake {
      private known: string | null = null;
      /** The room the orchestrator keyed this manager under (looked up once). */
      get room(): string {
        if (this.known === null && current) for (const [r, m] of current.managers) if (m === this) this.known = r;
        return this.known ?? '?';
      }
      state = 'idle';
      type = 'audio';
      ringing = false;
      lost: number | null = null;
      cb: Record<string, (...a: unknown[]) => void> = {};
      setDeviceIds(_l: string, peer: string) { log.push(['manager', peer]); }
      setChatLineProbe() {}
      onStateChange(f: () => void) { this.cb.state = f; }
      onStreamsChange(f: () => void) { this.cb.streams = f; }
      onScreenShareChange(f: () => void) { this.cb.screen = f; }
      onError(f: () => void) { this.cb.error = f; }
      onPeerRingingChange(f: () => void) { this.cb.ringing = f; }
      onRemoteAccepted(f: () => void) { this.cb.accepted = f; }
      getState() { return this.state; }
      getCallType() { return this.type; }
      isPeerRinging() { return this.ringing; }
      getLastMediaLostAt() { return this.lost; }
      getLocalStream() { return `L:${this.room}`; }
      getRemoteStream() { return `R:${this.room}`; }
      isCameraUnavailable() { return false; }
      set(s: string) { this.state = s; this.cb.state?.(); }
      hangup() { log.push(['hangup', this.room]); if (this.state !== 'idle') this.set('idle'); }
      reject() { log.push(['reject', this.room]); this.set('idle'); }
      destroy() { log.push(['destroy', this.room]); }
      async acceptCall() { log.push(['accept', this.room]); this.set('connecting'); }
      noteRemoteAcceptPending() { log.push(['pending', this.room]); }
      async startCall(type: string, _send: unknown, media?: { stream: Stream }) {
        log.push(['startCall', this.room, type, media ? media.stream.tag : null]);
        this.type = type;
        this.set('ringing');
      }
      async handleSignal(signal: { action: string; callType?: string }) {
        log.push(['signal', this.room, signal.action]);
        if (signal.action === 'offer') { this.type = signal.callType ?? 'audio'; this.set('incoming'); }
        if (signal.action === 'hangup') this.set('idle');
      }
    }
    class CallManager extends Fake {
      // The explicit constructor stays: the vector was written with it (6002 — dropping it changed fan-out.json).
      // eslint-disable-next-line @typescript-eslint/no-this-alias -- the fake hands itself out, as the old test did
      constructor() { super(); _pendingFake = this; }
    }
    let _pendingFake: Fake | null = null;
    const scope: Record<string, unknown> = {
      CallManager,
      MediaStream: class { tag = 'clone'; getTracks() { return []; } },
      MediaStreamManager: class {
        acquire(type: string) {
          log.push(['acquire', type]);
          return new Promise((res, rej) => { grant = res; deny = rej; });
        }
      },
      ensureCallTargetsConnected: (_c: unknown, ts: Array<{ roomId: string }>) => log.push(['connect', ts.map((t) => t.roomId)]),
      deliveryTargetsFor: () => targets,
      getPeerIdFromRoomId,
      nativeSetCallAudioMode: (on: boolean) => { log.push(['route', on]); return Promise.resolve(); },
      logCallDiag: (a: string, b: string) => log.push(['trail', a, b]),
      deliveryLineIsDirect: () => false,
      queryCard: core.queryCard, CoreCard: core.CoreCard,
    };
    const ask = cut(FILE, 'fanAsk');
    if (ask.node) scope.fanAsk = drive(ask.text, scope, { strict: true, name: FILE }).value;
    const { default: ts } = await import('typescript');
    const cls = cut(FILE, (n: import('typescript').Node) => ts.isClassDeclaration(n) && n.name?.text === 'CallOrchestrator');
    if (!cls.node) throw new Error('fan-out vectors: CallOrchestrator is gone');
    const Orchestrator = drive(cls.text.replace(/^export /, ''), scope, { strict: true, name: FILE }).value as new (o: unknown) => Record<string, (...a: unknown[]) => unknown>;

    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, ts0: Array<[string, string]>, ops: Op[]) => {
      targets = ts0.map(([roomId, deviceId]) => ({ roomId, deviceId }));
      fakes.clear();
      log = [];
      const o: Record<string, (...a: unknown[]) => unknown> = new Orchestrator({
        sendForRoom: async () => true,
        connect: () => {},
        onRoomsChange: (r: string[]) => log.push(['rooms', r]),
      });
      current = o as unknown as { managers: Map<string, unknown> };
      o.onStateChange((s: unknown, t: unknown) => log.push(['state', s, t]));
      o.onStreamsChange((l: unknown, r: unknown) => log.push(['streams', l, r]));
      o.onScreenShareChange((a: unknown, b: unknown) => log.push(['screen', a, b]));
      o.onPeerRingingChange((r: unknown) => log.push(['peerRinging', r]));
      o.onRemoteAccepted((r: unknown) => log.push(['accepted', r]));
      const trace: unknown[] = [];
      const fakeOf = (room: string) => {
        const f = fakes.get(room);
        if (!f) throw new Error(`no fake ${room}`);
        return f;
      };
      const wire = () => {
        const managers = (o as unknown as { managers: Map<string, Fake> }).managers;
        for (const [room, m] of managers) if (fakes.get(room) !== m) fakes.set(room, m);
      };
      const flush = () => new Promise((r) => setTimeout(r, 0));
      let pend: Promise<unknown> | null = null;
      for (const op of ops) {
        log = [];
        const [k, ...a] = op as [string, ...unknown[]];
        try {
          if (k === 'ids') o.setDeviceIds(a[0], a[1]);
          else if (k === 'start') { pend = o.startCall(a[0]) as Promise<unknown>; await flush(); wire(); }
          else if (k === 'grant') { grant?.({ stream: new Stream('shared'), cameraUnavailable: false }); await pend; wire(); }
          else if (k === 'deny') { deny?.(new Error('no mic')); await pend; wire(); }
          else if (k === 'settle') { await pend; wire(); }
          else if (k === 'state') { wire(); fakeOf(a[0] as string).set(a[1] as string); }
          else if (k === 'lost') { fakeOf(a[0] as string).lost = a[1] as number; }
          else if (k === 'ring') { const f = fakeOf(a[0] as string); f.ringing = a[1] as boolean; f.cb.ringing?.(); }
          else if (k === 'streams') { fakeOf(a[0] as string).cb.streams?.(`L:${a[0]}`, `R:${a[0]}`, false); }
          else if (k === 'accepted') { fakeOf(a[0] as string).cb.accepted?.(); }
          else if (k === 'signal') { _pendingFake = null; await o.handleSignal(a[0], { action: a[1], callType: a[2] }); wire(); }
          else if (k === 'accept') { await o.acceptCall(); }
          else if (k === 'hangup') { o.hangup(...(a.length ? [a[0]] : [])); }
          else if (k === 'reject') { o.reject(); }
          else if (k === 'pending') { o.noteRemoteAcceptPending(...(a.length ? [a[0]] : [])); }
          else if (k === 'destroy') { o.destroy(); }
          else throw new Error(`op ${k}`);
        } catch (e) {
          log.push(['throws', (e as Error).message]);
        }
        trace.push({ op, heard: log, after: { state: o.getState(), type: o.getCallType(), room: o.getPrimaryRoom(), ringing: o.isPeerRinging(), lost: o.getLastMediaLostAt() } });
      }
      steps.push({ name, targets: J(ts0), ops: J(ops), trace: J(trace) });
    };

    const ME = 'aaaa';
    const R = (d: string) => [ME, d].sort().join(':');
    const one: Array<[string, string]> = [[R('c1'), 'c1']];
    const three: Array<[string, string]> = [[R('c1'), 'c1'], [R('c2'), 'c2'], [R('c3'), 'c3']];
    const ids: Op = ['ids', ME, 'c1'];

    await add('no ids', one, [['start', 'audio']]);
    await add('one target, answered, hung up', one, [ids, ['start', 'audio'], ['settle'], ['ring', R('c1'), true], ['state', R('c1'), 'connecting'], ['state', R('c1'), 'active'], ['streams', R('c1')], ['hangup'], ['state', R('c1'), 'idle']]);
    await add('a second start while one runs', one, [ids, ['start', 'video'], ['settle'], ['start', 'audio']]);
    await add('three targets, the second answers', three, [ids, ['start', 'video'], ['grant'], ['ring', R('c3'), true], ['ring', R('c1'), true], ['streams', R('c2')], ['streams', R('c1')], ['state', R('c2'), 'connecting'], ['streams', R('c1')], ['streams', R('c2')], ['state', R('c2'), 'active'], ['lost', R('c2'), 1234], ['state', R('c2'), 'idle']]);
    await add('three targets, the shared mic refused', three, [ids, ['start', 'audio'], ['deny'], ['state', R('c3'), 'active'], ['hangup', 'Test']]);
    await add('three targets, hung up during the prompt', three, [ids, ['start', 'audio'], ['hangup'], ['grant']]);
    await add('three targets, nobody answers', three, [ids, ['start', 'audio'], ['grant'], ['state', R('c1'), 'ended'], ['state', R('c2'), 'idle'], ['state', R('c3'), 'ended']]);
    await add('three targets, one still alive', three, [ids, ['start', 'audio'], ['grant'], ['state', R('c1'), 'idle'], ['state', R('c2'), 'ended'], ['state', R('c3'), 'connecting']]);
    await add('three targets, two answer at once', three, [ids, ['start', 'audio'], ['grant'], ['state', R('c3'), 'active'], ['state', R('c1'), 'active']]);
    await add('incoming offer', one, [ids, ['signal', R('c1'), 'offer', 'video'], ['accept'], ['state', R('c1'), 'active'], ['hangup']]);
    await add('incoming signals that open nothing', one, [ids, ['signal', R('c1'), 'hangup'], ['signal', R('c1'), 'answer'], ['signal', R('c1'), 'ringing'], ['signal', R('c1'), 'accepted'], ['signal', R('c1'), 'ice']]);
    await add('incoming, rejected', one, [ids, ['signal', R('c1'), 'offer', 'audio'], ['reject']]);
    await add('incoming from two rooms', three, [ids, ['signal', R('c2'), 'offer', 'audio'], ['signal', R('c3'), 'offer', 'video'], ['streams', R('c3')], ['streams', R('c2')], ['signal', R('c2'), 'hangup']]);
    await add('an unknown room offers', one, [ids, ['signal', 'zzzz:weird', 'offer', 'audio'], ['destroy']]);
    await add('pending acceptance', three, [ids, ['start', 'audio'], ['grant'], ['pending', R('c2')], ['pending', 'nope'], ['pending'], ['pending', ''], ['accepted', R('c3')]]);
    await add('hang up an idle chat', one, [['hangup'], ['destroy']]);
    await add('destroy a ringing call', three, [ids, ['start', 'audio'], ['grant'], ['ring', R('c2'), true], ['destroy']]);
    await add('ringing comes and goes', three, [ids, ['start', 'audio'], ['grant'], ['ring', R('c1'), true], ['ring', R('c2'), true], ['ring', R('c1'), false], ['ring', R('c2'), false], ['ring', R('c3'), false]]);
    await add('no targets', [], [ids, ['start', 'audio'], ['settle']]);
    await add('two targets, the first answers before the prompt ends', [[R('c1'), 'c1'], [R('c2'), 'c2']], [ids, ['start', 'video'], ['grant'], ['state', R('c1'), 'active'], ['lost', R('c1'), 99], ['hangup']]);

    return { note: 'the call fan-out (4932f): each step one scenario, after each operation the callbacks heard and the manager calls made.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; trace: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`fan-out: no step where ${what}`); };
  any('a winner was promoted', steps.some((s) => (s.trace ?? '').includes('"hangup","')));
  any('a call ended', steps.some((s) => (s.trace ?? '').includes('"state","ended"')));
  any('a call was incoming', steps.some((s) => (s.trace ?? '').includes('"state","incoming"')));
  if (steps.length < 18) problems.push(`fan-out: only ${steps.length} steps`);
  return problems;
}
