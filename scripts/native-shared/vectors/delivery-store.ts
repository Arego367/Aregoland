/**
 * Delivery-store vectors (N2, 3642l): what the delivery pipeline keeps in the
 * local store and decides, written by the web app's own functions —
 *
 *   * the travelling queue (`src/app/lib/delivery-queue.ts`): enqueue, update,
 *     the attempt counter (write-behind), deadlines, „send again", remove, the
 *     brake, introductions, recognition before delivery, the two pots'
 *     receiving side, forget/prune — the stored texts and the device-sync
 *     changes after every step;
 *   * the sending ledger (`src/app/lib/sending-ledger.ts`): parked, reached,
 *     ended (3644t), the sweep, the pot's merge — the same;
 *   * the ended-order sweep (`src/app/lib/ended-orders.ts`, 3644t);
 *   * the resend spacing (`src/app/lib/resend-spacing.ts`);
 *   * the sending-state fold (`src/app/lib/sending-state.ts`);
 *   * the door (`deliver`, `src/app/lib/delivery-pipeline.ts`): every call the
 *     door makes on its wire, in order, and its outcome, for every kind and a
 *     set of wire behaviours.
 *
 * The clock is set per step (`now`); `new Date()` and `Date.now` read it. The
 * store is the stand-in's (`env.ts`). The core replays the same steps on
 * `transport::delivery` and must write the same bytes
 * (`core/tests/vectors_delivery_store.rs`).
 *
 * Needs a `src/` that holds 3644t (`ended-orders.ts`), i.e. main.
 */
import { FIXED_NOW, installEnv } from './env';

const KEYS = {
  queue: 'aregoland_delivery_queue',
  brake: 'aregoland_delivery_brake',
  intro: 'aregoland_delivery_intro',
  ledger: 'aregoland_sending_ledger',
} as const;

const ME = 'AL-ME-0001';
const P2 = 'AL-PEER-0002';
const P3 = 'AL-PEER-0003';
const SIS = 'AL-SIS-0009';
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;

type Op = Record<string, unknown> & { op: string; now: number };
interface Scenario { name: string; me: string; steps: Op[] }

// ── the clock ────────────────────────────────────────────────────────────────

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

// ── scenarios ────────────────────────────────────────────────────────────────

const msgOrder = (id: string) => ({ msgId: id, text: `hallo ${id}` });

