/**
 * The microphone watch of a 1:1 call (4932r; `src/app/lib/call-manager.ts`,
 * `watchMic`, `takeMicAgain`; 5219): a microphone track that goes mute is
 * looked at again after the grace, replaced only for the same call, while
 * the call is neither idle nor ended, while the track is still muted and live
 * (or ended, 6062 — also on its `ended` event; a refused fresh one is looked
 * at again) and the call's microphone; a hidden page waits until it shows; at most 3
 * fresh microphones per call; the new track goes to the old track's sender,
 * else to the first audio transceiver's.
 *
 * The two methods are cut from the file and run as they are on a stand-in
 * manager with fake tracks, timers and page visibility. Every step is one
 * scenario of operations (`ops`); after each the calls made (`trace`).
 * Replayed by the core in `core/tests/vectors_call_mic.rs`; written from
 * HEAD's web file and through the adapter over the core, the same.
 */
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/call-manager.ts';
type Op = unknown[];
type Track = { id: string; kind: string; muted: boolean; readyState: string; on: Record<string, Array<() => void>>; addEventListener: (k: string, f: () => void) => void };

export async function build() {
  const env = installEnv('call-mic-4932r');
  for (const k of ['log', 'debug', 'info', 'warn'] as const) (console as unknown as Record<string, () => void>)[k] = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    let log: unknown[] = [];
    let timers: Array<{ f: () => void; ms: number }> = [];
    let visibility = 'visible';
    let pageListeners: Array<() => void> = [];
    const doc = {
      get visibilityState() { return visibility; },
      addEventListener: (k: string, f: () => void) => { log.push(['listenPage', k]); pageListeners.push(f); },
      removeEventListener: (k: string, f: () => void) => { log.push(['unlistenPage', k]); pageListeners = pageListeners.filter((x) => x !== f); },
    };
    const scope: Record<string, unknown> = {
      setTimeout: (f: () => void, ms: number) => { log.push(['timer', ms]); timers.push({ f, ms }); return 0; },
      document: doc,
      MIC_MUTE_GRACE_MS: 1_500, MIC_AGAIN_MAX: 3,
      logCallDiag: (a: string, b?: string) => log.push(['trail', a, b ?? null]),
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      // 5984h: the call's own gates, as the manager imports them.
      ...(await import('../../../src/app/lib/call-care')),
    };
    const ask = cut(FILE, 'micAsk');
    if (ask.node) scope.micAsk = drive(ask.text, scope, { strict: true, name: FILE }).value;
    const method = (n: string) => {
      const m = cut(FILE, n);
      if (!m.node) throw new Error(`call-mic vectors: ${n} is gone`);
      return drive(m.text, scope, { strict: true, name: FILE }).value;
    };
    const watchMic = method('watchMic');
    const takeMicAgain = method('takeMicAgain');
    const lookMic = method('lookMic');

    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, setup: { senders?: Array<string | null>; txs?: Array<[string | null, string | null]>; micFails?: number; pc?: boolean; plain?: boolean; genOnMic?: boolean }, ops: Op[]) => {
      let n = 0;
      const mk = (): Track => {
        const t: Track = { id: `m${n++}`, kind: 'audio', muted: false, readyState: 'live', on: {}, addEventListener: (k, f) => { log.push(['listen', t.id, k]); (t.on[k] ??= []).push(f); } };
        return t;
      };
      const first = mk();
      const tracks = new Map<string, Track>([[first.id, first]]);
      let current: Track = first;
      let gen = 1;
      let state = 'active';
      let fails = setup.micFails ?? 0;
      timers = [];
      visibility = 'visible';
      pageListeners = [];
      const senders = (setup.senders ?? ['m0']).map((id, i) => ({
        get track() { return id === null ? null : tracks.get(id) ?? { id, kind: id.startsWith('v') ? 'video' : 'audio' }; },
        replaceTrack: async (t: Track) => { log.push(['replace', `sender${i}`, t.id]); },
      }));
      const txs = (setup.txs ?? []).map(([sent, recv], i) => ({
        sender: { track: sent ? { kind: sent } : null, replaceTrack: async (t: Track) => { log.push(['replace', `tx${i}`, t.id]); } },
        receiver: { track: recv ? { kind: recv } : null },
      }));
      const self: Record<string, unknown> = {
        machine: { read: () => ({ gen }) },
        getState: () => state,
        media: {
          getStream: () => ({ getAudioTracks: () => [current] }),
          micAgain: async () => {
            log.push(['micAgain']);
            if (setup.genOnMic) gen = 99;
            if (fails > 0) { fails--; const e = new Error('mic'); e.name = 'NotReadableError'; throw e; }
            const t = mk();
            tracks.set(t.id, t);
            current = t;
            return t;
          },
        },
        pc: setup.pc === false ? null : { getSenders: () => senders, getTransceivers: () => txs },
        emitStreams: () => log.push(['emitStreams']),
        peerTag: '',
        micAgainTries: 0,
      };
      self.watchMic = watchMic;
      self.takeMicAgain = takeMicAgain;
      self.lookMic = lookMic;
      const trace: unknown[] = [];
      const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
      for (const op of ops) {
        log = [];
        const [k, ...a] = op as [string, ...unknown[]];
        if (k === 'watch') (self.watchMic as (t: unknown, g: number) => void).call(self, setup.plain ? { id: 'plain' } : current, (a[0] as number) ?? gen);
        else if (k === 'watchNone') (self.watchMic as (t: unknown, g: number) => void).call(self, undefined, gen);
        else if (k === 'mute' || k === 'unmute') { const t = a.length ? tracks.get(a[0] as string)! : current; t.muted = k === 'mute'; if (k === 'mute') (t.on.mute ?? []).forEach((f) => f()); }
        else if (k === 'startMuted') { current.muted = true; }
        else if (k === 'end') current.readyState = 'ended';
        else if (k === 'endEvent') { current.readyState = 'ended'; (current.on.ended ?? []).forEach((f) => f()); }
        else if (k === 'tick') { const due = timers; timers = []; for (const t of due) t.f(); await flush(); }
        else if (k === 'state') state = a[0] as string;
        else if (k === 'gen') gen = a[0] as number;
        else if (k === 'hide') visibility = 'hidden';
        else if (k === 'show') { visibility = 'visible'; [...pageListeners].forEach((f) => f()); }
        else if (k === 'swap') { const t = mk(); tracks.set(t.id, t); current = t; }
        else if (k === 'tries') self.micAgainTries = a[0];
        else throw new Error(`op ${k}`);
        await flush();
        trace.push({ op, calls: log, tries: self.micAgainTries });
      }
      steps.push({ name, setup: J(setup), ops: J(ops), trace: J(trace) });
    };

    await add('muted and replaced', {}, [['watch'], ['mute'], ['tick']]);
    await add('muted, back before the grace', {}, [['watch'], ['mute'], ['unmute'], ['tick']]);
    await add('muted at the start', {}, [['startMuted'], ['watch'], ['tick']]);
    await add('no track', {}, [['watchNone']]);
    await add('a track without events', { plain: true }, [['watch']]);
    await add('another call meanwhile', {}, [['watch'], ['mute'], ['gen', 2], ['tick']]);
    await add('the call ended meanwhile', {}, [['watch'], ['mute'], ['state', 'ended'], ['tick']]);
    await add('the call idle meanwhile', {}, [['watch'], ['mute'], ['state', 'idle'], ['tick']]);
    await add('still ringing', {}, [['watch'], ['mute'], ['state', 'ringing'], ['tick']]);
    await add('the track ended', {}, [['watch'], ['mute'], ['end'], ['tick']]);
    await add('no longer the call\'s microphone', {}, [['watch'], ['mute'], ['swap'], ['tick']]);
    await add('hidden page, then shown', {}, [['watch'], ['hide'], ['mute'], ['tick'], ['show'], ['tick']]);
    await add('hidden page, shown unmuted', {}, [['watch'], ['hide'], ['mute'], ['tick'], ['unmute', 'm0'], ['show'], ['tick']]);
    await add('three fresh microphones at most', {}, [['watch'], ['mute'], ['tick'], ['mute', 'm1'], ['tick'], ['mute', 'm2'], ['tick'], ['mute', 'm3'], ['tick']]);
    await add('the fresh microphone refused', { micFails: 1 }, [['watch'], ['mute'], ['tick'], ['mute'], ['tick']]);
    await add('tries used up before', {}, [['tries', 3], ['watch'], ['mute'], ['tick']]);
    await add('two tries done', {}, [['tries', 2], ['watch'], ['mute'], ['tick'], ['mute', 'm1'], ['tick']]);
    await add('call changed while the fresh one came', { genOnMic: true }, [['watch'], ['mute'], ['tick']]);
    await add('the old sender gone: an audio transceiver', { senders: ['v0', null], txs: [[null, 'video'], [null, 'audio'], ['audio', 'audio']] }, [['watch'], ['mute'], ['tick']]);
    await add('the old sender gone: sent kind first', { senders: [], txs: [['video', 'audio'], ['audio', 'video']] }, [['watch'], ['mute'], ['tick']]);
    await add('no audio anywhere', { senders: ['v0'], txs: [['video', 'video'], [null, null]] }, [['watch'], ['mute'], ['tick']]);
    await add('no line', { pc: false }, [['watch'], ['mute'], ['tick']]);
    await add('6062: ended by iOS, replaced', {}, [['watch'], ['endEvent'], ['tick']]);
    await add('6062: ended at the start', {}, [['end'], ['watch'], ['tick']]);
    await add('6062: ended, the fresh one refused, asked again', { micFails: 1 }, [['watch'], ['endEvent'], ['tick'], ['tick']]);
    await add('6062: ended, refused until the tries are used up', { micFails: 5 }, [['watch'], ['endEvent'], ['tick'], ['tick'], ['tick'], ['tick']]);
    await add('6062: an old replaced track ends', {}, [['watch'], ['mute'], ['tick'], ['swap'], ['tick']]);
    await add('the second sender holds it', { senders: ['v0', 'm0'] }, [['watch'], ['mute'], ['tick']]);

    return { note: 'the microphone watch (4932r): each step one scenario, after each operation the calls made.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ trace: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`call-mic: no step where ${what}`); };
  any('a microphone was replaced', steps.some((s) => (s.trace ?? '').includes('"replace"')));
  any('a hidden page waited', steps.some((s) => (s.trace ?? '').includes('"listenPage"')));
  if (steps.length < 20) problems.push(`call-mic: only ${steps.length} steps`);
  return problems;
}
