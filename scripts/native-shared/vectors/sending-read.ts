/**
 * What a surface reads about the state of its sendings, part 1 — the states
 * per object (4454g, card 0 part `delivery`): written by the web's own
 * `sending-read.ts` —
 *
 *   * a chat sending (text and file; the held deadline, a file whose bytes are
 *     gone);
 *   * the invitation of an appointment with its word („Einladung" /
 *     „Änderung"), the invitees whose invitation ended, the un-invitations;
 *   * a withdrawal (an appointment, a task, a task list);
 *   * the line of a task and of a task list (invitation, the states it sends
 *     on, un-invitations, the word, whether „Erneut senden" has anything) and
 *     which ended order still fits the members;
 *   * my answer to an invitation;
 *   * a circle object and the row above the group list.
 *
 * Driven over real stores on a set clock: three persons (one with two
 * devices), the ledger written through its own calls, orders through the
 * queue's, circle entries through the pinboard's, a file through the chat's.
 * Each step records what the reader returned AND what its gatherers hand it
 * (the ledger records, the orders, the circle entries, the file flags, which
 * devices are one person) — the core gets those and must give the same.
 * Since 4454g the folds are the core's; the committed file is the web's
 * behaviour from before (`core/tests/vectors_sending_read.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const STAMP = '2026-10-21T12:00:00.000Z';
const T0 = FIXED_NOW;
const H = 60 * 60_000;
const D = 24 * H;

export async function build() {
  const env = installEnv('sending-read-vectors-4454');
  const g = globalThis as Record<string, any>;
  let clock = T0;
  const realNow = Date.now;
  try {
    const win = (g.window ??= g) as Record<string, any>;
    const listeners = new Map<string, Set<(e: Event) => void>>();
    win.addEventListener ??= (t: string, fn: (e: Event) => void) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t)!.add(fn); };
    win.removeEventListener ??= (t: string, fn: (e: Event) => void) => { listeners.get(t)?.delete(fn); };
    win.dispatchEvent ??= (e: Event) => { for (const fn of listeners.get(e.type) ?? []) fn(e); return true; };
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../../../src/app/auth/crypto');
    const { ensureAccountKeyCert } = await import('../../../src/app/lib/account-key-cert');
    const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } = await import('../../../src/app/lib/device-roster-share');
    const sr = await import('../../../src/app/lib/sending-read');
    const sl = await import('../../../src/app/lib/sending-ledger');
    const dq = await import('../../../src/app/lib/delivery-queue');
    const dt = await import('../../../src/app/lib/delivery-targets');
    const crq = await import('../../../src/app/lib/circle-receipt-queues');
    const pin = await import('../../../src/app/lib/pinboard');
    const chats = await import('../../../src/app/lib/chats');
    const dp = await import('../../../src/app/lib/delivery-pipeline');

    const newDevice = async () => {
      const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
    };
    const asDevice = (d: { deviceId: string; publicKeyJwk: unknown; privateKeyJwk: unknown }, extra: Record<string, unknown> = {}) =>
      localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk, keyType: 'jwk', createdAt: STAMP, ...extra }));
    const buildPerson = async (count: number) => {
      const devices = [];
      for (let i = 0; i < count; i++) devices.push(await newDevice());
      const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
      localStorage.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: STAMP }));
      const certs: Record<string, unknown> = {};
      for (const d of [...devices.slice(1), devices[0]]) {
        asDevice(d);
        localStorage.removeItem('aregoland_account_key_cert');
        certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
      }
      asDevice(devices[0], { isMainDevice: true });
      const roster: Record<string, unknown> = {};
      devices.forEach((d, i) => { roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: STAMP, accountKeyCert: certs[d.deviceId] }; });
      localStorage.setItem('aregoland_account_devices', JSON.stringify(roster));
      localStorage.setItem('aregoland_account_devices_share_at', STAMP);
      localStorage.removeItem('aregoland_account_devices_share_sig');
      return { devices: devices.map((d) => d.deviceId), msg: await buildMyDeviceRosterMessage() };
    };

    localStorage.clear();
    const anna = await buildPerson(2);
    localStorage.clear();
    const ben = (await newDevice()).deviceId;
    const carl = (await newDevice()).deviceId;
    const me = await newDevice();
    asDevice(me, { displayName: 'Ich' });
    localStorage.setItem('aregoland_contacts', JSON.stringify([anna.devices[0], ben, carl].map((id) => ({ deviceId: id, displayName: 'X', addedAt: STAMP }))));
    await handleIncomingDeviceRoster(anna.devices[0], anna.msg as never);
    const [A1, A2] = anna.devices;
    const ME = me.deviceId;
    const ids = { A1, A2, B: ben, C: carl, ME };
    const name = (id: string) => Object.entries(ids).find(([, v]) => v === id)?.[0] ?? id;
    Date.now = () => clock;

    // ── what the gatherers hand the readers ────────────────────────────────
    const all = [A1, A2, ben, carl, ME];
    const index = () => dt.buildDeliveryIndex();
    const same = () => { const i = index(); const out: string[][] = []; for (const a of all) for (const b of all) if (a !== b && i.sameAccount(a, b)) out.push([name(a), name(b)]); return out; };
    const rename = (v: unknown): unknown => {
      if (typeof v === 'string') return Object.values(ids).includes(v) ? name(v) : v;
      if (Array.isArray(v)) return v.map(rename);
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [rename(k) as string, rename(x)]));
      return v;
    };
    const rec = (id: string) => rename(sl.readSending(id));
    const runs = (by: Record<string, number> | undefined) => Object.values(by ?? {}).reduce((a, b) => a + (b || 0), 0);
    const orders = (family: string) => rename(dq.loadOrdersOfFamily(family as never).map((o) => ({
      target: o.target, receipt: o.receipt, kind: o.kind, triesUntil: o.triesUntil ?? null, order: o.order,
      // the held deadline (card 4's absence, the core's rule) as the adapter hands it in
      held: dp.heldTriesUntil(dp.knownKind(o.kind), o.target, o.triesUntil, runs(o.attemptsBy)) ?? null,
    })));
    const circle = () => rename(crq.readCirclePending());
    const files = async () => rename(await Promise.all((await chats.loadAllPendingFiles()).map(async ({ roomId, file }) => {
      const target = dq.targetOfRoom(roomId);
      const kind = file.groupId ? 'group-file' : 'file';
      return {
        target, msgId: file.msgId,
        held: dp.heldTriesUntil(kind, target, file.triesUntil, file.attempts ?? 0) ?? null,
        ended: dp.tryingEndedFor(kind, target, file.triesUntil, file.attempts ?? 0, clock),
        hasBytes: await chats.pendingFileHasBytes(file),
      };
    })));

    const steps: unknown[] = [];
    const out = (v: unknown): unknown => {
      if (v instanceof Map) return Object.fromEntries([...v.entries()].map(([k, x]) => [k, out(x)]));
      if (v instanceof Set) return [...v].sort();
      if (Array.isArray(v)) return v.map(out);
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, out(x)]));
      return v;
    };
    const step = async (what: string, args: unknown, inputs: Record<string, unknown>, run: () => unknown) => {
      steps.push({ do: what, now: clock - T0, args: rename(args), inputs, same: same(), ret: rename(out(await run())) });
    };

    // ── the stores, through their own calls ────────────────────────────────
    // a chat text to Anna (two devices) and Ben; Anna's first device answers
    sl.noteSendingParked(sl.chatSending('m1'), A1, 'm1');
    sl.noteSendingParked(sl.chatSending('m1'), A2, 'm1');
    sl.noteSendingParked(sl.chatSending('m1'), ben, 'm1');
    dq.enqueueOrder('text', 'message', A2, 'm1', { type: 'msg', id: 'm1' });
    dq.enqueueOrder('text', 'message', ben, 'm1', { type: 'msg', id: 'm1' });
    sl.noteSendingReached(sl.chatSending('m1'), A1, 'm1');
    // a chat that never got a record, only an order
    dq.enqueueOrder('text', 'message', carl, 'm2', { type: 'msg', id: 'm2' });
    // a file to Carl whose bytes are gone (its medium resolves to nothing), and one to Ben with its bytes
    sl.noteSendingParked(sl.chatSending('f1'), carl, 'f1');
    dq.enqueueOrder('file', 'file', carl, 'f1', { msgId: 'f1', mediaId: 'gone-1', fileName: 'a.txt', fileMime: 'text/plain' }, 3);
    dq.setOrderDeadlines(carl, T0 + H, 'f1');
    await chats.savePendingFile(dq.roomOfTarget(ben), { msgId: 'f2', fileName: 'b.txt', fileMime: 'text/plain', fileData: 'data:text/plain;base64,aGFsbG8=', triesUntil: T0 + H } as never);
    // a group file to Anna's two devices, one device answered
    sl.noteSendingParked(sl.chatSending('f3'), A1, 'f3');
    sl.noteSendingParked(sl.chatSending('f3'), A2, 'f3');
    dq.enqueueOrder('file', 'group-file', A2, 'f3', { msgId: 'f3', mediaId: 'gone-3', fileName: 'c.txt', fileMime: 'text/plain', groupId: 'g1' });
    sl.noteSendingReached(sl.chatSending('f3'), A1, 'f3');
    // an appointment e3 whose first invitations all arrived, then changed for Anna
    sl.noteSendingParked(sl.firstInvitationSending('e3'), A1, 'j-a');
    sl.noteSendingParked(sl.firstInvitationSending('e3'), ben, 'j-b');
    sl.noteSendingReached(sl.firstInvitationSending('e3'), A1, 'j-a');
    sl.noteSendingReached(sl.firstInvitationSending('e3'), ben, 'j-b');
    sl.noteSendingParked(sl.invitationSending('e3'), A1, 'j-a2');
    sl.noteSendingParked(sl.invitationSending('e3'), ben, 'j-b');
    sl.noteSendingReached(sl.invitationSending('e3'), ben, 'j-b');
    dq.enqueueOrder('calendar', 'calendar', A1, 'j-a2', { kind: 'invite', eventId: 'e3' });
    // an appointment: invited Anna and Ben (first invitation), then a change to Anna, Carl un-invited
    sl.noteSendingParked(sl.firstInvitationSending('e1'), A1, 'inv-a');
    sl.noteSendingParked(sl.firstInvitationSending('e1'), ben, 'inv-b');
    sl.noteSendingReached(sl.firstInvitationSending('e1'), A1, 'inv-a');
    sl.noteSendingParked(sl.invitationSending('e1'), A1, 'inv-a2');
    sl.noteSendingParked(sl.invitationSending('e1'), ben, 'inv-b');
    dq.enqueueOrder('calendar', 'calendar', A1, 'inv-a2', { kind: 'invite', eventId: 'e1' });
    dq.enqueueOrder('calendar', 'calendar', ben, 'inv-b', { kind: 'invite', eventId: 'e1' });
    sl.noteSendingParked(sl.withdrawalSending('event', 'e1'), carl, 'can-c');
    dq.enqueueOrder('calendar', 'calendar-revoke', carl, 'can-c', { kind: 'invite_cancel', eventId: 'e1' });
    // my answer to Ben's appointment e2
    sl.noteSendingParked(sl.answerSending('e2'), ben, 'rsvp-1');
    dq.enqueueOrder('calendar', 'calendar-rsvp', ben, 'rsvp-1', { kind: 'rsvp', eventId: 'e2' });
    // a task t1 with Anna and Ben, a state sent on, Carl's un-invitation; a list l1 with an entry state
    sl.noteSendingParked(sl.firstTaskInvitationSending('task', 't1'), A1, 'ti-a');
    sl.noteSendingParked(sl.taskInvitationSending('task', 't1'), A1, 'ti-a');
    sl.noteSendingParked(sl.taskInvitationSending('task', 't1'), ben, 'ti-b');
    sl.noteSendingReached(sl.taskInvitationSending('task', 't1'), A1, 'ti-a');
    dq.enqueueOrder('task', 'task', ben, 'ti-b', { kind: 'task_invite', taskId: 't1' });
    sl.noteSendingParked(sl.taskStatusSending('t1'), A1, 'ts-a');
    dq.enqueueOrder('task', 'task-status', A1, 'ts-a', { kind: 'task_status_update', taskId: 't1' });
    sl.noteSendingParked(sl.withdrawalSending('task', 't1'), carl, 'tr-c');
    dq.enqueueOrder('task', 'task-revoke', carl, 'tr-c', { kind: 'task_invite_revoke', taskId: 't1' });
    sl.noteSendingParked(sl.taskInvitationSending('task-list', 'l1'), ben, 'li-b');
    dq.enqueueOrder('task', 'task-list', ben, 'li-b', { kind: 'task_list_invite', listId: 'l1' });
    sl.noteSendingParked(sl.listItemStatusSending('l1', 'x1'), ben, 'lx-b');
    dq.enqueueOrder('task', 'task-list-item-status', ben, 'lx-b', { kind: 'task_list_item_status', listId: 'l1', taskId: 'x1' });
    // circle: a pinboard entry into group g1 for Anna's two devices and Ben; one for g2 only Carl
    const entry = (id: string, groupId: string) => ({ id, groupId, authorDeviceId: ME, authorName: { name: 'Ich' }, text: id, order: 0, createdAt: STAMP, updatedAt: STAMP });
    pin.addPinboardPending(dq.roomOfTarget(A1), entry('p1', 'g1') as never, 'ack-p1-a1');
    pin.addPinboardPending(dq.roomOfTarget(A2), entry('p1', 'g1') as never, 'ack-p1-a2');
    pin.addPinboardPending(dq.roomOfTarget(ben), entry('p1', 'g1') as never, 'ack-p1-b');
    pin.addPinboardPending(dq.roomOfTarget(carl), entry('p2', 'g2') as never, 'ack-p2-c');

    const members = [ME, A2, ben];
    const readAll = async () => {
      const cal = orders('calendar');
      const task = orders('task');
      const msgs = ['m1', 'm2', 'f1', 'f2', 'f3', 'none'];
      await step('chat', msgs, { text: orders('text'), files: await files(), records: Object.fromEntries(msgs.map((m) => [m, rec(sl.chatSending(m))])) },
        () => sr.readChatSendingStates(msgs, clock));
      await step('chat', [], { text: [], files: [], records: {} }, () => sr.readChatSendingStates([], clock));
      await step('invitation', { id: 'e3', invitees: [A1, A2, ben] }, { calendar: cal, record: rec(sl.invitationSending('e3')), first: rec(sl.firstInvitationSending('e3')), withdrawal: rec(sl.withdrawalSending('event', 'e3')) },
        () => sr.readInvitationState({ id: 'e3', invitees: [{ deviceId: A1 }, { deviceId: A2 }, { deviceId: ben }] } as never, ME, clock));
      await step('invitation', { id: 'e1', invitees: [A1, ben, ME, ''] }, { calendar: cal, record: rec(sl.invitationSending('e1')), first: rec(sl.firstInvitationSending('e1')), withdrawal: rec(sl.withdrawalSending('event', 'e1')) },
        () => sr.readInvitationState({ id: 'e1', invitees: [{ deviceId: A1 }, { deviceId: ben }, { deviceId: ME }, { deviceId: '' }] } as never, ME, clock));
      await step('invitation', { id: 'e9', invitees: [] }, { calendar: cal, record: rec(sl.invitationSending('e9')), first: rec(sl.firstInvitationSending('e9')), withdrawal: rec(sl.withdrawalSending('event', 'e9')) },
        () => sr.readInvitationState({ id: 'e9', invitees: [] } as never, ME, clock));
      for (const [object, id] of [['event', 'e1'], ['task', 't1'], ['task-list', 'l1'], ['task', 'none']] as const) {
        await step('withdrawal', { object, id }, { orders: object === 'event' ? cal : task, record: rec(sl.withdrawalSending(object, id)) }, () => sr.readWithdrawalState(object, id, clock));
      }
      for (const [object, id, m] of [['task', 't1', members], ['task-list', 'l1', [ME, ben]], ['task', 't1', [ME]], ['task-list', 'none', [ME, carl]]] as const) {
        const statusRecords = object === 'task' ? [rec(sl.taskStatusSending(id))].filter(Boolean) : rename(sl.readSendingsWithPrefix(sl.listItemStatusPrefix(id)));
        await step('task', { object, id, members: m }, {
          task, invite: rec(sl.taskInvitationSending(object, id)), first: rec(sl.firstTaskInvitationSending(object, id)), status: statusRecords, withdrawal: rec(sl.withdrawalSending(object, id)),
        }, () => sr.readTaskSendingState(object, id, m, ME, clock));
      }
      await step('answer', { id: 'e2' }, { calendar: cal, record: rec(sl.answerSending('e2')) }, () => sr.readAnswerState('e2', clock));
      await step('answer', { id: 'e8' }, { calendar: cal, record: rec(sl.answerSending('e8')) }, () => sr.readAnswerState('e8', clock));
      const c = circle();
      await step('circleObject', { object: 'pinboard', id: 'p1' }, { circle: c, record: rec(sl.circleSending('pinboard', 'p1')) }, () => sr.readCircleObjectState('pinboard', 'p1', clock));
      await step('circleObject', { object: 'pinboard', id: 'p2' }, { circle: c, record: rec(sl.circleSending('pinboard', 'p2')) }, () => sr.readCircleObjectState('pinboard', 'p2', clock));
      await step('circleObject', { object: 'poll', id: 'q0' }, { circle: c, record: rec(sl.circleSending('poll', 'q0')) }, () => sr.readCircleObjectState('poll', 'q0', clock));
      await step('circleGroups', null, { circle: c }, () => sr.readCircleGroupStates(clock));
      for (const [object, kind, target, m] of [
        ['task', 'task_invite', ben, members], ['task', 'task_invite', carl, members], ['task', 'task_invite_revoke', carl, members],
        ['task', 'task_invite_revoke', A1, members], ['task-list', 'task_list_invite_revoke', ben, members], ['task-list', 'task_list_item_status', A1, members], ['task', 7, ben, members],
      ] as const) {
        const i = index();
        await step('fits', { object, kind, target, members: m }, {}, () => sr.taskOrderFitsMembers(object, kind, target, m, (a, b) => i.sameAccount(a, b)));
      }
    };

    // at the start: everything still tries
    await readAll();
    // Ben's order of the text arrives; Anna's second device answers the circle entry
    dq.removeOrders(ben, ['m1']);
    sl.noteSendingReached(sl.chatSending('m1'), ben, 'm1');
    crq.removeCirclePendingByAckIds(dq.roomOfTarget(A2), ['ack-p1-a2']);
    clock = T0 + 2 * H;
    await readAll();
    // eight days on: every deadline past — X everywhere it can be
    clock = T0 + 8 * D;
    await readAll();
    // and an ended order that left the queue — the ledger's „ended" mark alone
    for (const t of [A1, A2, ben, carl]) for (const r of ['m1', 'f1', 'f2', 'f3', 'j-a2', 'inv-a2', 'inv-b', 'can-c', 'ti-b', 'ts-a', 'tr-c', 'li-b', 'lx-b', 'rsvp-1']) {
      if (dq.removeOrders(t, [r]).length > 0) sl.noteSendingEnded(t, r);
    }
    await readAll();
    return { about: 'what a surface reads about its sendings, the states per object (4454g, card 0 part `delivery`)', ids: Object.keys(ids), steps };
  } finally {
    Date.now = realNow;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const steps = doc.steps as Array<{ do: string; ret: unknown }>;
  const text = JSON.stringify(steps.map((s) => s.ret));
  for (const s of ['in-delivery', 'delivered', 'not-delivered']) if (!text.includes(s)) bad.push(`sending-read: no step reads ${s}`);
  if (!text.includes('"change"')) bad.push('sending-read: the word „Änderung" never came');
  return bad;
}