const SCENARIOS: Scenario[] = [
  {
    name: 'park-attempt-cap',
    me: ME,
    steps: [
      { op: 'enqueue', now: T0, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: msgOrder('m1'), tried: 0 },
      { op: 'enqueue', now: T0 + 1, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: msgOrder('m1'), tried: 0 },
      { op: 'enqueue', now: T0 + 2, family: 'text', kind: 'message', target: P3, receipt: 'm1', order: msgOrder('m1'), tried: 2 },
      { op: 'enqueue', now: T0 + 3, family: 'task', kind: 'task', target: P2, receipt: 'ob-x-1', order: { taskId: 't1', groupId: '' }, tried: 0 },
      { op: 'enqueue', now: T0 + 4, family: 'text', kind: null, target: P2, receipt: 'm0', order: msgOrder('m0'), tried: 0 },
      { op: 'enqueue', now: T0 + 5, family: 'text', kind: 'message', target: '', receipt: 'm9', order: {}, tried: 0 },
      { op: 'attempt', now: T0 + 10, target: P2, receipt: 'm1' },
      { op: 'attempt', now: T0 + 11, target: P2, receipt: 'm1' },
      { op: 'attempt', now: T0 + 12, target: P2, receipt: 'nope' },
      { op: 'flush', now: T0 + 13 },
      { op: 'attempt', now: T0 + 20, target: P2, receipt: 'm1' },
      { op: 'update', now: T0 + 21, target: P2, receipt: 'm1', set: { text: 'neu' } },
      { op: 'attempt', now: T0 + 22, target: P3, receipt: 'm1' },
      { op: 'deadlines', now: T0 + 30, target: P3, until: T0 + 30, receipt: 'm1' },
      { op: 'flush', now: T0 + 31 },
      { op: 'resend', now: T0 + 29, target: P3, receipt: 'm1' },
      { op: 'resend', now: T0 + 40, target: P3, receipt: 'm1' },
      { op: 'resend', now: T0 + 41, target: P2, receipt: 'm0' },
      { op: 'load', now: T0 + 42, target: P2 },
      { op: 'targets', now: T0 + 42 },
      { op: 'rooms', now: T0 + 42, family: 'text' },
      { op: 'rooms', now: T0 + 42, family: 'task' },
      { op: 'remove', now: T0 + 50, target: P2, receipts: ['m1', 'zz'] },
      { op: 'remove', now: T0 + 51, target: P2, receipts: ['zz'] },
      { op: 'potState', now: T0 + 52 },
    ],
  },
  {
    name: 'stock-deadlines',
    me: ME,
    steps: [
      { op: 'raw', now: T0, key: KEYS.queue, text: JSON.stringify([
        { id: `${P2}|a`, family: 'text', kind: 'message', target: P2, receipt: 'a', order: {}, queuedAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z', createdBy: ME, attemptsBy: {} },
        { id: `${P2}|b`, family: 'calendar', kind: 'calendar', target: P2, receipt: 'b', order: {}, queuedAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', createdBy: ME, triesUntil: T0 + DAY, attemptsBy: { [ME]: 1 } },
        { id: `${P2}|c`, family: 'text', kind: 'no-such-row', target: P2, receipt: 'c', order: {}, queuedAt: '2026-10-02T00:00:00.000Z', updatedAt: '2026-10-02T00:00:00.000Z', createdBy: ME, attemptsBy: {} },
        { id: 42, target: P2 },
        'junk',
        { id: `${P3}|d`, family: 'text', kind: 'message', target: P3, receipt: 'd', order: {}, queuedAt: '2026-10-03T00:00:00.000Z', updatedAt: '2026-10-03T00:00:00.000Z', createdBy: ME, triesUntil: null, attemptsBy: {} },
      ]) },
      { op: 'load', now: T0, target: P2 },
      { op: 'deadlines', now: T0 + 1, target: P2 },
      { op: 'deadlines', now: T0 + 2, target: P2 },
      { op: 'deadlines', now: T0 + 3, target: P3 },
      { op: 'deadlines', now: T0 + 4, target: P2, until: T0 + 4 },
      { op: 'deadlines', now: T0 + 5, target: P2, until: T0 + 4 },
      { op: 'raw', now: T0 + 6, key: KEYS.queue, text: 'not json' },
      { op: 'load', now: T0 + 6, target: P2 },
      { op: 'enqueue', now: T0 + 7, family: 'text', kind: 'message', target: P2, receipt: 'e', order: {}, tried: 0 },
    ],
  },
  {
    name: 'brake-recognition',
    me: ME,
    steps: [
      { op: 'enqueue', now: T0, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: msgOrder('m1'), tried: 0 },
      { op: 'brake', now: T0 + 1, id: `${P2}|m1` },
      { op: 'upsert', now: T0 + 2, item: { id: `${P2}|m1`, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: msgOrder('m1'), queuedAt: '2026-10-21T12:00:00.000Z', updatedAt: '2026-10-21T12:00:05.000Z', createdBy: ME, triesUntil: T0 + 7 * DAY, attemptsBy: { [SIS]: 2 } } },
      { op: 'brake', now: T0 + 3, id: `${P2}|m1` },
      { op: 'brake', now: T0 + 4, id: `${P2}|m1` },
      { op: 'brake', now: T0 + 3 + 90_000, id: `${P2}|m1` },
      { op: 'upsert', now: T0 + 100_000, item: { id: `${P2}|m1`, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: msgOrder('m1'), updatedAt: '2026-10-21T12:00:04.000Z', createdBy: ME, triesUntil: T0 + 6 * DAY, attemptsBy: { [SIS]: 3, [ME]: 1 }, triedBy: { x: 1 } } },
      { op: 'brake', now: T0 + 100_001, id: `${P2}|m1` },
      { op: 'upsert', now: T0 + 100_002, item: { id: `${P3}|s1`, family: 'text', kind: 'message', target: P3, receipt: 's1', order: msgOrder('s1'), queuedAt: '2026-10-21T12:00:00.000Z', updatedAt: '2026-10-21T12:00:00.000Z', createdBy: SIS, triesUntil: T0 + DAY, triedBy: 5 } },
      { op: 'upsert', now: T0 + 100_003, item: { id: `${P3}|s2`, family: 'text', kind: 'group-message', target: P3, receipt: 's2', order: { groupId: 'g1' }, queuedAt: '2026-10-21T12:00:01.000Z', updatedAt: '2026-10-21T12:00:01.000Z', createdBy: SIS, attemptsBy: {} } },
      { op: 'upsert', now: T0 + 100_004, item: { id: `${P3}|s3`, family: 'text', kind: 'file', target: P3, receipt: 's3', order: {}, queuedAt: '2026-10-21T12:00:02.000Z', updatedAt: '2026-10-21T12:00:02.000Z', createdBy: SIS, attemptsBy: {} } },
      { op: 'upsert', now: T0 + 100_005, item: { id: `${P3}@x|s4`, family: 'text', kind: 'message', target: `${P3}@x`, receipt: 's4', order: {} } },
      { op: 'upsert', now: T0 + 100_006, item: { id: '', family: 'text', target: P3, receipt: 's5' } },
      { op: 'may', now: T0 + 100_007, id: `${P2}|m1`, ack: false },
      { op: 'may', now: T0 + 100_007, id: `${P3}|s1`, ack: false },
      { op: 'introduced', now: T0 + 100_008, target: P3, attested: false },
      { op: 'may', now: T0 + 100_009, id: `${P3}|s1`, ack: false },
      { op: 'introduced', now: T0 + 100_010, target: P3, attested: true },
      { op: 'introduced', now: T0 + 100_011, target: P3, attested: false },
      { op: 'may', now: T0 + 100_012, id: `${P3}|s1`, ack: false },
      { op: 'may', now: T0 + 100_012, id: `${P3}|s2`, ack: true },
      { op: 'may', now: T0 + 100_012, id: `${P3}|s3`, ack: true },
      { op: 'may', now: T0 + 100_012, id: `${P3}|s3`, ack: false },
      { op: 'introUpsert', now: T0 + 100_013, item: { id: P2, attested: false, updatedAt: '2026-10-21T12:00:00.000Z' } },
      { op: 'introUpsert', now: T0 + 100_014, item: { id: P2, attested: false, updatedAt: '2026-10-21T12:00:01.000Z' } },
      { op: 'introUpsert', now: T0 + 100_015, item: { id: P2, attested: true, updatedAt: '2026-10-21T12:00:02.000Z', extra: 1 } },
      { op: 'introUpsert', now: T0 + 100_016, item: { id: P2, attested: true } },
      { op: 'prune', now: T0 + 100_017, connected: [P3] },
      { op: 'introRemove', now: T0 + 100_018, id: P3 },
      { op: 'introRemove', now: T0 + 100_018, id: P3 },
      { op: 'removePot', now: T0 + 100_019, id: `${P3}|s2` },
      { op: 'removePot', now: T0 + 100_019, id: `${P3}|s2` },
      { op: 'introduced', now: T0 + 100_020, target: P3, attested: true },
      { op: 'forget', now: T0 + 100_021, target: P3, keep: ['s3'] },
      { op: 'potState', now: T0 + 100_022 },
    ],
  },
  {
    name: 'merge-rounds',
    me: ME,
    steps: [
      { op: 'enqueue', now: T0, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: msgOrder('m1'), tried: 0 },
      { op: 'attempt', now: T0 + 1, target: P2, receipt: 'm1' },
      { op: 'flush', now: T0 + 2 },
      // a copy one round ahead WITHOUT a deadline: its (missing) deadline wins, a hole stays in place
      { op: 'upsert', now: T0 + 3, item: { id: `${P2}|m1`, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: msgOrder('m1'), updatedAt: '2026-10-21T11:00:00.000Z', createdBy: ME, attemptsBy: { [SIS]: 1 }, round: 1 } },
      { op: 'deadlines', now: T0 + 4, target: P2 },
      // same round: min deadline, max counters
      { op: 'upsert', now: T0 + 5, item: { id: `${P2}|m1`, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: { msgId: 'm1', text: 'x' }, updatedAt: '2026-10-21T13:00:00.000Z', createdBy: ME, triesUntil: T0 + 3, attemptsBy: { [SIS]: 4, [ME]: 0 }, round: 1 } },
      // an older round loses entirely
      { op: 'upsert', now: T0 + 6, item: { id: `${P2}|m1`, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: {}, updatedAt: '2026-10-21T14:00:00.000Z', createdBy: ME, triesUntil: T0 + 999, attemptsBy: { [SIS]: 9 } } },
      { op: 'resend', now: T0 + 7, target: P2, receipt: 'm1' },
      { op: 'resend', now: T0 + 8, target: P2, receipt: 'm1' },
      { op: 'potState', now: T0 + 9 },
    ],
  },
  {
    name: 'write-behind',
    me: ME,
    steps: [
      { op: 'enqueue', now: T0, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: msgOrder('m1'), tried: 0 },
      { op: 'enqueue', now: T0 + 1, family: 'text', kind: 'message', target: P2, receipt: 'm2', order: msgOrder('m2'), tried: 0 },
      { op: 'attempt', now: T0 + 2, target: P2, receipt: 'm1' },
      { op: 'load', now: T0 + 3, target: P2 },
      // another write while the counter waits: it carries the counter with it
      { op: 'enqueue', now: T0 + 4, family: 'text', kind: 'message', target: P2, receipt: 'm3', order: msgOrder('m3'), tried: 0 },
      { op: 'attempt', now: T0 + 5, target: P2, receipt: 'm2' },
      // the stored text changes under the waiting counter (a pot arrival): the
      // waiting counter is dropped and the flush leaves the newer store as it
      // is (3642at — it used to write the old queue back over it)
      { op: 'raw', now: T0 + 6, key: KEYS.queue, text: '[]' },
      { op: 'flush', now: T0 + 7 },
      { op: 'enqueue', now: T0 + 8, family: 'text', kind: 'message', target: P2, receipt: 'm4', order: msgOrder('m4'), tried: 0 },
      { op: 'attempt', now: T0 + 9, target: P2, receipt: 'm4' },
      { op: 'unset', now: T0 + 10, key: KEYS.queue },
      { op: 'flush', now: T0 + 11 },
    ],
  },
  {
    name: 'no-identity',
    me: '',
    steps: [
      { op: 'enqueue', now: T0, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: msgOrder('m1'), tried: 3 },
      { op: 'attempt', now: T0 + 1, target: P2, receipt: 'm1' },
      { op: 'may', now: T0 + 2, id: `${P2}|m1`, ack: false },
    ],
  },
  {
    name: 'ledger',
    me: ME,
    steps: [
      { op: 'parked', now: T0, id: 'chat:m1', target: P2, receipt: 'm1' },
      { op: 'parked', now: T0 + 1, id: 'chat:m1', target: P3, receipt: 'm1' },
      { op: 'parked', now: T0 + 2, id: 'chat:m1', target: P2, receipt: 'm1' },
      { op: 'reached', now: T0 + 3, id: 'chat:m1', target: P2, receipt: 'm1' },
      { op: 'reached', now: T0 + 4, id: 'chat:m1', target: P2, receipt: 'm1' },
      { op: 'parked', now: T0 + 5, id: 'invite:e1', target: P2, receipt: 'ob-1' },
      { op: 'parked', now: T0 + 6, id: 'invite:e1', target: P2, receipt: 'ob-2' },
      { op: 'parked', now: T0 + 7, id: 'invite:e2', target: P3, receipt: 'ob-2' },
      { op: 'ended', now: T0 + 8, target: P2, receipt: 'ob-2' },
      { op: 'ended', now: T0 + 9, target: P2, receipt: 'ob-2' },
      { op: 'ended', now: T0 + 9, target: P2, receipt: 'm1' },
      { op: 'ended', now: T0 + 10, target: P3, receipt: 'm1' },
      { op: 'endedTargets', now: T0 + 10, id: 'chat:m1' },
      { op: 'endedTargets', now: T0 + 10, id: 'invite:e1' },
      { op: 'parked', now: T0 + 11, id: 'invite:e1', target: P2, receipt: 'ob-2' },
      { op: 'ended', now: T0 + 12, target: P2, receipt: 'ob-2' },
      { op: 'reached', now: T0 + 13, id: 'invite:e1', target: P2, receipt: 'ob-2' },
      { op: 'parked', now: T0 + 14, id: 'task-invite:t1', target: `${P2}@ID1`, receipt: 'ob-3' },
      { op: 'parked', now: T0 + 15, id: '', target: P2, receipt: 'x' },
      { op: 'reached', now: T0 + 16, id: 'chat:m1', target: P3, receipt: 'm1' },
      { op: 'sweep', now: T0 + 17, shown: ['chat:m1', 'invite:e1', 'task-invite:t1'], allReached: ['chat:m1', 'invite:e1'] },
      { op: 'parked', now: T0 + 18, id: 'chat:m1', target: P2, receipt: 'm2' },
      { op: 'reached', now: T0 + 18, id: 'chat:m1', target: P2, receipt: 'm2' },
      { op: 'lUpsert', now: T0 + 19, item: { id: 'invite:e1', parked: { [P2]: 'ob-9', [P3]: 'ob-8' }, reached: { [P3]: 'ob-8' }, ended: { [P2]: 'ob-9' }, updatedAt: '2026-10-21T13:00:00.000Z' } },
      { op: 'lUpsert', now: T0 + 20, item: { id: 'invite:e1', parked: { [P2]: 'ob-9', [P3]: 'ob-8' }, reached: { [P3]: 'ob-8' }, ended: { [P2]: 'ob-9' }, updatedAt: '2026-10-21T13:00:00.000Z' } },
      { op: 'lUpsert', now: T0 + 21, item: { id: 'answer:e5', parked: {}, reached: {}, done: 1, extra: 'x' } },
      { op: 'lUpsert', now: T0 + 22, item: { id: 'answer:e6', parked: { [`${P2}@ID`]: 'r' }, reached: {} } },
      { op: 'lUpsert', now: T0 + 23, item: { id: 'answer:e7', parked: null, reached: {} } },
      { op: 'lUpsert', now: T0 + 24, item: { id: 'chat:m1', parked: { [P2]: 'm3' }, reached: {}, updatedAt: '2026-10-21T15:00:00.000Z' } },
      { op: 'lRemove', now: T0 + 25, id: 'answer:e5' },
      { op: 'lRemove', now: T0 + 25, id: 'answer:e5' },
      { op: 'lPotState', now: T0 + 26 },
      { op: 'prefix', now: T0 + 26, prefix: 'invite:' },
    ],
  },
  {
    name: 'ended-sweep',
    me: ME,
    steps: [
      { op: 'enqueue', now: T0, family: 'text', kind: 'message', target: P2, receipt: 'm1', order: msgOrder('m1'), tried: 0 },
      { op: 'enqueue', now: T0, family: 'calendar', kind: 'calendar', target: P3, receipt: 'ob-c', order: { eventId: 'e1' }, tried: 0 },
      { op: 'enqueue', now: T0, family: 'task', kind: 'task', target: P3, receipt: 'ob-t', order: { taskId: 't1' }, tried: 0 },
      { op: 'enqueue', now: T0, family: 'text', kind: null, target: P2, receipt: 'm0', order: {}, tried: 0 },
      { op: 'parked', now: T0, id: 'chat:m1', target: P2, receipt: 'm1' },
      { op: 'parked', now: T0, id: 'invite:e1', target: P3, receipt: 'ob-c' },
      { op: 'parked', now: T0, id: 'task-invite:t1', target: P3, receipt: 'ob-t' },
      { op: 'reached', now: T0, id: 'task-invite:t1', target: P3, receipt: 'ob-t' },
      { op: 'deadlines', now: T0 + 1, target: P3, until: T0 + 1, receipt: 'ob-c' },
      { op: 'deadlines', now: T0 + 1, target: P3, until: T0 + 1, receipt: 'ob-t' },
      { op: 'sweepEnded', now: T0 + 2, keepMs: DAY },
      { op: 'sweepEnded', now: T0 + 1 + DAY - 1, keepMs: DAY },
      { op: 'sweepEnded', now: T0 + 1 + DAY, keepMs: DAY },
      { op: 'sweepEnded', now: T0 + 7 * DAY + 7 * DAY, keepMs: 7 * DAY },
      { op: 'endedTargets', now: T0 + 14 * DAY, id: 'chat:m1' },
      { op: 'endedTargets', now: T0 + 14 * DAY, id: 'invite:e1' },
      { op: 'endedTargets', now: T0 + 14 * DAY, id: 'task-invite:t1' },
      { op: 'parked', now: T0 + 14 * DAY + 1, id: 'chat:m1', target: P2, receipt: 'm1' },
    ],
  },
  {
    name: 'spacing',
    me: ME,
    steps: [
      { op: 'notDue', now: T0, kind: 'message', room: 'r1', receipt: 'm1', unacked: 0 },
      { op: 'note', now: T0, kind: 'message', room: 'r1', receipt: 'm1', startedAt: T0, unacked: 0 },
      { op: 'note', now: T0, kind: 'message', room: 'r1', receipt: null, startedAt: T0, unacked: 0 },
      { op: 'notDue', now: T0 + 14_999, kind: 'message', room: 'r1', receipt: 'm1', unacked: 0 },
      { op: 'notDue', now: T0 + 14_999, kind: 'file', room: 'r1', receipt: 'm1', unacked: 0 },
      { op: 'notDue', now: T0 + 15_000, kind: 'message', room: 'r1', receipt: 'm1', unacked: 0 },
      { op: 'notDue', now: T0 + 15_001, kind: 'message', room: 'r1', receipt: 'm1', unacked: 0 },
      { op: 'note', now: T0 + 20_000, kind: 'message', room: 'r1', receipt: 'm1', startedAt: T0 + 20_000, unacked: 3 },
      { op: 'notDue', now: T0 + 20_000 + 119_999, kind: 'message', room: 'r1', receipt: 'm1', unacked: 3 },
      { op: 'forgetFresh', now: T0 + 20_001, room: 'r1' },
      { op: 'notDue', now: T0 + 20_002, kind: 'message', room: 'r1', receipt: 'm1', unacked: 3 },
      { op: 'note', now: T0 + 30_000, kind: 'task', room: 'r2', receipt: 'ob-1', startedAt: T0 + 30_000, unacked: 0 },
      { op: 'note', now: T0 + 30_000, kind: 'task', room: 'r3', receipt: 'ob-1', startedAt: T0 + 30_000, unacked: 0 },
      { op: 'forgetFresh', now: T0 + 44_999, room: 'r2' },
      { op: 'notDue', now: T0 + 45_000 - 2, kind: 'task', room: 'r2', receipt: 'ob-1', unacked: 0 },
      { op: 'notDue', now: T0 + 45_000 - 2, kind: 'task', room: 'r3', receipt: 'ob-1', unacked: 0 },
      { op: 'forgetFresh', now: T0 + 45_000, room: 'r3' },
      { op: 'notDue', now: T0 + 45_000 - 1, kind: 'task', room: 'r3', receipt: 'ob-1', unacked: 0 },
      { op: 'notDue', now: T0 + 20_000 + 120_000, kind: 'message', room: 'r1', receipt: 'm1', unacked: 3 },
    ],
  },
];

// ── the step runner ─────────────────────────────────────────────────────────

type Mods = {
  q: typeof import('../../../src/app/lib/delivery-queue');
  l: typeof import('../../../src/app/lib/sending-ledger');
  e: typeof import('../../../src/app/lib/ended-orders');
  sp: typeof import('../../../src/app/lib/resend-spacing');
};

// 3858: the ledger writes a moment later; a snapshot takes its waiting stand first.
let flushLedger = (): void => {};

function snapshot() {
  flushLedger();
  return {
    queue: localStorage.getItem(KEYS.queue),
    brake: localStorage.getItem(KEYS.brake),
    intro: localStorage.getItem(KEYS.intro),
    ledger: localStorage.getItem(KEYS.ledger),
  };
}

function runStep(m: Mods, s: Op): unknown {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each op of the scenario union reads its own fields; the app functions type-check them
  const a = s as Record<string, any>;
  switch (s.op) {
    case 'enqueue': return m.q.enqueueOrder(a.family, a.kind, a.target, a.receipt, a.order, a.tried);
    case 'update': m.q.updateOrder(a.target, a.receipt, (o) => ({ ...o, ...a.set })); return null;
    case 'attempt': return m.q.noteAttempt(a.target, a.receipt);
    case 'flush': m.q.flushDeliveryAttempts(); return null;
    case 'deadlines': m.q.setOrderDeadlines(a.target, a.until, a.receipt); return null;
    case 'resend': return m.q.resendOrder(a.target, a.receipt, s.now);
    case 'remove': return m.q.removeOrders(a.target, a.receipts).map((o) => o.id);
    case 'load': return m.q.loadOrders(a.target).map((o) => o.id);
    case 'targets': return m.q.targetsWithOrders();
    case 'rooms': return m.q.roomsWithOrdersOf(a.family);
    case 'potState': return JSON.stringify(m.q.deliveryOrderPot.readState());
    case 'brake': {
      const o = m.q.loadOrders(String(a.id).split('|')[0]).find((x) => x.id === a.id);
      return o ? m.q.takeBrakeTurn(o, s.now) : null;
    }
    case 'may': {
      const o = m.q.loadOrders(String(a.id).split('|')[0]).find((x) => x.id === a.id);
      return o ? m.q.mayIDeliver(o, a.ack) : null;
    }
    case 'introduced': m.q.noteIntroduced(a.target, a.attested); return null;
    case 'upsert': return m.q.deliveryOrderPot.applyUpsert(structuredClone(a.item));
    case 'removePot': return m.q.deliveryOrderPot.applyRemove(a.id);
    case 'introUpsert': return introPot().applyUpsert(structuredClone(a.item));
    case 'introRemove': return introPot().applyRemove(a.id);
    case 'forget': m.q.forgetTarget(a.target, (o) => (a.keep as string[]).includes(o.receipt)); return null;
    case 'prune': return m.q.pruneIntros((t) => (a.connected as string[]).includes(t));
    case 'raw': localStorage.setItem(a.key, a.text); return null;
    case 'unset': localStorage.removeItem(a.key); return null;
    case 'parked': m.l.noteSendingParked(a.id, a.target, a.receipt); return null;
    case 'reached': m.l.noteSendingReached(a.id, a.target, a.receipt); return null;
    case 'ended': return m.l.noteSendingEnded(a.target, a.receipt);
    case 'endedTargets': return m.l.endedTargetsOf(m.l.readSending(a.id));
    case 'sweep': return m.l.sweepSendingLedger(a.shown as string[], [], (cands) => cands.filter((r) => (a.allReached as string[]).includes(r.id)).map((r) => r.id));
    case 'lUpsert': return m.l.sendingLedgerPot.applyUpsert(structuredClone(a.item));
    case 'lRemove': return m.l.sendingLedgerPot.applyRemove(a.id);
    case 'lPotState': return JSON.stringify(m.l.sendingLedgerPot.readState());
    case 'prefix': return JSON.stringify(m.l.readSendingsWithPrefix(a.prefix));
    case 'sweepEnded': return m.e.sweepEndedOrders(s.now, a.keepMs);
    case 'note': m.sp.noteDoorSend(a.kind, a.room, a.receipt, a.startedAt, a.unacked); return null;
    case 'notDue': return m.sp.resendNotDue(a.kind, a.room, a.receipt, a.unacked, s.now);
    case 'forgetFresh': m.sp.forgetFreshDoorSends(a.room, s.now); return null;
    default: throw new Error(`delivery-store: unknown op ${s.op}`);
  }
}

// The intro pot is not exported; the engine's registry holds it.
let introPotSpec: { applyUpsert(i: unknown): boolean; applyRemove(id: string): boolean } | null = null;
function introPot() {
  if (!introPotSpec) throw new Error('delivery-store: intro pot not registered');
  return introPotSpec;
}

/** The device-sync changes the step announced: `[op, pot, id, item-json]`. */
let announced: Array<[string, string, string, string | null]> = [];

async function scenarios() {
  const engine = await import('../../../src/app/lib/sync-engine');
  const ds = await import('../../../src/app/lib/device-sync');
  // Every pot change reaches the device sync's broadcast — taken here instead of sent.
  const mgr = ds.getDeviceSync() as unknown as { broadcast(ev: Record<string, unknown>): Promise<void> };
  mgr.broadcast = async (ev) => {
    announced.push([String(ev.op), String(ev.pot), String(ev.id), ev.op === 'upsert' ? JSON.stringify(ev.item) : null]);
  };
  void engine;
  const q = await import('../../../src/app/lib/delivery-queue');
  const l = await import('../../../src/app/lib/sending-ledger');
  const e = await import('../../../src/app/lib/ended-orders');
  const sp = await import('../../../src/app/lib/resend-spacing');
  // The intro pot's spec is module-private; it is caught on its way into the engine's registry.
  const realSet = Map.prototype.set;
  Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
    if (k === 'delivery_intro' && v && typeof v === 'object' && 'applyUpsert' in (v as object)) introPotSpec = v as typeof introPotSpec;
    return realSet.call(this, k, v);
  };
  try {
    q.initDeliveryQueueSync();
  } finally {
    Map.prototype.set = realSet;
  }
  l.initSendingLedgerSync();
  flushLedger = l.flushSendingLedger;
  const m: Mods = { q, l, e, sp };
  const out = [];
  for (const sc of SCENARIOS) {
    localStorage.clear();
    if (sc.me) localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: sc.me, displayName: 'Ich' }));
    const steps = [];
    for (const s of sc.steps) {
      clock = s.now;
      announced = [];
      let result: unknown;
      try {
        result = runStep(m, s);
      } catch (err) {
        result = { threw: (err as Error).message };
      }
      // `args` as JSON text: the step's objects keep their member order, which the stored texts depend on.
      steps.push({ op: s.op, args: JSON.stringify(s), result: result === undefined ? null : result, sync: announced, ...snapshot() });
    }
    q.flushDeliveryAttempts();
    out.push({ name: sc.name, me: sc.me, steps });
  }
  return out;
}

