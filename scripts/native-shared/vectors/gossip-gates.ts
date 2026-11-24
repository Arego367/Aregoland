/**
 * The gossip gates of a house channel (4929d, card App part `gossip`):
 * written by the web's own `gossip.ts` classes —
 *
 *   * the seen set (the newest 500 ids in first-seen order, one forgotten
 *     again, a hydrate past the limit, objects never equal);
 *   * the ask trigger (the room's baseline never asks; only the step from
 *     alone to not alone, only after a first ask, none while one is pending,
 *     6 s after the last ask; an empty room drops the pending ask; peers
 *     that are no finite number change nothing);
 *   * the backfill throttle (5 s per requester, 8 at once, 512 requesters
 *     remembered with the oldest dropped, a known one keeping its place);
 *   * the forward gate (a whole hop below 3 only; the signature, else the id,
 *     as memory — a replay with a fresh id is caught by its signature; 60
 *     tokens refilled at 6 a second, a clock running back neither refilling
 *     nor freezing; the memory capped at 512) and the origin passed on;
 *   * the receive limiter's counts (an empty queue takes any batch, else
 *     below 1024 messages and 16 MiB, whole or not at all; each processed
 *     message gives its share back, a throwing one as well).
 *
 * Each step records the answer and the gate's state as its getters give it.
 * Since 4929d the gates are the core's; the committed file is the web's
 * behaviour from before (`core/tests/vectors_gossip_gates.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

type Step = { op: string; g?: string; [k: string]: unknown };

export async function build() {
  const env = installEnv('gossip-gates-vectors-4929');
  try {
    const gs = await import('../../../src/app/lib/gossip');
    const T = FIXED_NOW;
    const STEPS: Step[] = [];
    const add = (s: Step) => STEPS.push(s);
    // The seen set.
    add({ op: 'new', g: 's1', kind: 'seen' });
    for (let i = 0; i < 505; i++) add({ op: 'seenAdd', g: 's1', id: `m${i}` });
    for (const id of ['m0', 'm4', 'm5', 'm504', 'zz']) add({ op: 'seenHas', g: 's1', id });
    add({ op: 'seenAdd', g: 's1', id: 'm10' });
    add({ op: 'seenDelete', g: 's1', id: 'm200' });
    add({ op: 'seenDelete', g: 's1', id: 'nope' });
    add({ op: 'seenHas', g: 's1', id: 'm200' });
    add({ op: 'seenAdd', g: 's1', id: 'm200' });
    add({ op: 'seenAdd', g: 's1', id: 'n1' });
    add({ op: 'seenHas', g: 's1', id: 'm6' });
    add({ op: 'seenHas', g: 's1', id: 'm200' });
    add({ op: 'seenAdd', g: 's1', id: 5 });
    add({ op: 'seenHas', g: 's1', id: '5' });
    add({ op: 'seenHas', g: 's1', id: 5 });
    add({ op: 'seenAdd', g: 's1', id: { o: 1 } });
    add({ op: 'seenHas', g: 's1', id: { o: 1 } });
    add({ op: 'new', g: 's2', kind: 'seen' });
    add({ op: 'seenHydrate', g: 's2', ids: Array.from({ length: 520 }, (_, i) => `h${i % 510}`) });
    for (const id of ['h0', 'h9', 'h10', 'h509']) add({ op: 'seenHas', g: 's2', id });
    add({ op: 'seenHydrate', g: 's2', ids: [] });
    // The ask trigger.
    add({ op: 'new', g: 't1', kind: 'trigger' });
    add({ op: 'trigPeer', g: 't1', peers: 2, now: T });
    add({ op: 'trigBaseline', g: 't1', peers: 1 });
    add({ op: 'trigAsked', g: 't1', now: T + 300 });
    add({ op: 'trigPeer', g: 't1', peers: 2, now: T + 1000 });
    add({ op: 'trigPeer', g: 't1', peers: 3, now: T + 1100 });
    add({ op: 'trigMay', g: 't1' });
    add({ op: 'trigPeer', g: 't1', peers: 1, now: T + 2000 });
    add({ op: 'trigPeer', g: 't1', peers: 2, now: T + 9000 });
    add({ op: 'trigPeer', g: 't1', peers: 1, now: T + 9100 });
    add({ op: 'trigMay', g: 't1' });
    add({ op: 'trigPeer', g: 't1', peers: '3', now: T + 9200 });
    add({ op: 'trigPeer', g: 't1', peers: null, now: T + 9300 });
    add({ op: 'trigPeer', g: 't1', peers: 2.9, now: T + 9400 });
    add({ op: 'trigAsked', g: 't1', now: T + 9500 });
    add({ op: 'trigMay', g: 't1' });
    add({ op: 'trigPeer', g: 't1', peers: 0, now: T + 9600 });
    add({ op: 'trigPeer', g: 't1', peers: -4, now: T + 9700 });
    add({ op: 'trigPeer', g: 't1', peers: 5, now: T + 9800 });
    add({ op: 'trigMay', g: 't1' });
    add({ op: 'trigBaseline', g: 't1', peers: 'x' });
    add({ op: 'trigBaseline', g: 't1', peers: 1 });
    add({ op: 'trigPeer', g: 't1', peers: 4, now: T + 30000 });
    // The backfill throttle.
    add({ op: 'new', g: 'b1', kind: 'throttle' });
    add({ op: 'thrAcquire', g: 'b1', id: 'r1', now: T });
    add({ op: 'thrAcquire', g: 'b1', id: 'r1', now: T + 4999 });
    add({ op: 'thrRelease', g: 'b1' });
    add({ op: 'thrAcquire', g: 'b1', id: 'r1', now: T + 5000 });
    for (let i = 0; i < 9; i++) add({ op: 'thrAcquire', g: 'b1', id: `p${i}`, now: T + 6000 });
    for (let i = 0; i < 12; i++) add({ op: 'thrRelease', g: 'b1' });
    for (let i = 0; i < 520; i++) {
      add({ op: 'thrAcquire', g: 'b1', id: `q${i}`, now: T + 7000 + i });
      add({ op: 'thrRelease', g: 'b1' });
    }
    add({ op: 'thrAcquire', g: 'b1', id: 'q0', now: T + 8000 });
    add({ op: 'thrAcquire', g: 'b1', id: 'q519', now: T + 8000 });
    add({ op: 'thrAcquire', g: 'b1', id: 5, now: T + 8001 });
    add({ op: 'thrAcquire', g: 'b1', id: '5', now: T + 8002 });
    add({ op: 'thrAcquire', g: 'b1', id: { o: 1 }, now: T + 8003 });
    add({ op: 'thrAcquire', g: 'b1', id: { o: 1 }, now: T + 8004 });
    // The forward gate.
    add({ op: 'new', g: 'f1', kind: 'forward' });
    for (const hop of [0, 1, 2, 3, -1, 1.5, '1', null, 1e400 === Infinity ? 2.0000001 : 0]) add({ op: 'fwdNext', g: 'f1', msg: { id: `h-${String(hop)}` }, hop, now: T });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'x1', sig: 'SIG1' }, hop: 0, now: T });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'x2', sig: 'SIG1' }, hop: 0, now: T });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'x1' }, hop: 0, now: T });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'x1', sig: '' }, hop: 1, now: T });
    for (let i = 0; i < 60; i++) add({ op: 'fwdNext', g: 'f1', msg: { id: `b${i}` }, hop: 0, now: T + 10 });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'late' }, hop: 0, now: T + 100 });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'late' }, hop: 0, now: T + 300 });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'back' }, hop: 0, now: T - 5000 });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'back2' }, hop: 0, now: T - 4800 });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'back3' }, hop: 0, now: T + 600000 });
    for (let i = 0; i < 520; i++) add({ op: 'fwdNext', g: 'f1', msg: { id: `mem${i}`, sig: `S${i}` }, hop: 2, now: T + 600000 + i * 1000 });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'zz', sig: 'S0' }, hop: 0, now: T + 2000000 });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'zz', sig: 'S519' }, hop: 0, now: T + 2000001 });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'n', sig: 7 }, hop: 0, now: T + 2000002 });
    add({ op: 'fwdNext', g: 'f1', msg: { id: 'n', sig: '7' }, hop: 0, now: T + 2000003 });
    for (const m of [{ id: 'a' }, { id: 'a', sig: 'q' }, { id: 7 }, { sig: { x: 1 } }]) add({ op: 'fwdKey', msg: m });
    for (const raw of ['', 'd', 'e'.repeat(64), 'e'.repeat(65), 'e'.repeat(1 << 20), 5, null]) add({ op: 'origin', raw });
    add({ op: 'origin' });
    // The receive limiter.
    add({ op: 'new', g: 'r1', kind: 'receive' });
    add({ op: 'rx', g: 'r1', sizes: [] });
    add({ op: 'rx', g: 'r1', sizes: [10, 20, 30] });
    add({ op: 'rx', g: 'r1', sizes: [5], fail: [0] });
    add({ op: 'drain', g: 'r1' });
    add({ op: 'rx', g: 'r1', sizes: Array.from({ length: 2000 }, () => 1) });
    add({ op: 'rx', g: 'r1', sizes: [1] });
    add({ op: 'drain', g: 'r1' });
    add({ op: 'rx', g: 'r1', sizes: Array.from({ length: 1000 }, () => 2), fail: [3, 999] });
    add({ op: 'rx', g: 'r1', sizes: Array.from({ length: 24 }, () => 2) });
    add({ op: 'rx', g: 'r1', sizes: [1] });
    add({ op: 'drain', g: 'r1' });
    add({ op: 'rx', g: 'r1', sizes: [16 * 1024 * 1024 + 1] });
    add({ op: 'rx', g: 'r1', sizes: [1] });
    add({ op: 'drain', g: 'r1' });
    add({ op: 'rx', g: 'r1', sizes: [8 * 1024 * 1024] });
    add({ op: 'rx', g: 'r1', sizes: [8 * 1024 * 1024] });
    add({ op: 'rx', g: 'r1', sizes: [1] });
    add({ op: 'drain', g: 'r1' });
    add({ op: 'rx', g: 'r1', sizes: [0.1, 0.2, 0.3] });
    add({ op: 'drain', g: 'r1' });

    const gates: Record<string, any> = {};
    const kinds: Record<string, string> = {};
    const state = (name: string | undefined) => {
      if (!name) return null;
      const x = gates[name];
      switch (kinds[name]) {
        case 'seen': return null;
        case 'trigger': return { othersPresent: x.othersPresent, askPending: x.askPending };
        case 'throttle': return { pending: x.pending, trackedPeers: x.trackedPeers };
        case 'forward': return { tokensLeft: x.tokensLeft, remembered: x.remembered };
        case 'receive': return { pending: x.pending, pendingBytes: x.pendingBytes };
      }
      return null;
    };
    const steps = [];
    for (const s of STEPS) {
      const a = s as Record<string, any>;
      const x = a.g ? gates[a.g] : null;
      let out: unknown;
      switch (s.op) {
        case 'new': {
          const C = { seen: gs.SeenSet, trigger: gs.DigestTrigger, throttle: gs.BackfillThrottle, forward: gs.GossipForwardGate, receive: gs.BackfillReceiveLimiter }[a.kind as string]!;
          gates[a.g] = new (C as any)();
          kinds[a.g] = a.kind;
          break;
        }
        case 'seenAdd': out = x.add(a.id); break;
        case 'seenHas': out = x.has(a.id); break;
        case 'seenDelete': out = x.delete(a.id); break;
        case 'seenHydrate': out = x.hydrate(a.ids); break;
        case 'trigBaseline': out = x.noteRoomBaseline(a.peers); break;
        case 'trigPeer': out = x.notePeerChange(a.peers, a.now); break;
        case 'trigMay': out = x.mayAskNow(); break;
        case 'trigAsked': out = x.noteAsked(a.now); break;
        case 'thrAcquire': out = x.tryAcquire(a.id, a.now); break;
        case 'thrRelease': out = x.release(); break;
        case 'fwdNext': out = x.nextForwardHop(a.msg, a.hop, a.now); break;
        case 'fwdKey': out = gs.gossipForwardKey(a.msg); break;
        case 'origin': out = gs.sanitizeOriginPeerId(a.raw); break;
        case 'rx': {
          const fail = new Set<number>(a.fail ?? []);
          const items = (a.sizes as number[]).map((size, i) => ({ size, i }));
          out = x.enqueue(items, (it: { size: number }) => it.size, async (it: { i: number }) => { if (fail.has(it.i)) throw new Error('broken'); });
          break;
        }
        case 'drain': for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); break;
        default: throw new Error(`gossip-gates: unknown op ${s.op}`);
      }
      steps.push({ args: JSON.stringify(s), out: JSON.stringify({ v: out }), state: JSON.stringify(state(a.g)) });
    }
    return { about: 'the gossip gates of a house channel (4929d, card App part `gossip`)', steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const outs = (op: string) => doc.steps.filter((s) => s.args.startsWith(`{"op":"${op}"`)).map((s) => s.out);
  if (!outs('thrAcquire').includes('{"v":false}')) bad.push('gossip-gates: the throttle never said no');
  if (!outs('fwdNext').includes('{"v":null}') || !outs('fwdNext').includes('{"v":3}')) bad.push('gossip-gates: the forward gate never both passed and held');
  if (!outs('rx').includes('{"v":false}')) bad.push('gossip-gates: the receive limiter never refused a batch');
  if (!outs('trigPeer').some((o) => /"v":\d/.test(o))) bad.push('gossip-gates: the trigger never asked again');
  return bad;
}
