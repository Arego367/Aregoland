/**
 * People vectors, part 3 (N2, 3882c; card 4): the 1:1 chat store as the web
 * app keeps it, written by the web app's own functions, one file per stored
 * form —
 *
 *   * `people-chat-list.json` — the chat list `aregoland_chats` (`chats.ts`):
 *     save, the preview of an own, a mirrored and a back-filled message, the
 *     unread counts, removal, an identity's rows, stored shapes;
 *   * `people-chat-history.json` — the histories `aregoland_msg_<room>`: load,
 *     save with the cap and the trim search on a full store (what it holds,
 *     what goes to the own devices), clear, the list of rooms, statuses, the
 *     contact status `aregoland_contact_status` and the „delete for both" marks
 *     `aregoland_pend_clear_<room>`;
 *   * `people-chat-marks.json` — the marked messages `aregoland_message_marks_<room>`
 *     and the muted chats `aregoland_muted_chats`;
 *   * `people-chat-time.json` — the time a received message shows and where it
 *     goes (`message-time.ts`, pure);
 *   * `people-chat-read.json` — the read marks `aregoland_chat_read`
 *     (`chat-read-sync.ts`): written when a chat was read here, taken from an
 *     own device, the unread left after a mark;
 *   * `people-chat-mirror.json` — the chat mirror's record side
 *     (`chat-mirror-sync.ts`): a mirrored message taken once, the snapshot.
 *
 * The run sets the process to UTC, so the list's clock labels (`clockStamp`,
 * the device's zone) are the same everywhere. Same harness as `people.ts`.
 * Since 3882c these functions are adapters over the core, so writing this
 * file runs the core — the committed file is the web app's behaviour from
 * before the switch.
 */
import {
  C1, C2, C3, DAY, ME, MIN, T0, type Scenario, type Step,
  commonOps, give, j, nowMs, play, problemsOf, text, throws, withRig,
} from './people';

const SIS = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const room = (a: string, b: string) => [a, b].sort().join(':');
const R1 = room(ME, C1);
const R2 = room(ME, C2);
const G1 = 'group-abc';

/** UTC for the run (Node reads `TZ` anew when it changes). */
async function inUtc<T>(body: () => Promise<T>): Promise<T> {
  const had = process.env.TZ;
  process.env.TZ = 'UTC';
  try {
    return await body();
  } finally {
    if (had === undefined) delete process.env.TZ;
    else process.env.TZ = had;
  }
}

const settle = async () => { for (let n = 0; n < 10; n++) await new Promise((r) => setTimeout(r, 0)); };

const row = (id: string, over: Record<string, unknown> = {}) => j({
  id, name: `N ${id.slice(0, 4)}`, avatarUrl: '', isGroup: false, lastMessage: '', time: '', sortKey: 0, unreadCount: 0, roomId: id.includes('-') ? id : room(ME, id), ...over,
});

const msg = (id: string, over: Record<string, unknown> = {}) => ({
  id, text: `T ${id}`, sender: 'them', timestamp: '12:00', status: 'delivered', type: 'text', ...over,
});

const contacts = (...ids: string[]) => j(ids.map((id) => ({ deviceId: id, displayName: `K ${id.slice(0, 4)}`, publicKeyJwk: { kty: 'EC' }, addedAt: new Date(T0 - DAY).toISOString() })));

// ── people-chat-list.json ───────────────────────────────────────────────────

const LIST_KEYS = ['aregoland_chats'] as const;