// ── the fold ────────────────────────────────────────────────────────────────

async function folds() {
  const st = await import('../../../src/app/lib/sending-state');
  const same = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7) && a.startsWith('AL-P');
  const cases = [
    { recipients: [], parked: {}, reached: {}, orders: [] },
    { recipients: [], parked: {}, reached: {}, orders: [{ target: P2, triesUntil: T0 + 5 }] },
    { recipients: [], parked: {}, reached: {}, orders: [{ target: P2, triesUntil: T0 - 5 }] },
    { recipients: [], parked: {}, reached: {}, orders: [{ target: P2 }] },
    { recipients: [P2], parked: { [P2]: 'r' }, reached: { [P2]: 'r' }, orders: [] },
    { recipients: [P2], parked: { [P2]: 'r2' }, reached: { [P2]: 'r' }, orders: [] },
    { recipients: [P2], parked: { [P2]: 'r2' }, reached: { [P2]: 'r' }, orders: [{ target: P2, triesUntil: T0 + 9 }] },
    { recipients: [P2, P3], parked: { [P2]: 'r', [P3]: 'r' }, reached: { [P2]: 'r' }, orders: [{ target: P3, triesUntil: T0 + 9 }, { target: P3, triesUntil: T0 + 4 }] },
    { recipients: [P2, P3], parked: { [P2]: 'r', [P3]: 'r' }, reached: { [P2]: 'r' }, orders: [{ target: P3, triesUntil: T0 }] },
    { recipients: [P2, P3], parked: { [P2]: 'r', [P3]: 'r' }, reached: { [P2]: 'r' }, orders: [] },
    { recipients: [P2, P3], parked: { [P2]: 'r', [P3]: 'r' }, reached: { [P2]: 'r' }, ended: { [P3]: 'r' }, orders: [] },
    { recipients: [P2, P3], parked: { [P2]: 'r', [P3]: 'q' }, reached: { [P2]: 'r' }, ended: { [P3]: 'r' }, orders: [] },
    { recipients: [P2, P3, SIS], parked: { [P2]: 'r', [P3]: 'r', [SIS]: 'r' }, reached: { [P3]: 'r' }, orders: [{ target: P2, triesUntil: T0 - 1 }, { target: SIS, triesUntil: T0 + 100 }] },
    // one person ended, another still waiting: „nicht zugestellt" wins over „in Zustellung"
    { recipients: [P2, SIS], parked: { [P2]: 'r', [SIS]: 'r' }, reached: {}, orders: [{ target: P2, triesUntil: T0 - 1 }, { target: SIS, triesUntil: T0 + 100 }] },
    { recipients: [P2], parked: {}, reached: {}, done: true, orders: [{ target: P2, triesUntil: T0 - 1 }] },
    { recipients: [P2, ''], parked: { [P2]: 'r' }, reached: { [P2]: 'r' }, orders: [{ target: '' }] },
    { recipients: [], parked: { [P2]: 'r' }, reached: { [P2]: 'r' }, orders: [{ target: P2, triesUntil: T0 }, { target: P3, triesUntil: T0 + 1 }] },
  ];
  return cases.map((c) => ({ input: { ...c, now: T0 }, result: st.foldSendingState({ ...c, samePerson: same, now: T0 } as never) }));
}

