/**
 * The call path rules (5462; `src/app/lib/call-path.ts`, 5285, 5287): the
 * relay in a list of ICE servers, the start policy with its trail text (the
 * relay start switched off, no relay credentials, the chat line direct, over
 * the relay), the relay-start switch read from the device store, the chosen
 * candidate pair of a statistics report (the transport's
 * `selectedCandidatePairId`, Firefox's `selected`, the first nominated one,
 * candidates missing, ids that are not strings, a repeated id, index-like
 * ids in report order) and whether a route is relayed.
 *
 * Every step is one call of an exported function: its arguments and its
 * answer. Replayed by the core in `core/tests/vectors_call_path.rs`; written
 * from HEAD's web file and through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

type Stats = Array<[string, Record<string, unknown>]>;

export async function build() {
  const env = installEnv('call-path-5462');
  for (const k of ['log', 'debug', 'info', 'warn'] as const) (console as unknown as Record<string, () => void>)[k] = () => undefined;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const path = await import('../../../src/app/lib/call-path');
    const store = await import('../../../src/app/lib/local-store');
    const steps: Array<Record<string, unknown>> = [];
    const step = (name: string, fn: string, args: unknown[], out: unknown, more: Record<string, unknown> = {}) => steps.push({ name, fn, args: J(args), out: J(out), ...more });

    // ── the relay ───────────────────────────────────────────────────────────
    const TURN = { urls: 'turn:relay.example:3478', username: 'u', credential: 'p' };
    const STUN = { urls: 'stun:stun.example:3478' };
    const serverLists: Array<[string, RTCIceServer[]]> = [
      ['none', []],
      ['stun only', [STUN]],
      ['turn', [STUN, TURN]],
      ['turn without credential', [{ urls: 'turn:x', username: 'u' }]],
      ['turn without username', [{ urls: 'turn:x', credential: 'p' }]],
      ['empty username', [{ urls: 'turn:x', username: '', credential: 'p' }]],
      ['empty credential', [{ urls: 'turn:x', username: 'u', credential: '' }]],
      ['url list', [{ urls: ['turn:a', 'turns:b'], username: 'u', credential: 'p' }]],
      ['second of two', [{ urls: 'turn:x', username: 'u' }, TURN]],
    ];
    for (const [n, s] of serverLists) step(`hasRelay: ${n}`, 'hasRelay', [s], path.hasRelay(s));

    // ── the start ───────────────────────────────────────────────────────────
    for (const [n, s] of serverLists) {
      for (const direct of [false, true]) {
        for (const relay of [undefined, true, false] as const) {
          const args: unknown[] = relay === undefined ? [s, direct] : [s, direct, relay];
          step(`callStart: ${n}, chat ${direct ? 'direct' : 'not direct'}, switch ${relay ?? 'default'}`, 'callStart', args,
            relay === undefined ? path.callStart(s, direct) : path.callStart(s, direct, relay));
        }
      }
    }

    // ── the switch ──────────────────────────────────────────────────────────
    // `stored`: what the device store holds for the switch when it is read.
    const KEY = 'aregoland_call_relay_start';
    const stored = () => ({ stored: store.readLocal(KEY) });
    step('loadRelayStart: never set', 'loadRelayStart', [], path.loadRelayStart(), stored());
    for (const on of [false, true, false]) {
      step(`setRelayStart: ${on}`, 'setRelayStart', [on], path.setRelayStart(on));
      step(`loadRelayStart: after ${on}`, 'loadRelayStart', [], path.loadRelayStart(), stored());
    }
    for (const raw of ['', 'OFF', 'no', 'false', 'off ']) {
      store.writeLocal(KEY as Parameters<typeof store.writeLocal>[0], raw);
      step(`loadRelayStart: stored ${JSON.stringify(raw)}`, 'loadRelayStart', [], path.loadRelayStart(), stored());
    }

    // ── the chosen pair ─────────────────────────────────────────────────────
    const cand = (id: string, type: string, extra: Record<string, unknown> = {}): [string, Record<string, unknown>] =>
      [id, { id, type: extra.remote ? 'remote-candidate' : 'local-candidate', candidateType: type, protocol: 'udp', address: '192.0.2.1', ...extra }];
    const pair = (id: string, l: string, r: string, extra: Record<string, unknown> = {}): [string, Record<string, unknown>] =>
      [id, { id, type: 'candidate-pair', localCandidateId: l, remoteCandidateId: r, state: 'succeeded', currentRoundTripTime: 0.031, ...extra }];
    const base: Stats = [cand('L1', 'host'), cand('L2', 'relay', { protocol: 'tcp' }), cand('R1', 'srflx', { remote: true }), cand('R2', 'relay', { remote: true })];
    const reports: Array<[string, Stats]> = [
      ['empty', []],
      ['transport names a direct pair', [...base, pair('P1', 'L1', 'R1'), ['T', { id: 'T', type: 'transport', selectedCandidatePairId: 'P1' }]]],
      ['transport names a relayed pair', [...base, pair('P1', 'L1', 'R1', { selected: true }), pair('P2', 'L2', 'R1'), ['T', { id: 'T', type: 'transport', selectedCandidatePairId: 'P2' }]]],
      ['transport names a missing pair, Firefox selected', [...base, ['T', { id: 'T', type: 'transport', selectedCandidatePairId: 'Px' }], pair('P1', 'L1', 'R2', { selected: true })]],
      ['two transports, first names a missing pair', [...base, ['T1', { id: 'T1', type: 'transport', selectedCandidatePairId: 'Px' }], ['T2', { id: 'T2', type: 'transport', selectedCandidatePairId: 'P2' }], pair('P2', 'L2', 'R2')]],
      ['transport pair id not a string', [...base, pair('P1', 'L1', 'R1', { nominated: true }), ['T', { id: 'T', type: 'transport', selectedCandidatePairId: 1 }]]],
      ['Firefox selected after a nominated one', [...base, pair('P1', 'L1', 'R1', { nominated: true }), pair('P2', 'L2', 'R2', { selected: true })]],
      ['nominated only, first wins', [...base, pair('P1', 'L1', 'R1', { nominated: true }), pair('P2', 'L2', 'R2', { nominated: true })]],
      ['selected but not succeeded', [...base, pair('P1', 'L1', 'R1', { selected: true, state: 'in-progress' })]],
      ['selected as text, nominated as 1', [...base, pair('P1', 'L1', 'R1', { selected: 'true', nominated: 1 })]],
      ['no pair marked', [...base, pair('P1', 'L1', 'R1')]],
      ['local candidate gone', [...base, pair('P1', 'Lx', 'R1', { selected: true })]],
      ['remote candidate gone', [...base, pair('P1', 'L1', 'Rx', { selected: true })]],
      ['candidate ids missing', [...base, pair('P1', 'L1', 'R1', { selected: true, localCandidateId: undefined })]],
      ['candidate id a number', [...base, ['7', { id: '7', type: 'local-candidate', candidateType: 'prflx' }], pair('P1', 'L1', 'R1', { selected: true, localCandidateId: 7 })]],
      ['candidate without type or protocol', [['L', { id: 'L', type: 'local-candidate' }], ['R', { id: 'R', type: 'remote-candidate', candidateType: null }], pair('P', 'L', 'R', { selected: true })]],
      ['no round trip', [...base, pair('P1', 'L1', 'R1', { selected: true, currentRoundTripTime: undefined })]],
      ['round trip as text', [...base, pair('P1', 'L1', 'R1', { selected: true, currentRoundTripTime: '0.2' })]],
      ['round trip zero', [...base, pair('P1', 'L1', 'R1', { selected: true, currentRoundTripTime: 0 })]],
      ['index-like ids keep report order', [cand('9', 'host'), cand('2', 'relay'), cand('R1', 'srflx', { remote: true }), pair('5', '9', 'R1', { nominated: true }), pair('1', '2', 'R1', { nominated: true })]],
      ['repeated id: first place, last record', [...base, pair('P1', 'L1', 'R1', { nominated: true }), pair('P2', 'L2', 'R2', { nominated: true }), pair('P1', 'L1', 'R1', { nominated: false })]],
      ['inbound and codec records around', [['C', { id: 'C', type: 'codec', mimeType: 'audio/opus' }], ...base, ['I', { id: 'I', type: 'inbound-rtp', kind: 'audio' }], pair('P1', 'L2', 'R1'), ['T', { id: 'T', type: 'transport', selectedCandidatePairId: 'P1' }]]],
    ];
    const routes: unknown[] = [];
    for (const [n, rows] of reports) {
      const out = path.selectedRoute(new Map(rows));
      if (out) routes.push(out);
      step(`selectedRoute: ${n}`, 'selectedRoute', [rows], out);
    }

    // ── relayed ─────────────────────────────────────────────────────────────
    const more = [
      { local: 'host', remote: 'host', protocol: 'udp', rtt: null },
      { local: 'relay', remote: 'relay', protocol: 'tcp', rtt: 0.1 },
      { local: 'srflx', remote: 'relay', protocol: 'udp', rtt: 0.05 },
      { local: '?', remote: '?', protocol: '?', rtt: null },
      { local: 'Relay', remote: 'host', protocol: 'udp', rtt: null },
    ];
    for (const r of [...routes, ...more] as Array<Parameters<typeof path.routeIsRelayed>[0]>) {
      step(`routeIsRelayed: ${r.local}/${r.remote}`, 'routeIsRelayed', [r], path.routeIsRelayed(r));
    }

    return { note: 'the call path rules (5462): each step one call of call-path.ts, its arguments and its answer.', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ fn: string; out: string | null }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`call-path: no step where ${what}`); };
  any('a call starts over the relay', steps.some((s) => s.fn === 'callStart' && (s.out ?? '').includes('"relay"')));
  any('a route is relayed', steps.some((s) => s.fn === 'routeIsRelayed' && s.out === 'true'));
  any('no pair is chosen', steps.some((s) => s.fn === 'selectedRoute' && s.out === 'null'));
  any('the switch reads off', steps.some((s) => s.fn === 'loadRelayStart' && s.out === 'false'));
  if (steps.length < 100) problems.push(`call-path: only ${steps.length} steps`);
  return problems;
}