const LIST: Scenario[] = [
  {
    name: 'rows',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_contacts', value: contacts(C1, C2) },
      { op: 'load' },
      { op: 'save', chat: row(C1) },
      { op: 'save', chat: row(C2, { unreadCount: 3 }) },
      { op: 'save', chat: row(C1, { name: 'Neu', avatarUrl: 'a', roomId: 'x', unreadCount: 9, lastMessage: 'nicht' }) },
      { op: 'save', chat: row(G1, { isGroup: true, name: 'Gruppe' }) },
      { op: 'load' },
      { op: 'update', id: C1, text: 'Hallo', at: T0 - 30 * MIN },
      { op: 'update', id: C1, text: 'Später', at: T0 - 90 * MIN },
      { op: 'update', id: C2, text: 'ohne Zeit' },
      { op: 'update', id: C2, text: 'kaputte Zeit', at: -5 },
      { op: 'update', id: 'ffffffffffff', text: 'fremd' },
      { op: 'raw', key: 'aregoland_chats', value: '[]' },
      { op: 'update', id: C1, text: 'Zeile fehlte', at: T0 },
      { op: 'unread', id: C1 },
      { op: 'unread', id: C1 },
      { op: 'unread', id: 'nope' },
      { op: 'total' },
      { op: 'lower', id: C1, count: 5 },
      { op: 'lower', id: C1, count: 1.7 },
      { op: 'lower', id: C1, count: -3 },
      { op: 'clear', id: C1 },
      { op: 'clear', id: C1 },
      { op: 'save', chat: row(G1, { isGroup: true, unreadCount: 4 }) },
      { op: 'unread', id: G1 },
      { op: 'total' },
      { op: 'remove', id: G1 },
      { op: 'remove', id: G1 },
      { op: 'load' },
    ],
  },
  {
    name: 'mirrored-and-backfilled',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_contacts', value: contacts(C1) },
      { op: 'mirrored', roomId: R1, text: 'vom Zweitgerät' },
      { op: 'mirrored', roomId: R2, text: 'kein Kontakt' },
      { op: 'mirrored', roomId: G1, text: 'Gruppe ohne Zeile' },
      { op: 'mirrored', roomId: R2, text: 'mit Profil', identityId: 'p1' },
      { op: 'backfilled', roomId: R1, text: 'älter', at: T0 - DAY },
      { op: 'backfilled', roomId: R1, text: 'jünger', at: T0 + DAY },
      { op: 'raw', key: 'aregoland_chats', value: '[]' },
      { op: 'backfilled', roomId: R1, text: 'Zeile entsteht', at: T0 - 2 * DAY },
      { op: 'backfilled', roomId: R2, text: 'kein Kontakt', at: T0 },
      { op: 'backfilled', roomId: room(ME, ME), text: 'mit mir selbst', at: T0 },
      { op: 'backfilled', roomId: 'a:b:c', text: 'drei Teile', at: T0 },
      { op: 'backfilled', roomId: R1, text: 'ohne Zeit', at: 0 },
      { op: 'identity', deviceId: null },
      { op: 'mirrored', roomId: R2, text: 'ohne Identität' },
      { op: 'load' },
    ],
  },
  {
    name: 'groups-and-identities',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'save', chat: row('fg-alt', { isGroup: true }) },
      { op: 'save', chat: row('gb-x', { isGroup: true, identityId: 'p2' }) },
      { op: 'save', chat: row(`${C1}@p1`, { identityId: 'p1', peerId: C1, roomId: 'q:r' }) },
      { op: 'save', chat: row(`${C2}@p1`, { identityId: 'p1', peerId: C2, roomId: 's:t' }) },
      { op: 'forget', identityId: 'p1' },
      { op: 'forget', identityId: 'p1' },
      { op: 'forget', identityId: '' },
      { op: 'load' },
    ],
  },
  {
    name: 'stored-shapes',
    steps: [
      { op: 'identity', deviceId: ME },
      ...['kaputt', '', '{}', '5', 'null', '[null]', '[1,"x",{"id":"c3c3c3c3c3c3","unreadCount":"2","roomId":"r"},{"id":"d4","isGroup":true,"unreadCount":null}]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_chats', value },
        { op: 'load' },
        { op: 'total' },
        { op: 'unread', id: C1 },
        { op: 'raw', key: 'aregoland_chats', value },
        { op: 'save', chat: row(C2) },
        { op: 'raw', key: 'aregoland_chats', value },
        { op: 'remove', id: C1 },
      ]),
    ],
  },
  {
    name: 'full-store',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'save', chat: row(C1) },
      { op: 'full', on: true },
      { op: 'save', chat: row(C2) },
      { op: 'update', id: C1, text: 'Brett', at: T0 },
      { op: 'load' },
      { op: 'full', on: false },
      { op: 'load' },
    ],
  },
];

