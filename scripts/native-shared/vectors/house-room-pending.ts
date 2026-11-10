/**
 * House pending-queue vectors (N2, 4013e; card 6 part 6, slice e): written by
 * the web app's own functions in `room-task-pending.ts` (the room-task queue
 * per pair line — since 4350b in the travelling pot, queue `room-task`: its key, adding with
 * its dedupe and a removal taking a task's upserts and comments along, taking
 * an item off only when it carries the message that went out; the three
 * receivers with their two membership questions) and `group-event-pending.ts`
 * (the group-event queue per line — since 4348 in the travelling pot, queue
 * `timeline`: the event key, what a fresher event supersedes, parking, writing, removing,
 * clearing a group, and whether something still waits — trying or stopped).
 *
 * `scenarios`, with the harness of `people.ts`: before each scenario the
 * store is empty, the clock moves one minute per step, every step records its
 * answer (`ret`, JSON text, or the error's name), the events fired and the
 * stored texts after. Arguments are JSON text (absent = `undefined`). `in`
 * is what the adapter hands the core from the web — the lines that hold a
 * queue (`rooms`, from `listLocalKeys`) and the entry card 11 stamped
 * (`item`, as JSON text); `asked` are the web's answers the rules need — my device in the
 * house (`hausDevice`) and an entry's deadline (`triesUntil`, card 11's
 * marks). Timers and sends stay on the web.
 *
 * Since 4013e these functions are adapters over the core
 * (`core/src/cards/house/room_pending.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the
 * switch (`core/tests/vectors_house_room_pending.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, problemsOf, text, withRig, T0, MIN, iso } from './people';

const S = 'space-pend';
const F = 'f1f1f1f1f1f1f1f1f1f1f1f1';
const L = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const K = 'e5e5e5e5e5e5e5e5e5e5e5e5';
const X = '9a9a9a9a9a9a9a9a9a9a9a9a';
const R1 = `${F}:${L}`;
const R2 = `${F}:${K}`;
const RT = 'aregoland_room_tasks_pending_';
// 4348: the group-event queue lies in the travelling pot — not under a key of its
// own per line; each of its steps carries the lists handed in (`in.queue` /
// `in.queues`) and the lists laid (`wrote`).
export const KEYS = [`${RT}${R1}`, `${RT}${R2}`, 'aregoland_spaces', `aregoland_room_tasks_${S}`, `aregoland_room_task_comments_${S}`, `aregoland_room_task_tombstones_${S}`] as const;

const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const args = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, j(v)]));
const st = (op: string, o: Record<string, unknown> = {}): Step => ({ op, ...args(o) });

const at = (m: number) => iso(T0 + m * MIN);
const task = (id: string, o: Record<string, unknown> = {}) => ({ id, spaceId: S, title: 'T', assignedTo: [L], status: 'open', createdBy: F, createdAt: at(0), updatedAt: at(1), ...o });
const up = (id: string, o: Record<string, unknown> = {}) => ({ kind: 'room_task_upsert', spaceId: S, taskId: id, msg: { _t: 'room_task_upsert', spaceId: S, task: task(id, o) } });
const rm = (id: string) => ({ kind: 'room_task_remove', spaceId: S, taskId: id, msg: { _t: 'room_task_remove', spaceId: S, taskId: id, removedAt: at(2) } });
const cm = (id: string, cid: string) => ({ kind: 'room_task_comment', spaceId: S, taskId: id, commentId: cid, msg: { _t: 'room_task_comment', spaceId: S, comment: { id: cid, roomTaskId: id, authorId: L, text: 'x', createdAt: at(1) } } });

// ── the room-task queue ─────────────────────────────────────────────────────
const RT_QUEUE: Scenario = {
  name: 'the room-task queue',
  steps: [
    // 4350b: the lines are this device's pair rooms (the pot addresses the target device).
    raw('aregoland_identity', { deviceId: F }),
    st('rtLoad', { roomId: R1 }),
    ...[up('t-1'), rm('t-1'), cm('t-1', 'c-1'), { kind: 'other', spaceId: S, taskId: 't' }, { kind: 'room_task_comment', spaceId: 5, taskId: null }].map((item) => st('rtKey', { item })),
    st('rtAdd', { roomId: R1, item: up('t-1') }),
    st('rtAdd', { roomId: R1, item: up('t-1', { title: 'neuer', updatedAt: at(5) }) }),
    st('rtAdd', { roomId: R1, item: up('t-2') }),
    st('rtAdd', { roomId: R1, item: cm('t-1', 'c-1') }), st('rtAdd', { roomId: R1, item: cm('t-1', 'c-2') }), st('rtAdd', { roomId: R1, item: cm('t-1', 'c-1') }),
    st('rtAdd', { roomId: R2, item: up('t-1') }),
    st('rtLoad', { roomId: R1 }),
    // A removal takes the task's upserts and comments along — in this line only.
    st('rtAdd', { roomId: R1, item: rm('t-1') }), st('rtLoad', { roomId: R1 }), st('rtLoad', { roomId: R2 }),
    st('rtAdd', { roomId: R1, item: rm('t-1') }),
    // Taken off only with the message that went out; without one, by kind and key.
    st('rtRemove', { roomId: R1, kind: 'room_task_upsert', key: `${S}:t-2`, msg: up('t-2', { title: 'anders' }).msg }),
    st('rtLoad', { roomId: R1 }),
    st('rtRemove', { roomId: R1, kind: 'room_task_upsert', key: `${S}:t-2`, msg: up('t-2').msg }),
    st('rtRemove', { roomId: R1, kind: 'room_task_comment', key: `${S}:t-1`, msg: undefined }),
    st('rtRemove', { roomId: R1, kind: 'room_task_remove', key: `${S}:t-1` }),
    st('rtLoad', { roomId: R1 }),
    st('rtRemove', { roomId: R2, kind: 'room_task_upsert', key: `${S}:t-1`, msg: null }),
    st('rtRemove', { roomId: R2, kind: 'room_task_upsert', key: `${S}:t-1` }),
    // A full device: the item waits on the shelf, and is read back from there.
    { op: 'full', on: true },
    st('rtAdd', { roomId: R2, item: up('t-9') }), st('rtLoad', { roomId: R2 }),
    st('rtRemove', { roomId: R2, kind: 'room_task_upsert', key: `${S}:t-9` }), st('rtLoad', { roomId: R2 }),
    { op: 'full', on: false },
    // The queue as it lies (4350b: laid through its writer — what is no object is no order).
    ...[[], [5], [null], [up('t-1'), null], [{}]].flatMap((items) => [
      st('rtWrite', { roomId: R1, items }), st('rtLoad', { roomId: R1 }),
      st('rtWrite', { roomId: R1, items }), st('rtAdd', { roomId: R1, item: up('t-3') }),
      st('rtWrite', { roomId: R1, items }), st('rtRemove', { roomId: R1, kind: 'room_task_upsert', key: `${S}:t-3` }),
    ]),
  ],
};

// ── the receivers ───────────────────────────────────────────────────────────
const HOUSE = [{ id: S, founderId: F, members: [{ deviceId: F, role: 'founder' }, { deviceId: L, role: 'Lehrer' }] }];
const RECEIVE: Scenario = {
  name: 'what arrives over a line',
  steps: [
    st('hUpsert', { msg: up('t-1').msg, sender: F }),
    raw('aregoland_spaces', HOUSE),
    // I am no member (no identity), then I am.
    st('hUpsert', { msg: up('t-1').msg, sender: F }),
    raw('aregoland_identity', { deviceId: L }),
    st('hUpsert', { msg: up('t-1').msg, sender: F }),
    st('hUpsert', { msg: up('t-2').msg, sender: X }), st('hUpsert', { msg: up('t-3').msg, sender: null }), st('hUpsert', { msg: up('t-4').msg }),
    st('hUpsert', { msg: up('t-5').msg, sender: L }),
    st('hUpsert', { msg: { _t: 'room_task_upsert', spaceId: 5, task: task('t-6') }, sender: F }), st('hUpsert', { msg: null, sender: F }), st('hUpsert', { msg: 'x', sender: F }),
    st('hUpsert', { msg: { _t: 'room_task_upsert', spaceId: 'space-other', task: task('t-7', { spaceId: 'space-other' }) }, sender: F }),
    st('hComment', { msg: cm('t-1', 'c-1').msg, sender: L }), st('hComment', { msg: cm('t-1', 'c-2').msg, sender: F }), st('hComment', { msg: cm('t-1', 'c-3').msg, sender: X }),
    st('hRemove', { msg: rm('t-1').msg, sender: L }), st('hRemove', { msg: rm('t-1').msg, sender: X }), st('hRemove', { msg: rm('t-1').msg, sender: F }),
    st('hRemove', { msg: { _t: 'room_task_remove', spaceId: S, taskId: 7 }, sender: F }), st('hRemove', { msg: {}, sender: F }),
    // Not a member any more.
    raw('aregoland_identity', { deviceId: X }),
    st('hUpsert', { msg: up('t-8').msg, sender: F }),
  ],
};

// ── the group-event queue ───────────────────────────────────────────────────
const G = 'group-aaaa';
const G2 = 'group-bbbb';
const ev = (action: string, o: Record<string, unknown> = {}) => ({ action, groupId: G, ...o });
const EVENTS = [
  ev('group_announce', { members: [{ deviceId: L }, { deviceId: K }], name: 'Kreis' }), ev('meta_updated', { name: 'Neu' }),
  ev('member_added', { member: { deviceId: K } }), ev('member_removed', { memberDeviceId: K }), ev('left'), ev('member_added'), ev('member_removed'),
  ev('other'), { action: 'left', groupId: 5 }, ev('member_added', { member: null }),
];
const geAdd = (roomId: string, peer: string, evt: unknown, ack: unknown = null) => st('geAdd', { roomId, peer, evt, ack });
const GE_QUEUE: Scenario = {
  name: 'the group-event queue',
  steps: [
    // The lines are this device's pair rooms (the pot addresses the target device).
    raw('aregoland_identity', { deviceId: F }),
    st('geLoad', { roomId: R1 }),
    ...EVENTS.map((evt) => st('geKey', { evt })),
    geAdd(R1, L, ev('group_announce', { members: [{ deviceId: L }] }), 'ack-1'),
    geAdd(R1, L, ev('meta_updated', { name: 'Neu' })),
    geAdd(R1, L, ev('member_added', { member: { deviceId: K } }), 'ack-2'),
    geAdd(R1, L, ev('meta_updated', { name: 'Neuer', _ob: 'ob-1' })),
    st('geLoad', { roomId: R1 }),
    // A removal of K supersedes K's add; then K is announced again.
    geAdd(R1, L, ev('member_removed', { memberDeviceId: K })), st('geLoad', { roomId: R1 }),
    geAdd(R1, L, ev('group_announce', { members: [{ deviceId: L }] })), st('geLoad', { roomId: R1 }),
    geAdd(R1, L, ev('group_announce', { members: [{ deviceId: L }, { deviceId: K }] })), st('geLoad', { roomId: R1 }),
    // Another group is untouched; removing the line's own peer clears its group history.
    geAdd(R1, L, { action: 'meta_updated', groupId: G2, name: 'B' }),
    geAdd(R1, L, ev('member_removed', { memberDeviceId: L })), st('geLoad', { roomId: R1 }),
    geAdd(R2, K, ev('left')), geAdd(R2, K, { action: 'left', groupId: G2 }),
    // Whether something still waits.
    st('geState', { groupId: G, action: 'member_removed' }), st('geState', { groupId: G, action: 'left' }), st('geState', { groupId: G, action: 'meta_updated' }), st('geState', { groupId: 'none', action: 'left' }),
    { ...st('geState', { groupId: G, action: 'left' }), now: T0 + 400 * 24 * 60 * MIN },
    st('geRemove', { roomId: R1, key: `meta:${G2}` }), st('geRemove', { roomId: R1, key: 'nope' }), st('geLoad', { roomId: R1 }),
    st('geWrite', { roomId: R1, items: [{ key: 'k-1', evt: ev('left') }] }), st('geLoad', { roomId: R1 }),
    st('geWrite', { roomId: R1, items: [] }), st('geLoad', { roomId: R1 }),
    st('geRemoveGroup', { groupId: G }), st('geLoad', { roomId: R2 }),
    st('geRemove', { roomId: R2, key: `left:${G2}` }), st('geLoad', { roomId: R2 }),
    // A full device: parking is refused and said so.
    { op: 'full', on: true }, geAdd(R1, L, ev('left')), { op: 'full', on: false },
    // The queue as it lies (laid through its writer: what is no object is no order).
    ...[[5], [null, { key: 5 }, { key: 'k', evt: ev('left') }], [{ key: 'k' }], [{ key: 'k', evt: null }]].flatMap((items) => [
      st('geWrite', { roomId: R1, items }), st('geLoad', { roomId: R1 }),
      st('geWrite', { roomId: R1, items }), geAdd(R1, L, ev('meta_updated')),
      st('geWrite', { roomId: R1, items }), st('geRemove', { roomId: R1, key: 'k' }),
      st('geWrite', { roomId: R1, items }), st('geState', { groupId: G, action: 'left' }),
      st('geWrite', { roomId: R1, items }), st('geRemoveGroup', { groupId: G }),
    ]),
  ],
};

export const SCENARIOS = [RT_QUEUE, RECEIVE, GE_QUEUE];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

async function rigOps() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards?.();
  const P = await import('../../../src/app/lib/room-task-pending');
  const E = await import('../../../src/app/lib/group-event-pending');
  const { hausIdentity } = await import('../../../src/app/lib/identities/haus-identity');
  const { receiptOf, stampReceipt } = await import('../../../src/app/lib/circle-receipts');
  const { loadCircleQueue } = await import('../../../src/app/lib/circle-pot');
  const lines = [R1, R2];
  const queueOf = (room: string) => loadCircleQueue<unknown>(room, 'timeline');
  // 4350b: the room-task queue lies in the pot too (queue `room-task`).
  const rtQueueOf = (room: string) => loadCircleQueue<unknown>(room, 'room-task');
  return async (s: Step): Promise<{ ret: unknown; in?: unknown; extra?: Record<string, unknown> }> => {
    const a = s as Record<string, unknown>;
    const v = (k: string) => val(a[k]) as never;
    // What the adapter hands in, and what the core will ask — answered by the web.
    const asked: Array<{ fn: string; args: Array<string | null>; answer: unknown }> = [];
    const put = (fn: string, x: unknown, answer: unknown) => {
      const arg = [x === undefined ? null : JSON.stringify(x)];
      if (!asked.some((o) => o.fn === fn && o.args[0] === arg[0])) asked.push({ fn, args: arg, answer: answer === undefined ? null : answer });
    };
    const msg = val(a.msg) as { spaceId?: unknown } | undefined;
    if (msg && typeof msg === 'object' && typeof msg.spaceId === 'string') put('hausDevice', msg.spaceId, hausIdentity(msg.spaceId)?.deviceId ?? null);
    for (const room of lines) {
      for (const q of queueOf(room)) if (q && typeof q === 'object') put('triesUntil', q, receiptOf(q).triesUntil ?? null);
    }
    const given: Record<string, unknown> = {};
    // 4348: the lists the adapter hands the core, as the pot holds them.
    if (s.op === 'geLoad' || s.op === 'geAdd' || s.op === 'geRemove') given.queue = queueOf(v('roomId'));
    if (s.op === 'rtLoad' || s.op === 'rtAdd' || s.op === 'rtRemove') given.queue = rtQueueOf(v('roomId'));
    // As JSON text: the entry card 11 stamped (its member order is the web's).
    if (s.op === 'rtAdd') given.item = JSON.stringify(stampReceipt(v('item') as object, P.roomTaskRow(v('item')), null));
    if (s.op === 'geState' || s.op === 'geRemoveGroup') given.queues = Object.fromEntries(E.listGroupEventPendingRooms().map((room) => [room, queueOf(room)]));
    if (s.op === 'geAdd') {
      const evt = v('evt') as Record<string, unknown>;
      const { _ob: _drop, ...bare } = evt ?? {};
      void _drop;
      // As JSON text: its member order is the web's (a reader may sort a parsed object's keys).
      given.item = JSON.stringify(stampReceipt({ key: E.groupEventKey(evt as never), evt: bare as never }, 'group-timeline', v('ack')));
    }
    let ret: unknown;
    try {
      switch (s.op) {
        case 'rtLoad': ret = text(P.loadRoomTaskPending(v('roomId'))); break;
        case 'rtKey': ret = text(P.roomTaskPendingKey(v('item'))); break;
        case 'rtAdd': ret = text(P.addRoomTaskPending(v('roomId'), v('item'))); break;
        case 'rtRemove': ret = text(P.removeRoomTaskPending(v('roomId'), v('kind'), v('key'), v('msg'))); break;
        case 'rtWrite': ret = text(P.writeRoomTaskPending(v('roomId'), v('items'))); break;
        case 'hUpsert': ret = text(P.handleRoomTaskUpsert(v('msg'), v('sender'))); break;
        case 'hRemove': ret = text(P.handleRoomTaskRemove(v('msg'), v('sender'))); break;
        case 'hComment': ret = text(P.handleRoomTaskComment(v('msg'), v('sender'))); break;
        case 'geKey': ret = text(E.groupEventKey(v('evt'))); break;
        case 'geLoad': ret = text(E.loadGroupEventPending(v('roomId'))); break;
        case 'geAdd': {
          ret = text(E.addGroupEventPending(v('roomId'), v('peer'), v('evt'), v('ack')));
          // The stamp is reproducible: the entry the old code stored is the one handed in.
          // 4348: the pot names the entry's order in its marks (`_receipt.order`), and its deadline is the order's.
          const q = E.loadGroupEventPending(v('roomId')) as Array<Record<string, unknown>>;
          const last = q[q.length - 1];
          const { order: _o, ...marks } = (last?._receipt ?? {}) as Record<string, unknown>;
          void _o;
          if (ret === 'true' && JSON.stringify({ ...last, _receipt: marks }) !== given.item) throw new Error('room pending vectors: the stamp is not reproducible');
          break;
        }
        case 'geWrite': ret = text(E.writeGroupEventPending(v('roomId'), v('items'))); break;
        case 'geRemove': ret = text(E.removeGroupEventPending(v('roomId'), v('key'))); break;
        case 'geRemoveGroup': ret = text(E.removeGroupEventPendingForGroup(v('groupId'))); break;
        case 'geState': ret = text(E.pendingGroupEventState(v('groupId'), v('action'), Date.now())); break;
        default: throw new Error(`room pending vectors: no op ${s.op}`);
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('room pending vectors:')) throw e;
      ret = { throws: (e as Error).name };
    }
    // 4348: what the group-event steps laid — the line's list, or each line's for a group's clearing.
    const wrote = s.op === 'geAdd' || s.op === 'geRemove' ? { wrote: queueOf(v('roomId')) }
      : s.op === 'rtAdd' || s.op === 'rtRemove' ? { wrote: rtQueueOf(v('roomId')) }
      : s.op === 'geRemoveGroup' ? { wrote: Object.fromEntries(Object.keys(given.queues as object).map((room) => [room, queueOf(room)])) }
        : {};
    return { ret, in: given, extra: { asked, ...wrote } };
  };
}

export async function build() {
  const scenarios = await withRig('house-room-pending-4013e', KEYS, async (rig) => {
    const op = await rigOps();
    const common = commonOps(rig, () => ({}));
    return play(rig, SCENARIOS, common, op);
  });
  return {
    note: 'Card 6 pending queues (4013e, card 6 part 6e). scenarios: each starts on an empty store; every step is one web function with its arguments as JSON text (absent = undefined), its answer ret (JSON text, or the error it threw), what the adapter hands in (in: rooms, item), the web\'s answers it needed (asked: hausDevice, triesUntil), the events and the stored texts after (store = committed, shelf = waiting writes).',
    sources: ['src/app/lib/room-task-pending.ts', 'src/app/lib/group-event-pending.ts'],
    scenarios,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc as never, 'house-room-pending', [
    ['a room-task item queued', (s) => s.op === 'rtAdd' && s.ret === 'true'],
    ['a task taken in over a line', (s) => s.op === 'hUpsert' && s.ret === 'true'],
    ['a task refused over a line', (s) => s.op === 'hUpsert' && s.ret === 'false'],
    ['a group event parked', (s) => s.op === 'geAdd' && s.ret === 'true'],
    ['a stopped event', (s) => s.op === 'geState' && s.ret === '"stopped"'],
    ['a trying event', (s) => s.op === 'geState' && s.ret === '"trying"'],
    ['a stored queue that throws', (s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in (s.ret as object)],
  ]);
}