function spacingTable(sp: typeof import('../../../src/app/lib/resend-spacing')) {
  return [-1, 0, 0.5, 1, 2, 3, 4, 4.9, 5, 10, 16, 17, 1000, Number.NaN, Number.POSITIVE_INFINITY].map((n) => ({
    unacked: Number.isFinite(n) ? n : String(n), ms: sp.resendSpacingMs(n),
  }));
}

// ── the door ────────────────────────────────────────────────────────────────

interface WireCase {
  name: string;
  has: string[];
  sendOk: string[];
  acknowledges: string[];
  parkFalse: string[];
  unparkThrows: boolean;
  mirrorThrows: boolean;
  wakeThrows: string[];
  revoke: boolean;
  receiptId?: string;
}

const ALL = ['ensure', 'park', 'unpark', 'awaitSpread', 'note', 'wake', 'mirror', 'acknowledges'];
const WIRES: WireCase[] = [
  { name: 'all-taken', has: ALL, sendOk: [P2, P3], acknowledges: [P2, P3], parkFalse: [], unparkThrows: false, mirrorThrows: false, wakeThrows: [], revoke: false },
  { name: 'none-taken', has: ALL, sendOk: [], acknowledges: [P2, P3], parkFalse: [], unparkThrows: false, mirrorThrows: false, wakeThrows: [], revoke: false },
  { name: 'mixed-no-ack', has: ALL, sendOk: [P2], acknowledges: [P3], parkFalse: [P3], unparkThrows: false, mirrorThrows: true, wakeThrows: [P3], revoke: false },
  { name: 'unpark-throws', has: ALL, sendOk: [P2, P3], acknowledges: [], parkFalse: [], unparkThrows: true, mirrorThrows: false, wakeThrows: [], revoke: true, receiptId: 'rcpt-1' },
  { name: 'bare-wire', has: [], sendOk: [P3], acknowledges: [], parkFalse: [], unparkThrows: false, mirrorThrows: false, wakeThrows: [], revoke: false },
  { name: 'no-unpark', has: ['park', 'note', 'wake', 'acknowledges'], sendOk: [P2], acknowledges: [P3], parkFalse: [], unparkThrows: false, mirrorThrows: false, wakeThrows: [], revoke: true },
];