/** The identity half of `rowForMirroredRoom` — what the adapter hands the core. */
async function mirrorRowIn(roomId: string, identityId: string | undefined) {
  const chats = await import('../../../src/app/lib/chats');
  const { findIdentityContact } = await import('../../../src/app/lib/identities/identity-contacts');
  const { listIdentities } = await import('../../../src/app/lib/identities/registry');
  const idRow = chats.identityChatRowFor(roomId);
  if (idRow) {
    const c = findIdentityContact(idRow.identityId!, idRow.peerId!);
    return { identity: c ? j({ ...idRow, name: c.displayName }) : null };
  }
  if (identityId) {
    const own = new Set(listIdentities().find((r) => r.id === identityId)?.deviceIds ?? []);
    const peerId = roomId.split(':').find((side) => !own.has(side));
    const c = peerId ? findIdentityContact(identityId, peerId) : null;
    if (!peerId || !c) return { identity: null };
    return { identity: j({ id: `${peerId}@${identityId}`, peerId, identityId, name: c.displayName, avatarUrl: '', isGroup: false, lastMessage: '', time: '', sortKey: 0, unreadCount: 0, roomId }) };
  }
  return {};
}

export const chatList = {
  async build() {
    return inUtc(() => withRig('people-chat-list-3882c', LIST_KEYS, async (rig) => {
      const c = await import('../../../src/app/lib/chats');
      const moveLog = await import('../../../src/app/lib/group-move-log');
      const removal = await import('../../../src/app/lib/group-removal');
      const kreis = await import('../../../src/app/lib/identities/kreis-identity');
      const hidden = await import('../../../src/app/lib/identities/hidden-identities');
      const ident = await import('../../../src/app/auth/identity');
      const me = () => ident.loadIdentity()?.deviceId ?? null;
      const scenarios = await play(rig, LIST, commonOps(rig, () => ({ displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, createdAt: new Date(T0).toISOString() })), async (step) => {
        switch (step.op) {
          case 'load': return { ret: text(c.loadPersistedChats()) };
          case 'save': {
            const chat = JSON.parse(step.chat as string);
            const inn = give({ moved: moveLog.isMovedAwayGroupId(chat.id), removed: removal.groupRemovedByMe(chat.id), tag: chat.isGroup && !chat.identityId ? kreis.kreisIdentityId(chat.id) : null });
            return { in: inn, ret: text(c.savePersistedChat(chat)) };
          }
          case 'update': return { in: give({ me: me() }), ret: text(step.at === undefined ? c.updateChatLastMessage(step.id as string, step.text as string) : c.updateChatLastMessage(step.id as string, step.text as string, step.at as number)) };
          case 'mirrored': {
            const inn = give({ me: me(), ...(await mirrorRowIn(step.roomId as string, step.identityId as string | undefined)) });
            return { in: inn, ret: text(c.applyMirroredChatPreview(step.roomId as string, step.text as string, step.identityId as string | undefined)) };
          }
          case 'backfilled': {
            const inn = give({ me: me(), ...(await mirrorRowIn(step.roomId as string, step.identityId as string | undefined)) });
            return { in: inn, ret: text(c.applyBackfilledChatPreview(step.roomId as string, step.text as string, step.at as number, step.identityId as string | undefined)) };
          }
          case 'unread': return { ret: text(c.incrementChatUnread(step.id as string)) };
          case 'clear': return { ret: text(c.clearChatUnread(step.id as string)) };
          case 'lower': return { ret: text(c.lowerChatUnread(step.id as string, step.count as number)) };
          case 'total': {
            const rows: unknown = c.loadPersistedChats();
            const inn = give({ hidden: Array.isArray(rows) ? rows.flatMap((r, i) => (r && hidden.isHiddenConversation(r as never) ? [i] : [])) : [] });
            return { in: inn, ret: text(c.getTotalUnread()) };
          }
          case 'remove': return { ret: text(c.removePersistedChat(step.id as string)) };
          case 'forget': {
            const rooms: string[] = [];
            const all: unknown = c.loadPersistedChats();
            if (Array.isArray(all)) for (const r of all) if (r?.identityId === step.identityId) rooms.push(r.roomId);
            return { ret: text(c.forgetIdentityChats(step.identityId as string)), extra: { rooms } };
          }
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'People: the chat list aregoland_chats (3882c)', scenarios };
    }));
  },
  async check(doc: Awaited<ReturnType<typeof chatList.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-chat-list', [['no step throws', throws], ['no total was counted', (s) => s.op === 'total' && s.ret !== '0']]);
  },
};

// ── people-chat-history.json ────────────────────────────────────────────────

const HISTORY_KEYS = [`aregoland_msg_${R1}`, `aregoland_msg_${G1}`, 'aregoland_contact_status', `aregoland_pend_clear_${R1}`] as const;

const many = (n: number, prefix = 'm', size = 0) => Array.from({ length: n }, (_, i) => msg(`${prefix}${i}`, size ? { text: 'x'.repeat(size) } : {}));

const HISTORY: Scenario[] = [
  {
    name: 'save-load',
    steps: [
      { op: 'hLoad', roomId: R1 },
      { op: 'hSave', roomId: R1, messages: j([msg('a'), msg('b', { sender: 'me', at: T0 })]) },
      { op: 'hSave', roomId: R1, messages: j([msg('a'), msg('b', { sender: 'me', at: T0 }), msg('c', { z: 1, '2': 'x' })]) },
      { op: 'hSave', roomId: R1, messages: j([msg('a'), msg('b', { sender: 'me', at: T0 }), msg('c', { z: 1, '2': 'x' })]) },
      { op: 'hSave', roomId: R1, messages: j([msg('d')]), mirror: false },
      { op: 'hSave', roomId: R1, messages: '[]' },
      { op: 'hSave', roomId: 'einwort', messages: j([msg('e')]) },
      { op: 'hSave', roomId: G1, messages: j(many(503)) },
      { op: 'hLoad', roomId: G1 },
      { op: 'hStatus', roomId: R1, ids: ['d', 'nope'], status: 'read' },
      { op: 'hStatus', roomId: R1, ids: ['d'], status: 'read' },
      { op: 'hRooms' },
      { op: 'hHas', roomId: R1, id: 'd' },
      { op: 'hHas', roomId: R1, id: 'a' },
      { op: 'hClear', roomId: R1 },
      { op: 'hLoad', roomId: R1 },
      { op: 'hRooms' },
      { op: 'storable', roomId: 'a:b' },
      { op: 'storable', roomId: 'fg-1' },
      { op: 'storable', roomId: 'gb-2' },
      { op: 'storable', roomId: 'einwort' },
    ],
  },
  {
    name: 'stored-shapes',
    steps: [
      ...['kaputt', '{}', '5', 'null', '[null,1,{"id":"x"}]', ''].flatMap((value) => [
        { op: 'raw', key: `aregoland_msg_${R1}`, value },
        { op: 'hLoad', roomId: R1 },
        { op: 'hStatus', roomId: R1, ids: ['x'], status: 'read' },
        { op: 'hHas', roomId: R1, id: 'x' },
      ]),
    ],
  },
  {
    name: 'full-store',
    steps: [
      { op: 'hSave', roomId: R1, messages: j(many(5)) },
      { op: 'quota', chars: 1_000 },
      { op: 'hSave', roomId: R1, messages: j(many(40, 'q', 30)) },
      { op: 'hState', roomId: R1 },
      { op: 'hSave', roomId: R1, messages: j(many(3, 'w', 2_000)) },
      { op: 'hState', roomId: R1 },
      { op: 'quota', chars: null },
      { op: 'hSave', roomId: R1, messages: j(many(2, 'r')) },
      { op: 'hState', roomId: R1 },
      { op: 'hLoad', roomId: R1 },
    ],
  },
  {
    name: 'status-and-clear-marks',
    steps: [
      { op: 'sGet', id: C1 },
      { op: 'sSet', id: C1, status: 'mutual' },
      { op: 'sSet', id: C2, status: 'pending' },
      { op: 'sSet', id: C1, status: 'removed' },
      { op: 'sGet', id: C1 },
      { op: 'sAll' },
      { op: 'sDelete', id: C2 },
      { op: 'sDelete', id: 'nope' },
      { op: 'raw', key: 'aregoland_contact_status', value: 'kaputt' },
      { op: 'sAll' },
      { op: 'sSet', id: C3, status: 'mutual' },
      { op: 'raw', key: 'aregoland_contact_status', value: '[1]' },
      { op: 'sSet', id: C3, status: 'mutual' },
      { op: 'pcHas', roomId: R1 },
      { op: 'pcSave', roomId: R1 },
      { op: 'pcSave', roomId: G1 },
      { op: 'pcHas', roomId: R1 },
      { op: 'raw', key: `aregoland_pend_clear_${R1}`, value: '2' },
      { op: 'pcHas', roomId: R1 },
      { op: 'pcClear', roomId: R1 },
      { op: 'pcHas', roomId: R1 },
    ],
  },
];

export const chatHistory = {
  async build() {
    return inUtc(() => withRig('people-chat-history-3882c', HISTORY_KEYS, async (rig) => {
      const c = await import('../../../src/app/lib/chats');
      const state = await import('../../../src/app/lib/chat-storage-state');
      // 4349: the „delete for both" mark is no longer the web's queue (it lies in
      // the travelling pot, `chat-signals.ts`); the core's three mark ops stay
      // for the one-time move of old marks and are driven here directly.
      const { peopleAct, peopleAsk } = await import('../../../src/app/lib/core/people-core');
      const mirrored: string[] = [];
      c.setHistoryMirror((roomId, m) => { mirrored.push(`${roomId} ${m.id}`); });
      // A store with a quota (characters over all keys), like the browser's.
      const realSet = Storage.prototype.setItem;
      let quota: number | null = null;
      const used = () => { let n = 0; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i)!; n += k.length + (localStorage.getItem(k) ?? '').length; } return n; };
      try {
        const scenarios = await play(rig, HISTORY, (step) => {
          if (step.op === 'quota') {
            quota = step.chars as number | null;
            Storage.prototype.setItem = quota === null ? realSet : function (this: Storage, k: string, v: string) {
              const before = (this.getItem(k) ?? '');
              if (used() - (before ? k.length + before.length : 0) + k.length + v.length > (quota as number)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
              realSet.call(this, k, v);
            };
            if (quota === null) rig.setFull(false);
            return true;
          }
          return commonOps(rig, () => ({}))(step);
        }, async (step) => {
          mirrored.length = 0;
          let ret: unknown;
          switch (step.op) {
            case 'hLoad': ret = c.loadHistory(step.roomId as string); break;
            case 'hSave': {
              const list = JSON.parse(step.messages as string) as { id: string }[];
              const w = c.saveHistory(step.roomId as string, list as never, step.mirror === false ? { mirror: false } : undefined);
              ret = { outcome: w.outcome, holds: list.filter((m) => w.holds(m.id)).map((m) => m.id) };
              break;
            }
            case 'hStatus': ret = c.updateMessagesStatus(step.roomId as string, step.ids as string[], step.status as never); break;
            case 'hRooms': ret = c.listHistoryRoomIds(); break;
            case 'hHas': ret = c.receiptFromHistory(step.roomId as string, step.id as string).filed; break;
            case 'hClear': ret = c.clearHistory(step.roomId as string); break;
            case 'hState': ret = state.loadChatStorageState(step.roomId as string); break;
            case 'storable': ret = c.isPersistableRoom(step.roomId as string); break;
            case 'sGet': ret = c.getContactStatus(step.id as string); break;
            case 'sAll': ret = c.loadContactStatuses(); break;
            case 'sSet': ret = c.setContactStatus(step.id as string, step.status as never); break;
            case 'sDelete': ret = c.deleteContactStatus(step.id as string); break;
            case 'pcHas': ret = peopleAsk<boolean>('chats', { q: 'hasClear', room: step.roomId as string }); break;
            case 'pcSave': ret = peopleAct<boolean>('chats', { op: 'markClear', room: step.roomId as string }); break;
            case 'pcClear': peopleAct('chats', { op: 'unmarkClear', room: step.roomId as string }); ret = undefined; break;
            default: throw new Error(`people vectors: no op ${step.op}`);
          }
          return { ret: text(ret), extra: { mirrored: [...mirrored] } };
        });
        return { about: 'People: the chat histories, the contact status, the delete-for-both marks (3882c)', scenarios };
      } finally {
        Storage.prototype.setItem = realSet;
        c.setHistoryMirror(null);
      }
    }));
  },
  async check(doc: Awaited<ReturnType<typeof chatHistory.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-chat-history', [
      ['no history was trimmed', (s) => typeof s.ret === 'string' && s.ret.includes('"trimmed"')],
      ['no history went unsaved', (s) => typeof s.ret === 'string' && s.ret.includes('"unsaved"')],
    ]);
  },
};

