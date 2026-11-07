/**
 * Circle receipt queue vectors (N2, card 11 11.66, 1758l/1758m/2950q/2754/
 * 3460/3911; 4001): the marks every circle queue entry carries and the rules
 * over a queue's list, written by the web app's own functions —
 *
 *   * the marks (`circle-receipts.ts`): `stampReceipt` at parking time for
 *     each of the four rows, `receiptOf` of whatever lies under `_receipt`,
 *     `withoutReceipt` (the sent form);
 *   * one queue's operations (`receiptQueue`): remove on the receipt ids a
 *     member sent (any JSON), count a run and whether the row's cap is
 *     reached, end the trying, give deadlines, mint receipt ids, the ids a
 *     question before resending asks for, „Erneut senden" for ended entries,
 *     the ledger records a receipt answers — on stored lists of every shape,
 *     counters that are texts, marks that are arrays, a store that refuses;
 *   * the scan of every queue (`readCirclePending`): which group and which
 *     Sendung each entry is, a heart's group looked up in the feed, entries
 *     the code throws on;
 *   * the start sweep (`sweepCirclePendingAtStart`, 3460/3911): entries
 *     towards a device that is no member any more, the timeline events meant
 *     for one outside the list, an invitation the member answered by writing
 *     in the group, deadlines from the newest stamp in every form;
 *   * `newestStampOf`, and the invitations a message in the group settles
 *     (`settleGroupInviteHeardFrom`).
 *
 * Every step records the core's question: the queue's list as its loader
 * gave it (`items`), the answer (`ret`) and the list the code wrote (`wrote`,
 * `null` when it wrote nothing). What the web answers while the core runs —
 * the receipt ids it drew (`drawn`), whether two devices are one account
 * (`sameAccount`), a group's history (`words`), a moment's group
 * (`momentGroups`), `Date.parse` (`dates`) — is recorded beside.
 *
 * Since this step these functions are adapters over the core (card 11 part
 * `receipts`, START module), so writing this file runs the core — and the
 * committed file is the web app's behaviour from before the switch, which
 * the core must keep (`core/tests/vectors_circle_receipts.rs`).
 */
import { FIXED_NOW, installEnv } from './env';
import { makeIndexedDB } from '../../../tests/harness/fake-indexeddb.mjs';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;
const ME = 'me1';
const ROOM = 'a1:me1';
const ROOM_B = 'b1:me1';
const iso = (t: number) => new Date(t).toISOString();
const j = (v: unknown) => JSON.stringify(v);

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const KINDS = ['group-area', 'group-moment', 'group-timeline', 'meal-suggestion'] as const;

const R = (r: Record<string, unknown>) => ({ _receipt: r });

const MARKS: Scenario = {
  name: 'marks',
  steps: [
    ...KINDS.flatMap((kind) => [
      { op: 'stamp', kind, item: j({ id: 'e1', text: 'x' }), ack: j('ob-1'), sending: j('circle:pinboard:e1'), now: T0 },
      { op: 'stamp', kind, item: j({ id: 'e1' }), ack: j(null), now: T0 + 5 },
    ]),
    { op: 'stamp', kind: 'group-area', item: j({ id: 'e2', _receipt: { ackId: 'old', attempts: 3 }, z: 1 }), ack: j(''), sending: j(''), now: T0 },
    { op: 'stamp', kind: 'group-area', item: j({ 1: 'a', b: 2, 0: 'c' }), ack: j(7), sending: j(5), now: T0 },
    { op: 'stamp', kind: 'group-area', item: j(['x', 'y']), ack: j({ a: 1 }), sending: j([]), now: T0 },
    { op: 'stamp', kind: 'group-moment', item: j('ab'), ack: j('ob-2'), now: T0 + 0.5 },
    { op: 'marks', item: j({ id: 'a' }) },
    { op: 'marks', item: j({ _receipt: { ackId: 'x', attempts: '2', z: null } }) },
    { op: 'marks', item: j({ _receipt: ['a', 'b'] }) },
    { op: 'marks', item: j({ _receipt: 'text' }) },
    { op: 'marks', item: j({ _receipt: null }) },
    { op: 'marks', item: j({ _receipt: 0 }) },
    { op: 'marks', item: j(null) },
    { op: 'marks', item: j('str') },
    { op: 'marks', item: j([1, 2]) },
    { op: 'marks', item: null },
    { op: 'wire', item: j({ id: 'a', _receipt: { ackId: 'x' }, t: 1 }) },
    { op: 'wire', item: j({ _receipt: 1 }) },
    { op: 'wire', item: j({ id: 'b' }) },
    { op: 'wire', item: j(['a', { _receipt: 1 }]) },
    { op: 'wire', item: j({ 2: 'x', a: 1, 1: 'y', _receipt: {} }) },
  ],
};

