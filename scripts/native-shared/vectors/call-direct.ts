/**
 * The direct way of a 1:1 call (4932u; `src/app/lib/call-manager.ts`,
 * `callConfig`, `probeChatLine`, `openAllPaths`, `lookForDirect`; 5285):
 * the start (the chat line asked for at most 300 ms, a relay-only start
 * marked, the callee's candidate pool), opening the paths once the line
 * stands, the look for the direct way (once per call, the caller only, on
 * the same line and call, still active; a direct route needs nothing, no
 * statistics tell nothing), the restart (in stable at once, else once the
 * line settled) and, 8 s later, the step back when its offer stayed
 * unanswered.
 *
 * The four methods are cut from the file and run as they are on a stand-in
 * manager over a fake peer connection, stand-in statistics and timers.
 * Every step is one scenario of operations, after each the calls made
 * (`trace`). Replayed by the core in `core/tests/vectors_call_direct.rs`;
 * written from HEAD's web file and through the adapter over the core, the
 * same.
 */
import { cut, drive } from '../../../tests/harness/source-reader.mjs';
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const FILE = 'src/app/lib/call-manager.ts';
type Op = unknown[];
type Case = {
  caller?: boolean; relayStart?: boolean; setConfigFails?: boolean; stats?: 'none' | 'empty' | 'relay' | 'direct'; statsAfter?: 'none' | 'relay' | 'direct';
  signaling?: string; probe?: 'direct' | 'relayed' | 'slow' | 'throws' | 'none'; relaySetting?: boolean; turn?: boolean;
};