// ── people-chat-marks.json ──────────────────────────────────────────────────

const MARKS: Scenario[] = [
  {
    name: 'marks',
    steps: [
      { op: 'marked', roomId: R1 },
      { op: 'mark', roomId: R1, id: 'a', on: true },
      { op: 'mark', roomId: R1, id: 'b', on: true },
      { op: 'mark', roomId: R1, id: 'a', on: true },
      { op: 'isMarked', roomId: R1, id: 'a' },
      { op: 'marked', roomId: R1 },
      { op: 'mark', roomId: R1, id: 'a', on: false },
      { op: 'mark', roomId: R1, id: 'b', on: false },
      { op: 'marked', roomId: R1 },
      { op: 'mark', roomId: '', id: 'a', on: true },
      { op: 'mark', roomId: R1, id: '', on: true },
      { op: 'raw', key: `aregoland_message_marks_${R1}`, value: '["x",5,null,"y"]' },
      { op: 'marked', roomId: R1 },
      { op: 'mark', roomId: R1, id: 'z', on: true },
      { op: 'raw', key: `aregoland_message_marks_${R1}`, value: 'kaputt' },
      { op: 'marked', roomId: R1 },
      { op: 'full', on: true },
      { op: 'mark', roomId: R1, id: 'voll', on: true },
      { op: 'marked', roomId: R1 },
      { op: 'full', on: false },
    ],
  },
  {
    name: 'mute',
    steps: [
      { op: 'muted' },
      { op: 'mute', id: C1, on: true },
      { op: 'mute', id: C2, on: true },
      { op: 'mute', id: C1, on: true },
      { op: 'isMuted', id: C1 },
      { op: 'isMuted', id: '' },
      { op: 'mute', id: C1, on: false },
      { op: 'mute', id: '', on: true },
      { op: 'muted' },
      { op: 'raw', key: 'aregoland_muted_chats', value: '["x",1,"y"]' },
      { op: 'muted' },
      { op: 'raw', key: 'aregoland_muted_chats', value: '{}' },
      { op: 'muted' },
      { op: 'mute', id: C3, on: true },
      { op: 'full', on: true },
      { op: 'mute', id: 'brett', on: true },
      { op: 'muted' },
      { op: 'isMuted', id: 'brett' },
      { op: 'full', on: false },
    ],
  },
];