const Q1 = j([
  { id: 'p1', groupId: 'g1', ...R({ ackId: 'ob-a', sending: 'circle:pinboard:p1', triesUntil: T0 + DAY }) },
  { id: 'p2', groupId: 'g1', ...R({ ackId: 'ob-b', attempts: 2, triesUntil: T0 - 1 }) },
  { id: 'p3', groupId: 'g2' },
  { id: 'p4', ...R({ ackId: 'ob-c', attempts: '4', triesUntil: 'soon' }) },
  { id: 'p5', ...R(['ob-z']) },
  { id: 'p6', ...R({ ackId: 5, triesUntil: T0 }) },
  { id: 'p7', ...R({ ackId: '', sending: 'circle:pinboard:p7' }) },
  null,
  'id-only',
  { id: 'p8', ...R({ ackId: 'ob-d', attempts: true, sending: 'circle:pinboard:p8', triesUntil: null }) },
]);

const QUEUE_OPS: Scenario = {
  name: 'queue-ops',
  steps: [
    { op: 'remove', kind: 'group-area', items: Q1, ackIds: j([]) },
    { op: 'remove', kind: 'group-area', items: Q1, ackIds: j(['ob-a', 'ob-a', 'nope']) },
    { op: 'remove', kind: 'group-area', items: Q1, ackIds: j([5, 'ob-c', null, '', { ackId: 'ob-b' }]) },
    { op: 'remove', kind: 'group-area', items: Q1, ackIds: j(['ob-z', '5']) },
    { op: 'remove', kind: 'group-area', items: Q1, ackIds: j(Array.from({ length: 5000 }, (_, i) => `ob-${i}`).concat(['ob-d'])) },
    { op: 'remove', kind: 'group-area', items: '[]', ackIds: j(['ob-a']) },
    ...KINDS.flatMap((kind) => [
      { op: 'bump', kind, items: Q1, ackId: 'ob-a' },
      { op: 'bump', kind, items: Q1, ackId: 'ob-b' },
    ]),
    { op: 'bump', kind: 'group-area', items: Q1, ackId: 'ob-c' },
    { op: 'bump', kind: 'group-area', items: Q1, ackId: 'ob-d' },
    { op: 'bump', kind: 'group-area', items: Q1, ackId: 'gibt-es-nicht' },
    { op: 'bump', kind: 'group-area', items: j([{ ...R({ ackId: 'x', attempts: { a: 1 } }) }, { ...R({ ackId: 'x', attempts: [2] }) }]), ackId: 'x' },
    { op: 'bump', kind: 'group-area', items: j([{ ...R({ ackId: 'x', attempts: null }) }, { ...R({ ackId: 'x', attempts: -0.5 }) }]), ackId: 'x' },
    { op: 'end', kind: 'group-area', items: Q1, ackId: 'ob-a', until: T0 + 3 },
    { op: 'end', kind: 'group-area', items: Q1, ackId: 'nope', until: T0 },
    { op: 'end', kind: 'group-area', items: Q1, ackId: 'ob-a', until: T0, refuse: true },
    ...KINDS.map((kind) => ({ op: 'deadlines', kind, items: Q1, now: T0 + 7 })),
    { op: 'deadlines', kind: 'group-area', items: j([{ id: 'a', ...R({ triesUntil: T0 }) }]), now: T0 },
    { op: 'mint', kind: 'group-area', items: Q1, now: T0 + 11 },
    { op: 'mint', kind: 'group-moment', items: j([{ id: 'a', ...R({ ackId: 'ob-a' }) }]), now: T0 },
    { op: 'mint', kind: 'group-area', items: j([{ id: 'a' }, { id: 'b', ...R({ sending: 'circle:poll:b' }) }]), now: T0 + 12, refuse: true },
    { op: 'askIds', kind: 'group-area', items: Q1 },
    { op: 'askIds', kind: 'group-area', items: '[]' },
    { op: 'reopen', kind: 'group-area', items: Q1, picks: [true, true, true, true, true, true, true, true, true, true], now: T0 + 13 },
    { op: 'reopen', kind: 'group-timeline', items: Q1, picks: [false, true, false, false, false, false, false, false, false, false], now: T0 },
    { op: 'reopen', kind: 'group-area', items: Q1, picks: [false, false, false, false, false, false, false, false, false, false], now: T0 },
    { op: 'reopen', kind: 'meal-suggestion', items: Q1, picks: [true, true, true, true, true, true, true, true, true, true], now: T0 + 1, refuse: true },
    { op: 'reopen', kind: 'group-area', items: j([{ ...R(['x']) }, { ...R({ triesUntil: T0 - 5, attempts: 9 }) }]), picks: [true, true], now: T0 },
    { op: 'answered', kind: 'group-area', items: Q1, ackIds: j(['ob-a', 'ob-d', 'ob-b', '']) },
    { op: 'answered', kind: 'group-area', items: Q1, ackIds: j([]) },
    { op: 'answered', kind: 'group-area', items: Q1, ackIds: j([5]) },
  ],
};

