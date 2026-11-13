/**
 * The resend door and the ask before a resend (4454w, card 0 part
 * `delivery`): written by the web's own `delivery-resend.ts` and
 * `delivery-ask.ts` —
 *
 *   * `resendFromQueue` over every kind of row, both ways (queue, delta), the
 *     queue's counter (none, 0, 1, 3), with and without a receipt id, a line
 *     that takes, refuses or throws, a callback that never presents the
 *     Ausweis and one whose way is refused for sending without it: whether it is held as not due, whether the callback runs, the
 *     attempt and the receipt expectation it reports to the probe, whether
 *     the probe names the unused Ausweis (only on a refusal, 4540c), and how long the entry waits after
 *     it (the send record it left, read through `resendDueInMs`);
 *   * `collectAskItems` over registered sources: which waiting entries are
 *     asked about (the row's `ask` column, each id once, not asked recently,
 *     at most `ASK_MAX_ITEMS`), with the ids asked recently named per case.
 *
 * The clock is set per step. Since 4454w both are adapters over the core;
 * the committed file is the web's behaviour from before
 * (`core/tests/vectors_delivery_resend.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const ME = 'AL-ME-0001';
const T0 = FIXED_NOW;

type Way = 'take' | 'refuse' | 'throw' | 'unused' | 'stranger';
type Resend = { kind: string; peer: string; receipt: string | null; unacked: number | null; via: 'queue' | 'delta'; way: Way; at: number };

/** The kinds the grid walks — every row of the table. */
function resendSteps(kinds: string[]): Resend[] {
  const steps: Resend[] = [];
  let t = 0;
  let n = 0;
  for (const kind of kinds) {
    // the plain cases: each on a fresh entry
    for (const via of ['queue', 'delta'] as const) {
      for (const unacked of via === 'queue' ? [null, 0, 1, 3] : [null, 2]) {
        for (const receipt of [null, `r${n++}`]) {
          for (const way of ['take', 'refuse'] as const) {
            steps.push({ kind, peer: 'AL-PEER-0002', receipt, unacked, via, way, at: (t += 7) });
          }
        }
      }
    }
    // one entry knocking again: right after, inside and past its spacing
    const r = `k${n++}`;
    for (const [unacked, dt] of [[0, 1], [1, 1_000], [1, 29_000], [1, 2_000], [2, 60_000], [2, 1]] as const) {
      steps.push({ kind, peer: 'AL-PEER-0003', receipt: r, unacked, via: 'queue', way: 'take', at: (t += dt) });
    }
    steps.push({ kind, peer: 'AL-PEER-0003', receipt: r, unacked: null, via: 'delta', way: 'take', at: (t += 1) });
    steps.push({ kind, peer: 'AL-PEER-0004', receipt: `x${n++}`, unacked: 0, via: 'queue', way: 'throw', at: (t += 1) });
    steps.push({ kind, peer: 'AL-PEER-0004', receipt: `u${n++}`, unacked: 0, via: 'queue', way: 'unused', at: (t += 1) });
    // 4540c: a way that sends with the plain room string is refused — only
    // that names the unused Ausweis; `unused` alone (no line) does not.
    steps.push({ kind, peer: 'AL-PEER-0004', receipt: `s${n++}`, unacked: 0, via: 'queue', way: 'stranger', at: (t += 1) });
  }
  return steps;
}

type Cand = { kind: string | null; id: unknown };
const ASK_CASES: Array<{ name: string; sources: Cand[][]; recent: string[] }> = [
  { name: 'nothing', sources: [], recent: [] },
  {
    name: 'rows decide',
    sources: [[
      { kind: 'message', id: 'm1' }, { kind: 'file', id: 'f1' }, { kind: 'task', id: 'ob-1' }, { kind: 'call', id: 'c1' },
      { kind: 'group-message', id: 'g1' }, { kind: 'calendar', id: 'ob-2' }, { kind: 'space-leave', id: 's1' }, { kind: null, id: 'n1' },
    ]],
    recent: [],
  },
  {
    name: 'each id once across sources',
    sources: [[{ kind: 'message', id: 'm1' }, { kind: 'message', id: 'm1' }], [{ kind: 'task', id: 'm1' }, { kind: 'task', id: 'ob-9' }]],
    recent: [],
  },
  {
    name: 'asked recently',
    sources: [[{ kind: 'message', id: 'm1' }, { kind: 'message', id: 'm2' }, { kind: 'file', id: 'f3' }]],
    recent: ['m2', 'f3'],
  },
  {
    name: 'odd ids',
    sources: [[{ kind: 'message', id: '' }, { kind: 'message', id: 7 }, { kind: 'message', id: null }, { kind: 'message', id: 'ok' }]],
    recent: [],
  },
  {
    name: 'the cap',
    sources: [
      Array.from({ length: 150 }, (_, i) => ({ kind: 'message', id: `m${i}` })),
      Array.from({ length: 150 }, (_, i) => ({ kind: 'task', id: `ob-${i}` })),
    ],
    recent: ['m3'],
  },
];