export const chatMarks = {
  async build() {
    return withRig('people-chat-marks-3882c', [`aregoland_message_marks_${R1}`, 'aregoland_muted_chats'], async (rig) => {
      const marks = await import('../../../src/app/lib/message-marks');
      const mute = await import('../../../src/app/lib/chat-mute');
      const scenarios = await play(rig, MARKS, commonOps(rig, () => ({})), async (step) => {
        switch (step.op) {
          case 'marked': return { ret: text([...marks.markedIds(step.roomId as string)]) };
          case 'isMarked': return { ret: text(marks.isMarked(step.roomId as string, step.id as string)) };
          case 'mark': return { ret: text(marks.setMarked(step.roomId as string, step.id as string, step.on as boolean)) };
          case 'muted': return { ret: text([...mute.loadMutedChats()]) };
          case 'isMuted': return { ret: text(mute.isChatMuted(step.id as string)) };
          case 'mute': return { ret: text(mute.setChatMuted(step.id as string, step.on as boolean)) };
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'People: the marked messages and the muted chats (3882c)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof chatMarks.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-chat-marks', [['nothing was marked', (s) => s.op === 'isMarked' && s.ret === 'true']]);
  },
};

// ── people-chat-time.json ───────────────────────────────────────────────────

type Placed = { sender: string; at?: number; senderDeviceId?: string };
const H = (...xs: [string, number | undefined, string?][]): Placed[] => xs.map(([sender, at, dev]) => ({ sender, ...(at === undefined ? {} : { at }), ...(dev ? { senderDeviceId: dev } : {}) }));

export const chatTime = {
  async build() {
    return withRig('people-chat-time-3882c', [], async () => {
      const t = await import('../../../src/app/lib/message-time');
      const raws: unknown[] = [T0, T0 + 0.7, 0, -1, '5', null, undefined, Number.NaN, Number.POSITIVE_INFINITY, 1];
      const clamps: [number | null, number, number | null][] = [
        [null, T0, null], [T0 - MIN, T0, null], [T0 + MIN, T0, null], [T0 - 9 * DAY, T0, T0 - DAY], [T0 - MIN, T0, T0 - 30], [T0 - MIN, T0, T0 + MIN], [T0 - MIN, T0, Number.NaN],
      ];
      const histories: [Placed[], number, Placed][] = [
        [H(), T0, { sender: 'them' }],
        [H(['them', T0 - 5 * MIN], ['them', T0 - MIN]), T0 - 3 * MIN, { sender: 'them' }],
        [H(['them', T0 - 5 * MIN], ['me', T0 - 2 * MIN], ['them', T0 - MIN]), T0 - 3 * MIN, { sender: 'them' }],
        [H(['them', T0 - 20 * MIN], ['them', T0 - MIN]), T0 - 15 * MIN, { sender: 'them' }],
        [H(['them', T0 - 2 * MIN, 'd1'], ['them', T0 - MIN, 'd2']), T0 - 3 * MIN, { sender: 'them', senderDeviceId: 'd2' }],
        [H(['them', undefined], ['them', T0 - MIN]), T0 - 3 * MIN, { sender: 'them' }],
        [H(['them', T0 - MIN], ['them', T0 - MIN]), T0 - MIN, { sender: 'them' }],
      ];
      return {
        about: 'People: the time a received message shows and where it goes (3882c)',
        maxSentAgeMs: t.MAX_SENT_AGE_MS,
        burstWindowMs: t.BURST_WINDOW_MS,
        read: raws.map((r) => ({ raw: r === undefined ? 'undefined' : j(r) ?? String(r), sentAt: t.readSentAt(r) })),
        clamp: clamps.map(([s, now, floor]) => ({ sentAt: s, now, floor: floor === null ? null : String(floor), at: t.clampSentAt(s, now, floor) })),
        last: [H(), H(['me', T0]), H(['me', T0], ['them', undefined]), H(['me', Number.NaN])].map((h) => ({ history: j(h), at: t.lastShownAt(h) })),
        place: histories.map(([h, at, from]) => ({ history: j(h), at, from: j(from), index: t.receivedIndex(h, at, from), placed: t.placeReceived(h, at, T0, from) })),
        insert: histories.map(([h, at, from]) => ({ history: j(h), msg: j({ ...from, at }), out: j(t.insertReceived(h, { ...from, at })) })),
      };
    });
  },
  async check(): Promise<string[]> { return []; },
};

// ── people-chat-read.json ───────────────────────────────────────────────────

const READ: Scenario[] = [
  {
    name: 'marks',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_chats', value: j([JSON.parse(row(C1, { unreadCount: 3, sortKey: T0 - DAY })), JSON.parse(row(C2, { unreadCount: 0 }))]) },
      { op: 'raw', key: `aregoland_msg_${R1}`, value: j([msg('a', { at: T0 - 3 * MIN }), msg('b', { sender: 'me', at: T0 - 2 * MIN }), msg('c', { at: T0 - MIN })]) },
      { op: 'readMark', id: C1 },
      { op: 'note', id: C1 },
      { op: 'readMark', id: C1 },
      { op: 'note', id: C1 },
      { op: 'note', id: C2 },
      { op: 'note', id: 'nope' },
      { op: 'raw', key: `aregoland_msg_${R1}`, value: j([msg('a', { at: T0 - 3 * MIN }), msg('b', { sender: 'me', at: T0 - 2 * MIN }), msg('c', { at: T0 - MIN }), msg('d', { at: T0 })]) },
      { op: 'note', id: C1 },
      { op: 'readMark', id: C1 },
      { op: 'remote', mark: j({ id: C1, roomId: R1, ids: ['a'], upTo: 0, updatedAt: new Date(T0 + DAY).toISOString() }) },
      { op: 'remote', mark: j({ id: 'unknown', roomId: R1, ids: ['zz'], upTo: T0 - 2 * MIN, updatedAt: new Date(T0 + 2 * DAY).toISOString() }) },
      { op: 'remote', mark: j({ id: 'nope', roomId: 'q:r', ids: [], upTo: 0, updatedAt: new Date(T0 + 3 * DAY).toISOString() }) },
      { op: 'raw', key: 'aregoland_chat_read', value: 'kaputt' },
      { op: 'readMark', id: C1 },
    ],
  },
];

export const chatRead = {
  async build() {
    return withRig('people-chat-read-3882c', ['aregoland_chats', 'aregoland_chat_read'], async (rig) => {
      const r = await import('../../../src/app/lib/chat-read-sync');
      const engine = await import('../../../src/app/lib/sync-engine');
      r.initChatReadSync();
      const g = globalThis as Record<string, unknown>;
      const realTimeout = g.setTimeout as typeof setTimeout;
      // The 1.5 s debounce of a read mark runs at once here.
      const fastTimeout = ((fn: () => void, ms?: number) => realTimeout(fn, ms === 1_500 ? 0 : ms)) as unknown as typeof setTimeout;
      g.setTimeout = fastTimeout;
      try {
        const scenarios = await play(rig, READ, commonOps(rig, () => ({ displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, createdAt: new Date(T0).toISOString() })), async (step) => {
          switch (step.op) {
            case 'readMark': return { ret: text(r.readMarkOf(step.id as string)) };
            case 'note': { r.noteChatRead(step.id as string); await settle(); return { ret: undefined }; }
            case 'remote':
              await engine.applySyncState({ type: 'sync_state', full: false, maxSeq: 0, ts: new Date(nowMs()).toISOString(), pots: { chat_read: [JSON.parse(step.mark as string)] } }, 'people-vectors');
              return { ret: undefined };
            default: throw new Error(`people vectors: no op ${step.op}`);
          }
        });
        const hist = (...xs: [string, string, number?][]) => xs.map(([id, sender, at]) => ({ id, sender, ...(at === undefined ? {} : { at }) }));
        const after = [
          [hist(['a', 'them', 1], ['b', 'me', 2], ['c', 'them', 3]), { ids: ['b'], upTo: 0 }],
          [hist(['a', 'them', 1], ['b', 'me', 2], ['c', 'them', 3]), { ids: ['zz'], upTo: 1 }],
          [hist(['a', 'them'], ['c', 'them', 3]), { ids: [], upTo: 2 }],
          [hist(['a', 'them', 1], ['a', 'them', 2], ['c', 'them', 3]), { ids: ['a'], upTo: 9 }],
        ].map(([h, m]) => ({ history: j(h), mark: j(m), unread: r.unreadAfterMark(h as never, m as never) }));
        return { about: 'People: the chat read marks (3882c)', scenarios, after };
      } finally {
        g.setTimeout = realTimeout;
      }
    });
  },
  async check(doc: Awaited<ReturnType<typeof chatRead.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-chat-read', [['no mark was written', (s) => s.op === 'readMark' && s.ret !== 'null']]);
  },
};

// ── people-chat-mirror.json ─────────────────────────────────────────────────

const MIRROR: Scenario[] = [
  {
    name: 'mirror',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_contacts', value: contacts(C1) },
      { op: 'apply', item: j({ roomId: R1, message: msg('a', { at: T0 }) }), live: true },
      { op: 'apply', item: j({ roomId: R1, message: msg('a', { text: 'Doppel' }) }), live: true },
      { op: 'apply', item: j({ roomId: R1, message: msg('b', { sender: 'me' }) }), live: false },
      { op: 'apply', item: j({ roomId: G1, message: msg('g1') }), live: true },
      { op: 'apply', item: j({ roomId: 'einwort', message: msg('w') }), live: true },
      { op: 'state' },
      { op: 'raw', key: `aregoland_msg_${R1}`, value: j([...many(60, 's'), msg('f', { fileData: 'data:x' })]) },
      { op: 'state' },
    ],
  },
];

export const chatMirror = {
  async build() {
    return inUtc(() => withRig('people-chat-mirror-3882c', [`aregoland_msg_${R1}`, `aregoland_msg_${G1}`, 'aregoland_chats'], async (rig) => {
      const m = await import('../../../src/app/lib/chat-mirror-sync');
      const scenarios = await play(rig, MIRROR, commonOps(rig, () => ({ displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, createdAt: new Date(T0).toISOString() })), async (step) => {
        switch (step.op) {
          case 'apply': return { ret: text(await m.chatMirrorPot.applyUpsert(JSON.parse(step.item as string), { live: step.live as boolean })) };
          case 'state': return { ret: text(m.chatMirrorPot.readState()) };
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'People: the chat mirror record side (3882c)', scenarios };
    }));
  },
  async check(doc: Awaited<ReturnType<typeof chatMirror.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-chat-mirror', [['no mirrored message was taken', (s) => s.op === 'apply' && s.ret === 'true']]);
  },
};

export type { Step };
void SIS;