/** The queues' keys, by the core's queue name. */
const PREFIX: Record<string, string> = {
  pinboard: 'aregoland_pinboard_pending_',
  bring: 'aregoland_bring_pending_',
  food: 'aregoland_food_pending_',
  meal: 'aregoland_meal_suggestion_pending_',
  poll: 'aregoland_poll_pending_',
  timetable: 'aregoland_group_timetable_pending_',
  cost: 'aregoland_cost_pending_',
  budget: 'aregoland_budget_pending_',
  moment: 'aregoland_moments_pending_',
  attachment: 'aregoland_attachment_pending_',
  timeline: 'aregoland_group_event_pending_',
};

const rec = (r: Record<string, unknown> = {}) => R({ triesUntil: T0 + DAY, ...r });

const SCAN: Scenario = {
  name: 'scan',
  steps: [
    { op: 'scan', queue: 'pinboard', raw: j([{ id: 'p1', groupId: 'g1', ...rec() }, { id: 'p2', groupId: '' }, { id: 7, groupId: 5 }, { groupId: ['g'] }]) },
    { op: 'scan', queue: 'bring', raw: j([{ id: 'b1', groupId: 'g1', ...rec({ triesUntil: 'x' }) }, { id: 'b2' }]) },
    { op: 'scan', queue: 'food', raw: j([{ id: 'f1', groupId: 'g1' }]) },
    { op: 'scan', queue: 'meal', raw: j([{ id: 'm1', groupId: 'g1', ...rec() }, { id: null }]) },
    { op: 'scan', queue: 'poll', raw: j([{ id: 'p', groupId: 'g2', ...rec({ triesUntil: null }) }]) },
    { op: 'scan', queue: 'timetable', raw: j([{ id: 't', groupId: 'g3' }]) },
    { op: 'scan', queue: 'cost', raw: j([{ kind: 'expense', item: { id: 'c1', groupId: 'g1' } }, { kind: 'x', item: null }, { kind: 'x' }, { item: { id: null, groupId: 0 } }, { item: 'str' }]) },
    { op: 'scan', queue: 'budget', raw: j([
      { kind: 'config', item: { groupId: 'g1', memberDeviceId: 'a1' } },
      { kind: 'entry', item: { id: 'e9', groupId: 'g1' } },
      { kind: 'config', item: { groupId: 7, memberDeviceId: null } },
      { kind: 'entry', item: { id: [1, 2] } },
    ]) },
    { op: 'raw', key: 'aregoland_moments', value: j([
      { id: 'm2', groupId: 'g7', author: 'a1', authorId: 'a1', text: 'x', createdAt: iso(T0 - DAY), media: [] },
      { id: 'm4', author: 'a1', authorId: 'a1', text: 'y', createdAt: iso(T0 - DAY), media: [] },
    ]) },
    { op: 'scan', queue: 'moment', raw: j([
      { kind: 'post', momentId: 'm1', moment: { id: 'm1', groupId: 'g1' }, ...rec() },
      { kind: 'react', momentId: 'm2', reaction: { heart: true } },
      { kind: 'comment', momentId: 'm2', msg: { comment: { id: 'c1' } } },
      { kind: 'revoke', momentId: 'm3', groupId: 'g3' },
      { kind: 'revoke', momentId: 'mx' },
      { kind: 'react', momentId: 'm4' },
      { kind: 'react', momentId: 7 },
    ]) },
    { op: 'scan', queue: 'attachment', raw: j(['a-old', { attachmentId: 'a2', groupId: 'g1', ...rec() }, { attachmentId: 'a3', scope: 'task', groupId: 'g1' }, { attachmentId: 5 }]) },
    { op: 'scan', queue: 'timeline', raw: j([{ key: 'k1', evt: { groupId: 'g1', action: 'meta' } }, { key: 'k2', evt: null }, { key: 'k3' }, { nokey: 1 }]) },
    // Entries the code throws on.
    { op: 'scan', queue: 'pinboard', raw: j([{ id: 'p1' }, null]) },
    { op: 'scan', queue: 'meal', raw: j([null]) },
    { op: 'scan', queue: 'cost', raw: j([null]) },
    { op: 'scan', queue: 'budget', raw: j([{ kind: 'config' }]) },
    { op: 'scan', queue: 'budget', raw: j([{ kind: 'entry', item: null }]) },
  ],
};