export async function build() {
  const env = installEnv('call-direct-4932u');
  for (const k of ['log', 'debug', 'info', 'warn'] as const) (console as unknown as Record<string, () => void>)[k] = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const path = await import('../../../src/app/lib/call-path');
    let log: unknown[] = [];
    let timers: Array<{ f: () => void; ms: number }> = [];
    let c: Case = {};
    const route = (k: 'relay' | 'direct') => ({ local: k === 'relay' ? 'relay' : 'host', remote: 'srflx', protocol: 'udp', rtt: 0.02 });
    const scope: Record<string, unknown> = {
      setTimeout: (f: () => void, ms: number) => { log.push(['timer', ms]); timers.push({ f, ms }); return timers.length; },
      logCallDiag: (a: string, b?: string) => log.push(['trail', a, b ?? null]),
      CHAT_LINE_PROBE_MS: 300, DIRECT_REPORT_MS: 8_000,
      // 5586b: the call takes its ICE servers through the Nest relay source; with no Nest
      // relay standing it hands out ours as before (`buildIceServers`).
      callIceServers: async () => ({ servers: c.turn === false ? [{ urls: 'stun:x' }] : [{ urls: 'turn:x', username: 'u', credential: 'p' }], nest: false, why: 'kein Nest' }),
      callStart: path.callStart,
      loadRelayStart: () => c.relaySetting ?? true,
      routeIsRelayed: path.routeIsRelayed,
      routeText: path.routeText,
      readStats: async () => { log.push(['readStats']); const k = statsNow(); return k === 'none' ? null : new Map([['k', { kind: k }]]); },
      selectedRoute: (m: Map<string, { kind: string }>) => { const k = m.get('k')!.kind; return k === 'empty' ? null : route(k as 'relay' | 'direct'); },
      queryCard: core.queryCard, CoreCard: core.CoreCard,
      // 5984h: the call's own gates, as the manager imports them.
      ...(await import('../../../src/app/lib/call-care')),
    };
    let readCount = 0;
    const statsNow = () => (readCount++ === 0 ? c.stats ?? 'relay' : c.statsAfter ?? 'direct');
    const ask = cut(FILE, 'directAsk');
    if (ask.node) scope.directAsk = drive(ask.text, scope, { strict: true, name: FILE }).value;
    const method = (n: string) => {
      const m = cut(FILE, n);
      if (!m.node) throw new Error(`call-direct vectors: ${n} is gone`);
      return drive(m.text, scope, { strict: true, name: FILE }).value;
    };
    const methods: Record<string, unknown> = Object.fromEntries(['callConfig', 'probeChatLine', 'openAllPaths', 'lookForDirect'].map((n) => [n, method(n)]));

    const steps: Array<Record<string, unknown>> = [];
    const add = async (name: string, cs: Case, ops: Op[]) => {
      c = cs;
      readCount = 0;
      timers = [];
      let gen = 1;
      let state = 'active';
      const listeners: Array<() => void> = [];
      const pc: Record<string, unknown> = {
        signalingState: cs.signaling ?? 'stable',
        localDescription: { sdp: 'first' },
        getConfiguration: () => ({ iceServers: [], iceTransportPolicy: 'relay' }),
        setConfiguration: (cfg: { iceTransportPolicy: string }) => { log.push(['setConfiguration', cfg.iceTransportPolicy]); if (c.setConfigFails) throw new Error('refused'); },
        setLocalDescription: async (d: { type: string }) => { log.push(['local', d.type]); },
        addEventListener: (k: string, f: () => void) => { log.push(['listen', k]); listeners.push(f); },
        removeEventListener: (k: string) => log.push(['unlisten', k]),
      };
      const self: Record<string, unknown> = {
        dropNestRelay: () => undefined, nestRelay: false,
        pc, directLooked: false, relayStart: cs.relayStart ?? false, peerTag: '',
        machine: { read: () => ({ isCaller: cs.caller ?? true, gen }) },
        getState: () => state,
        chatLineDirect: cs.probe === 'none' ? null : async () => {
          log.push(['probe']);
          if (cs.probe === 'throws') throw new Error('probe');
          if (cs.probe === 'slow') return new Promise<boolean>(() => {});
          return cs.probe === 'direct';
        },
        attemptIceRestart: async () => { log.push(['iceRestart']); pc.signalingState = 'have-local-offer'; pc.localDescription = { sdp: 'restart' }; },
      };
      for (const [n, f] of Object.entries(methods)) self[n] = f;
      const trace: unknown[] = [];
      const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
      for (const op of ops) {
        log = [];
        const [k, ...a] = op as [string, ...unknown[]];
        let ret: unknown;
        if (k === 'config') { const p = (self.callConfig as (x: boolean) => Promise<unknown>).call(self, a[0] as boolean); await flush(); if (cs.probe === 'slow') { const due = timers; timers = []; due.forEach((t) => t.f()); } ret = await p; }
        else if (k === 'open') ret = (self.openAllPaths as (p: unknown) => boolean).call(self, pc);
        else if (k === 'look') await (self.lookForDirect as (p: unknown) => Promise<void>).call(self, a[0] === 'other' ? { other: true } : pc);
        else if (k === 'swapPc') self.pc = { other: true };
        else if (k === 'gen') gen = a[0] as number;
        else if (k === 'state') state = a[0] as string;
        else if (k === 'answered') { pc.signalingState = 'stable'; }
        else if (k === 'sdp') { pc.localDescription = { sdp: a[0] }; }
        else if (k === 'signaling') { pc.signalingState = a[0]; listeners.forEach((f) => f()); }
        else if (k === 'tick') { const due = timers; timers = []; due.forEach((t) => t.f()); }
        else throw new Error(`op ${k}`);
        await flush();
        trace.push({ op, ret: J(ret), calls: log, relayStart: self.relayStart, looked: self.directLooked });
      }
      steps.push({ name, case: J(cs), ops: J(ops), trace: J(trace) });
    };

    // ── the start ───────────────────────────────────────────────────────────
    for (const callee of [false, true]) {
      const who = callee ? 'callee' : 'caller';
      await add(`start ${who}: relayed chat line`, { probe: 'relayed' }, [['config', callee]]);
      await add(`start ${who}: direct chat line`, { probe: 'direct' }, [['config', callee]]);
      await add(`start ${who}: no probe`, { probe: 'none' }, [['config', callee]]);
      await add(`start ${who}: slow probe`, { probe: 'slow' }, [['config', callee]]);
      await add(`start ${who}: probe throws`, { probe: 'throws' }, [['config', callee]]);
      await add(`start ${who}: relay start off`, { probe: 'relayed', relaySetting: false }, [['config', callee]]);
      await add(`start ${who}: no relay credentials`, { probe: 'relayed', turn: false }, [['config', callee]]);
    }
    // ── opening the paths ───────────────────────────────────────────────────
    await add('open: relay-only line', { relayStart: true }, [['open'], ['open']]);
    await add('open: already all', { relayStart: false }, [['open']]);
    await add('open: refused', { relayStart: true, setConfigFails: true }, [['open']]);
    // ── the look and the restart ────────────────────────────────────────────
    await add('look: relayed, answered', { relayStart: true }, [['look'], ['answered'], ['tick']]);
    await add('look: relayed, never answered', { relayStart: true }, [['look'], ['tick']]);
    await add('look: never answered, another offer meanwhile', { relayStart: true }, [['look'], ['sdp', 'camera'], ['tick']]);
    await add('look: answered, statistics gone', { statsAfter: 'none' }, [['look'], ['answered'], ['tick']]);
    await add('look: answered, line swapped before the report', {}, [['look'], ['swapPc'], ['tick']]);
    await add('look: twice', {}, [['look'], ['look']]);
    await add('look: another line', {}, [['look', 'other']]);
    await add('look: the callee', { caller: false, relayStart: true }, [['look']]);
    await add('look: paths refused', { relayStart: true, setConfigFails: true }, [['look']]);
    await add('look: direct already', { stats: 'direct' }, [['look']]);
    await add('look: no statistics', { stats: 'none' }, [['look']]);
    await add('look: statistics without a pair', { stats: 'empty' }, [['look'], ['answered'], ['tick']]);
    await add('look: call ended meanwhile', {}, [['state', 'ended'], ['look']]);
    await add('look: connecting', {}, [['state', 'connecting'], ['look']]);
    await add('look: mid-negotiation, then stable', { signaling: 'have-remote-offer' }, [['look'], ['signaling', 'have-local-pranswer'], ['signaling', 'stable'], ['answered'], ['tick']]);
    await add('look: mid-negotiation, line swapped', { signaling: 'have-local-offer' }, [['look'], ['swapPc'], ['signaling', 'have-local-offer']]);
    await add('look: another call before the restart', { signaling: 'have-local-offer' }, [['look'], ['gen', 2], ['signaling', 'stable']]);

    return { note: 'the direct way (4932u): each step one scenario, after each operation the calls made.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ trace: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`call-direct: no step where ${what}`); };
  any('a restart went', steps.some((s) => (s.trace ?? '').includes('"iceRestart"')));
  any('a restart rolled back', steps.some((s) => (s.trace ?? '').includes('"rollback"')));
  any('a probe timed out', steps.some((s) => (s.trace ?? '').includes('"timer",300')));
  if (steps.length < 25) problems.push(`call-direct: only ${steps.length} steps`);
  return problems;
}
