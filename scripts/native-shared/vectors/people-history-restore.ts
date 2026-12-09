/**
 * History-restore vectors (N2, cover 4457 piece 2, card 4 4.85 „Verlauf
 * anfragen"): a device without history asks the contact for it — written by
 * the web app's own code in `src/app/lib/history-restore.ts` and
 * `history-restore-offer.ts` before they ran on the core:
 *
 *   * whether a chat may ask (1:1, storable, empty);
 *   * the own ask `aregoland_history_restore_ask_<room>` noted, read, expired
 *     after seven days, open per chat and request id, pruned, from every
 *     stored shape;
 *   * the incoming question `aregoland_history_restore_incoming`: noted only
 *     from a known peer, with a history here, outside the 24-hour quiet time
 *     `aregoland_history_restore_declined`; one per chat, the name cleaned;
 *     removed, declined, accepted; gone once the history is empty;
 *   * the yes in the travelling pot read with its seven days, cleared;
 *   * the old outboxes moved into the pot once (4349b);
 *   * the packets: what travels (no calls, no media), the wire form, the
 *     newest 200, the cut by count and by bytes;
 *   * the packets taken in: the buffer `aregoland_history_restore_buf_<room>`
 *     whole or nothing, the bounds, a newer request starting over, 200 at
 *     most, the side swap, the block set before the history without doubles;
 *   * a chat's restore state cleared; when an empty chat may lack history.
 *
 * After every step: the answer, the stores of this part as committed and as
 * read through the shelf, the histories, the pot's waiting orders and the
 * events. Built in a process of its own (`isolated.ts`). The committed file is
 * the web app's behaviour from before the switch
 * (`core/tests/vectors_people_history_restore.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 17, 9, 0, 0);
const DAY = 24 * 60 * 60 * 1000;
const ME = 'ME1';
const PEER = 'PEER1';
const ROOM = `${ME}:${PEER}`;
const ROOM2 = `${ME}:PEER2`;
const STRANGER = 'STRANGER9';
const KID = 'KID1';
const KID_ROOM = `${ME}:${KID}`;
const ROOMS = [ROOM, ROOM2, KID_ROOM, 'group-x', 'solo'];
const PREFIXES = ['aregoland_history_restore_ask_', 'aregoland_history_restore_buf_', 'aregoland_history_restore_grant_'];
const KEYS = ['aregoland_history_restore_incoming', 'aregoland_history_restore_declined'];

export async function build() {
  const env = installEnv('people-history-restore-vectors-4457c');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const realSetItem = localStorage.setItem;
  let full = false;
  localStorage.setItem = function (this: Storage, k: string, v: string) {
    if (full && (k.startsWith('aregoland_history_restore') || k.startsWith('aregoland_msg_'))) throw new DOMException('the store is full', 'QuotaExceededError');
    return realSetItem.call(this, k, v);
  };
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const store = await import('../../../src/app/lib/local-store');
    const H = await import('../../../src/app/lib/history-restore');
    const O = await import('../../../src/app/lib/history-restore-offer');
    const S = await import('../../../src/app/lib/chat-signals');
    const C = await import('../../../src/app/lib/chats');
    localStorage.clear();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: {}, privateKeyJwk: {}, createdAt: '2026-01-01T00:00:00.000Z' }));
    localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: PEER, name: 'Pia', addedAt: '2025-06-01T00:00:00.000Z' }, { deviceId: 'PEER2', name: 'Paul' }]));
    localStorage.setItem('aregoland_linked_children', JSON.stringify([{ childId: KID, groupId: KID, displayName: 'Emma', fsk_stufe: 0 }]));
    const events: string[] = [];
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = (e: { type: string }) => { events.push(e.type); return true; };
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; detail: unknown; constructor(t: string, o?: { detail?: unknown }) { this.type = t; this.detail = o?.detail; } };

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else realSetItem.call(localStorage, key, value); });
    const fullOn = (on: boolean) => st({ op: 'full', on }, () => { full = on; });
    const clock = (ms: number) => st({ op: 'clock', ms }, () => { now += ms; });
    const msg = (i: number, o: Record<string, unknown> = {}) => ({ id: `m${i}`, text: `Nachricht ${i}`, sender: i % 2 ? 'me' : 'them', timestamp: `${String(9 + (i % 10)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`, status: 'read', type: 'text', ...o });
    const history = (room: string, list: unknown[] | null) => raw(`aregoland_msg_${room}`, list === null ? null : JSON.stringify(list));

    // May this chat ask?
    for (const r of ['solo', 'group-x', ROOM, '']) st({ op: 'canAsk', room: r }, () => H.canAskForHistory(r));
    history(ROOM, [msg(1)]);
    st({ op: 'canAsk', room: ROOM, label: 'with a history' }, () => H.canAskForHistory(ROOM));
    history(ROOM, null);

    // The own ask.
    st({ op: 'noteAsk', transport: ROOM, room: ROOM }, () => H.noteRestoreAsk(ROOM, ROOM));
    st({ op: 'loadAsk', transport: ROOM }, () => H.loadRestoreAsk(ROOM));
    st({ op: 'askOpen', room: ROOM }, () => H.isRestoreAskOpen(ROOM));
    st({ op: 'askOpen', room: ROOM, request: 'nope' }, () => H.isRestoreAskOpen(ROOM, 'nope'));
    st({ op: 'askOpenOwn', room: ROOM }, () => { const a = H.loadRestoreAsk(ROOM); return a ? H.isRestoreAskOpen(ROOM, a.requestId) : 'none'; });
    st({ op: 'askOpen', room: ROOM2 }, () => H.isRestoreAskOpen(ROOM2));
    st({ op: 'noteAsk', transport: 'ME1:PEER1b', room: ROOM, label: 'second device of the contact' }, () => H.noteRestoreAsk('ME1:PEER1b', ROOM));
    clock(7 * DAY);
    st({ op: 'loadAsk', transport: ROOM, label: 'at seven days' }, () => H.loadRestoreAsk(ROOM));
    clock(1);
    st({ op: 'askOpen', room: ROOM, label: 'expired' }, () => H.isRestoreAskOpen(ROOM));
    st({ op: 'loadAsk', transport: 'ME1:PEER1b', label: 'expired' }, () => H.loadRestoreAsk('ME1:PEER1b'));
    for (const shape of ['kaputt', 'null', '{}', '{"requestId":5}', '{"requestId":"r1","canonicalRoomId":"ME1:PEER1"}', `{"requestId":"r2","canonicalRoomId":"ME1:PEER1","askedAt":"${now}"}`, `{"requestId":"r3","canonicalRoomId":"ME1:PEER2","askedAt":${now - 8 * DAY},"pending":true}`]) {
      raw('aregoland_history_restore_ask_' + ROOM2, shape);
      st({ op: 'loadAsk', transport: ROOM2, label: `shape ${shape.slice(0, 30)}` }, () => H.loadRestoreAsk(ROOM2));
    }
    raw('aregoland_history_restore_ask_' + ROOM2, `{"requestId":"r4","canonicalRoomId":"ME1:PEER2","askedAt":${now - 2 * DAY},"pending":false}`);
    raw('aregoland_history_restore_ask_ME1:PEER9', `{"requestId":"r5","canonicalRoomId":"ME1:PEER9","askedAt":${now - 9 * DAY},"pending":false}`);
    st({ op: 'prune' }, () => H.pruneRestoreOutbox());
    fullOn(true);
    st({ op: 'noteAsk', transport: KID_ROOM, room: KID_ROOM, label: 'refused store' }, () => H.noteRestoreAsk(KID_ROOM, KID_ROOM));
    st({ op: 'askOpen', room: KID_ROOM, label: 'from the shelf' }, () => H.isRestoreAskOpen(KID_ROOM));
    fullOn(false);
    st({ op: 'clearAsk', transport: KID_ROOM }, () => H.clearRestoreAsk(KID_ROOM));

    // The incoming question.
    const note = (label: string, input: Record<string, unknown>) => st({ op: 'noteIncoming', label, input }, () => H.noteIncomingRestoreRequest(input as never));
    note('no history', { requestId: 'q1', canonicalRoomId: ROOM, transportRoomId: ROOM, fromDeviceId: PEER, fromName: 'Pia' });
    history(ROOM, [msg(1), msg(2)]);
    note('stranger', { requestId: 'q1', canonicalRoomId: ROOM, transportRoomId: ROOM, fromDeviceId: STRANGER, fromName: 'X' });
    note('no request id', { requestId: '', canonicalRoomId: ROOM, transportRoomId: ROOM, fromDeviceId: PEER });
    note('no room', { requestId: 'q1', canonicalRoomId: '', transportRoomId: ROOM, fromDeviceId: PEER });
    note('no sender', { requestId: 'q1', canonicalRoomId: ROOM, transportRoomId: ROOM, fromDeviceId: '' });
    note('known', { requestId: 'q1', canonicalRoomId: ROOM, transportRoomId: 'ME1:PEER1b', fromDeviceId: PEER, fromName: '  Pia  ' });
    note('again, newer', { requestId: 'q2', canonicalRoomId: ROOM, transportRoomId: ROOM, fromDeviceId: PEER, fromName: PEER });
    history(KID_ROOM, [msg(3)]);
    note('the child', { requestId: 'k1', canonicalRoomId: KID_ROOM, transportRoomId: KID_ROOM, fromDeviceId: KID });
    st({ op: 'getIncoming', room: ROOM }, () => H.getIncomingRestoreRequest(ROOM));
    st({ op: 'getIncoming', room: ROOM2 }, () => H.getIncomingRestoreRequest(ROOM2));
    st({ op: 'decline', room: KID_ROOM }, () => H.declineRestoreRequest(KID_ROOM));
    note('in the quiet time', { requestId: 'k2', canonicalRoomId: KID_ROOM, transportRoomId: KID_ROOM, fromDeviceId: KID });
    clock(DAY);
    note('after the quiet time', { requestId: 'k3', canonicalRoomId: KID_ROOM, transportRoomId: KID_ROOM, fromDeviceId: KID });
    st({ op: 'accept', room: ROOM }, () => H.acceptRestoreRequest(ROOM));
    st({ op: 'accept', room: ROOM, label: 'again' }, () => H.acceptRestoreRequest(ROOM));
    history(KID_ROOM, null);
    st({ op: 'getIncoming', room: KID_ROOM, label: 'history gone' }, () => H.getIncomingRestoreRequest(KID_ROOM));
    st({ op: 'removeIncoming', room: ROOM2, label: 'nothing there' }, () => H.removeIncomingRestoreRequest(ROOM2));
    for (const shape of ['kaputt', '{}', '[null, 5, {"roomId":7}, {"roomId":"ME1:PEER1","requestId":"z","transportRoomId":"ME1:PEER1","fromDeviceId":"PEER1","fromName":"","receivedAt":1}]']) {
      raw('aregoland_history_restore_incoming', shape);
      st({ op: 'getIncoming', room: ROOM, label: `shape ${shape.slice(0, 20)}` }, () => H.getIncomingRestoreRequest(ROOM));
    }
    for (const shape of ['kaputt', '[]', '{"ME1:PEER1":"x"}', `{"ME1:PEER1":${now - 1000}}`]) {
      raw('aregoland_history_restore_declined', shape);
      note(`declined shape ${shape.slice(0, 20)}`, { requestId: 'd1', canonicalRoomId: ROOM, transportRoomId: ROOM, fromDeviceId: PEER });
    }
    fullOn(true);
    note('refused store', { requestId: 'f1', canonicalRoomId: ROOM, transportRoomId: ROOM, fromDeviceId: PEER, fromName: 'Pia' });
    st({ op: 'getIncoming', room: ROOM, label: 'from the shelf' }, () => H.getIncomingRestoreRequest(ROOM));
    st({ op: 'decline', room: ROOM, label: 'refused store' }, () => H.declineRestoreRequest(ROOM));
    fullOn(false);

    // The yes in the pot.
    st({ op: 'potGrant', room: ROOM, grantedAt: now }, () => S.writeRestoreGrantPending(ROOM, [{ requestId: 'q2', grantedAt: now }]));
    st({ op: 'loadGrant', room: ROOM }, () => H.loadRestoreGrant(ROOM));
    clock(7 * DAY + 1);
    st({ op: 'loadGrant', room: ROOM, label: 'expired' }, () => H.loadRestoreGrant(ROOM));
    st({ op: 'loadGrant', room: ROOM2, label: 'none' }, () => H.loadRestoreGrant(ROOM2));
    st({ op: 'potGrant', room: ROOM2, grantedAt: now }, () => S.writeRestoreGrantPending(ROOM2, [{ requestId: 'g2', grantedAt: now }]));
    st({ op: 'clearGrant', room: ROOM2 }, () => H.clearRestoreGrant(ROOM2));

    // The old outboxes.
    raw('aregoland_history_restore_grant_' + ROOM, JSON.stringify({ requestId: 'old1', canonicalRoomId: ROOM, grantedAt: now - DAY }));
    raw('aregoland_history_restore_grant_' + ROOM2, 'kaputt');
    raw('aregoland_history_restore_grant_ME1:NOBODY', JSON.stringify({ requestId: 'old2', grantedAt: now }));
    raw('aregoland_history_restore_ask_' + ROOM, JSON.stringify({ requestId: 'olda', canonicalRoomId: ROOM, askedAt: now - DAY, pending: true }));
    raw('aregoland_history_restore_ask_' + KID_ROOM, JSON.stringify({ requestId: 'oldb', canonicalRoomId: KID_ROOM, askedAt: now - DAY, pending: false }));
    st({ op: 'migrate' }, () => H.migrateLegacyRestore());
    st({ op: 'migrate', label: 'again' }, () => H.migrateLegacyRestore());

    // The packets.
    const many: unknown[] = [];
    for (let i = 0; i < 230; i++) many.push(msg(i));
    many.splice(5, 0, { id: 'call1', type: 'call', text: 'Anruf', sender: 'me' }, { id: 'img1', type: 'image', text: '', sender: 'them' }, { id: 'med1', type: 'text', text: 'x', sender: 'me', mediaId: 'M' },
      { id: 'fd1', type: 'text', text: 'x', sender: 'me', fileData: 'data:,' }, { id: '', text: 'no id' }, { text: 'no id at all' }, { id: 7, text: 'number id' });
    many.push(msg(300, { text: 'x'.repeat(9000), isEdited: true, replyTo: { id: 4, text: 'y'.repeat(500), sender: 'me' }, relatedTaskId: 99, relatedTaskTitle: 't'.repeat(250), extra: 'drop' }));
    many.push(msg(301, { type: 'task_discussion_marker', sender: 'peer', timestamp: 7, replyTo: { text: 'no id' } }));
    for (let i = 0; i < 6; i++) many.push(msg(400 + i, { text: 'z'.repeat(4000) }));
    history(ROOM, many);
    st({ op: 'packets', room: ROOM }, () => H.buildRestorePackets(ROOM));
    st({ op: 'packets', room: ROOM2, label: 'empty' }, () => H.buildRestorePackets(ROOM2));
    history(ROOM2, ['kaputt', null, msg(1)]);
    st({ op: 'packets', room: ROOM2, label: 'odd entries' }, () => H.buildRestorePackets(ROOM2));

    // Taking packets in.
    const stage = (label: string, input: Record<string, unknown>) => st({ op: 'stage', label, input }, () => H.stageRestorePacketFull(input as never));
    history(ROOM2, [msg(1), msg(2)]);
    const wire = (from: number, n: number, o: Record<string, unknown> = {}) => Array.from({ length: n }, (_, i) => msg(from + i, o));
    stage('not storable', { canonicalRoomId: 'solo', requestId: 'r', idx: 0, total: 1, messages: wire(1, 1) });
    stage('total too big', { canonicalRoomId: ROOM2, requestId: 'r', idx: 0, total: 201, messages: [] });
    stage('total not whole', { canonicalRoomId: ROOM2, requestId: 'r', idx: 0, total: 1.5, messages: [] });
    stage('total text', { canonicalRoomId: ROOM2, requestId: 'r', idx: '0', total: '2', messages: wire(10, 2) });
    stage('idx out of range', { canonicalRoomId: ROOM2, requestId: 'r', idx: 2, total: 2, messages: wire(10, 2) });
    stage('negative idx', { canonicalRoomId: ROOM2, requestId: 'r', idx: -1, total: 2, messages: [] });
    stage('second of two', { canonicalRoomId: ROOM2, requestId: 'r', idx: 1, total: 2, messages: [...wire(1, 1), ...wire(20, 25), { id: 'bad', type: 'call', sender: 'peer' }, null, 'x'] });
    stage('a newer request', { canonicalRoomId: ROOM2, requestId: 'r2', idx: 0, total: 3, messages: wire(30, 2) });
    stage('not an array', { canonicalRoomId: ROOM2, requestId: 'r2', idx: 1, total: 3, messages: 'x' });
    stage('first of r2 again', { canonicalRoomId: ROOM2, requestId: 'r2', idx: 0, total: 3, messages: wire(30, 3) });
    stage('last of r2', { canonicalRoomId: ROOM2, requestId: 'r2', idx: 2, total: 3, messages: wire(2, 3, { isEdited: 1 }) });
    stage('nothing to give', { canonicalRoomId: ROOM, requestId: 'r3', idx: 0, total: 0, messages: [] });
    history(ROOM, null);
    for (let i = 0; i < 12; i++) stage(`cap ${i}`, { canonicalRoomId: ROOM, requestId: 'cap', idx: i, total: 12, messages: wire(1000 + i * 20, 20) });
    fullOn(true);
    stage('refused buffer', { canonicalRoomId: KID_ROOM, requestId: 'k', idx: 0, total: 2, messages: wire(1, 2) });
    stage('refused, complete', { canonicalRoomId: KID_ROOM, requestId: 'k', idx: 1, total: 2, messages: wire(3, 2) });
    fullOn(false);
    stage('after the refusal', { canonicalRoomId: KID_ROOM, requestId: 'k', idx: 1, total: 2, messages: wire(3, 2) });
    raw('aregoland_history_restore_buf_' + ROOM2, '{"requestId":"r9","total":2}');
    stage('buffer without parts', { canonicalRoomId: ROOM2, requestId: 'r9', idx: 0, total: 2, messages: wire(50, 1) });
    st({ op: 'stageCount', label: 'stageRestorePacket', input: { canonicalRoomId: ROOM2, requestId: 'r9', idx: 1, total: 2, messages: wire(51, 1) } }, () => H.stageRestorePacket({ canonicalRoomId: ROOM2, requestId: 'r9', idx: 1, total: 2, messages: wire(51, 1) }));

    // Clearing a chat's restore state.
    history(ROOM, [msg(1)]);
    note('before clearing', { requestId: 'c1', canonicalRoomId: ROOM, transportRoomId: ROOM, fromDeviceId: PEER });
    st({ op: 'decline', room: ROOM, label: 'before clearing' }, () => H.declineRestoreRequest(ROOM));
    st({ op: 'noteAsk', transport: 'ME1:PEER1b', room: ROOM, label: 'before clearing' }, () => H.noteRestoreAsk('ME1:PEER1b', ROOM));
    raw('aregoland_history_restore_buf_' + ROOM, '{"requestId":"x","total":2,"parts":{"0":[]}}');
    st({ op: 'potGrant', room: ROOM, grantedAt: now }, () => S.writeRestoreGrantPending(ROOM, [{ requestId: 'c2', grantedAt: now }]));
    st({ op: 'clearRoom', room: ROOM }, () => H.clearRestoreStateForRoom(ROOM));
    st({ op: 'clearRoom', room: ROOM2, label: 'nothing there' }, () => H.clearRestoreStateForRoom(ROOM2));

    // When an empty chat may lack history.
    for (const [a, c] of [['2025-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'], ['2026-02-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'], ['2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'], [null, '2026-01-01'], ['kaputt', '2026-01-01'], ['2025-01-01', undefined], ['2025-12-31', '2026-01-01T00:00:00+01:00']] as Array<[string | null | undefined, string | null | undefined]>) {
      st({ op: 'mayLack', added: a ?? null, created: c ?? null }, () => O.mayLackSharedHistory(a, c));
    }

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      const stores: Record<string, unknown> = {};
      const read: Record<string, unknown> = {};
      const names = new Set<string>(KEYS);
      for (const p of PREFIXES) for (const k of store.listLocalKeys(p)) names.add(k);
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; if (PREFIXES.some((p) => k.startsWith(p))) names.add(k); }
      for (const k of [...names].sort()) { stores[k] = localStorage.getItem(k); read[k] = store.readLocal(k); }
      const histories: Record<string, unknown> = {};
      for (const r of ROOMS) histories[r] = localStorage.getItem(`aregoland_msg_${r}`);
      const pot: Record<string, unknown> = {};
      for (const r of [...ROOMS, 'ME1:PEER1b', 'ME1:NOBODY']) {
        const a = S.loadRestoreAskPending(r).map((x) => x.requestId);
        const g = S.loadRestoreGrantPending(r).map((x) => [x.requestId, x.grantedAt]);
        if (a.length || g.length) pot[r] = { ask: a, grant: g };
      }
      out.push({ ...step, now, error, ret, stores, read, histories, pot, events: events.splice(0).filter((e) => e.startsWith('aregoland-history-restore') || e === 'aregoland-chat-history-changed') });
    }
    void C;
    localStorage.clear();
    // 5984j: the chat-signal queues' own rules (`chat-signals.ts`).
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
    const queues = S.chatSignalQueues();
    const signalRules = {
      queues: J(queues),
      keep: queues.map((queue) => ({ queue, ret: J(S.chatSignalKeep(queue)) })),
      clearMay: ['ME1:PEER1', 'group-1', '', ':', 'a:b:c'].map((roomId) => ({ roomId, ret: J(S.chatSignalClearMay(roomId)) })),
      write: [[0, 0], [1, 1], [2, 1], [1, 0], [3, 3]].map(([before, after]) => ({ before, after, ret: J(S.chatSignalWrite(before, after)) })),
      ackGate: [0, 1, 4].flatMap((ids) => [false, true].map((target) => ({ ids, target, ret: J(S.chatSignalAckGate({ ids, target })) }))),
      move: [false, true].flatMap((target) => [false, true].flatMap((marked) => [false, true].map((pending) => ({ target, marked, pending, ret: J(S.chatSignalMove({ target, marked, pending })) })))),
    };
    return { about: 'a device without history asks the contact for it: the ask, the question in the chat, the yes, the packets and taking them in (card 4 4.85; cover 4457 piece 2)', ids: { me: ME, peer: PEER, kid: KID }, steps: out, signalRules };
  } finally {
    localStorage.setItem = realSetItem;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; error: string | null; ret: unknown }>;
  if (steps.some((s) => s.error)) problems.push('people-history-restore: a step threw');
  if (!steps.some((s) => s.op === 'noteIncoming' && s.ret === true)) problems.push('people-history-restore: no question was noted');
  if (!steps.some((s) => s.op === 'stage' && (s.ret as { added: number }).added > 0)) problems.push('people-history-restore: nothing was restored');
  if (!steps.some((s) => s.op === 'packets' && Array.isArray(s.ret) && (s.ret as unknown[]).length > 1)) problems.push('people-history-restore: no cut into packets');
  return problems;
}