const MEMBERS = {
  'group-1': [{ deviceId: 'me1', role: 'owner' }, { deviceId: 'a1', role: 'member' }],
  'group-2': [{ deviceId: 'me1', role: 'owner' }, { deviceId: 'c1', role: 'member' }],
  'group-4': [{ deviceId: '', role: 'member' }],
};
const META = {
  'group-1': { id: 'group-1', name: 'Eins' },
  'group-2': { id: 'group-2', name: 'Zwei' },
  'group-4': { id: 'group-4', name: 'Vier' },
};
const invite = (group: string, ts: unknown) => ({ key: `inv-${group}`, evt: { action: 'group_announce', groupId: group, ts } });

const SWEEP: Scenario = {
  name: 'sweep',
  steps: [
    { op: 'world', members: j(MEMBERS), meta: j(META), history: { 'group-1': j([
      { id: 'h1', sender: 'them', senderDeviceId: 'a1', at: T0 - 10 * MIN },
      { id: 'h2', sender: 'me', senderDeviceId: 'a1', at: T0 },
      { id: 'h3', sender: 'them', at: T0 },
    ]) } },
    // a1 is a member of group-1; towards b1 (no member) the entries go.
    { op: 'sweep', queue: 'pinboard', room: ROOM, raw: j([
      { id: 'p1', groupId: 'group-1', updatedAt: iso(T0 - DAY) },
      { id: 'p2', groupId: 'group-2', createdAt: iso(T0 - 2 * DAY), updatedAt: 'Wed, 21 Oct 2026 10:00:00 GMT' },
      { id: 'p3', groupId: 'group-9' },
      { id: 'p4', ...rec() },
      { id: 'p5', groupId: 'group-1', inner: { at: iso(T0 - 3 * DAY), deep: { ts: iso(T0) } }, ts: 'kaputt' },
      { id: 'p6', groupId: 'group-1', updatedAt: iso(T0 + DAY) },
    ]) },
    { op: 'sweep', queue: 'pinboard', room: ROOM_B, raw: j([{ id: 'p1', groupId: 'group-1' }, { id: 'p2', groupId: 'group-4', ...rec() }, { id: 'p3', groupId: '' }]) },
    { op: 'sweep', queue: 'cost', room: ROOM_B, raw: j([{ kind: 'expense', item: { id: 'c1', groupId: 'group-1', createdAt: iso(T0 - MIN) } }]) },
    { op: 'sweep', queue: 'meal', room: ROOM_B, raw: j([{ id: 'm1', groupId: 'group-1', sentAt: iso(T0 - 2 * MIN) }]) },
    { op: 'sweep', queue: 'timeline', room: ROOM_B, raw: j([
      { key: 'k1', evt: { groupId: 'group-1', action: 'member_removed', ts: iso(T0 - MIN) } },
      { key: 'k2', evt: { groupId: 'group-1', action: 'left' } },
      { key: 'k3', evt: { groupId: 'group-1', action: 'meta' } },
    ]) },
    // 3911: a1 wrote after the invitation into group-1 was built — it goes; built later, it stays.
    { op: 'sweep', queue: 'timeline', room: ROOM, raw: j([invite('group-1', iso(T0 - 20 * MIN)), { key: 'm', evt: { groupId: 'group-1', action: 'meta' } }]) },
    { op: 'sweep', queue: 'timeline', room: ROOM, raw: j([invite('group-1', iso(T0 - 5 * MIN))]) },
    { op: 'sweep', queue: 'timeline', room: ROOM, raw: j([invite('group-1', 'kaputt')]) },
    { op: 'sweep', queue: 'timeline', room: ROOM, raw: j([invite('group-1', 12345)]) },
    { op: 'sweep', queue: 'timeline', room: ROOM, raw: j([{ key: 'i', evt: { action: 'group_announce', groupId: '' } }]) },
    { op: 'sweep', queue: 'moment', room: ROOM_B, raw: j([
      { kind: 'react', momentId: 'm2', reaction: { heart: true }, at: iso(T0 - MIN) },
      { kind: 'post', momentId: 'm1', moment: { id: 'm1', groupId: 'group-2', createdAt: iso(T0 - 4 * MIN) } },
    ]) },
    { op: 'sweep', queue: 'attachment', room: ROOM_B, raw: j([{ attachmentId: 'a1', groupId: 'group-1', scope: 'task' }, { attachmentId: 'a2', groupId: 'group-1' }]) },
    { op: 'sweep', queue: 'pinboard', room: ROOM, raw: j([{ id: 'x', groupId: 'group-1', ...R({ triesUntil: 'x' }) }]), refuse: true },
    { op: 'newestStamp', item: j({ a: 1, updatedAt: iso(T0), x: { createdAt: iso(T0 + MIN), y: { at: iso(T0 + DAY) } }, _receipt: { sentAt: iso(T0 + 2 * DAY) } }) },
    { op: 'newestStamp', item: j({ ts: 5, At: 'Mon, 19 Oct 2026 08:00:00 GMT', list: [{ at: iso(T0) }] }) },
    { op: 'newestStamp', item: j({ nothing: 'here' }) },
    { op: 'newestStamp', item: j(['x']) },
    // settleGroupInviteHeardFrom
    { op: 'dropInvites', room: ROOM, groupId: 'group-1', raw: j([invite('group-1', iso(T0)), invite('group-2', iso(T0)), { key: 'k', evt: { groupId: 'group-1', action: 'meta' } }]) },
    { op: 'dropInvites', room: ROOM, groupId: 'g3', raw: j([invite('group-1', iso(T0))]) },
  ],
};

