/**
 * Day task-invitation vectors (N2, card 5 part 6, cover 4099; card 5 5.41,
 * 5.60, 802, 817b, 1817ag, 1831, 1874, 1967f, 2076, 2755, 2944e, 3300n): the
 * pending queue of invited tasks and lists and what arrives from the other
 * members, written by the web app's own functions (`task-invitations.ts`) —
 *
 *   * the queue's own rules: the key an entry replaces another under, the row
 *     of the delivery door per sort, the sending an entry belongs to in the
 *     ledger, the view of a stored order, what parking an entry removes and
 *     stores (the order without its counter and deadline, its receipt, its
 *     row, the ledger's parked notes for the sending and the first
 *     invitation), which entries a removal, a deadline and a counter touch,
 *     what a receipt clears and what it reaches, the old device-local queue
 *     lifted into the pot;
 *   * the room's flush: per entry the trying ended, the resend with its row
 *     and receipt, FIFO on a failed send, a receipt-waiting entry counted and
 *     ended at its cap, an own-send-ok entry removed;
 *   * whether a peer still belongs to a task (the three sender checks stay
 *     on the web: card 4's person index, the own registry, the actor proof
 *     — the receivers read their answer as `proven` facts);
 *   * the contact rebuilders (what is rebuilt from the store, and when the
 *     answer is „gone");
 *   * the receivers: a task invite, a status, a call-off, an approval report
 *     and decision, a list invite, a list item's status, a withdrawal of a
 *     task and of a list, a member's leave — the sender bound to the line,
 *     the approval guard, the owner checks — with the stores after.
 *
 * Each step is the adapter's question to part `taskinvites` — name `q`, the
 * argument text `a` (`day-core.ts` marks; `facts` = what only the web holds:
 * the person index's answers, the ledger, `Date.parse`) — with what the web
 * function returned (`ret`) or did (the queue's orders after as a
 * projection, the ledger's parked notes, the sends, the stores after).
 *
 * Once the web switch lands these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_day_task_invites.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

type Rec = Record<string, unknown>;
interface Step { k: string; q: string; a: string; ret?: string; [more: string]: unknown }
interface Scenario { name: string; seed: Record<string, string>; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);

function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now(): number { return FIXED_NOW; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const OWN2 = 'a2a2a2a2a2a2a2a2a2a2a2a2';
const PEER = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const OTHER = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const STRANGER = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const ROOM = `${ME}:${PEER}`;
const T0 = '2026-10-10T08:00:00.000Z';
const LATER = '2026-10-20T08:00:00.000Z';
const FUTURE = '2026-10-21T12:30:00.000Z';
const JWK = { kty: 'EC', crv: 'P-256', x: 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU', y: 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0' };
const PRIV = { ...JWK, d: 'jpsQnnGQmL-YBIffH1136cspYG6-0iY7X1fCE9-E9LI' };

const M = (deviceId: string, over: Rec = {}) => ({ deviceId, name: `N ${deviceId.slice(0, 2)}`, status: 'open', updatedAt: T0, ...over });
const T = (id: string, over: Rec = {}) => ({ id, title: `T ${id}`, status: 'open', createdAt: T0, updatedAt: T0, ...over });

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('day-task-invites-vectors');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  Object.defineProperty(g, 'dispatchEvent', { value: () => true, configurable: true, writable: true });
  const quiet = [console.error, console.warn, console.info, console.log] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const { dayText } = await import('../../../src/app/lib/day-core');
    const TI = await import('../../../src/app/lib/task-invitations');
    const TS = await import('../../../src/app/lib/tasks');
    const DQ = await import('../../../src/app/lib/delivery-queue');
    const SL = await import('../../../src/app/lib/sending-ledger');
    const { getContactRebuilder } = await import('../../../src/app/lib/contact-delivery');
    const { buildDeliveryIndex } = await import('../../../src/app/lib/delivery-targets');

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string, seed: Record<string, unknown> = {}) => {
      DQ.flushDeliveryAttempts();
      SL.flushSendingLedger();
      localStorage.clear();
      store.resetLocalWriteState();
      const s: Record<string, string> = {
        aregoland_identity: j({ deviceId: ME, displayName: 'Anna', publicKeyJwk: JWK, privateKeyJwk: PRIV, keyType: 'jwk', createdAt: T0 }),
        aregoland_device_sync_known_devices: j([OWN2]),
      };
      for (const [k, v] of Object.entries(seed)) s[k] = typeof v === 'string' ? v : j(v);
      for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v);
      cur = { name, seed: s, steps: [] };
      scenarios.push(cur);
    };
    const ret = (call: () => unknown): string => {
      try { return dayText({ v: call() }); } catch (e) { if (!(e instanceof TypeError)) throw e; return j({ throws: 'TypeError' }); }
    };
    const q = (name: string, args: Rec, call: () => unknown, more: Rec = {}) => { cur.steps.push({ k: 'q', q: name, a: dayText(args), ret: ret(call), ...more }); };

    // The queue as the core reads it and as the checks compare it.
    const orders = () => DQ.loadOrdersOf(PEER, 'task');
    const sumOf = (by: Record<string, number> | undefined) => Object.values(by ?? {}).reduce((a, b) => a + (b || 0), 0);
    /** receipt, row, the order's text, the account-wide attempts, the deadline. */
    const projection = () => j(orders().map((o) => [o.receipt, o.kind, j(o.order), sumOf(o.attemptsBy), o.triesUntil ?? null]));
    /** sending id → its parked notes, for the ledger's records. */
    const parked = () => {
      SL.flushSendingLedger();
      const out: Record<string, unknown> = {};
      try {
        for (const r of JSON.parse(localStorage.getItem('aregoland_sending_ledger') ?? '[]') as Array<{ id: string; parked?: unknown; reached?: unknown }>) {
          out[r.id] = { parked: r.parked ?? {}, reached: r.reached ?? {} };
        }
      } catch { /* none */ }
      return out;
    };
    // The ledger writes behind (2 s): what it holds is read after its flush.
    const ledgerText = () => { SL.flushSendingLedger(); return localStorage.getItem('aregoland_sending_ledger'); };
    /** One queue change: the orders before, the call, what changed. */
    const queueStep = (k: string, name: string, args: Rec, call: () => unknown, more: () => Rec = () => ({})) => {
      const before = projection();
      const ledger = ledgerText();
      const r = ret(call);
      DQ.flushDeliveryAttempts();
      cur.steps.push({ k, q: name, a: dayText(args), ret: r, before, after: projection(), ledger, parked: j(parked()), ...more() });
    };
    const park = (item: Rec) => {
      const before = orders().map((o) => o.receipt);
      queueStep('park', 'park', { orders: orders(), item, target: PEER }, () => TI.addTaskPending(ROOM, item as never));
      const minted = orders().map((o) => o.receipt).find((r) => !before.includes(r) && r.startsWith('local-'));
      if (minted) cur.steps[cur.steps.length - 1].minted = minted;
    };

    // ── the queue's own rules ───────────────────────────────────────────────
    const items: Rec[] = [
      { kind: 'task_invite', taskId: 'T1', msg: { _t: 'task_invite', taskId: 'T1' } },
      { kind: 'task_status_update', taskId: 'T1', msg: { _t: 'task_status_update', taskId: 'T1' } },
      { kind: 'task_list_invite', listId: 'L1', msg: { _t: 'task_list_invite', listId: 'L1' } },
      { kind: 'task_list_item_status', listId: 'L1', taskId: 'T2', msg: { _t: 'task_list_item_status', listId: 'L1', taskId: 'T2' } },
      { kind: 'task_list_invite_revoke', listId: 'L1', msg: { _t: 'task_list_invite_revoke', listId: 'L1' } },
      { kind: 'task_invite_revoke', taskId: 'T3', msg: { _t: 'task_invite_revoke', taskId: 'T3' } },
      { kind: 'task_invite_decline', taskId: 'T4', msg: { _t: 'task_invite_decline', taskId: 'T4' } },
      { kind: 'task_approval_report', taskId: 'T5', msg: { _t: 'task_approval_report', taskId: 'T5' } },
      { kind: 'task_approval_report', taskId: 'T5', msg: { _t: 'task_approval_report', taskId: 'T5', date: '2026-10-22' } },
      { kind: 'task_approval_decision', taskId: 'T5', memberDeviceId: PEER, msg: { _t: 'task_approval_decision', taskId: 'T5', date: '2026-10-22' } },
      { kind: 'task_approval_decision', taskId: 'T5', memberDeviceId: PEER, msg: { _t: 'task_approval_decision', taskId: 'T5', date: '' } },
      { kind: 'family_reward', msg: { _t: 'family_reward', award: { id: 'AW1' } } },
    ];
    // What may arrive over the pot or the old store: any shape.
    const odd: unknown[] = [
      { kind: 'task_invite', taskId: 7 }, { kind: 'task_invite' }, { kind: 'task_list_item_status', listId: null, taskId: { a: 1 } },
      { kind: 'task_approval_report', taskId: 'T', msg: null }, { kind: 'task_approval_report', taskId: 'T', msg: 'text' },
      { kind: 'task_approval_report', taskId: 'T', msg: { date: 5 } }, { kind: 'task_approval_decision', taskId: 'T', msg: { date: 'x' } },
      { kind: 'family_reward', msg: {} }, { kind: 'family_reward' }, { kind: 'family_reward', msg: { award: { id: ['a', 'b'] } } },
      { kind: 'nope', taskId: 'T' }, { kind: 'constructor' }, {}, null, 'text', 5,
      { kind: 'task_invite', taskId: 'T\ud800x' }, { kind: 'task_list_invite', listId: '' }, { kind: 'task_invite_revoke', taskId: true },
    ];
    scenario('rules');
    for (const item of [...items, ...odd]) {
      q('key', { item }, () => TI.pendingItemKey(item as never));
      q('sending', { item }, () => TI.sendingOfTaskItem(item as never));
    }
    for (const kind of [...new Set(items.map((i) => i.kind as string)), 'nope', '', undefined, 'toString']) {
      q('row', { kind }, () => TI.deliveryKindOfPendingTask(kind as never));
    }

    // ── parking, the view, removal, deadlines, counters ─────────────────────
    scenario('park');
    for (const item of items) park({ ...item, ackId: `ack-${String(item.kind)}-${String(item.taskId ?? item.listId ?? 'r')}` });
    // The same key again: the older entry goes, the fresh one comes.
    park({ ...items[0], ackId: 'ack-again', msg: { _t: 'task_invite', taskId: 'T1', v: 2 } });
    park({ ...items[1], ackId: 'ack-task_status_update-T1', msg: { _t: 'task_status_update', taskId: 'T1', v: 2 } });
    // Counter and deadline are not part of the order; a carried counter counts.
    park({ ...items[2], attempts: 3, triesUntil: 5, ackId: 'ack-carried' });
    // No receipt id: a fresh one is minted, never derived.
    park({ ...items[3], listId: 'L2' });
    park({ ...items[6], taskId: 'T9', ackId: '' });
    park({ ...items[6], taskId: 'T10', ackId: 5 });
    // A sort this build does not know is kept without a row.
    park({ kind: 'task_paket_aus_der_zukunft', taskId: 'TX', msg: {}, ackId: 'ack-x' });
    q('view', { orders: orders() }, () => TI.loadTaskPending(ROOM));
    const match = (k: string, kind: string, key: string) => queueStep(k, 'match', { orders: orders(), kind, key }, () =>
      k === 'remove' ? TI.removeTaskPending(ROOM, kind as never, key)
        : k === 'end' ? TI.endTaskPendingTrying(ROOM, kind as never, key)
          : TI.bumpTaskPendingAttempts(ROOM, kind as never, key));
    match('bump', 'task_list_invite', 'L1');
    match('bump', 'task_list_invite', 'L1');
    match('bump', 'task_approval_report', 'T5@2026-10-22');
    match('bump', 'task_invite', 'nope');
    match('end', 'task_status_update', 'T1');
    match('end', 'task_approval_decision', `T5:${PEER}`);
    match('remove', 'task_approval_report', 'T5');
    match('remove', 'task_invite', 'T1');
    match('remove', 'task_invite', 'T1');
    q('view', { orders: orders() }, () => TI.loadTaskPending(ROOM));

    // ── the first invitation in the ledger, a receipt ───────────────────────
    scenario('ledger');
    park({ ...items[0], ackId: 'r-t1' });
    park({ ...items[0], ackId: 'r-t1b', msg: { _t: 'task_invite', taskId: 'T1', v: 2 } });
    park({ ...items[2], ackId: 'r-l1' });
    park({ ...items[1], ackId: 'r-s1' });
    park({ ...items[3], ackId: 'r-i1' });
    park({ ...items[5], ackId: 'r-w1' });
    park({ ...items[4], ackId: 'r-w2' });
    park({ ...items[11], ackId: 'r-f1' });
    for (const [item, target] of [[items[0], PEER], [items[2], PEER], [items[0], OTHER], [items[1], PEER], [{ kind: 'task_invite' }, PEER], [{ kind: 'task_list_invite', listId: 'nope' }, PEER]] as Array<[Rec, string]>) {
      q('reached', { item, target }, () => TI.firstTaskInvitationReachedBy(item as never, target), { ledger: ledgerText() });
    }
    const acked = (ackIds: string[]) => {
      const before = orders();
      queueStep('acked', 'acked', { orders: before, ackIds }, () => TI.taskReceiptsReached(ROOM, ackIds));
    };
    acked(['r-t1b', 'r-s1', 'nope']);
    acked(['r-l1', 'r-i1', 'r-w1', 'r-w2', 'r-f1']);
    acked([]);
    for (const [item, target] of [[items[0], PEER], [items[2], PEER]] as Array<[Rec, string]>) {
      q('reached', { item, target }, () => TI.firstTaskInvitationReachedBy(item as never, target), { ledger: ledgerText() });
    }

    // ── the old device-local queue ──────────────────────────────────────────
    for (const [name, text] of [
      ['legacy plain', j([{ kind: 'task_invite', taskId: 'T1', msg: { _t: 'task_invite' }, ackId: 'old-1' }, { kind: 'task_status_update', taskId: 'T1', msg: {}, ackId: 'old-2', attempts: 3, triesUntil: FIXED_NOW + 1000 }])],
      ['legacy odd', j([null, 5, { kind: '' }, { kind: 'task_list_invite', listId: 'L1', msg: {}, ackId: 'old-3', attempts: '2' }, { kind: 'task_invite_decline', taskId: 'T4', msg: {}, ackId: 'old-4', attempts: 2.5, triesUntil: 'soon' }])],
      ['legacy text', j('ab')],
      ['legacy broken', '{nope'],
      ['legacy object', j({ kind: 'task_invite' })],
    ] as Array<[string, string]>) {
      scenario(name, { [`aregoland_tasks_pending_${ROOM}`]: text, [`aregoland_tasks_pending_${ME}:${OTHER}`]: j([{ kind: 'task_invite', taskId: 'T7', msg: {}, ackId: 'other-room' }]), aregoland_tasks_pending_group: j([{ kind: 'task_invite', taskId: 'T8' }]) });
      queueStep('legacy', 'legacy', { text }, () => TI.migrateLegacyTaskQueue(), () => ({
        rooms: j(Object.fromEntries([ROOM, `${ME}:${OTHER}`, 'group'].map((r) => [r, localStorage.getItem(`aregoland_tasks_pending_${r}`)]))),
        other: j(DQ.loadOrdersOf(OTHER, 'task').map((o) => [o.receipt, o.kind, j(o.order), sumOf(o.attemptsBy), o.triesUntil ?? null])),
      }));
    }

    // ── the room's flush ────────────────────────────────────────────────────
    let receiptRun = 0;
    const flush = async (name: string, list: Rec[], planAck: boolean, failOn: (method: string, n: number) => boolean, prep: () => void = () => {}) => {
      scenario(name);
      receiptRun++;
      for (const item of list) TI.addTaskPending(ROOM, { ...item, ...(item.ackId === undefined ? { ackId: `f${receiptRun}-${String(item.kind)}-${String(item.taskId ?? item.listId ?? '')}` } : {}) } as never);
      prep();
      DQ.flushDeliveryAttempts();
      const before = orders();
      const sends: Array<[string, string, boolean]> = [];
      const send = (method: string) => async (_room: unknown, msg: unknown) => {
        const ok = !failOn(method, sends.length + 1);
        sends.push([method, j(msg), ok]);
        return ok;
      };
      const manager = {
        peerSupportsPlanAck: () => planAck,
        sendTaskInvite: send('sendTaskInvite'), sendTaskStatusUpdate: send('sendTaskStatusUpdate'),
        sendTaskListInvite: send('sendTaskListInvite'), sendTaskListItemStatus: send('sendTaskListItemStatus'),
        sendTaskInviteRevoke: send('sendTaskInviteRevoke'), sendTaskListInviteRevoke: send('sendTaskListInviteRevoke'),
        sendTaskInviteDecline: send('sendTaskInviteDecline'), sendTaskApprovalReport: send('sendTaskApprovalReport'),
        sendTaskApprovalDecision: send('sendTaskApprovalDecision'), sendFamilyReward: send('sendFamilyReward'),
      };
      const beforeP = projection();
      await TI.flushTaskPendingQueue(manager as never, ROOM);
      DQ.flushDeliveryAttempts();
      cur.steps.push({ k: 'flush', q: 'flush', a: dayText({ orders: before, acknowledges: planAck }), before: beforeP, sends: j(sends), after: projection() });
    };
    const all = items.filter((_, i) => i !== 8 && i !== 10);
    await flush('flush all acknowledged', all, true, () => false);
    await flush('flush all, no receipts', all, false, () => false);
    await flush('flush fifo', all, true, (m) => m === 'sendTaskListInvite');
    await flush('flush first fails', all, true, (_m, n) => n === 1);
    await flush('flush at the cap', [items[0], items[1], items[7], items[11]], true, () => false, () => {
      for (const o of orders()) for (let n = 0; n < 7; n++) DQ.noteAttempt(PEER, o.receipt);
    });
    await flush('flush past the cap', [items[0], items[1]], true, () => false, () => {
      for (const o of orders()) for (let n = 0; n < 12; n++) DQ.noteAttempt(PEER, o.receipt);
    });
    await flush('flush ended', [items[0], items[1], items[2]], true, () => false, () => {
      const first = orders()[0];
      DQ.setOrderDeadlines(PEER, FIXED_NOW - 1, first.receipt);
    });
    await flush('flush unknown sort', [{ kind: 'task_paket_aus_der_zukunft', taskId: 'TX', msg: {} }, items[0]], true, () => false);
    await flush('flush without receipt ids', [{ ...items[0], ackId: null }, { ...items[1], ackId: null }], true, () => false);

    // ── whether a peer still belongs to a task ──────────────────────────────
    scenario('involved');
    for (const [members, peer] of [
      [[M(PEER)], PEER], [[M(OTHER)], PEER], [[], PEER], [undefined, PEER], [[M(OTHER), M(OWN2)], ME], [[M(STRANGER), M(OTHER)], PEER], [[null], PEER], ['x', PEER],
    ] as Array<[unknown, string]>) {
      const same: Record<string, boolean> = {};
      const idx = buildDeliveryIndex();
      if (Array.isArray(members)) for (const m of members) if (m && typeof m === 'object') same[(m as { deviceId: string }).deviceId] = idx.sameAccount((m as { deviceId: string }).deviceId, peer);
      q('involved', { members, peer, facts: { same } }, () => TI.peerStillInvolved(members as never, peer));
    }

    // ── the contact rebuilders ──────────────────────────────────────────────
    const facts = (peer: string | null, extra: unknown[] = []) => {
      const texts = new Set<string>();
      const ids = new Set<string>();
      const walk = (v: unknown) => {
        if (typeof v === 'string') { texts.add(v); if (/^[0-9a-f]{24}$/.test(v)) ids.add(v); return; }
        if (v === undefined) { texts.add('undefined'); return; }
        if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x);
      };
      try { walk(JSON.parse(localStorage.getItem('aregoland_tasks') ?? '[]')); } catch { /* none */ }
      try { walk(JSON.parse(localStorage.getItem('aregoland_task_lists') ?? '[]')); } catch { /* none */ }
      for (const x of extra) walk(x);
      for (const id of [ME, OWN2, PEER, OTHER, STRANGER]) ids.add(id);
      const parses: Record<string, number | null> = {};
      for (const t of texts) { const ms = Date.parse(t); parses[t] = Number.isNaN(ms) ? null : ms; }
      const provens: Record<string, boolean> = {};
      const same: Record<string, boolean> = {};
      const idx = buildDeliveryIndex();
      for (const id of ids) { provens[id] = TI.isSenderAccountProven(id, peer); same[id] = !!peer && idx.sameAccount(id, peer); }
      return { parses, provens, same };
    };
    const tasksSeed = () => ({
      aregoland_tasks: [
        T('t1', { invitedBy: ME, invitedMembers: [M(ME), M(PEER)] }),
        T('t2', { invitedBy: PEER, invitedMembers: [M(PEER), M(ME, { status: 'done', updatedAt: LATER })], cancelMarks: { '*': { by: ME, name: 'Anna', at: LATER }, x: { by: PEER, at: FUTURE } } }),
        T('t3', { invitedBy: PEER, recurrence: 'FREQ=DAILY', invitedMembers: [M(PEER), M(ME)], cancelMarks: { '2026-10-22': { by: ME, at: T0, lifted: true }, '2026-10-23': { by: ME, at: LATER } } }),
        T('t4', { invitedMembers: [M(OTHER)] }),
        T('t5', { invitedMembers: [M(ME), M(OWN2)] }),
        T('i1', { listId: 'L1', invitedBy: ME, invitedMembers: [M(ME), M(PEER)] }),
        T('i2', { listId: 'L1', invitedMembers: [M(PEER)] }),
        T('t6', { invitedMembers: [M(ME), M(PEER)], cancelMarks: { '*': { by: ME, at: 'not a time' }, y: { by: ME, at: LATER, lifted: true } } }),
      ],
      aregoland_task_lists: [
        { id: 'L1', title: 'Liste', createdAt: T0, updatedAt: T0, invitedMembers: [{ deviceId: PEER, name: 'P' }] },
        { id: 'L2', title: 'Fremd', createdAt: T0, updatedAt: T0, invitedBy: PEER, invitedMembers: [{ deviceId: OTHER, name: 'O' }] },
      ],
    });
    scenario('rebuild', tasksSeed());
    const sends: Array<[string, string]> = [];
    const rsend = (method: string) => async (_room: unknown, msg: unknown) => { sends.push([method, j(msg)]); return true; };
    TI.registerTaskContactRebuilders({
      sendTaskInvite: rsend('sendTaskInvite'), sendTaskStatusUpdate: rsend('sendTaskStatusUpdate'),
      sendTaskListInvite: rsend('sendTaskListInvite'), sendTaskListItemStatus: rsend('sendTaskListItemStatus'),
    } as never);
    for (const [kind, domKey, peer] of [
      ['task_invite', 't1', PEER], ['task_invite', 't4', PEER], ['task_invite', 'none', PEER], ['task_invite', 't5', OWN2],
      ['task_status_update', 't2', PEER], ['task_status_update', 't3', PEER], ['task_status_update', 't4', PEER], ['task_status_update', 't1', STRANGER],
      ['task_status_update', 't6', PEER], ['task_status_update', 'none', PEER],
      ['task_list_invite', 'L1', PEER], ['task_list_invite', 'L2', PEER], ['task_list_invite', 'none', PEER],
      ['task_list_item_status', 'L1:i1', PEER], ['task_list_item_status', 'L1:i2', PEER], ['task_list_item_status', 'L1', PEER], ['task_list_item_status', 'L2:i1', PEER],
    ] as Array<[string, string, string]>) {
      sends.length = 0;
      const room = `${ME}:${peer}`;
      const fact = facts(peer);
      const rb = getContactRebuilder(kind)!;
      let result: unknown;
      try { result = await rb(room, domKey, peer); } catch (e) { if (!(e instanceof TypeError)) throw e; result = { throws: 'TypeError' }; }
      cur.steps.push({ k: 'rebuild', q: 'rebuild', a: dayText({ kind, domKey, peer, me: ME, facts: { same: fact.same, parses: fact.parses } }), ret: j(result), sends: j(sends) });
    }

    // ── the receivers ───────────────────────────────────────────────────────
    const receiverSeed = () => ({
      aregoland_tasks: [
        T('r1', { invitedBy: PEER, invitedMembers: [M(PEER), M(ME)] }),
        T('apr', { invitedBy: PEER, requiresApproval: true, invitedMembers: [M(PEER), M(ME), M(OTHER)] }),
        T('own', { invitedBy: ME, requiresApproval: true, invitedMembers: [M(ME), M(PEER)] }),
        T('ser', { invitedBy: PEER, recurrence: 'FREQ=DAILY', dueDate: '2026-10-01', invitedMembers: [M(PEER), M(ME)] }),
        T('plain', { invitedMembers: [M(OTHER)] }),
        T('li1', { listId: 'L1', invitedBy: PEER, invitedMembers: [M(PEER), M(ME)] }),
      ],
      aregoland_task_lists: [
        { id: 'L1', title: 'Fremd', createdAt: T0, updatedAt: T0, invitedBy: PEER, invitedMembers: [{ deviceId: PEER, name: 'P' }, { deviceId: ME, name: 'Ich' }] },
        { id: 'L2', title: 'Meine', createdAt: T0, updatedAt: T0, invitedMembers: [{ deviceId: PEER, name: 'P' }] },
      ],
    });
    const KEYS = ['aregoland_tasks', 'aregoland_task_lists'];
    const handle = (type: string, msg: Rec, line: string | null, call: () => unknown) => {
      const f = facts(line, [msg]);
      const before = Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
      const r = ret(call);
      cur.steps.push({
        k: 'handle', q: 'handle', a: dayText({ type, msg, line, me: ME, facts: { provens: f.provens, parses: f.parses } }), ret: r,
        own: j([...TS.ownDeviceIds()]), before: j(before), after: j(Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]))),
      });
    };
    const H = {
      invite: (msg: Rec, line: string | null) => handle('task_invite', msg, line, () => TI.handleTaskInvite(msg as never, ME, 'Ich' as never, line)),
      status: (msg: Rec, line: string | null) => handle('task_status_update', msg, line, () => TI.handleTaskStatusUpdate(msg as never, line)),
      report: (msg: Rec, line: string | null) => handle('task_approval_report', msg, line, () => TI.handleTaskApprovalReport(msg as never, line)),
      decision: (msg: Rec, line: string | null) => handle('task_approval_decision', msg, line, () => TI.handleTaskApprovalDecision(msg as never, line)),
      listInvite: (msg: Rec, line: string | null) => handle('task_list_invite', msg, line, () => TI.handleTaskListInvite(msg as never, ME, 'Ich' as never, line)),
      listRevoke: (msg: Rec, line: string | null) => handle('task_list_invite_revoke', msg, line, () => TI.handleTaskListInviteRevoke(msg as never, line)),
      revoke: (msg: Rec, line: string | null) => handle('task_invite_revoke', msg, line, () => TI.handleTaskInviteRevoke(msg as never, line)),
      decline: (msg: Rec, line: string | null) => handle('task_invite_decline', msg, line, () => TI.handleTaskInviteDecline(msg as never, line)),
      item: (msg: Rec, line: string | null) => handle('task_list_item_status', msg, line, () => TI.handleTaskListItemStatus(msg as never, line)),
    };

    scenario('receive invites', receiverSeed());
    H.invite({ _t: 'task_invite', taskId: 'n1', senderDeviceId: PEER, task: T('n1', { invitedBy: PEER, invitedMembers: [M(PEER), M(ME)] }), members: [] }, PEER);
    H.invite({ _t: 'task_invite', taskId: 'n2', senderDeviceId: OTHER, task: T('n2', { invitedBy: OTHER }), members: [] }, PEER);
    H.invite({ _t: 'task_invite', taskId: 'n3', senderDeviceId: PEER, task: T('n4', { invitedBy: PEER }), members: [] }, PEER);
    H.invite({ _t: 'task_invite', taskId: '', senderDeviceId: PEER, task: T(''), members: [] }, PEER);
    H.invite({ _t: 'task_invite', taskId: 'n5', senderDeviceId: PEER, task: null, members: [] }, PEER);
    H.invite({ _t: 'task_invite', taskId: 'apr', senderDeviceId: OTHER, task: T('apr', { updatedAt: LATER, invitedBy: OTHER, requiresApproval: false, invitedMembers: [M(OTHER, { status: 'done', updatedAt: LATER })] }), members: [] }, OTHER);
    H.invite({ _t: 'task_invite', taskId: 'apr', senderDeviceId: PEER, task: T('apr', { updatedAt: LATER, title: 'neu', invitedBy: PEER, requiresApproval: true, invitedMembers: [M(PEER, { status: 'done', updatedAt: LATER }), M(ME)] }), members: [] }, PEER);
    H.invite({ _t: 'task_invite', taskId: 'n6', senderDeviceId: OWN2, task: T('n6', { invitedBy: OWN2, invitedMembers: [M(OWN2), M(ME)] }), members: [] }, OWN2);
    H.invite({ _t: 'task_invite', taskId: 'n7', senderDeviceId: PEER, task: T('n7', { invitedBy: PEER }), members: [] }, null);

    scenario('receive states', receiverSeed());
    const S = (taskId: string, deviceId: string, over: Rec = {}) => ({ _t: 'task_status_update', taskId, deviceId, name: 'P', status: 'done', updatedAt: LATER, ...over });
    H.status(S('r1', PEER), PEER);
    H.status(S('r1', OTHER), PEER);
    H.status(S('apr', OTHER), OTHER);
    H.status(S('apr', PEER), PEER);
    H.status(S('apr', OTHER, { status: 'snoozed', snoozedUntil: '2026-10-25' }), OTHER);
    H.status(S('ser', PEER, { date: '2026-10-22', updatedAt: FUTURE }), PEER);
    H.status(S('own', PEER), PEER);
    H.status(S('r1', PEER, { cancel: 'set', cancelAt: LATER }), PEER);
    H.status(S('r1', PEER, { cancel: 'lift', cancelAt: FUTURE }), PEER);
    H.status(S('ser', PEER, { cancel: 'set', cancelAt: LATER, date: '2026-10-23' }), PEER);
    H.status(S('ser', PEER, { cancel: 'set', cancelAt: LATER }), PEER);
    H.status(S('r1', PEER, { cancel: 'set', cancelAt: 'no time' }), PEER);
    H.status(S('r1', PEER, { cancel: 'set', cancelAt: 5 }), PEER);
    H.status(S('plain', STRANGER, { cancel: 'set', cancelAt: LATER }), STRANGER);
    H.status(S('none', PEER, { cancel: 'set', cancelAt: LATER }), PEER);
    H.status(S('none', PEER), PEER);
    H.status(S('r1', PEER), null);
    H.item({ _t: 'task_list_item_status', listId: 'L1', taskId: 'li1', deviceId: PEER, name: 'P', status: 'done', updatedAt: LATER }, PEER);
    H.item({ _t: 'task_list_item_status', listId: 'L1', taskId: 'apr', deviceId: OTHER, name: 'O', status: 'done', updatedAt: LATER }, OTHER);
    H.item({ _t: 'task_list_item_status', listId: 'L1', taskId: 'li1', deviceId: OTHER, name: 'O', status: 'open', updatedAt: FUTURE }, PEER);

    scenario('receive approvals', receiverSeed());
    H.report({ _t: 'task_approval_report', taskId: 'apr', deviceId: OTHER, name: 'O', updatedAt: LATER, reportedAt: LATER }, OTHER);
    H.report({ _t: 'task_approval_report', taskId: 'apr', deviceId: OTHER, name: 'O', updatedAt: LATER, reportedAt: LATER }, PEER);
    H.report({ _t: 'task_approval_report', taskId: 'own', deviceId: PEER, name: 'P', updatedAt: LATER, reportedAt: LATER, attachmentId: 'a1', attachmentMime: 'image/jpeg' }, PEER);
    H.decision({ _t: 'task_approval_decision', taskId: 'apr', senderDeviceId: PEER, memberDeviceId: ME, decision: 'approved', updatedAt: FUTURE }, PEER);
    H.decision({ _t: 'task_approval_decision', taskId: 'apr', senderDeviceId: OTHER, memberDeviceId: ME, decision: 'approved', updatedAt: FUTURE }, OTHER);
    H.decision({ _t: 'task_approval_decision', taskId: 'apr', senderDeviceId: OTHER, memberDeviceId: ME, decision: 'approved', updatedAt: FUTURE }, PEER);

    scenario('receive lists', receiverSeed());
    const LI = (id: string, over: Rec = {}) => ({ id, title: `L ${id}`, createdAt: T0, updatedAt: LATER, invitedMembers: [{ deviceId: PEER, name: 'P' }, { deviceId: ME, name: 'Ich' }], ...over });
    H.listInvite({ _t: 'task_list_invite', listId: 'LN', senderDeviceId: PEER, list: LI('LN', { items: [T('j1', { listId: 'LN', invitedBy: PEER, invitedMembers: [M(PEER)] })] }) }, PEER);
    H.listInvite({ _t: 'task_list_invite', listId: 'L1', senderDeviceId: OTHER, list: LI('L1', { title: 'Von O', updatedAt: FUTURE }) }, OTHER);
    H.listInvite({ _t: 'task_list_invite', listId: 'L1', senderDeviceId: OTHER, list: LI('L1', { title: 'gelogen' }) }, PEER);
    H.listInvite({ _t: 'task_list_invite', listId: 'L1', senderDeviceId: PEER, list: LI('L1', { title: 'Von P', updatedAt: FUTURE }) }, PEER);
    H.listRevoke({ _t: 'task_list_invite_revoke', listId: 'L1', senderDeviceId: OTHER, origin: 'deleted', deletedAt: LATER }, OTHER);
    H.listRevoke({ _t: 'task_list_invite_revoke', listId: 'L1', senderDeviceId: OTHER, origin: 'deleted', deletedAt: LATER }, PEER);
    H.listRevoke({ _t: 'task_list_invite_revoke', listId: 'L2', senderDeviceId: PEER, origin: 'deleted', deletedAt: LATER }, PEER);
    H.listRevoke({ _t: 'task_list_invite_revoke', listId: 'none', senderDeviceId: PEER, origin: 'deleted', deletedAt: LATER }, PEER);
    H.listRevoke({ _t: 'task_list_invite_revoke', listId: 'L1', senderDeviceId: PEER, origin: 'removed', deletedAt: 'no time' }, PEER);
    H.listRevoke({ _t: 'task_list_invite_revoke', listId: 'L1', senderDeviceId: PEER, origin: 'removed', deletedAt: LATER }, PEER);

    scenario('receive withdrawals', receiverSeed());
    H.revoke({ _t: 'task_invite_revoke', taskId: 'r1', senderDeviceId: OTHER, origin: 'deleted', deletedAt: LATER }, OTHER);
    H.revoke({ _t: 'task_invite_revoke', taskId: 'r1', senderDeviceId: OTHER, deletedAt: LATER }, PEER);
    H.revoke({ _t: 'task_invite_revoke', taskId: 'r1', senderDeviceId: PEER, deletedAt: LATER }, PEER);
    H.revoke({ _t: 'task_invite_revoke', taskId: 'ser', senderDeviceId: PEER, origin: 'removed', deletedAt: 'x' }, PEER);
    H.revoke({ _t: 'task_invite_revoke', taskId: 'none', senderDeviceId: PEER, origin: 'deleted', deletedAt: LATER }, PEER);
    H.decline({ _t: 'task_invite_decline', taskId: 'own', deviceId: PEER, updatedAt: FUTURE }, PEER);
    H.decline({ _t: 'task_invite_decline', taskId: 'own', deviceId: OTHER, updatedAt: FUTURE }, PEER);
    H.decline({ _t: 'task_invite_decline', taskId: 'none', deviceId: PEER, updatedAt: FUTURE }, PEER);

    // ── the viewers of a group task or list (4115t) ─────────────────────────
    // OTHER is a group member ticked as viewer, PEER is invited, STRANGER is a
    // group member nobody ticked.
    scenario('viewers', receiverSeed());
    {
      const own = [...TS.ownDeviceIds()];
      const vt = T('vt', { invitedBy: ME, groupId: 'g1', invitedMembers: [M(ME), M(PEER)], viewers: [OTHER, PEER, ME, OWN2, OTHER, '', 5] });
      const vl = { id: 'vl', title: 'Liste', createdAt: T0, updatedAt: T0, groupId: 'g1', invitedMembers: [{ deviceId: ME, name: 'Ich' }, { deviceId: PEER, name: 'P' }], viewers: [OTHER], items: [T('vi', { listId: 'vl', viewers: [OTHER] })] };
      for (const item of [vt, vl, T('none'), { viewers: 'x' }, null]) {
        q('viewers', { item, me: ME, own }, () => TI.taskViewerTargets(item as never, ME));
      }
      const tmsg = { _t: 'task_invite', taskId: 'vt', senderDeviceId: ME, senderName: 'Anna', task: vt, members: vt.invitedMembers };
      const lmsg = { _t: 'task_list_invite', listId: 'vl', senderDeviceId: ME, senderName: 'Anna', list: vl };
      for (const msg of [tmsg, lmsg, { ...tmsg, viewer: true }]) {
        for (const to of [OTHER, PEER, STRANGER, ME]) q('wire', { msg, to }, () => TI.taskInviteFor(msg as never, to));
      }
      q('wire', { msg: null, to: OTHER }, () => TI.taskInviteFor(null as never, OTHER));
      for (const item of [{ viewer: true }, { viewer: 'true' }, T('x'), null]) q('viewOnly', { item }, () => TI.taskViewOnly(item as never));
      const seen = T('s', { viewer: true });
      for (const kind of ['task_status_update', 'task_list_item_status', 'task_approval_report', 'task_invite_decline', 'task_invite'] as const) {
        q('silent', { kind, task: seen }, () => TI.taskAnswerSilenced(kind as never, seen as never));
        q('silent', { kind, task: T('t') }, () => TI.taskAnswerSilenced(kind as never, T('t') as never));
      }
      q('silent', { kind: 'task_list_item_status', task: T('t'), list: { id: 'l', viewer: true } }, () => TI.taskAnswerSilenced('task_list_item_status', T('t') as never, { id: 'l', viewer: true } as never));
    }
    // What arrives: a viewer gets no entry of its own, keeps the mark; a junk
    // mark is refused; invited after all, it stays a member.
    H.invite({ _t: 'task_invite', taskId: 'v1', senderDeviceId: PEER, viewer: true, task: T('v1', { invitedBy: PEER, invitedMembers: [M(PEER), M(OTHER)] }), members: [] }, PEER);
    H.invite({ _t: 'task_invite', taskId: 'v2', senderDeviceId: PEER, viewer: 'yes', task: T('v2', { invitedBy: PEER, invitedMembers: [M(PEER)] }), members: [] }, PEER);
    H.invite({ _t: 'task_invite', taskId: 'v3', senderDeviceId: PEER, viewer: true, task: T('v3', { invitedBy: PEER, invitedMembers: [M(PEER), M(ME)] }), members: [] }, PEER);
    H.invite({ _t: 'task_invite', taskId: 'r1', senderDeviceId: PEER, viewer: true, task: T('r1', { updatedAt: LATER, invitedBy: PEER, invitedMembers: [M(PEER)] }), members: [] }, PEER);
    H.invite({ _t: 'task_invite', taskId: 'r1', senderDeviceId: PEER, task: T('r1', { updatedAt: FUTURE, invitedBy: PEER, invitedMembers: [M(PEER), M(ME, { updatedAt: FUTURE })] }), members: [] }, PEER);
    H.listInvite({ _t: 'task_list_invite', listId: 'LV', senderDeviceId: PEER, viewer: true, list: { id: 'LV', title: 'Zum Ansehen', createdAt: T0, updatedAt: LATER, invitedMembers: [{ deviceId: PEER, name: 'P' }], items: [T('lv1', { listId: 'LV', invitedBy: PEER, invitedMembers: [M(PEER)] })] } }, PEER);
    H.listInvite({ _t: 'task_list_invite', listId: 'LW', senderDeviceId: PEER, viewer: 1, list: { id: 'LW', title: 'Kaputt', createdAt: T0, updatedAt: LATER } }, PEER);

    // A rebuild reaches a viewer, marked, and a stranger never.
    scenario('rebuild viewers', {
      aregoland_tasks: [T('rv', { invitedBy: ME, invitedMembers: [M(ME), M(PEER)], viewers: [OTHER] })],
      aregoland_task_lists: [{ id: 'LR', title: 'Liste', createdAt: T0, updatedAt: T0, invitedMembers: [{ deviceId: PEER, name: 'P' }], viewers: [OTHER] }],
    });
    for (const [kind, domKey, peer] of [
      ['task_invite', 'rv', OTHER], ['task_invite', 'rv', PEER], ['task_invite', 'rv', STRANGER],
      ['task_list_invite', 'LR', OTHER], ['task_list_invite', 'LR', PEER], ['task_list_invite', 'LR', STRANGER],
    ] as Array<[string, string, string]>) {
      sends.length = 0;
      const fact = facts(peer);
      const rb = getContactRebuilder(kind)!;
      const result = await rb(`${ME}:${peer}`, domKey, peer);
      cur.steps.push({ k: 'rebuild', q: 'rebuild', a: dayText({ kind, domKey, peer, me: ME, facts: { same: fact.same, parses: fact.parses } }), ret: j(result), sends: j(sends) });
    }

    return {
      note: 'Card 5 task invitations (4099): each scenario starts on an empty store with its seed (the identity, the own linked devices, the stores named); each step is the adapter question to part taskinvites (q, argument text a with day-core.ts marks and the web facts) with what the web function returned (ret) or did: the queue as a projection [receipt, row, order text, attempts, deadline] before and after, the ledger text before and its parked/reached notes after, the sends of a flush or a rebuild, the stores before and after a receiver.',
      sources: ['src/app/lib/task-invitations.ts', 'src/app/lib/delivery-queue.ts', 'src/app/lib/sending-ledger.ts', 'src/app/lib/day-core.ts'],
      now: FIXED_NOW,
      me: ME,
      peer: PEER,
      scenarios,
    };
  } finally {
    [console.error, console.warn, console.info, console.log] = quiet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 150) problems.push(`day-task-invites: fewer steps than written (${steps.length})`);
  if (!steps.some((s) => s.k === 'handle' && s.ret === '{"v":false}' && s.a.includes('"line":"b1b1b1b1b1b1b1b1b1b1b1b1"') && s.a.includes('"senderDeviceId":"c1c1c1c1c1c1c1c1c1c1c1c1"'))) {
    problems.push('day-task-invites: a sender not bound to the line is no longer refused');
  }
  if (!steps.some((s) => s.k === 'flush' && String(s.sends).includes('false'))) problems.push('day-task-invites: no flush with a failed send');
  // 4099: the old queue's counter moves once and as a count (3 stays 3, a text
  // counts nothing, 2.5 is three runs), and a text that is no list lifts nothing
  // instead of throwing the whole move.
  const legacy = (name: string) => doc.scenarios.find((s) => s.name === name)?.steps[0];
  if (!String(legacy('legacy plain')?.after).includes('"ackId\\":\\"old-2\\"}",3,')) problems.push('day-task-invites: a carried counter is counted twice again');
  if (!String(legacy('legacy odd')?.after).includes('"ackId\\":\\"old-3\\"}",0,')) problems.push('day-task-invites: a text counter counts again');
  if (legacy('legacy object')?.ret !== '{"v":1}') problems.push('day-task-invites: an old queue that is no list throws the move again');
  // 4115t: a viewer's packet says so, an invitee's does not, and the list of
  // viewers never travels.
  const wires = steps.filter((s) => s.q === 'wire');
  if (!wires.some((s) => s.a.includes('"to":"c1c1c1c1c1c1c1c1c1c1c1c1"') && String(s.ret).includes('"viewer":true'))) problems.push('day-task-invites: a viewer gets no viewer mark');
  if (wires.some((s) => s.a.includes('"to":"b1b1b1b1b1b1b1b1b1b1b1b1"') && String(s.ret).includes('"viewer":true'))) problems.push('day-task-invites: an invitee is marked as viewer');
  if (wires.some((s) => String(s.ret).includes('"viewers"'))) problems.push('day-task-invites: the viewers travel');
  if (!steps.some((s) => s.k === 'handle' && s.a.includes('"viewer":"yes"') && s.ret === '{"v":false}')) problems.push('day-task-invites: a junk viewer mark is taken in');
  return problems;
}