export async function build() {
  const env = installEnv('delivery-resend-vectors-4454');
  const g = globalThis as Record<string, any>;
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  try {
    g.Date = ClockDate;
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const diag = await import('../../../src/app/lib/diagnostics');
    const { PROBE_TEXT: T } = await import('../../../src/app/lib/delivery-diag');
    const { DELIVERY_RULES } = await import('../../../src/app/lib/delivery-pipeline');
    const { resendFromQueue } = await import('../../../src/app/lib/delivery-resend');
    const { resendDueInMs } = await import('../../../src/app/lib/resend-spacing');
    const { admitSendRoom } = await import('../../../src/app/lib/send-room');
    const ask = await import('../../../src/app/lib/delivery-ask');
    const cd = await import('../../../src/app/lib/contact-delivery');
    diag.setProbeEnabled('delivery', true);

    const settle = () => new Promise((r) => setImmediate(r));
    const kinds = Object.keys(DELIVERY_RULES).sort();
    const resend = [];
    for (const s of resendSteps(kinds)) {
      clock = T0 + s.at;
      diag.clearProbe('delivery');
      const roomId = `${ME}:${s.peer}`;
      let calls = 0;
      let result: unknown;
      try {
        result = await resendFromQueue(
          { kind: s.kind as never, roomId, receipt: s.receipt, unackedBefore: s.unacked, via: s.via },
          async (room) => {
            calls++;
            if (s.way === 'throw') throw new Error('broken line');
            if (s.way === 'stranger') admitSendRoom(roomId, roomId, [s.kind] as never);
            else if (s.way !== 'unused') admitSendRoom(room, roomId, [s.kind] as never);
            return s.way === 'take';
          },
        );
      } catch {
        result = 'threw';
      }
      for (let i = 0; i < 5; i++) await settle();
      const line = diag.getProbeText('delivery', 'x').split('\n').find((l) => l.includes(`${T.resend} #`)) ?? null;
      const attempt = line ? (line.match(new RegExp(`${T.resendAttempt} (\\d+|\\?)`))?.[1] ?? null) : null;
      const expectation = !line ? null : line.includes(T.receiptExpected) ? 'yes' : line.includes(T.receiptSortNo) ? 'sort-no' : 'none';
      const dueIn = s.unacked === null ? null : resendDueInMs(s.kind as never, roomId, s.receipt, s.unacked);
      const dueInNext = resendDueInMs(s.kind as never, roomId, s.receipt, (s.unacked ?? 0) + 1);
      resend.push({
        args: JSON.stringify(s),
        result,
        calls,
        noted: line !== null,
        attempt,
        expectation,
        ticketUnused: line ? line.includes(T.ticketUnused) : null,
        dueIn,
        dueInNext,
      });
    }

    const asks = [];
    let caseNo = 0;
    for (const c of ASK_CASES) {
      clock = T0 + 10_000_000 + caseNo * 1_000_000;
      const roomId = `${ME}:AL-ASK-${String(caseNo++).padStart(4, '0')}`;
      if (c.recent.length) {
        // An ask still open marks its ids as asked (an unanswered one would take the mark back).
        cd.beginHaveAsk(roomId, c.recent.map((id) => ({ k: 'msg' as const, id })));
      }
      c.sources.forEach((list, i) => ask.registerAskSource(`vec-${caseNo}-${i}`, (room) => (room === roomId ? (list as never) : [])));
      const items = await ask.collectAskItems(roomId);
      asks.push({ name: c.name, sources: JSON.stringify(c.sources), recent: c.recent, items });
    }
    return { about: 'the resend door and the ask before a resend (4454w, card 0 part `delivery`): gate, attempt, receipt expectation, send record; ask items', me: ME, resend, asks };
  } finally {
    g.Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.resend.some((s) => s.result === 'not-due')) bad.push('delivery-resend: no resend was ever held as not due');
  if (!doc.asks.some((a) => a.items.length === 200)) bad.push('delivery-resend: the ask cap was never reached');
  return bad;
}
