/**
 * What a surface reads about its sendings, part 2 — the rows (4454bi, card 0
 * part `delivery`): written by the web's own `sending-read.ts` —
 *
 *   * the 1:1 chats the Menschen list marks „Nicht zugestellt": a text or file
 *     of mine whose order ended (outside groups) or whose ended order already
 *     left the queue, only while it is the chat's newest message; a task or
 *     list invitation that did not reach the chat's person, unless a message
 *     came since — theirs, or mine after the order was queued;
 *   * the declined invitations whose answer is still on its way or did not
 *     arrive.
 *
 * Over real stores on a set clock (three persons, one with two devices; chats
 * with their histories, the queue, the file queue and the ledger written
 * through their own calls). Each step records the answer AND what the stores
 * hand the reader — the orders, the files, the ledger's chat and invitation
 * records, the chat list and the histories, every sending's state, the
 * answers' states, which devices are one person (a device with itself too).
 * Since 4454bi the rows are the core's; the committed file is the web's
 * behaviour from before (`core/tests/vectors_sending_rows.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const STAMP = '2026-10-21T12:00:00.000Z';
const T0 = FIXED_NOW;
const H = 60 * 60_000;
const D = 24 * H;

export async function build() {
  const env = installEnv('sending-rows-vectors-4454');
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
    const _crq = await import('../../../src/app/lib/circle-receipt-queues');
    const _pin = await import('../../../src/app/lib/pinboard');
    const chats = await import('../../../src/app/lib/chats');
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

    // ── chats and their histories ───────────────────────────────────────────
    // Dave: a contact with an empty chat, only a task invitation for him
    const dave = (await newDevice()).deviceId;
    (ids as Record<string, string>).D = dave;
    localStorage.setItem('aregoland_contacts', JSON.stringify([...JSON.parse(localStorage.getItem('aregoland_contacts') ?? '[]'), { deviceId: dave, displayName: 'X', addedAt: STAMP }]));
    const chatRow = (id: string, isGroup = false) => ({ id, name: name(id), avatarUrl: '', isGroup, lastMessage: '', time: '', sortKey: T0, unreadCount: 0, roomId: isGroup ? `group-${id}` : dq.roomOfTarget(id) });
    for (const id of [A1, ben, carl, dave]) chats.savePersistedChat(chatRow(id) as never);
    chats.savePersistedChat(chatRow('g1', true) as never);
    const say = (peer: string, id: string, sender: 'me' | 'them', at: number) => {
      const room = dq.roomOfTarget(peer);
      chats.saveHistory(room, [...chats.loadHistory(room), { id, text: id, sender, timestamp: STAMP, at }] as never);
    };
    // Ben: my text m1 is the newest; Carl: my m3, then Carl answered; Anna: my file f1 is the newest
    say(ben, 'm1', 'me', T0); dq.enqueueOrder('text', 'message', ben, 'm1', { type: 'msg', id: 'm1' }); sl.noteSendingParked(sl.chatSending('m1'), ben, 'm1');
    say(carl, 'm3', 'me', T0); dq.enqueueOrder('text', 'message', carl, 'm3', { type: 'msg', id: 'm3' }); sl.noteSendingParked(sl.chatSending('m3'), carl, 'm3');
    say(carl, 'r1', 'them', T0 + H);
    say(A1, 'f1', 'me', T0); sl.noteSendingParked(sl.chatSending('f1'), A2, 'f1');
    dq.enqueueOrder('file', 'file', A2, 'f1', { msgId: 'f1', mediaId: 'gone', fileName: 'a', fileMime: 'text/plain' });
    // a group message — never marks a 1:1 chat
    dq.enqueueOrder('text', 'group-message', ben, 'g-m', { type: 'msg', id: 'g-m', groupId: 'g1' }); sl.noteSendingParked(sl.chatSending('g-m'), ben, 'g-m');
    // a text that is in no history at all
    dq.enqueueOrder('text', 'message', A1, 'm9', { type: 'msg', id: 'm9' }); sl.noteSendingParked(sl.chatSending('m9'), A1, 'm9');
    // task invitations: to Ben (whose chat then gets nothing new), to Carl in a list
    dq.enqueueOrder('task', 'task', ben, 'ti-b', { kind: 'task_invite', taskId: 't1' }); sl.noteSendingParked(sl.taskInvitationSending('task', 't1'), ben, 'ti-b');
    dq.enqueueOrder('task', 'task-list', carl, 'li-c', { kind: 'task_list_invite', listId: 'l1' }); sl.noteSendingParked(sl.taskInvitationSending('task-list', 'l1'), carl, 'li-c');
    dq.enqueueOrder('task', 'task', A2, 'ti-a', { kind: 'task_invite', taskId: 't2' }); sl.noteSendingParked(sl.taskInvitationSending('task', 't2'), A2, 'ti-a');
    dq.enqueueOrder('task', 'task', dave, 'ti-d', { kind: 'task_invite', taskId: 't3' }); sl.noteSendingParked(sl.taskInvitationSending('task', 't3'), dave, 'ti-d');
    // answers to declined invitations
    sl.noteSendingParked(sl.answerSending('e2'), ben, 'rsvp-b'); dq.enqueueOrder('calendar', 'calendar-rsvp', ben, 'rsvp-b', { kind: 'rsvp', eventId: 'e2' });
    sl.noteSendingParked(sl.answerSending('e3'), carl, 'rsvp-c'); sl.noteSendingReached(sl.answerSending('e3'), carl, 'rsvp-c');

    const all = [A1, A2, ben, carl, dave, ME];
    const sameAll = () => { const i = dt.buildDeliveryIndex(); const out: string[][] = []; for (const a of all) for (const b of all) if (i.sameAccount(a, b)) out.push([name(a), name(b)]); return out; };
    const rename = (v: unknown): unknown => {
      if (typeof v === 'string') return Object.values(ids).includes(v) ? name(v) : v;
      if (Array.isArray(v)) return v.map(rename);
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [rename(k) as string, rename(x)]));
      return v;
    };
    const inputs = async () => {
      const text = dq.loadOrdersOfFamily('text').map((o) => ({ msg: o.receipt, group: !!(o.order as { groupId?: string }).groupId, triesUntil: o.triesUntil ?? null, target: o.target }));
      const files = (await chats.loadAllPendingFiles()).map(({ roomId, file }) => ({ msg: file.msgId, group: !!file.groupId, triesUntil: file.triesUntil ?? null, target: dq.targetOfRoom(roomId) }));
      const chatRecords = sl.readSendingsWithPrefix('chat:');
      const msgIds = [...new Set([...text.map((t) => t.msg), ...files.map((f) => f.msg), ...chatRecords.map((r) => r.id.slice(5))])];
      const states = Object.fromEntries((await sr.readChatSendingStates(msgIds, clock)).states);
      const list = chats.loadPersistedChats().filter((c) => !c.isGroup).map((c) => ({ id: c.id, sortKey: c.sortKey, history: chats.loadHistory(c.roomId).map((m) => ({ id: m.id, theirs: m.sender === 'them', at: m.at ?? null })) }));
      const task = dq.loadOrdersOfFamily('task').map((o) => { const q = o.order as Record<string, unknown>; return { target: o.target, triesUntil: o.triesUntil ?? null, queuedAt: o.queuedAt, kind: q.kind ?? null, taskId: q.taskId ?? null, listId: q.listId ?? null }; });
      const inviteRecords = [...sl.readSendingsWithPrefix('task-invite:'), ...sl.readSendingsWithPrefix('list-invite:')];
      return rename({ text, files, chatRecords, states, chats: list, task, inviteRecords });
    };
    const steps: unknown[] = [];
    const step = async (what: string, args: unknown, run: () => Promise<unknown> | unknown) => {
      const inp = await inputs();
      const ret = await run();
      const answers = what === 'declined' ? (args as string[]).map((id) => ({ id, ...sr.readAnswerState(id, clock) })) : undefined;
      const out = (v: unknown): unknown => (v instanceof Set ? [...v] : Array.isArray(v) ? v.map(out) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, out(x)])) : v);
      steps.push({ do: what, now: clock - T0, args, inputs: inp, ...(answers ? { answers: rename(answers) } : {}), same: sameAll(), ret: rename(out(ret)) });
    };
    const readAll = async () => {
      await step('undelivered', null, () => sr.readUndeliveredChats(clock));
      await step('declined', ['e2', 'e3', 'e9', 'e1'], () => sr.readDeclinedAnswersOnTheirWay(['e2', 'e3', 'e9', 'e1'], clock));
    };
    await readAll();
    clock = T0 + 8 * D; // every deadline past
    await readAll();
    // Ben writes after my task invitation was queued: his chat is no longer marked for it; m1 is no longer his chat's newest
    say(ben, 'r2', 'them', clock);
    await readAll();
    // the orders leave the queue ended — the ledger's marks alone
    for (const t of [A1, A2, ben, carl, dave]) for (const r of ['m1', 'm3', 'm9', 'f1', 'ti-b', 'li-c', 'ti-a', 'ti-d', 'rsvp-b']) {
      if (dq.removeOrders(t, [r]).length > 0) sl.noteSendingEnded(t, r);
    }
    await readAll();
    // I write to Carl and to Dave after the marks
    say(carl, 'm4', 'me', clock + 1);
    say(dave, 'm5', 'me', clock + 1);
    await readAll();
    return { about: 'what a surface reads about its sendings, the rows (4454bi, card 0 part `delivery`)', ids: Object.keys(ids), steps };
  } finally {
    Date.now = realNow;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const steps = doc.steps as Array<{ do: string; ret: { chatIds?: string[]; eventIds?: string[] } }>;
  if (!steps.some((s) => (s.ret.chatIds ?? []).length > 0)) bad.push('sending-rows: no chat was ever marked');
  if (!steps.some((s) => (s.ret.eventIds ?? []).length > 0)) bad.push('sending-rows: no declined answer was ever on its way');
  return bad;
}
