/**
 * The in-call media changes of a 1:1 call (4932q; `src/app/lib/call-manager.ts`,
 * 4893/5043/5060bm): the camera on and off (only while active with a line and
 * a stream; the camera's transceiver and its direction; a new track without
 * one; a refused or cancelled camera; a line swapped meanwhile), the own
 * screen (the gate: active, not sharing, capture supported, FSK 16; after the
 * picker: a track, the same line, still active and not sharing; a refused
 * track), the other side's screen kept or dropped, the offer for a media
 * change (only on the same line in `stable`, else waiting for it), the
 * re-offer of a still open video transceiver (at most 3, after 200–800 ms)
 * and the glare step back.
 *
 * The methods are cut from the file and run as they are on a stand-in
 * manager over a fake peer connection and fake media; every call they make
 * is recorded (`calls`) with the answer (`ret`) and the manager's fields
 * after (`after`). Replayed by the core in `core/tests/vectors_call_media.rs`;
 * written from HEAD's web file and through the adapter over the core, the
 * same.
 */
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/call-manager.ts';

type Tx = { kind?: string; cur?: string | null; dir?: string; mid?: string | null; sendTrack?: string | null; recvTrack?: string };
type Case = {
  state?: string; pc?: boolean; stream?: boolean; signaling?: string; txs?: Tx[]; sharing?: boolean; theirScreen?: { track: string; live?: boolean };
  camera?: 'ok' | 'NotAllowedError' | 'MediaAcquireCancelledError'; swapOn?: 'cameraOn' | 'replaceTrack' | 'capture' | 'createOffer';
  offer?: 'ok' | 'fail'; addTrack?: 'ok' | 'fail'; capture?: 'ok' | 'none' | 'cancel' | 'fail'; custom?: boolean; supported?: boolean; fsk?: number;
  reoffers?: number; waiting?: boolean; stateOn?: { at: 'capture'; to: string }; signalingAfterOffer?: string;
};