export const SCENARIOS: Scenario[] = [MARKS, QUEUE_OPS, SCAN, SWEEP];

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

/** The stamps `newestStampOf` and `invitationOf` hand to `Date.parse`. */
function stampsIn(v: unknown, depth: number, out: Set<string>): void {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (typeof x === 'string' && (k === 'ts' || k.endsWith('At'))) out.add(x);
    else if (depth > 0 && x && typeof x === 'object') stampsIn(x, depth - 1, out);
  }
}

export async function build() {
  const env = installEnv('circle-receipts-vectors');
  const hadIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { value: makeIndexedDB().indexedDB, configurable: true, writable: true });
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  Object.defineProperty(g, 'dispatchEvent', { value: () => true, configurable: true, writable: true });
  try {
    const receipts = await import('../../../src/app/lib/circle-receipts');
    const queues = await import('../../../src/app/lib/circle-receipt-queues');
    const sweep = await import('../../../src/app/lib/circle-pending-sweep');
    const pipeline = await import('../../../src/app/lib/delivery-pipeline');
    const moments = await import('../../../src/app/lib/moments');
    const targets = await import('../../../src/app/lib/delivery-targets');
    const chats = await import('../../../src/app/lib/chats');
    // 4348: nine queues lie in the travelling pot — laid and read through their own stores.
    const writers: Record<string, (room: string, items: never[]) => boolean> = {
      pinboard: (await import('../../../src/app/lib/pinboard')).writePinboardPending,
      bring: (await import('../../../src/app/lib/bring-list')).writeBringPending,
      food: (await import('../../../src/app/lib/food-offers')).writeFoodPending,
      meal: (await import('../../../src/app/lib/meal-suggestions')).writeMealSuggestionPending,
      poll: (await import('../../../src/app/lib/poll')).writePollPending,
      timetable: (await import('../../../src/app/lib/group-timetable')).writeTimetablePending,
      cost: (await import('../../../src/app/lib/cost-split')).writeCostPending,
      budget: (await import('../../../src/app/lib/group-budget')).writeBudgetPending,
      timeline: (await import('../../../src/app/lib/group-event-pending')).writeGroupEventPending,
    };
    const POT_KEY = 'aregoland_delivery_queue';
    /** Where a queue's stored text lies: the pot's key for the eight, the timeline and (4348c) the moments, else its own per line. */
    const keyOf = (queue: string, room: string) => (writers[queue] || queue === 'moment' ? POT_KEY : PREFIX[queue] + room);
    const loaders: Record<string, (room: string) => unknown[]> = {
      pinboard: (await import('../../../src/app/lib/pinboard')).loadPinboardPending,
      bring: (await import('../../../src/app/lib/bring-list')).loadBringPending,
      food: (await import('../../../src/app/lib/food-offers')).loadFoodPending,
      meal: (await import('../../../src/app/lib/meal-suggestions')).loadMealSuggestionPending,
      poll: (await import('../../../src/app/lib/poll')).loadPollPending,
      timetable: (await import('../../../src/app/lib/group-timetable')).loadTimetablePending,
      cost: (await import('../../../src/app/lib/cost-split')).loadCostPending,
      budget: (await import('../../../src/app/lib/group-budget')).loadBudgetPending,
      moment: moments.loadMomentPending,
      attachment: (await import('../../../src/app/lib/group-attachments')).loadAttachmentPending,
      timeline: (await import('../../../src/app/lib/group-event-pending')).loadGroupEventPending,
    };

    const identity = () => {
      localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Ich' }));
    };
    /** Lay a queue's stored text; the moments' queue through its store (it keeps its own form). */
    const lay = (queue: string, room: string, raw: string) => {
      if (queue === 'moment') moments.writeMomentPending(room, JSON.parse(raw));
      else if (writers[queue]) writers[queue](room, JSON.parse(raw));
      else localStorage.setItem(PREFIX[queue] + room, raw);
    };
    const loaded = (queue: string, room: string): string => j(loaders[queue](room));
    const clearQueues = () => {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i)!);
      for (const k of keys) if (k.includes('_pending_') || k === POT_KEY) localStorage.removeItem(k);
      for (const room of [ROOM, ROOM_B]) moments.writeMomentPending(room, []);
    };
    const momentGroups = (items: unknown[]): Record<string, string | null> => {
      const byId = new Map<string, string>();
      for (const m of moments.loadMoments()) if (m.groupId) byId.set(m.id, m.groupId);
      const out: Record<string, string | null> = {};
      for (const it of items) {
        const id = (it as { momentId?: unknown } | null)?.momentId;
        out[j(id) ?? 'null'] = byId.get(id as string) ?? null;
      }
      return out;
    };
    const dates = (items: unknown[]): Record<string, number | null> => {
      const s = new Set<string>();
      for (const it of items) {
        stampsIn(it, 1, s);
        const ts = (it as { evt?: { ts?: unknown } } | null)?.evt?.ts;
        if (typeof ts === 'string') s.add(ts);
      }
      const out: Record<string, number | null> = {};
      for (const x of [...s].sort()) {
        const t = Date.parse(x);
        out[x] = Number.isNaN(t) ? null : t;
      }
      return out;
    };

    const scenarios: Array<{ name: string; steps: unknown[] }> = [];
    let world: { members: string; meta: string; history: Record<string, string> } | null = null;
    for (const sc of SCENARIOS) {
      localStorage.clear();
      identity();
      world = null;
      const out: unknown[] = [];
      for (const step of sc.steps) {
        clock = (step.now as number | undefined) ?? T0;
        let rec: Record<string, unknown> = {};
        try {
          switch (step.op) {
            case 'stamp': {
              const item = JSON.parse(step.item as string);
              const ack = JSON.parse(step.ack as string);
              const sending = step.sending === undefined ? undefined : JSON.parse(step.sending as string);
              rec = { ret: j(receipts.stampReceipt(item, step.kind as never, ack, sending)) };
              break;
            }
            case 'marks':
              rec = { ret: j(receipts.receiptOf(step.item === null ? undefined : JSON.parse(step.item as string))) };
              break;
            case 'wire':
              rec = { ret: j(receipts.withoutReceipt(JSON.parse(step.item as string))) };
              break;
            case 'remove': case 'bump': case 'end': case 'deadlines': case 'mint':
            case 'askIds': case 'reopen': case 'answered': {
              let current: unknown[] = JSON.parse(step.items as string);
              let wrote: string | null = null;
              const store = {
                load: () => (current = JSON.parse(step.items as string)) as never[],
                write: (_room: string, items: unknown[]) => { wrote = j(items); return !step.refuse; },
              };
              const ops = receipts.receiptQueue(step.kind as never, store);
              let ret: unknown;
              let drawn: string[] | undefined;
              if (step.op === 'remove') ret = ops.removeByAckIds(ROOM, JSON.parse(step.ackIds as string));
              else if (step.op === 'bump') {
                const n = ops.bumpAttempts(ROOM, step.ackId as string);
                const cap = pipeline.quietAfterFor(step.kind as never);
                ret = { attempts: n, ends: cap !== null && n >= cap };
              } else if (step.op === 'end') ret = ops.endTrying(ROOM, step.ackId as string, step.until as number);
              else if (step.op === 'deadlines') ret = ops.ensureDeadlines(ROOM, step.now as number);
              else if (step.op === 'mint') {
                ret = ops.ensureReceiptIds(ROOM);
                const before = JSON.parse(step.items as string) as unknown[];
                const after = wrote === null ? [] : (JSON.parse(wrote) as unknown[]);
                drawn = after.filter((_, i) => !receipts.receiptOf(before[i]).ackId).map((x) => receipts.receiptOf(x).ackId as string);
              } else if (step.op === 'askIds') ret = ops.askIds(ROOM);
              else if (step.op === 'reopen') {
                const picks = step.picks as boolean[];
                ret = ops.reopenEnded(ROOM, (item) => picks[current.indexOf(item)] ?? false, step.now as number);
              } else {
                ret = ops.sendingsAnsweredBy(ROOM, JSON.parse(step.ackIds as string));
              }
              rec = { ret: j(ret) ?? null, wrote, ...(drawn ? { drawn } : {}) };
              break;
            }
            case 'scan': {
              clearQueues();
              lay(step.queue as string, ROOM, step.raw as string);
              const items = loaded(step.queue as string, ROOM);
              const mg = step.queue === 'moment' ? momentGroups(JSON.parse(items)) : undefined;
              let ret: string;
              try {
                ret = j(queues.readCirclePending().map((e) => ({ groupId: e.groupId, key: e.key, ...(e.triesUntil !== undefined ? { triesUntil: e.triesUntil } : {}) })));
              } catch (e) {
                ret = j({ throws: (e as Error).name });
              }
              rec = { items, ret, ...(mg ? { momentGroups: mg } : {}) };
              break;
            }
            case 'raw':
              localStorage.setItem(step.key as string, step.value as string);
              rec = {};
              break;
            case 'world': {
              world = { members: step.members as string, meta: step.meta as string, history: step.history as Record<string, string> };
              localStorage.setItem('aregoland_group_members', world.members);
              localStorage.setItem('aregoland_group_meta', world.meta);
              for (const [gid, h] of Object.entries(world.history)) localStorage.setItem('aregoland_msg_' + gid, h);
              rec = {};
              break;
            }
            case 'sweep': case 'dropInvites': {
              clearQueues();
              const queue = (step.queue as string | undefined) ?? 'timeline';
              const room = step.room as string;
              lay(queue, room, step.raw as string);
              const items = loaded(queue, room);
              const realSet = Storage.prototype.setItem;
              if (step.refuse) {
                Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
                  if (k.includes('_pending_') || k === POT_KEY) throw new DOMException('full', 'QuotaExceededError');
                  return realSet.call(this, k, v);
                };
              }
              const rawBefore = localStorage.getItem(keyOf(queue, room));
              let ret: unknown;
              try {
                ret = step.op === 'sweep'
                  ? sweep.sweepCirclePendingAtStart(T0)
                  : sweep.settleGroupInviteHeardFrom(step.groupId as string, room.split(':')[0]);
              } finally {
                Storage.prototype.setItem = realSet;
              }
              const rawAfter = localStorage.getItem(keyOf(queue, room));
              const parsed = JSON.parse(items) as unknown[];
              const devices = new Set<string>([room.split(':')[0]]);
              for (const list of Object.values(JSON.parse(world?.members ?? '{}') as Record<string, Array<{ deviceId?: string }>>)) {
                for (const m of list) if (m.deviceId) devices.add(m.deviceId);
              }
              const words: Record<string, unknown[]> = {};
              for (const gid of Object.keys(world?.history ?? {})) {
                words[gid] = chats.loadHistory(gid).map((m) => ({ sender: m.sender, senderDeviceId: m.senderDeviceId, at: (m as { at?: number }).at }));
                for (const m of words[gid] as Array<{ senderDeviceId?: string }>) if (m.senderDeviceId) devices.add(m.senderDeviceId);
              }
              const index = targets.buildDeliveryIndex();
              const sameAccount: string[] = [];
              for (const a of [...devices].sort()) for (const b of [...devices].sort()) if (a !== b && index.sameAccount(a, b)) sameAccount.push(`${a}|${b}`);
              rec = {
                items,
                target: room.split(':')[0],
                ret: j(ret),
                // The core answers the list it would write; a refused write lies on the shelf, where the loader reads it.
                wrote: rawAfter === rawBefore && !step.refuse ? null : loaded(queue, room),
                dates: dates(parsed),
                sameAccount,
                words,
                ...(queue === 'moment' ? { momentGroups: momentGroups(parsed) } : {}),
              };
              break;
            }
            case 'newestStamp': {
              const item = JSON.parse(step.item as string);
              rec = { ret: j(sweep.newestStampOf(item)), dates: dates([item]) };
              break;
            }
            default: throw new Error(`circle-receipts vectors: no op ${step.op}`);
          }
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-receipts vectors:')) throw e;
          rec = { ...rec, ret: j({ throws: (e as Error).name }) };
        }
        out.push({ ...step, ...rec });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    localStorage.clear();
    clock = T0;
    return {
      about: 'Kreis receipt queues: the marks _receipt, one queue\'s operations, the scan, the start sweep (card 11 11.66, 1758l/1758m/2950q/2754/3460/3911)',
      scenarios,
    };
  } finally {
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (hadIdb) Object.defineProperty(globalThis, 'indexedDB', hadIdb);
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-receipts: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as Array<{ op: string; ret: string; wrote?: string | null }>;
  if (!steps.some((s) => s.ret?.includes('throws'))) problems.push('circle-receipts: no step makes the code throw');
  if (!steps.some((s) => s.op === 'sweep' && s.ret?.includes('"removed":1'))) problems.push('circle-receipts: the sweep removed nothing');
  if (!steps.some((s) => s.op === 'mint' && s.ret === 'true')) problems.push('circle-receipts: no receipt id was minted');
  return problems;
}
