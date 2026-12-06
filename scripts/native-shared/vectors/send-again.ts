/**
 * „Erneut senden" and „Nicht mehr senden" (0.1.68, 4454aa, card 0 part
 * `delivery`): written by the web's own `sending-resend.ts` over real stores
 * on a set clock — a chat sending (text and file, 1:1 and into a group I left,
 * a text whose ended order already left the queue, parked anew from the
 * message or not), the row above the group list (send again, give up, the
 * invitation's give-up), a circle object, a task's line (its own orders, which
 * still fit the members, and members whose invitation left the queue ended).
 *
 * Each step records what the stores hand the decision (the orders and files
 * with their rooms and whether their trying ended, the circle entries, the
 * groups I left, the history's message, the ledger records, which devices are
 * one person) and what the web did (the rooms, the count, the events). Since
 * 4454aa the choices are the core's; the committed file is the web's
 * behaviour from before (`core/tests/vectors_send_again.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const STAMP = '2026-10-21T12:00:00.000Z';
const T0 = FIXED_NOW;
const H = 60 * 60_000;
const D = 24 * H;

export async function build() {
  const env = installEnv('send-again-vectors-4454');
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
    const sl = await import('../../../src/app/lib/sending-ledger');
    const dq = await import('../../../src/app/lib/delivery-queue');
    const dt = await import('../../../src/app/lib/delivery-targets');
    const crq = await import('../../../src/app/lib/circle-receipt-queues');
    const pin = await import('../../../src/app/lib/pinboard');
    const chats = await import('../../../src/app/lib/chats');
    const rs = await import('../../../src/app/lib/sending-resend');
    const gm = await import('../../../src/app/lib/menschen-group-members');
    const gme = await import('../../../src/app/lib/group-membership-ended');
    const gep = await import('../../../src/app/lib/group-event-pending');
    const tasks = await import('../../../src/app/lib/tasks');
    const _dp = await import('../../../src/app/lib/delivery-pipeline');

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

    const all = [A1, A2, ben, carl, ME];
    const sameAll = () => { const i = dt.buildDeliveryIndex(); const out: string[][] = []; for (const a of all) for (const b of all) if (a !== b && i.sameAccount(a, b)) out.push([name(a), name(b)]); return out; };
    const rename = (v: unknown): unknown => {
      if (typeof v === 'string') return Object.values(ids).includes(v) ? name(v) : v;
      if (Array.isArray(v)) return v.map(rename);
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [rename(k) as string, rename(x)]));
      return v;
    };
    const roomName = (r: string | null) => { const t = r ? dq.targetOfRoom(r) : null; return t ? `room:${name(t)}` : r; };
    const events: unknown[] = [];
    // a real event target (the env's window takes no listeners)
    const et = new EventTarget();
    g.addEventListener = et.addEventListener.bind(et); g.removeEventListener = et.removeEventListener.bind(et); g.dispatchEvent = et.dispatchEvent.bind(et);
    for (const ev of [rs.SENDING_RESEND_EVENT, 'aregoland-send-task-invite', 'aregoland-send-task-list-invite']) {
      et.addEventListener(ev, (e: Event) => { const d = (e as CustomEvent).detail ?? {}; events.push({ ev, rooms: (d.rooms ?? []).map(roomName), recipients: rename(d.recipientDeviceIds ?? null), msg: d.msg?._t ?? null }); });
    }
    const ended = (t: unknown) => typeof t === 'number' && Number.isFinite(t) && clock >= t;
    const groupsLeft = (gs: Array<string | null | undefined>) => [...new Set(gs.filter((g): g is string => !!g))].filter((g) => gme.groupMembershipEnded(g));
    const steps: unknown[] = [];
    const step = async (what: string, args: unknown, inputs: unknown, run: () => unknown) => {
      events.length = 0;
      const ret = await run();
      steps.push({ do: what, now: clock - T0, args: rename(args), inputs, same: sameAll(), ret: Array.isArray(ret) ? ret.map((r) => roomName(r as string)) : ret, events: [...events] });
    };
    const textInputs = () => dq.loadOrdersOfFamily('text').map((o) => ({ msg: o.receipt, group: (o.order as { groupId?: unknown }).groupId ?? null, target: name(o.target), room: roomName(dq.roomOfTarget(o.target)), ended: ended(o.triesUntil) }));
    const fileInputs = async () => (await chats.loadAllPendingFiles()).map(({ roomId, file }) => ({ msg: file.msgId, group: file.groupId ?? null, room: roomName(roomId), ended: ended(file.triesUntil) }));
    const circleInputs = () => crq.readCirclePendingItems().map((e) => { const evt = (e.item as { evt?: { action?: unknown; groupId?: unknown } }).evt; return { group: e.groupId, key: e.key, evtAction: evt?.action ?? null, evtGroup: evt?.groupId ?? null, room: roomName(e.roomId), ended: ended(e.triesUntil) }; });
    const found = (msgId: string) => {
      for (const c of chats.loadPersistedChats()) {
        const m = chats.loadHistory(c.roomId).find((x) => x.id === msgId);
        if (m) return { mine: m.sender === 'me', plainText: m.type === 'text' && !m.mediaId && !m.fileData, group: c.isGroup ? c.id : null };
      }
      return null;
    };

    // ── stores ─────────────────────────────────────────────────────────────
    const chatRow = (id: string, isGroup = false) => ({ id, name: id, avatarUrl: '', isGroup, lastMessage: '', time: '', sortKey: T0, unreadCount: 0, roomId: isGroup ? `group-${id}` : dq.roomOfTarget(id) });
    for (const id of [A1, ben, carl]) chats.savePersistedChat(chatRow(id) as never);
    gm.saveGroupMeta({ id: 'g1', name: 'G1', createdAt: STAMP, updatedAt: STAMP } as never);
    gm.saveGroupMeta({ id: 'g2', name: 'G2', createdAt: STAMP, updatedAt: STAMP } as never);
    gm.saveGroupMembers('g1', [{ deviceId: ben, displayName: 'B' }, { deviceId: A1, displayName: 'A' }] as never);
    gm.saveGroupMembers('g2', [{ deviceId: carl, displayName: 'C' }] as never);
    gm.setGroupMembershipEnded('g2', true);
    const say = (peer: string, id: string, sender: 'me' | 'them', type = 'text') => { const room = dq.roomOfTarget(peer); chats.saveHistory(room, [...chats.loadHistory(room), { id, text: id, sender, timestamp: STAMP, at: T0, type }] as never); };
    // chat: m1 to Ben, m2 into the group I left (to Carl), a file f1 to Anna's second device
    dq.enqueueOrder('text', 'message', ben, 'm1', { type: 'msg', id: 'm1' });
    dq.enqueueOrder('text', 'group-message', carl, 'm2', { type: 'msg', id: 'm2', groupId: 'g2' });
    dq.enqueueOrder('file', 'file', A2, 'f1', { msgId: 'f1', mediaId: 'x', fileName: 'a', fileMime: 'text/plain' });
    // left texts: m3 mine (parked anew), m4 theirs (not)
    say(ben, 'm3', 'me'); sl.noteSendingParked(sl.chatSending('m3'), ben, 'm3'); dq.enqueueOrder('text', 'message', ben, 'm3', { type: 'msg', id: 'm3' });
    say(carl, 'm4', 'them'); sl.noteSendingParked(sl.chatSending('m4'), carl, 'm4'); dq.enqueueOrder('text', 'message', carl, 'm4', { type: 'msg', id: 'm4' });
    // circle: p1 into g1 to Ben and Anna, p2 into g2 to Carl; the invitation into g1 to Ben
    const entry = (id: string, groupId: string) => ({ id, groupId, authorDeviceId: ME, authorName: { name: 'Ich' }, text: id, order: 0, createdAt: STAMP, updatedAt: STAMP });
    pin.addPinboardPending(dq.roomOfTarget(ben), entry('p1', 'g1') as never, 'ack-p1-b');
    pin.addPinboardPending(dq.roomOfTarget(A1), entry('p1', 'g1') as never, 'ack-p1-a');
    pin.addPinboardPending(dq.roomOfTarget(carl), entry('p2', 'g2') as never, 'ack-p2-c');
    gep.addGroupEventPending(dq.roomOfTarget(ben), ben, { type: 'group_event', action: 'group_announce', groupId: 'g1', eventId: 'ev1', ts: STAMP } as never, 'ack-ev1');
    // a task with Ben and Carl invited, Carl since taken out; a list invitation to Ben
    const task = tasks.addTask({ title: 'Aufgabe', invitedMembers: [{ deviceId: ben, displayName: 'B' }] } as never);
    dq.enqueueOrder('task', 'task', ben, 'ti-b', { kind: 'task_invite', taskId: task.id });
    dq.enqueueOrder('task', 'task', carl, 'ti-c', { kind: 'task_invite', taskId: task.id });
    dq.enqueueOrder('task', 'task-revoke', carl, 'tr-c', { kind: 'task_invite_revoke', taskId: task.id });
    dq.enqueueOrder('task', 'task-status', A2, 'ts-a', { kind: 'task_status_update', taskId: 'other' });
    sl.noteSendingParked(sl.taskInvitationSending('task', task.id), A1, 'ti-a');

    const members = [ME, ben, A1];
    const run = async () => {
      for (const msg of ['m1', 'm2', 'f1', 'm3', 'm4', '']) {
        await step('chat', { msg }, { orders: rename(textInputs()), files: rename(await fileInputs()), ended: groupsLeft(['g1', 'g2']), record: rename(sl.readSending(sl.chatSending(msg))), found: rename(found(msg)), parkRooms: rename(Object.fromEntries(all.map((t) => [t, roomName(dq.roomOfTarget(t))]))) }, () => rs.resendChatSending(msg, clock));
      }
      for (const [how, arg] of [['group', 'g1'], ['group', 'g2'], ['group', ''], ['object', 'p1'], ['object', 'p2'], ['object', '']] as const) {
        const inputs = { entries: rename(circleInputs()), ended: groupsLeft(['g1', 'g2']) };
        await step(`circle:${how}`, { group: how === 'group' ? arg : null, object: how === 'object' ? 'pinboard' : null, id: how === 'object' ? arg : null }, inputs,
          () => (how === 'group' ? rs.resendCircleGroup(arg, clock) : rs.resendCircleObject('pinboard', arg, clock)));
      }
      const records = () => rename([sl.readSending(sl.taskInvitationSending('task', task.id)), sl.readSending(sl.taskStatusSending(task.id))]);
      await step('task', { object: 'task', id: task.id, members }, { orders: rename(dq.loadOrdersOfFamily('task').map((o) => ({ target: o.target, kind: (o.order as { kind?: unknown }).kind ?? null, taskId: (o.order as { taskId?: unknown }).taskId ?? null, listId: null, room: roomName(dq.roomOfTarget(o.target)), ended: ended(o.triesUntil) }))), records: records() },
        () => rs.resendTaskSendings('task', task.id, members, clock));
    };
    await run();
    clock = T0 + 8 * D;
    await run();
    // the orders leave ended: only the ledger's marks stand
    for (const t of [A1, A2, ben, carl]) for (const r of ['m1', 'm3', 'm4', 'ti-b', 'ti-c', 'ti-a']) if (dq.removeOrders(t, [r]).length > 0) sl.noteSendingEnded(t, r);
    sl.noteSendingEnded(A1, 'ti-a');
    await run();
    // „Nicht mehr senden" — once the reopened entries ended again
    clock = T0 + 16 * D;
    for (const [how, g] of [['giveUpInvite', 'g1'], ['giveUpGroup', 'g1'], ['giveUpGroup', 'g2'], ['giveUpGroup', '']] as const) {
      const inputs = { entries: rename(circleInputs()), ended: groupsLeft(['g1', 'g2']) };
      await step(`circle:${how}`, { group: g }, inputs, () => (how === 'giveUpInvite' ? rs.giveUpGroupInvite(g, clock) : rs.giveUpCircleGroup(g, clock)));
    }
    return { about: '„Erneut senden" and „Nicht mehr senden" (4454aa, card 0 part `delivery`)', ids: Object.keys(ids), steps };
  } finally {
    Date.now = realNow;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.steps as Array<{ ret: unknown }>;
  return steps.some((s) => Array.isArray(s.ret) && s.ret.length > 0) ? [] : ['send-again: nothing was ever sent again'];
}
