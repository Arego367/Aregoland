/**
 * The sending ledger beyond `delivery-store.json` (4454p, card 0 part
 * `delivery`): written by the web's own `sending-ledger.ts` —
 *
 *   * the write-behind (3858): what the store holds after each change of a
 *     burst WITHOUT a flush, when the waiting list is stored, and what
 *     happens when the stored text moved on meanwhile (another tab);
 *   * `adoptIdentityLedger` (3301 H4c): a further identity's records tagged
 *     `<target>@<identity>` and merged, the forms it refuses;
 *   * `dropSendingRecords` (3644v): what goes, what is announced to the other
 *     own devices (only the records that travel);
 *   * `mergeSendingRecords` and `endedTargetsOf` over pairs of records;
 *   * the change events (`SENDING_LEDGER_CHANGED`) and the device-sync
 *     changes of every step.
 *
 * The clock is set per step; timers are a stand-in the steps fire by hand.
 * Since 4454p these functions are adapters over the core; the committed file
 * is the web's behaviour from before (`core/tests/vectors_sending_ledger.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const KEY = 'aregoland_sending_ledger';
const P2 = 'AL-PEER-0002';
const P3 = 'AL-PEER-0003';
const T0 = FIXED_NOW;

type Step = Record<string, unknown> & { op: string; now: number };

const SCENARIOS: Array<{ name: string; steps: Step[] }> = [
  {
    name: 'write-behind',
    steps: [
      { op: 'parked', now: T0, id: 'chat:m1', target: P2, receipt: 'm1' },
      { op: 'parked', now: T0 + 1, id: 'chat:m1', target: P3, receipt: 'm1' },
      { op: 'reached', now: T0 + 2, id: 'chat:m1', target: P2, receipt: 'm1' },
      { op: 'read', now: T0 + 3, id: 'chat:m1' },
      { op: 'timer', now: T0 + 2_000 },
      { op: 'parked', now: T0 + 3_000, id: 'invite:e1', target: P2, receipt: 'ob-1' },
      { op: 'foreign', now: T0 + 3_001, text: '[]' },
      { op: 'read', now: T0 + 3_002, id: 'invite:e1' },
      { op: 'timer', now: T0 + 5_000 },
      { op: 'parked', now: T0 + 6_000, id: 'invite:e2', target: P3, receipt: 'ob-2' },
      { op: 'flush', now: T0 + 6_001 },
      { op: 'flush', now: T0 + 6_002 },
      { op: 'ended', now: T0 + 7_000, target: P3, receipt: 'ob-2' },
      { op: 'timer', now: T0 + 9_000 },
    ],
  },
  {
    name: 'adopt',
    steps: [
      { op: 'parked', now: T0, id: 'chat:m1', target: P2, receipt: 'm1' },
      { op: 'flush', now: T0 },
      { op: 'adopt', now: T0 + 1, identity: '', raw: [] },
      { op: 'adopt', now: T0 + 2, identity: 'AL-ID-1', raw: 'nope' },
      { op: 'adopt', now: T0 + 3, identity: 'AL-ID-1', raw: [
        { id: 'chat:m1', parked: { [P3]: 'm1' }, reached: { [P3]: 'm1' }, updatedAt: '2026-10-21T13:00:00.000Z' },
        { id: 'chat:m2', parked: { [P2]: 'm2', 'X@AL-OTHER': 'm2' }, reached: {}, ended: { [P2]: 'm2' }, updatedAt: '2026-10-21T11:00:00.000Z' },
        { id: 'bad', parked: 'x' },
        { id: 'chat:m2', parked: { [P3]: 'm2b' }, reached: {}, updatedAt: '2026-10-21T14:00:00.000Z' },
      ] },
      { op: 'flush', now: T0 + 4 },
      { op: 'pot', now: T0 + 4 },
    ],
  },
  {
    name: 'drop',
    steps: [
      { op: 'parked', now: T0, id: 'chat:m1', target: P2, receipt: 'm1' },
      { op: 'parked', now: T0 + 1, id: 'chat:m2', target: `${P2}@AL-ID-1`, receipt: 'm2' },
      { op: 'parked', now: T0 + 2, id: 'chat:m3', target: P3, receipt: 'm3' },
      { op: 'flush', now: T0 + 2 },
      { op: 'drop', now: T0 + 3, ids: [] },
      { op: 'drop', now: T0 + 4, ids: ['chat:none'] },
      { op: 'drop', now: T0 + 5, ids: ['chat:m1', 'chat:m2', 'chat:m1', 'chat:none'] },
      { op: 'flush', now: T0 + 5 },
    ],
  },
];

const r = (id: string, parked: Record<string, string>, reached: Record<string, string>, extra: Record<string, unknown> = {}) => ({ id, parked, reached, ...extra });
const MERGES: Array<[unknown, unknown]> = [
  [r('a', { [P2]: 'x' }, {}, { updatedAt: '2026-10-21T12:00:00.000Z' }), r('a', { [P3]: 'y' }, { [P3]: 'y' }, { updatedAt: '2026-10-21T13:00:00.000Z' })],
  [r('a', { [P2]: 'x' }, { [P2]: 'x' }, { updatedAt: '2026-10-21T14:00:00.000Z' }), r('a', { [P2]: 'z' }, {}, { updatedAt: '2026-10-21T13:00:00.000Z' })],
  [r('a', { [P2]: 'x' }, {}, { ended: { [P2]: 'x' }, updatedAt: '2026-10-21T12:00:00.000Z' }), r('a', { [P2]: 'x' }, { [P2]: 'x' }, { updatedAt: '2026-10-21T13:00:00.000Z' })],
  [r('a', { [P2]: 'x' }, {}, { done: true, updatedAt: '2026-10-21T12:00:00.000Z' }), r('a', { [P2]: 'x' }, {}, { updatedAt: '2026-10-21T13:00:00.000Z' })],
  [r('a', {}, {}, {}), r('a', { [P3]: 'q' }, { [P2]: 'old' }, { ended: { [P3]: 'q' } })],
  [r('a', { [P2]: 'x', [P3]: 'y' }, {}, { ended: { [P3]: 'y' }, updatedAt: 'not a date' }), r('a', { [P2]: 'x' }, {}, { ended: { [P2]: 'x' }, updatedAt: '2026-10-21T13:00:00.000Z' })],
];
const ENDED: unknown[] = [
  null,
  r('a', { [P2]: 'x' }, {}),
  r('a', { [P2]: 'x', [P3]: 'y' }, { [P3]: 'y' }, { ended: { [P2]: 'x', [P3]: 'y' } }),
  r('a', { [P2]: 'z' }, {}, { ended: { [P2]: 'x' } }),
];

export async function build() {
  const env = installEnv('sending-ledger-vectors-4454');
  const g = globalThis as Record<string, any>;
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realSet = g.setTimeout;
  const realClear = g.clearTimeout;
  try {
    g.Date = ClockDate;
    let events = 0;
    const realDispatch = g.window?.dispatchEvent;
    const win = (g.window ?? g) as Record<string, any>;
    const timers = new Map<number, () => void>();
    let nextTimer = 1;
    g.setTimeout = (fn: () => void) => { const h = nextTimer++; timers.set(h, fn); return { h, unref() {} }; };
    g.clearTimeout = (t: { h?: number } | undefined) => { if (t?.h) timers.delete(t.h); };
    const origDispatch = win.dispatchEvent?.bind(win);
    win.dispatchEvent = (e: Event) => { if (e.type === 'aregoland-sending-ledger-changed') events++; return origDispatch ? origDispatch(e) : true; };

    const engine = await import('../../../src/app/lib/sync-engine');
    void engine;
    const ds = await import('../../../src/app/lib/device-sync');
    let announced: Array<[string, string, string, string | null]> = [];
    const mgr = ds.getDeviceSync() as unknown as { broadcast(ev: Record<string, unknown>): Promise<void> };
    mgr.broadcast = async (ev) => { announced.push([String(ev.op), String(ev.pot), String(ev.id), ev.op === 'upsert' ? JSON.stringify(ev.item) : null]); };
    const l = await import('../../../src/app/lib/sending-ledger');
    const N = (await import('../../../src/app/lib/delivery-rest-rules')).deliveryNumbers(); // 5987i: the core's numbers
    l.initSendingLedgerSync();

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      l.flushSendingLedger();
      timers.clear();
      const steps = [];
      for (const s of sc.steps) {
        clock = s.now;
        announced = [];
        events = 0;
        const a = s as Record<string, any>;
        let result: unknown = null;
        switch (s.op) {
          case 'parked': l.noteSendingParked(a.id, a.target, a.receipt); break;
          case 'reached': l.noteSendingReached(a.id, a.target, a.receipt); break;
          case 'ended': result = l.noteSendingEnded(a.target, a.receipt); break;
          case 'read': result = JSON.stringify(l.readSending(a.id)); break;
          case 'flush': l.flushSendingLedger(); break;
          case 'timer': { const due = [...timers.values()]; timers.clear(); for (const f of due) f(); result = due.length; break; }
          case 'foreign': localStorage.setItem(KEY, a.text); break;
          case 'adopt': result = l.adoptIdentityLedger(a.raw, a.identity); break;
          case 'drop': result = l.dropSendingRecords(a.ids); break;
          case 'pot': result = JSON.stringify(l.sendingLedgerPot.readState()); break;
          default: throw new Error(`sending-ledger: unknown op ${s.op}`);
        }
        await Promise.resolve();
        steps.push({ op: s.op, args: JSON.stringify(s), result, events, timers: timers.size, sync: announced, stored: localStorage.getItem(KEY) });
      }
      scenarios.push({ name: sc.name, steps });
    }
    const merges = MERGES.map(([mine, theirs]) => ({ mine: JSON.stringify(mine), theirs: JSON.stringify(theirs), ret: JSON.stringify(l.mergeSendingRecords(mine as never, theirs as never)) }));
    const ended = ENDED.map((rec) => ({ record: JSON.stringify(rec), ret: JSON.stringify(l.endedTargetsOf(rec as never)) }));
    void realDispatch;
    return { about: 'the sending ledger beyond delivery-store.json (4454p, card 0 part `delivery`): write-behind, adopt, drop, merge, ended targets', saveDelayMs: N.ledgerSaveDelayMs, scenarios, merges, ended };
  } finally {
    g.Date = RealDate;
    g.setTimeout = realSet;
    g.clearTimeout = realClear;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const wb = doc.scenarios.find((s) => s.name === 'write-behind');
  if (!wb || wb.steps[1].stored !== wb.steps[0].stored) bad.push('sending-ledger: the second write of a burst was not held back');
  return bad;
}