export async function build() {
  const env = installEnv('call-media-4932q');
  for (const k of ['log', 'debug', 'info', 'warn', 'error'] as const) (console as unknown as Record<string, () => void>)[k] = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let calls: unknown[] = [];
    let c: Case = {};
    const scope: Record<string, unknown> = {
      logCallDiag: (a: string, b?: string) => calls.push(['trail', a, b ?? null]),
      logDiag: (a: string, b: string) => calls.push(['diag', a, b]),
      loadFskLevel: () => c.fsk ?? 18,
      isScreenShareSupported: () => c.supported ?? true,
      openScreenCapture: () => { throw new Error('the default capture never runs here'); },
      isScreenCaptureCancel: (e: Error) => e?.name === 'NotAllowedError',
      tallyRemoteSdp: () => {},
      setTimeout: (_f: () => void, ms: number) => { calls.push(['timer', ms]); return 0; },
      CallManager: { CAMERA_REOFFER_MAX: 3 },
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      // 5984h: the call's own gates, as the manager imports them.
      ...(await import('../../../src/app/lib/call-care')),
    };
    const ask = cut(FILE, 'mediaAsk');
    if (ask.node) scope.mediaAsk = drive(ask.text, scope, { strict: true, name: FILE }).value;
    const method = (name: string) => {
      const m = cut(FILE, name);
      if (!m.node) throw new Error(`call-media vectors: ${name} is gone`);
      return drive(m.text, scope, { strict: true, name: FILE }).value as (...a: unknown[]) => unknown;
    };
    const names = ['setCamera', 'cameraTransceiver', 'startScreenShare', 'checkRemoteScreen', 'offerMediaChange', 'offerWhenStable', 'checkMediaNegotiated', 'renegotiate'];
    const methods = Object.fromEntries(names.map((n) => [n, method(n)]));

    const make = () => {
      const listeners: Array<() => void> = [];
      const tracks = new Map<string, { kind: string; id: string; readyState: string }>();
      const track = (id: string, kind = 'video') => { if (!tracks.has(id)) tracks.set(id, { kind, id, readyState: 'live' }); return tracks.get(id)!; };
      const pc: Record<string, unknown> = {
        signalingState: c.signaling ?? 'stable',
        localDescription: null,
        getTransceivers: () => txs,
        addTrack: (t: { id: string }) => { calls.push(['addTrack', t.id]); if (c.addTrack === 'fail') throw new Error('addTrack refused'); return {}; },
        createOffer: async () => {
          calls.push(['createOffer']);
          if (c.swapOn === 'createOffer') self.pc = { other: true };
          if (c.signalingAfterOffer) pc.signalingState = c.signalingAfterOffer;
          if (c.offer === 'fail') throw new Error('offer failed');
          return { sdp: 'v=0 offer' };
        },
        createAnswer: async () => ({ sdp: 'v=0 answer' }),
        setLocalDescription: async (d: { type?: string; sdp?: string }) => { calls.push(['local', d?.type ?? 'offer']); },
        setRemoteDescription: async (d: { type: string }) => { calls.push(['remote', d.type]); },
        addEventListener: (k: string, f: () => void) => { calls.push(['listen', k]); listeners.push(f); },
        removeEventListener: (k: string) => { calls.push(['unlisten', k]); },
      };
      const txs = (c.txs ?? []).map((t, i) => {
        const tx: Record<string, unknown> = {
          mid: t.mid === undefined ? String(i) : t.mid,
          currentDirection: t.cur ?? 'sendrecv',
          receiver: { track: t.kind ? (t.recvTrack ? track(t.recvTrack, t.kind) : { kind: t.kind, id: `r${i}`, readyState: 'live' }) : null },
          sender: {
            track: t.sendTrack ? track(t.sendTrack) : null,
            replaceTrack: async (x: { id: string } | null) => {
              calls.push(['replaceTrack', i, x ? x.id : null]);
              if (c.swapOn === 'replaceTrack') self.pc = { other: true };
            },
            setStreams: () => calls.push(['setStreams', i]),
          },
        };
        let dir = t.dir ?? 'sendrecv';
        Object.defineProperty(tx, 'direction', { get: () => dir, set: (v: string) => { calls.push(['direction', i, v]); dir = v; }, enumerable: true });
        return tx;
      });
      const stream = { id: 'main', getVideoTracks: () => [], getTracks: () => [] };
      const self: Record<string, unknown> = {
        pc: c.pc === false ? null : pc,
        cameraReoffers: c.reoffers ?? 0,
        cameraUnavailable: false,
        offerWaiting: c.waiting ? pc : null,
        screenStream: c.sharing ? { getVideoTracks: () => [track('myScreen')], getTracks: () => [] } : null,
        remoteScreenStream: c.theirScreen ? { getVideoTracks: () => [Object.assign(track(c.theirScreen!.track), { readyState: c.theirScreen!.live === false ? 'ended' : 'live' })] } : null,
        media: {
          getStream: () => (c.stream === false ? null : stream),
          cameraOn: async () => {
            calls.push(['cameraOn']);
            if (c.swapOn === 'cameraOn') self.pc = { other: true };
            if (c.camera && c.camera !== 'ok') { const e = new Error('camera'); e.name = c.camera; throw e; }
            return track('cam');
          },
          cameraOff: () => calls.push(['cameraOff']),
        },
        getState: () => c.state ?? 'active',
        emitStreams: () => calls.push(['emitStreams']),
        emitScreen: () => calls.push(['emitScreen', !!self.screenStream, !!self.remoteScreenStream]),
        dropOwnScreen: () => { calls.push(['dropOwnScreen']); self.screenStream = null; },
        stopScreenShare: async () => calls.push(['stopScreenShare']),
        act: (ev: { e: string }) => { calls.push(['act', ev.e]); return { cmds: [], runs: [] }; },
        openAllPaths: () => calls.push(['openAllPaths']),
      };
      for (const [n, f] of Object.entries(methods)) self[n] = f;
      return { self, pc, listeners, txs };
    };
    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, fn: string, cs: Case, run: (o: ReturnType<typeof make>) => Promise<unknown> | unknown) => {
      c = cs;
      calls = [];
      const o = make();
      let ret: string | null;
      try {
        ret = J(await run(o));
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      const s = o.self;
      const after = { cameraUnavailable: s.cameraUnavailable, cameraReoffers: s.cameraReoffers, sharing: !!s.screenStream, theirScreen: !!s.remoteScreenStream, waiting: !!s.offerWaiting };
      steps.push({ name, fn, case: J(cs), ret, calls: J(calls), after: J(after) });
    };
    const call = (n: string, ...a: unknown[]) => (o: ReturnType<typeof make>) => (o.self[n] as (...x: unknown[]) => unknown).apply(o.self, a);

    // ── the camera ──────────────────────────────────────────────────────────
    const vid = (o: Tx = {}): Tx => ({ kind: 'video', ...o });
    const aud: Tx = { kind: 'audio', sendTrack: 'mic' };
    for (const on of [true, false]) {
      const f = on ? 'camera on' : 'camera off';
      await add(`${f}: no line`, 'setCamera', { pc: false }, call('setCamera', on));
      await add(`${f}: ringing`, 'setCamera', { state: 'ringing', txs: [aud, vid()] }, call('setCamera', on));
      await add(`${f}: connecting`, 'setCamera', { state: 'connecting', txs: [aud, vid()] }, call('setCamera', on));
      await add(`${f}: no stream`, 'setCamera', { stream: false, txs: [aud, vid()] }, call('setCamera', on));
      for (const dir of ['sendrecv', 'recvonly', 'sendonly', 'inactive']) {
        await add(`${f}: transceiver ${dir}`, 'setCamera', { txs: [aud, vid({ dir, cur: dir })] }, call('setCamera', on));
      }
      await add(`${f}: only an audio line`, 'setCamera', { txs: [aud] }, call('setCamera', on));
      await add(`${f}: a stopped video line`, 'setCamera', { txs: [aud, vid({ cur: 'stopped' }), vid({ dir: 'recvonly', cur: 'recvonly' })] }, call('setCamera', on));
      await add(`${f}: the own screen's line first`, 'setCamera', { sharing: true, txs: [aud, vid({ sendTrack: 'myScreen' }), vid({ dir: 'recvonly' })] }, call('setCamera', on));
      await add(`${f}: the other's screen line first`, 'setCamera', { theirScreen: { track: 'their' }, txs: [aud, vid({ recvTrack: 'their', dir: 'recvonly' }), vid({ dir: 'sendrecv' })] }, call('setCamera', on));
      await add(`${f}: only screens`, 'setCamera', { sharing: true, theirScreen: { track: 'their' }, txs: [vid({ sendTrack: 'myScreen' }), vid({ recvTrack: 'their' })] }, call('setCamera', on));
    }
    await add('camera on: refused', 'setCamera', { camera: 'NotAllowedError', txs: [aud, vid({ dir: 'recvonly' })] }, call('setCamera', true));
    await add('camera on: cancelled', 'setCamera', { camera: 'MediaAcquireCancelledError', txs: [aud, vid({ dir: 'recvonly' })] }, call('setCamera', true));
    await add('camera on: the line swapped while the camera came', 'setCamera', { swapOn: 'cameraOn', txs: [aud, vid({ dir: 'recvonly' })] }, call('setCamera', true));
    await add('camera off: the line swapped while the track went', 'setCamera', { swapOn: 'replaceTrack', txs: [aud, vid()] }, call('setCamera', false));
    await add('camera on: mid-negotiation, waits', 'setCamera', { signaling: 'have-local-offer', txs: [aud, vid({ dir: 'recvonly' })] }, call('setCamera', true));

    // ── the own screen ──────────────────────────────────────────────────────
    const shot = (kind: Case['capture']) => async () => {
      calls.push(['capture']);
      if (kind === 'cancel') { const e = new Error('no'); e.name = 'NotAllowedError'; throw e; }
      if (kind === 'fail') throw new Error('capture failed');
      const track = { id: 'shot', kind: 'video', stop: () => calls.push(['stop', 'shot']), onended: null };
      return { getVideoTracks: () => (kind === 'none' ? [] : [track]), getTracks: () => (kind === 'none' ? [{ stop: () => calls.push(['stop', 'audioOnly']) }] : [track]) };
    };
    const screen = (cs: Case) => (o: ReturnType<typeof make>) => {
      const cap = shot(cs.capture ?? 'ok');
      const wrapped = async () => {
        const r = await cap();
        if (cs.swapOn === 'capture') o.self.pc = { other: true };
        if (cs.stateOn) c = { ...c, state: cs.stateOn.to };
        return r;
      };
      return (o.self.startScreenShare as (f: unknown) => unknown).call(o.self, cs.custom === false ? scope.openScreenCapture : wrapped);
    };
    const base: Case = { txs: [aud, vid()], custom: true };
    for (const [name, cs] of [
      ['shared', {}], ['no line', { pc: false }], ['ringing', { state: 'ringing' }], ['already sharing', { sharing: true }],
      ['FSK 12', { fsk: 12 }], ['FSK 16', { fsk: 16 }], ['FSK 15', { fsk: 15 }], ['unsupported, own capture', { supported: false }],
      ['unsupported, default capture', { supported: false, custom: false }],
      ['picker cancelled', { capture: 'cancel' }], ['picker failed', { capture: 'fail' }], ['no video track', { capture: 'none' }],
      ['line swapped during the picker', { swapOn: 'capture' }], ['hung up during the picker', { stateOn: { at: 'capture', to: 'ended' } }],
      ['track refused by the line', { addTrack: 'fail' }], ['shared mid-negotiation', { signaling: 'have-remote-offer' }],
    ] as Array<[string, Case]>) {
      const cs2 = { ...base, ...cs };
      await add(`screen: ${name}`, 'startScreenShare', cs2, screen(cs2));
    }

    // ── the other side's screen ─────────────────────────────────────────────
    for (const [name, cs] of [
      ['none', {}], ['no line', { pc: false, theirScreen: { track: 'their' } }],
      ['receiving', { theirScreen: { track: 'their' }, txs: [aud, vid({ recvTrack: 'their', cur: 'recvonly' })] }],
      ['sendrecv', { theirScreen: { track: 'their' }, txs: [vid({ recvTrack: 'their', cur: 'sendrecv' })] }],
      ['no longer received', { theirScreen: { track: 'their' }, txs: [vid({ recvTrack: 'their', cur: 'inactive' })] }],
      ['sendonly', { theirScreen: { track: 'their' }, txs: [vid({ recvTrack: 'their', cur: 'sendonly' })] }],
      ['ended track', { theirScreen: { track: 'their', live: false }, txs: [vid({ recvTrack: 'their', cur: 'recvonly' })] }],
      ['transceiver gone', { theirScreen: { track: 'their' }, txs: [vid()] }],
    ] as Array<[string, Case]>) {
      await add(`their screen: ${name}`, 'checkRemoteScreen', cs, call('checkRemoteScreen'));
    }

    // ── the offer ───────────────────────────────────────────────────────────
    const offer = (cs: Case, then?: (o: ReturnType<typeof make>) => void) => async (o: ReturnType<typeof make>) => {
      await (o.self.offerMediaChange as (p: unknown) => Promise<void>).call(o.self, o.pc);
      if (then) { then(o); await Promise.resolve(); await Promise.resolve(); }
      return null;
    };
    await add('offer: stable', 'offerMediaChange', {}, offer({}));
    await add('offer: another line', 'offerMediaChange', {}, async (o) => (o.self.offerMediaChange as (p: unknown) => Promise<void>).call(o.self, { other: true }));
    await add('offer: mid-negotiation, then stable', 'offerMediaChange', { signaling: 'have-local-offer' }, offer({}, (o) => { o.pc.signalingState = 'stable'; o.listeners.forEach((f) => f()); }));
    await add('offer: mid-negotiation, still not stable', 'offerMediaChange', { signaling: 'have-remote-offer' }, offer({}, (o) => { o.pc.signalingState = 'have-local-pranswer'; o.listeners.forEach((f) => f()); }));
    await add('offer: mid-negotiation, line swapped', 'offerMediaChange', { signaling: 'have-local-offer' }, offer({}, (o) => { o.self.pc = { other: true }; o.listeners.forEach((f) => f()); }));
    await add('offer: already waiting on this line', 'offerMediaChange', { signaling: 'have-local-offer', waiting: true }, offer({}));
    await add('offer: line swapped while offering', 'offerMediaChange', { swapOn: 'createOffer' }, offer({}));
    await add('offer: negotiation began while offering', 'offerMediaChange', { signalingAfterOffer: 'have-remote-offer' }, offer({}));
    await add('offer: offer failed', 'offerMediaChange', { offer: 'fail' }, offer({}));

    // ── the re-offer ────────────────────────────────────────────────────────
    for (const [name, cs] of [
      ['closed', { txs: [aud, vid({ sendTrack: 'cam', cur: 'sendrecv' })] }],
      ['no mid yet', { txs: [aud, vid({ mid: null })] }],
      ['camera not sent', { txs: [vid({ sendTrack: 'cam', cur: 'recvonly' })] }],
      ['sending without a camera', { txs: [vid({ cur: 'sendonly' })] }],
      ['receives only', { txs: [vid({ cur: 'recvonly' })] }],
      ['stopped', { txs: [vid({ mid: null, cur: 'stopped' })] }],
      ['audio only open', { txs: [{ kind: 'audio', mid: null }] }],
      ['not stable', { signaling: 'have-local-offer', txs: [vid({ mid: null })] }],
      ['no line', { pc: false }],
      ['the second re-offer', { reoffers: 1, txs: [vid({ mid: null })] }],
      ['the third re-offer', { reoffers: 2, txs: [vid({ mid: null })] }],
      ['re-offers used up', { reoffers: 3, txs: [vid({ mid: null })] }],
    ] as Array<[string, Case]>) {
      await add(`re-offer: ${name}`, 'checkMediaNegotiated', cs, call('checkMediaNegotiated'));
    }

    // ── both offered at once ────────────────────────────────────────────────
    for (const sig of ['have-local-offer', 'stable', 'have-remote-offer']) {
      await add(`glare: ${sig}`, 'renegotiate', { signaling: sig, txs: [aud, vid()] }, call('renegotiate', 'v=0 their offer'));
    }

    return { note: 'the in-call media changes (4932q): each step one method on a stand-in manager, its answer, every call it made and the fields after.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; ret: string | null; calls: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`call-media: no step where ${what}`); };
  any('a direction turned', steps.some((s) => (s.calls ?? '').includes('"direction"')));
  any('a screen was shared', steps.some((s) => s.fn === 'startScreenShare' && s.ret === 'true'));
  any('a re-offer was timed', steps.some((s) => (s.calls ?? '').includes('"timer"')));
  any('a glare rolled back', steps.some((s) => (s.calls ?? '').includes('"rollback"')));
  if (steps.length < 75) problems.push(`call-media: only ${steps.length} steps`);
  return problems;
}