async function doors() {
  const dp = await import('../../../src/app/lib/delivery-pipeline');
  const sp = await import('../../../src/app/lib/resend-spacing');
  void sp;
  const kinds = (Object.keys(dp.DELIVERY_RULES) as Array<keyof typeof dp.DELIVERY_RULES>).sort();
  const out = [];
  for (const kind of kinds) {
    if (dp.DELIVERY_RULES[kind].targets.how === 'server-relay') {
      let threw = false;
      try { await dp.deliver(kind, { fromDeviceId: ME, anchors: [P2] }, { send: async () => true }); } catch { threw = true; }
      out.push({ kind, serverRelayThrows: threw });
      continue;
    }
    for (const w of WIRES) {
      clock = T0;
      const calls: Array<Record<string, unknown>> = [];
      const has = new Set(w.has);
      const wire: Record<string, unknown> = {
        send: async (t: { deviceId: string }, ack: string | null) => {
          calls.push({ call: 'send', target: t.deviceId, ack });
          clock += 7;
          return w.sendOk.includes(t.deviceId);
        },
      };
      if (has.has('ensure')) wire.ensure = (t: { deviceId: string }) => { calls.push({ call: 'ensure', target: t.deviceId }); };
      if (has.has('park')) wire.park = async (t: { deviceId: string }, ack: string | null) => {
        calls.push({ call: 'park', target: t.deviceId, ack });
        return w.parkFalse.includes(t.deviceId) ? false : undefined;
      };
      if (has.has('unpark')) wire.unpark = async (t: { deviceId: string }, ack: string | null) => {
        calls.push({ call: 'unpark', target: t.deviceId, ack });
        if (w.unparkThrows) throw new Error('unpark');
      };
      if (has.has('acknowledges')) wire.acknowledges = (t: { deviceId: string }) => w.acknowledges.includes(t.deviceId);
      if (has.has('awaitSpread')) wire.awaitSpread = async (t: { deviceId: string }, ack: string | null) => {
        calls.push({ call: 'awaitSpread', target: t.deviceId, ack });
        return false;
      };
      if (has.has('note')) wire.note = (t: { deviceId: string }, phase: string) => { calls.push({ call: 'note', target: t.deviceId, phase }); };
      if (has.has('wake')) wire.wake = async (t: { deviceId: string }, how: unknown) => {
        calls.push({ call: 'wake', target: t.deviceId, how });
        if (w.wakeThrows.includes(t.deviceId)) throw new Error('wake');
      };
      if (has.has('mirror')) wire.mirror = async () => {
        calls.push({ call: 'mirror' });
        if (w.mirrorThrows) throw new Error('mirror');
      };
      const req = { fromDeviceId: ME, anchors: [P2, P3, ME], revoke: w.revoke, ...(w.receiptId ? { receiptId: w.receiptId } : {}) };
      const o = await dp.deliver(kind, req, wire as never);
      if (o.heldSettled) await o.heldSettled;
      out.push({
        kind, wire: w, request: req, calls,
        outcome: {
          delivered: o.delivered, targets: o.targets.map((t) => ({ deviceId: t.deviceId, roomId: t.roomId, isMain: t.isMain, isAnchor: t.isAnchor })),
          pendingDeviceIds: o.pendingDeviceIds, parkedDeviceIds: o.parkedDeviceIds, wokenDeviceIds: o.wokenDeviceIds,
          heldDeviceIds: o.heldDeviceIds, mirrored: o.mirrored,
        },
      });
    }
  }
  return out;
}

