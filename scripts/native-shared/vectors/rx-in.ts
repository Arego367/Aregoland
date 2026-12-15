/**
 * The live line's inbound receipts (4931f; `src/app/lib/p2p-manager.ts`, the
 * `msg_ack`, `pkt_ack`, `delivery_have_request` and `delivery_have` branches
 * of `handleFrame`, `takeReceipts`, `armDeliveryAck`, `awaitDeliverySpread`;
 * 448ag/802/1758/1816/1818): what a receipt frame settles (both `msg_ack`
 * shapes, `spreads` only when exactly `true`, a `pkt_ack` list, frames that
 * do not parse or have another shape), when the ask before a resend is
 * answered (the inner `_t`, a `pid` of at most 64 units, a pair room, items)
 * and what an answer to it settles; and the alarms and spread waiters by
 * their key (a receipt settles exactly the alarm and the waiter of its
 * line's room and id; a second waiter on a key gets its „no" at once).
 *
 * `handleFrame` runs on the real manager's prototype with the frame already
 * opened; what it settles is recorded where it lands (`takeReceipts`,
 * `sendDeliveryHave`); the alarms run on a played clock. Replayed by the core
 * in `core/tests/vectors_rx_in.rs`; written from HEAD's web file and through
 * the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';

export async function build() {
  const env = installEnv('rx-in-4931f');
  const g = globalThis as Record<string, unknown>;
  const realDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    const M = await import('../../../src/app/lib/p2p-manager');
    const D = await import('../../../src/app/lib/contact-delivery');
    const steps: Array<Record<string, unknown>> = [];
    let n = 0;
    const room = () => [ME, `c${String(++n).padStart(23, '0')}`].sort().join(':');

    const frame = async (name: string, t: string, text: string, r = room(), before?: () => void) => {
      const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
      const took: unknown[] = [];
      const sent: unknown[] = [];
      m.registerStartBuffer = () => undefined;
      m.takeReceipts = async (_r: string, msgIds: string[], packetIds: string[], via: string, spreads?: boolean) => { took.push({ msgIds, packetIds, via, spreads: spreads ?? null }); };
      m.sendDeliveryHave = async (_r: string, pid: string, have: unknown) => { sent.push({ pid, have }); };
      before?.();
      let threw: string | null = null;
      try {
        await (m.handleFrame as (c: unknown, d: unknown, o: unknown) => Promise<void>).call(m, { roomId: r, destroyed: false }, null, { text, innerMsg: { t } });
      } catch (e) { threw = (e as Error).name; }
      steps.push({ name, fn: 'frame', t, text, room: r, took: J(took), sent: J(sent), threw });
    };

    // ── msg_ack, both shapes ───────────────────────────────────────────────
    const acks: unknown[] = [
      ['m1'], ['m1', 'm2'], [], { ids: ['m1'], spreads: true }, { ids: ['m1'], spreads: false }, { ids: ['m1'], spreads: 'true' },
      { ids: ['m1'], spreads: 1 }, { ids: ['m1'] }, { ids: 'm1', spreads: true }, { spreads: true }, null, 5, 'm1', { ids: [], spreads: true },
      { ids: ['m1', 7, null], spreads: true }, [1, { a: 1 }], { ids: ['ü', 'x'.repeat(300)], spreads: true, extra: 1 },
    ];
    for (const a of acks) await frame(`msg_ack ${J(a)}`, 'msg_ack', JSON.stringify(a));
    await frame('msg_ack that does not parse', 'msg_ack', '[kaputt');
    // ── pkt_ack ────────────────────────────────────────────────────────────
    const pkts: unknown[] = [['o1'], ['o1', 'o2'], [], { ids: ['o1'] }, null, 'o1', [5, null]];
    for (const p of pkts) await frame(`pkt_ack ${J(p)}`, 'pkt_ack', JSON.stringify(p));
    await frame('pkt_ack that does not parse', 'pkt_ack', '{');
    // ── the ask before a resend ────────────────────────────────────────────
    const item = { k: 'msg', id: 'm1' };
    const asks: Array<[string, unknown, string?]> = [
      ['a good ask', { _t: 'delivery_have_request', pid: 'p1', items: [item] }],
      ['another inner type', { _t: 'group_msg', pid: 'p1', items: [item] }],
      ['no inner type', { pid: 'p1', items: [item] }],
      ['a pid of 64', { _t: 'delivery_have_request', pid: 'p'.repeat(64), items: [item] }],
      ['a pid of 65', { _t: 'delivery_have_request', pid: 'p'.repeat(65), items: [item] }],
      ['an empty pid', { _t: 'delivery_have_request', pid: '', items: [item] }],
      ['a number pid', { _t: 'delivery_have_request', pid: 7, items: [item] }],
      ['no items', { _t: 'delivery_have_request', pid: 'p1' }],
      ['empty items', { _t: 'delivery_have_request', pid: 'p1', items: [] }],
      ['items of junk', { _t: 'delivery_have_request', pid: 'p1', items: [5, 'x', null] }],
      ['items null', { _t: 'delivery_have_request', pid: 'p1', items: null }],
      ['on a group room', { _t: 'delivery_have_request', pid: 'p1', items: [item] }, 'group-abc'],
      ['null', null],
    ];
    for (const [name, a, r] of asks) await frame(`ask: ${name}`, 'delivery_have_request', JSON.stringify(a), r);
    {
      const r = room();
      D.recordIssuedAcks(r, ['m1']);
      await frame('ask: an id acknowledged here', 'delivery_have_request', JSON.stringify({ _t: 'delivery_have_request', pid: 'p3', items: [item, { k: 'pkt', id: 'o4' }] }), r);
    }
    const twice = room();
    await frame('ask: once', 'delivery_have_request', JSON.stringify({ _t: 'delivery_have_request', pid: 'p1', items: [item] }), twice);
    await frame('ask: again at once', 'delivery_have_request', JSON.stringify({ _t: 'delivery_have_request', pid: 'p2', items: [item] }), twice);
    // ── the answer to my ask ───────────────────────────────────────────────
    const answers: Array<[string, unknown]> = [
      ['an answer', { _t: 'delivery_have', pid: 'p1', have: ['m1'] }],
      ['another inner type', { _t: 'delivery_have_request', pid: 'p1', have: ['m1'] }],
      ['no pid', { _t: 'delivery_have', have: ['m1'] }],
      ['no have', { _t: 'delivery_have', pid: 'p1' }],
      ['null', null],
    ];
    for (const [name, a] of answers) {
      await frame(`answer: ${name}`, 'delivery_have', JSON.stringify(a), room());
    }
    // An answer to an ask this device really made: the pid it stored.
    {
      const r = room();
      let pid: string | null = null;
      pid = D.beginHaveAsk(r, [{ k: 'msg', id: 'm9' }, { k: 'pkt', id: 'o9' }]).pid;
      steps.push({ name: 'answer: own ask made', fn: 'note', made: pid !== null });
      if (pid) {
        await frame('answer: to my own ask', 'delivery_have', JSON.stringify({ _t: 'delivery_have', pid, have: ['m9'] }), r);
        await frame('answer: to my own ask, a packet and a foreign id', 'delivery_have', JSON.stringify({ _t: 'delivery_have', pid, have: ['o9', 'zz'] }), r);
      }
    }

    // ── alarms and spread waiters by their key ─────────────────────────────
    const realSet = globalThis.setTimeout;
    const realClear = globalThis.clearTimeout;
    const timers = new Map<number, { fn: () => void; ms: number }>();
    let nextTimer = 1;
    (globalThis as Record<string, unknown>).setTimeout = (fn: () => void, ms: number) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id; };
    (globalThis as Record<string, unknown>).clearTimeout = (id: number) => { timers.delete(id); };
    try {
      const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
      const run = async (name: string, script: (m: Record<string, unknown>, log: unknown[]) => Promise<void>) => {
        timers.clear();
        const m = Object.create(M.P2PManager.prototype) as Record<string, unknown>;
        m.pendingDeliveryAcks = new Map(); m.nestOnSilence = new Map();
        m.spreadWaiters = new Map();
        m.peerForRoom = (r: string) => (r.includes(':') ? r.split(':').find((p) => p !== ME) ?? null : null);
        const log: unknown[] = [];
        m.deliveryAckTimeoutCb = (r: string, id: string, peer: string) => log.push(['woken', r, id, peer]);
        m.deliveryAckCb = async (r: string, ids: string[]) => { log.push(['delivered', r, ids]); };
        m.packetAckCb = async (r: string, ids: string[]) => { log.push(['packets', r, ids]); };
        await script(m, log);
        await flush();
        log.push(['alarms', [...(m.pendingDeliveryAcks as Map<string, unknown>).keys()]]);
        log.push(['waiters', [...(m.spreadWaiters as Map<string, unknown>).keys()]]);
        log.push(['timers', [...timers.values()].map((t) => t.ms)]);
        steps.push({ name, fn: 'keys', log: J(log) });
      };
      const A = `${ME}:b2b2b2b2b2b2b2b2b2b2b2b2`.split(':').sort().join(':');
      const B = `${ME}:c3c3c3c3c3c3c3c3c3c3c3c3`.split(':').sort().join(':');
      const arm = (m: Record<string, unknown>, r: string, id: string, ms?: number) => (m.armDeliveryAck as (r: string, i: string, t?: number) => void).call(m, r, id, ms);
      const wait = (m: Record<string, unknown>, r: string, id: string, ms?: number) => (m.awaitDeliverySpread as (r: string, i: string, t?: number) => Promise<boolean>).call(m, r, id, ms);
      const take = (m: Record<string, unknown>, r: string, ids: string[], pk: string[], via: string, spreads?: boolean) => (m.takeReceipts as (r: string, a: string[], b: string[], v: string, s?: boolean) => Promise<void>).call(m, r, ids, pk, via, spreads);
      await run('one alarm, its receipt', async (m) => { arm(m, A, 'm1'); await take(m, A, ['m1'], [], 'ack'); });
      await run('the same id on two lines', async (m) => { arm(m, A, 'm1'); arm(m, B, 'm1'); await take(m, A, ['m1'], [], 'ack'); });
      await run('an alarm rings', async (m) => { arm(m, A, 'm1', 6000); for (const t of [...timers.values()]) t.fn(); });
      await run('armed twice', async (m) => { arm(m, A, 'm1'); arm(m, A, 'm1', 30000); });
      await run('no peer for the room', async (m) => { arm(m, 'group-abc', 'm1'); });
      await run('a waiter and its spread receipt', async (m, log) => { const p = wait(m, A, 'm1'); await take(m, A, ['m1'], [], 'ack', true); log.push(['spread', await p]); });
      await run('a waiter and a bare receipt', async (m, log) => { const p = wait(m, A, 'm1'); await take(m, A, ['m1'], [], 'ack'); log.push(['spread', await p]); });
      await run('a second waiter on the key', async (m, log) => { const p = wait(m, A, 'm1'); const q = wait(m, A, 'm1'); log.push(['second', await q]); await take(m, A, ['m1'], [], 'ack', true); log.push(['first', await p]); });
      await run('a waiter on another line', async (m, log) => { const p = wait(m, B, 'm1'); await take(m, A, ['m1'], [], 'ack', true); for (const t of [...timers.values()]) t.fn(); log.push(['other', await p]); });
      await run('packets only', async (m) => { arm(m, A, 'o1'); await take(m, A, [], ['o1'], 'ask'); });
      await run('nothing', async (m) => { await take(m, A, [], [], 'ack'); });
      await run('an id with a bar', async (m) => { arm(m, A, 'x|y'); await take(m, A, ['x|y'], [], 'ack'); });
    } finally {
      (globalThis as Record<string, unknown>).setTimeout = realSet;
      (globalThis as Record<string, unknown>).clearTimeout = realClear;
    }
    return { note: 'the live line\'s inbound receipts (4931f): each receipt frame opened on the real manager and what it settled; alarms and spread waiters by their key on a played clock.', steps };
  } finally {
    g.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; took?: string; sent?: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`rx-in: no step where ${what}`); };
  any('a spread receipt was taken', steps.some((s) => s.fn === 'frame' && (s.took ?? '').includes('"spreads":true')));
  any('an ask was answered', steps.some((s) => s.fn === 'frame' && s.sent !== '[]'));
  if (steps.length < 50) problems.push(`rx-in: only ${steps.length} steps`);
  return problems;
}