export async function build() {
  const env = installEnv('delivery-store');
  const restoreClock = installClock();
  try {
    const sp = await import('../../../src/app/lib/resend-spacing');
    return {
      format: 'delivery-store',
      sources: [
        'src/app/lib/delivery-queue.ts', 'src/app/lib/sending-ledger.ts', 'src/app/lib/ended-orders.ts',
        'src/app/lib/resend-spacing.ts', 'src/app/lib/sending-state.ts', 'src/app/lib/delivery-pipeline.ts',
      ],
      keys: KEYS,
      scenarios: await scenarios(),
      spacingMs: spacingTable(sp),
      folds: await folds(),
      doors: await doors(),
    };
  } finally {
    restoreClock();
    env.restore();
  }
}

/** The app reads its own stored texts back unchanged. */
export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('delivery-store|check');
  try {
    const l = await import('../../../src/app/lib/sending-ledger');
    for (const sc of doc.scenarios) {
      const last = sc.steps.at(-1);
      if (!last?.ledger) continue;
      localStorage.setItem(KEYS.ledger, last.ledger);
      const back = JSON.stringify(l.sendingLedgerPot.readState());
      if (!last.ledger.startsWith('[') || JSON.parse(back).length > JSON.parse(last.ledger).length) {
        bad.push(`delivery-store: ${sc.name}: ledger does not read back`);
      }
    }
  } finally {
    env.restore();
  }
  return bad;
}
