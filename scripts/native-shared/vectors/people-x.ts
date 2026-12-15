/**
 * People vectors, part 5 (N2, 3882x; card 4): the Menschen lists as the web
 * app keeps them, written by the web app's own functions —
 *
 *   * `people-menschen-tabs.json` — the tabs `aregoland_menschen_tabs` and the
 *     open tab `aregoland_menschen_active_tab` (`menschen-tabs.ts`, 1021g/2943):
 *     loading with the old shapes repaired, saving, a refusing store, and the
 *     tab filter over rows, kinds, categories and live rooms;
 *   * `people-menschen-settings.json` — the per-group settings
 *     `aregoland_group_settings` (`menschen-groups.ts`, 1021t/1414), the
 *     per-house list settings `aregoland_room_floating` (`menschen-rooms.ts`,
 *     1021h/873i) and the stranger rule `aregoland_unknown_policy` with its
 *     first-sync rule (`menschen-unknown.ts`, 1146b/1685/2943bv);
 *   * `people-menschen-gates.json` — who is an unknown sender and the four
 *     gates over it (1650, 2952jn, 550q, 3301 H4e);
 *   * `people-menschen-list.json` — the list itself (`menschen.ts`, 1021a):
 *     chats, calls, contacts, shared profiles, children's names, own
 *     nicknames, deleted accounts, requests, recommendations, open shares,
 *     categories, houses, the name safety net, blocked, own devices, hidden
 *     identities, and one row per proven person.
 *
 * Each step records what the adapter hands the core from other cards (`in`)
 * and what the core had to ask back (names, a preview, hidden identities).
 * Same harness as `people.ts`. Since 3882x these functions are adapters over
 * the core, so writing this file runs the core — the committed file is the
 * web app's behaviour from before the switch.
 */
import {
  C1, C2, C4, DAY, ME, MIN, T0, type Scenario, type Step,
  commonOps, give, j, play, problemsOf, text, withRig,
} from './people';

const SIS = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const D1 = 'f6f6f6f6f6f6f6f6f6f6f6f6';
const D2 = 'a7a7a7a7a7a7';
const X1 = 'c8c8c8c8c8c8c8c8c8c8c8c8';
const ROOM1 = 'space-1';
const ROOM2 = 'space-2';

const dev = (deviceId: string, isMain?: boolean) => (isMain === undefined ? { deviceId } : { deviceId, isMain });
const roster = (known: string, devices: unknown[], attested: string[]) => ({ knownDeviceId: known, devices, attestedIds: attested });
const persons = (rosters: unknown[] = [], verbund: string[][] = [], pairs: [string, string][] = []) => ({ rosters, verbund, pairs });
const contact = (id: string, over: Record<string, unknown> = {}) => ({ deviceId: id, displayName: `K ${id.slice(0, 4)}`, publicKeyJwk: { kty: 'EC' }, addedAt: new Date(T0 - DAY).toISOString(), ...over });

// ── people-menschen-tabs.json ───────────────────────────────────────────────

const TAB_KEYS = ['aregoland_menschen_tabs', 'aregoland_menschen_active_tab'] as const;
const userTab = (id: string, over: Record<string, unknown> = {}) => ({ id, label: `L ${id}`, isDefault: false, filter: { kinds: [], categories: [], roomIds: [] }, sortMode: 'az', ...over });
const DEF = { id: 'default-activity', label: '', isDefault: true, filter: { kinds: [], categories: [], roomIds: [] }, sortMode: 'activity' };

const TABS: Scenario[] = [
  {
    name: 'store',
    steps: [
      { op: 'load' },
      { op: 'save', tabs: j([userTab('user-1'), DEF, userTab('user-2', { sortMode: 'calls' })]) },
      { op: 'load' },
      { op: 'active' },
      { op: 'saveActive', id: 'user-2' },
      { op: 'active' },
      { op: 'full', on: true },
      { op: 'save', tabs: j([DEF]) },
      { op: 'saveActive', id: 'user-1' },
      { op: 'load' },
      { op: 'active' },
    ],
  },
  {
    name: 'stored shapes',
    steps: [
      ...['kaputt', '', '5', 'null', '{}', '[]', '[null,5,"x",{"id":5},{"label":"no id"}]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_menschen_tabs', value },
        { op: 'load' },
      ]),
      { op: 'raw', key: 'aregoland_menschen_tabs', value: j([
        { id: 'x', label: 7, filter: { kinds: ['group', 'person', 'room', 5], categories: 'a', roomIds: [1, 's'] }, sortMode: 'bogus' },
        { id: 'y', isDefault: true, filter: null, sortMode: 'za' },
        { id: 'z', filter: { categories: [1, 'friends'] } },
      ]) },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_menschen_tabs', value: j([userTab('a'), { ...DEF, isDefault: false, label: 'mein' }, userTab('b')]) },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_menschen_tabs', value: j([{ ...DEF, sortMode: 'calls' }, { ...DEF, label: 'zwei' }]) },
      { op: 'load' },
      { op: 'raw', key: 'aregoland_menschen_active_tab', value: '' },
      { op: 'active' },
    ],
  },
];

const row = (id: string, over: Record<string, unknown> = {}) => ({ id, kind: 'person', avatar: '', name: `N ${id}`, unreadCount: 0, missedCallCount: 0, lastCallAt: 0, ...over });
const filt = (over: Record<string, unknown> = {}) => ({ kinds: [], categories: [], roomIds: [], ...over });

const MATCHES: [unknown, unknown, string[] | null][] = [
  [row(C1), filt(), null],
  [row(C1, { categories: ['friends'] }), filt({ categories: ['family'] }), null],
  [row(C1, { categories: ['friends', 'family'] }), filt({ categories: ['family'] }), null],
  [row(C1), filt({ categories: ['family'] }), null],
  [row(C1, { contactRequest: true }), filt({ categories: ['family'], kinds: ['room'] }), null],
  [row(C1, { contactShare: true }), filt({ kinds: ['room'] }), null],
  [row(C1, { pendingShare: true }), filt({ kinds: ['room'] }), null],
  [row(C1, { guardianBitte: true }), filt({ kinds: ['room'] }), null],
  [row(C1, { contactRequest: false }), filt({ kinds: ['room'] }), null],
  [row(C1), filt({ kinds: ['person'] }), null],
  [row(ROOM1, { kind: 'room' }), filt({ kinds: ['person'] }), null],
  [row(ROOM1, { kind: 'room' }), filt({ roomIds: [ROOM2] }), null],
  [row(ROOM1, { kind: 'room' }), filt({ roomIds: [ROOM2] }), [ROOM1]],
  [row(ROOM1, { kind: 'room' }), filt({ roomIds: [ROOM2, ROOM1] }), [ROOM1, ROOM2]],
  [row(ROOM1, { kind: 'room' }), filt({ roomIds: [ROOM2] }), [ROOM2]],
  [row(ROOM1, { kind: 'room', categories: ['x'] }), filt({ categories: ['family'] }), []],
];

// ── people-menschen-settings.json ───────────────────────────────────────────

const SETTINGS_KEYS = ['aregoland_group_settings', 'aregoland_room_floating', 'aregoland_unknown_policy', 'aregoland_app_setting_at_unknown_policy', 'aregoland_unknown_call_policy', 'aregoland_app_setting_at_unknown_call_policy'] as const;
const G1 = 'group-abc';
const G2 = 'fg-def';

const SETTINGS: Scenario[] = [
  {
    name: 'groups',
    steps: [
      { op: 'gGet', id: G1 },
      { op: 'gSet', id: G1, patch: j({ hideCallButtons: true }) },
      { op: 'gGet', id: G1 },
      { op: 'gSet', id: G1, patch: j({}) },
      { op: 'gSet', id: G2, patch: j({ hideCallButtons: false }) },
      { op: 'gMove', from: G1, to: 'group-new' },
      { op: 'gMove', from: G1, to: 'group-new' },
      { op: 'gMove', from: 'group-new', to: 'group-new' },
      { op: 'gMove', from: '', to: 'group-x' },
      { op: 'gRemove', id: 'group-new' },
      { op: 'gRemove', id: 'group-new' },
      { op: 'gGet', id: 'toString' },
      { op: 'gRemove', id: 'toString' },
      { op: 'raw', key: 'aregoland_group_settings', value: j({ [G1]: { hideCallButtons: 'ja' }, [G2]: null }) },
      { op: 'gGet', id: G1 },
      { op: 'gGet', id: G2 },
      { op: 'gSet', id: G2, patch: j({}) },
      { op: 'full', on: true },
      { op: 'gSet', id: G1, patch: j({ hideCallButtons: false }) },
      { op: 'gGet', id: G1 },
    ],
  },
  {
    name: 'group shapes',
    steps: [
      ...['kaputt', '', 'null', '5', '"text"', '[1,2]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_group_settings', value },
        { op: 'gGet', id: G1 },
        { op: 'gSet', id: G1, patch: j({ hideCallButtons: true }) },
        { op: 'raw', key: 'aregoland_group_settings', value },
        { op: 'gMove', from: G1, to: G2 },
        { op: 'gRemove', id: '0' },
      ]),
    ],
  },
  {
    name: 'rooms',
    steps: [
      { op: 'rGet', id: ROOM1 },
      { op: 'rSet', id: ROOM1, patch: j({ showInMenschen: true }) },
      { op: 'rGet', id: ROOM1 },
      { op: 'rSet', id: ROOM1, patch: j({ notifications: 'all' }) },
      { op: 'rGet', id: ROOM1 },
      { op: 'rSet', id: ROOM1, patch: j({ hideCallButtons: true }) },
      { op: 'rGet', id: ROOM1 },
      // 873i: an old „all" without the mark is no choice.
      { op: 'raw', key: 'aregoland_room_floating', value: j({ [ROOM1]: { showInMenschen: true, notifications: 'all' }, [ROOM2]: { notifications: 'bogus', hideCallButtons: 1 } }) },
      { op: 'rGet', id: ROOM1 },
      { op: 'rGet', id: ROOM2 },
      { op: 'rSet', id: ROOM1, patch: j({ hideCallButtons: false }) },
      { op: 'rSet', id: ROOM2, patch: j({ notifications: 'nonsense' }) },
      { op: 'raw', key: 'aregoland_room_floating', value: j({ [ROOM1]: { notifications: 'muted' } }) },
      { op: 'rGet', id: ROOM1 },
      { op: 'rSet', id: ROOM1, patch: j({ showInMenschen: false }) },
      { op: 'rGet', id: 'toString' },
      ...['kaputt', 'null', '5', '"text"', '[1]'].flatMap((value) => [
        { op: 'raw', key: 'aregoland_room_floating', value },
        { op: 'rGet', id: ROOM1 },
        { op: 'rSet', id: ROOM1, patch: j({ showInMenschen: true }) },
      ]),
      { op: 'full', on: true },
      { op: 'rSet', id: ROOM2, patch: j({ notifications: 'muted' }) },
      { op: 'rGet', id: ROOM2 },
    ],
  },
  {
    name: 'stranger rule',
    steps: [
      { op: 'uLoad' },
      { op: 'uRead' },
      { op: 'uSet', value: 'allow' },
      { op: 'uLoad' },
      { op: 'uSet', value: 'block' },
      { op: 'uRead' },
      { op: 'raw', key: 'aregoland_unknown_policy', value: 'BLOCK' },
      { op: 'uRead' },
      { op: 'uLoad' },
      // First sync: „block" wins on either side.
      { op: 'raw', key: 'aregoland_unknown_policy', value: 'block' },
      { op: 'uApply', value: 'allow' },
      { op: 'raw', key: 'aregoland_unknown_policy', value: null },
      { op: 'uApply', value: 'allow' },
      { op: 'raw', key: 'aregoland_unknown_policy', value: 'allow' },
      { op: 'uApply', value: 'block' },
      // After the first sync, the last value wins.
      { op: 'raw', key: 'aregoland_app_setting_at_unknown_policy', value: '2026-10-20T12:00:00.000Z' },
      { op: 'raw', key: 'aregoland_unknown_policy', value: 'block' },
      { op: 'uApply', value: 'allow' },
      { op: 'uApply', value: 'allow' },
      { op: 'uApply', value: 'nonsense' },
      { op: 'uApply', value: 5 },
      { op: 'uApply', value: null },
      { op: 'raw', key: 'aregoland_app_setting_at_unknown_policy', value: '' },
      { op: 'uApply', value: 'block' },
      { op: 'full', on: true },
      { op: 'uSet', value: 'allow' },
      { op: 'uRead' },
    ],
  },
  {
    // 4936o: the calls rule of its own; never set, the stored messages value counts.
    name: 'stranger calls rule',
    steps: [
      { op: 'cLoad' },
      { op: 'cRead' },
      { op: 'uSet', value: 'allow' },
      { op: 'cLoad' },
      { op: 'cRead' },
      { op: 'cSet', value: 'block' },
      { op: 'cLoad' },
      { op: 'uLoad' },
      { op: 'cRead' },
      { op: 'uSet', value: 'block' },
      { op: 'cSet', value: 'allow' },
      { op: 'cLoad' },
      { op: 'uLoad' },
      { op: 'raw', key: 'aregoland_unknown_call_policy', value: 'ALLOW' },
      { op: 'cRead' },
      { op: 'cLoad' },
      // First sync: „block" wins on either side — the carried-over one too.
      { op: 'raw', key: 'aregoland_unknown_call_policy', value: null },
      { op: 'raw', key: 'aregoland_unknown_policy', value: 'block' },
      { op: 'cApply', value: 'allow' },
      { op: 'raw', key: 'aregoland_unknown_policy', value: null },
      { op: 'cApply', value: 'allow' },
      { op: 'cApply', value: 'block' },
      // After the first sync, the last value wins.
      { op: 'raw', key: 'aregoland_app_setting_at_unknown_call_policy', value: '2026-11-15T12:00:00.000Z' },
      { op: 'cApply', value: 'allow' },
      { op: 'cApply', value: 'allow' },
      { op: 'cApply', value: 'nonsense' },
      { op: 'cApply', value: null },
      { op: 'cLoad' },
      { op: 'uLoad' },
    ],
  },
];

// ── people-menschen-gates.json ──────────────────────────────────────────────

const GATE_KEYS = ['aregoland_contacts', 'aregoland_blocked', 'aregoland_unknown_policy', 'aregoland_unknown_call_policy', 'aregoland_contact_request_policy'] as const;

const GATES: Scenario[] = [
  {
    name: 'unknown sender',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'unknown', id: C1 },
      { op: 'unknown', id: '' },
      { op: 'raw', key: 'aregoland_contacts', value: j([contact(C1), contact(C2)]) },
      { op: 'unknown', id: C1 },
      { op: 'unknown', id: D1 },
      // A proven further device of a contact is known; a claimed one is not.
      { op: 'unknown', id: D1, persons: persons([roster(C1, [dev(C1), dev(D1)], [C1, D1])]) },
      { op: 'unknown', id: D1, persons: persons([roster(C1, [dev(C1), dev(D1)], [C1])]) },
      { op: 'unknown', id: D2, persons: persons([], [[C2, D2]]) },
      { op: 'unknown', id: X1, persons: persons([], [], [[X1, C1]]) },
      // Seen from a further own identity: only that identity's contacts count.
      { op: 'unknown', id: C1, further: { known: false } },
      { op: 'unknown', id: X1, further: { known: true } },
      { op: 'unknown', id: '', further: { known: true } },
    ],
  },
  {
    name: 'gates',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_contacts', value: j([contact(C1)]) },
      ...(['dropUnknown', 'dropRequest', 'strangerCalls', 'dropIncoming'] as const).flatMap((kind) => [
        { op: 'gate', kind, id: C1, canSelf: false },
        { op: 'gate', kind, id: X1, canSelf: false },
        { op: 'gate', kind, id: X1, canSelf: true },
        { op: 'gate', kind, id: '', canSelf: true },
        { op: 'gate', kind, id: X1, canSelf: false, further: { known: true } },
      ]),
      { op: 'raw', key: 'aregoland_unknown_policy', value: 'block' },
      { op: 'raw', key: 'aregoland_contact_request_policy', value: 'allow' },
      ...(['dropUnknown', 'dropRequest', 'strangerCalls', 'dropIncoming'] as const).flatMap((kind) => [
        { op: 'gate', kind, id: C1, canSelf: false },
        { op: 'gate', kind, id: X1, canSelf: false },
        { op: 'gate', kind, id: X1, canSelf: true },
        { op: 'gate', kind, id: D1, canSelf: false, persons: persons([roster(C1, [dev(C1), dev(D1)], [C1, D1])]) },
      ]),
      // 4936o: messages and calls each on their own — calls allowed, messages blocked …
      { op: 'raw', key: 'aregoland_unknown_call_policy', value: 'allow' },
      ...(['dropUnknown', 'dropRequest', 'strangerCalls', 'dropIncoming'] as const).flatMap((kind) => [
        { op: 'gate', kind, id: X1, canSelf: false },
        { op: 'gate', kind, id: X1, canSelf: true },
      ]),
      // … and the other way round; the request switch no longer opens calls.
      { op: 'raw', key: 'aregoland_unknown_policy', value: 'allow' },
      { op: 'raw', key: 'aregoland_unknown_call_policy', value: 'block' },
      ...(['dropUnknown', 'strangerCalls', 'dropIncoming'] as const).flatMap((kind) => [
        { op: 'gate', kind, id: X1, canSelf: true },
      ]),
      { op: 'raw', key: 'aregoland_unknown_call_policy', value: null },
      { op: 'raw', key: 'aregoland_unknown_policy', value: 'allow' },
      { op: 'raw', key: 'aregoland_contact_request_policy', value: 'block' },
      { op: 'raw', key: 'aregoland_blocked', value: j([C1]) },
      ...(['dropUnknown', 'dropRequest', 'strangerCalls', 'dropIncoming'] as const).flatMap((kind) => [
        { op: 'gate', kind, id: C1, canSelf: true },
        { op: 'gate', kind, id: X1, canSelf: true },
      ]),
    ],
  },
];

// ── people-menschen-list.json ───────────────────────────────────────────────

const LIST_KEYS = ['aregoland_chats', 'aregoland_contacts', 'aregoland_contact_categories', 'aregoland_contact_requests', 'aregoland_contact_shares', 'aregoland_blocked', 'aregoland_contact_notes'] as const;

const chat = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `Chat ${id.slice(0, 4)}`, avatarUrl: '', isGroup: false, lastMessage: `hallo ${id.slice(0, 4)}`, time: '12:00', sortKey: T0 - DAY, unreadCount: 0, roomId: `${ME}:${id}`, ...over });
const call = (id: string, contactId: string, timestamp: number, over: Record<string, unknown> = {}) => ({ id, contactId, contactName: `Ruf ${contactId.slice(0, 4)}`, callType: 'audio', direction: 'incoming', timestamp, durationSeconds: 30, ...over });
const request = (id: string, over: Record<string, unknown> = {}) => ({ deviceId: id, displayName: `Anfrage ${id.slice(0, 4)}`, publicKeyJwk: { kty: 'EC' }, receivedAt: T0 - MIN, ...over });
const recommend = (rec: string, from: string, over: Record<string, unknown> = {}) => ({ recommendedDeviceId: rec, recommendedDisplayName: `Empf ${rec.slice(0, 4)}`, fromDeviceId: from, fromDisplayName: `Von ${from.slice(0, 4)}`, receivedAt: T0 - 2 * MIN, ...over });
const pendingShare = (from: string, at: number) => ({ id: `list:${from}:${at}`, kind: 'list', objectId: `o${at}`, fromDeviceId: from, fromName: `Teilt ${from.slice(0, 4)}`, receivedAt: at });
const roomRow = (id: string, over: Record<string, unknown> = {}) => ({ id, kind: 'room', avatar: '', name: `Haus ${id}`, unreadCount: 2, missedCallCount: 0, lastCallAt: 0, lastActivity: { type: 'message', timestamp: T0 - 3 * MIN, preview: 'Ana: hi' }, roomId: id, roomColor: 'from-a to-b', ...over });

type ListStep = Step & { g?: Record<string, unknown>; hidden?: string[] };

const LIST: Scenario[] = [
  {
    name: 'sources',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'build' },
      { op: 'raw', key: 'aregoland_chats', value: j([chat(C1, { unreadCount: 2 }), chat('group-g', { isGroup: true }), chat(C2, { identityId: 'id1', id: `${C2}@id1` })]) },
      { op: 'raw', key: 'aregoland_contacts', value: j([contact(C1), contact(C4), contact(D1, { displayName: D1 })]) },
      { op: 'raw', key: 'aregoland_contact_categories', value: j({ [C1]: ['family'], [X1]: ['work'] }) },
      { op: 'build' },
      // Calls: a new row, a missed call after the seen mark, the latest activity.
      { op: 'build', g: { calls: [call('k1', C1, T0 - 2 * DAY), call('k2', C1, T0, { direction: 'missed', contactAvatar: 'ava' }), call('k3', X1, T0 - DAY, { direction: 'missed', callType: 'video', durationSeconds: null }), call('k4', C4, T0 - 3 * DAY, { direction: 'outgoing' })], seen: { [C1]: T0 - DAY, [X1]: T0 } } },
      // Shared profiles, children, nicknames, deleted accounts.
      { op: 'raw', key: 'aregoland_contact_notes', value: j({ [C4]: { nickname: '  Mein Vier ' }, [C1]: { nickname: D1 } }) },
      { op: 'build', g: {
        shared: { [C1]: { displayName: D2, nickname: 'Eins', avatarBase64: 'img1' }, [C4]: { displayName: 'Vier echt' }, [D1]: { displayName: D1, nickname: '' } },
        children: [{ childId: D1, displayName: 'Kind', alId: 'AL-1' }, { childId: C1, displayName: ' AL-9 ', alId: 'AL-9' }, { childId: X1, displayName: X1 }],
        deleted: [C4, 'nobody'],
      } },
    ],
  },
  {
    name: 'requests and shares',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_chats', value: j([chat(C1)]) },
      { op: 'raw', key: 'aregoland_contact_requests', value: j([request(C1), request(X1), request(D2, { identityId: 'id1' }), request(D1, { displayName: D1 })]) },
      { op: 'raw', key: 'aregoland_contact_shares', value: j([recommend(X1, C1), recommend(C4, C1)]) },
      { op: 'build', g: { pending: [pendingShare(C1, T0 - 5 * MIN), pendingShare(C2, T0 - 4 * MIN), pendingShare(C2, T0 - 9 * MIN), pendingShare(C2, T0 - MIN)] } },
      // Hidden identities, own devices, blocked, houses.
      { op: 'raw', key: 'aregoland_blocked', value: j([C4]) },
      { op: 'build', hidden: [`${D2}@id1`], g: { own: [SIS, ME, X1], rooms: [roomRow(ROOM1), roomRow(C1)] } },
    ],
  },
  {
    name: 'one row per proven person',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_chats', value: j([chat(C1, { unreadCount: 1, sortKey: T0 - DAY }), chat(D1, { unreadCount: 2, name: D1, sortKey: T0 - 2 * DAY }), chat(D2, { unreadCount: 4, sortKey: T0 - 3 * DAY, avatarUrl: 'pic' })]) },
      { op: 'raw', key: 'aregoland_contacts', value: j([contact(C1), contact(D1)]) },
      { op: 'raw', key: 'aregoland_contact_categories', value: j({ [C1]: ['family'], [D1]: ['work', 'family'] }) },
      { op: 'raw', key: 'aregoland_contact_requests', value: j([request(D2)]) },
      { op: 'build', g: { persons: persons([roster(C1, [dev(C1), dev(D1, true), dev(D2)], [C1, D1, D2])]), calls: [call('k1', D2, T0 - MIN, { direction: 'missed' })] } },
      // A claimed device folds nothing.
      { op: 'build', g: { persons: persons([roster(C1, [dev(C1), dev(D1), dev(D2)], [C1])]) } },
      { op: 'build', g: { persons: persons([], [[C1, D2]]), shared: { [D2]: { displayName: 'Zwei' } } } },
    ],
  },
  {
    name: 'stored shapes',
    steps: [
      { op: 'identity', deviceId: ME },
      { op: 'raw', key: 'aregoland_contact_categories', value: 'kaputt' },
      { op: 'raw', key: 'aregoland_chats', value: j([chat(C1, { name: '', avatarUrl: null, unreadCount: 0 })]) },
      { op: 'build' },
      { op: 'raw', key: 'aregoland_contact_categories', value: j({ [C1]: 'family' }) },
      { op: 'build', g: { calls: [call('k1', C1, T0, { contactName: '' })] } },
    ],
  },
];

const BASE_G = {
  calls: [], seen: {}, shared: {}, deleted: [], children: [], pending: [], own: [ME], rooms: [],
  texts: { deletedAccount: 'Gelöschtes Konto', contactRequestPreview: 'Möchte sich mit dir verbinden', pendingSharePreview: 'möchte etwas mit dir teilen' },
  persons: persons(),
};

export const menschenTabs = {
  async build() {
    return withRig('people-menschen-tabs-3882x', TAB_KEYS, async (rig) => {
      const t = await import('../../../src/app/lib/menschen-tabs');
      const scenarios = await play(rig, TABS, commonOps(rig, () => ({})), async (step) => {
        switch (step.op) {
          case 'load': return { ret: text(t.loadTabs()) };
          case 'save': return { ret: text(t.saveTabs(JSON.parse(step.tabs as string))) };
          case 'active': return { ret: text(t.loadActiveTabId()) };
          case 'saveActive': return { ret: text(t.saveActiveTabId(step.id as string)) };
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      const matches = MATCHES.map(([entry, filter, live]) => ({
        entry: j(entry), filter: j(filter), live: live === null ? null : live,
        ret: t.entryMatchesFilter(entry as never, filter as never, live === null ? undefined : new Set(live)),
      }));
      return { about: 'People: the Menschen tabs and their filter (3882x)', scenarios, matches };
    });
  },
  async check(doc: Awaited<ReturnType<typeof menschenTabs.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-menschen-tabs', [['a refused save', (s) => s.op === 'save' && s.ret === 'false']]);
  },
};

export const menschenSettings = {
  async build() {
    return withRig('people-menschen-settings-3882x', SETTINGS_KEYS, async (rig) => {
      const groups = await import('../../../src/app/lib/menschen-groups');
      const rooms = await import('../../../src/app/lib/menschen-rooms');
      const unknown = await import('../../../src/app/lib/menschen-unknown');
      const { isChildSelfDetermined } = await import('../../../src/app/lib/child-lock');
      const scenarios = await play(rig, SETTINGS, commonOps(rig, () => ({})), async (step) => {
        switch (step.op) {
          case 'gGet': return { ret: text(groups.getGroupSettings(step.id as string)) };
          case 'gSet': return { ret: text(groups.setGroupSettings(step.id as string, JSON.parse(step.patch as string))) };
          case 'gRemove': groups.removeGroupSettings(step.id as string); return { ret: null };
          case 'gMove': return { ret: text(groups.moveGroupSettings(step.from as string, step.to as string)) };
          case 'rGet': return { ret: text(rooms.getRoomFloatingSettings(step.id as string)) };
          case 'rSet': return { ret: text(rooms.setRoomFloatingSettings(step.id as string, JSON.parse(step.patch as string))) };
          case 'uLoad': { const inn = give({ self: isChildSelfDetermined() }); return { in: inn, ret: text(unknown.loadUnknownPolicy()) }; }
          case 'uRead': return { ret: text(unknown.readUnknownPolicySetting()) };
          case 'uSet': unknown.setUnknownPolicy(step.value as 'block'); return { ret: null };
          case 'uApply': unknown.internalApplyUnknownPolicy(step.value); return { ret: null };
          case 'cLoad': { const inn = give({ self: isChildSelfDetermined() }); return { in: inn, ret: text(unknown.loadUnknownCallPolicy()) }; }
          case 'cRead': return { ret: text(unknown.readUnknownCallPolicySetting()) };
          case 'cSet': unknown.setUnknownCallPolicy(step.value as 'block'); return { ret: null };
          case 'cApply': unknown.internalApplyUnknownCallPolicy(step.value); return { ret: null };
          default: throw new Error(`people vectors: no op ${step.op}`);
        }
      });
      return { about: 'People: the per-group and per-house list settings, the stranger rules for messages and calls (3882x, 4936o)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof menschenSettings.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-menschen-settings', [['no step threw', (s) => typeof s.ret === 'object' && s.ret !== null]]);
  },
};

export const menschenGates = {
  async build() {
    return withRig('people-menschen-gates-3882x', GATE_KEYS, async (rig) => {
      const u = await import('../../../src/app/lib/menschen-unknown');
      const { isChildSelfDetermined } = await import('../../../src/app/lib/child-lock');
      const scenarios = await play(rig, GATES, commonOps(rig, () => ({})), async (raw) => {
        const step = raw as Step & { persons?: unknown; further?: { known: boolean }; canSelf?: boolean; kind?: string };
        const asked = { persons: false, canSelf: false };
        const inputs = {
          further: step.further ?? null,
          canSelf: () => { asked.canSelf = true; return step.canSelf === true; },
          persons: () => { asked.persons = true; return (step.persons ?? persons()) as never; },
        };
        const inn = give({ further: inputs.further, canSelf: step.canSelf ?? null, persons: step.persons ?? persons(), self: isChildSelfDetermined() });
        const ret = step.op === 'unknown'
          ? u.unknownSenderFrom(step.id as string, inputs.further, inputs.persons)
          : step.op === 'gate' ? u.gateFrom(step.kind as never, step.id as string, inputs)
          : (() => { throw new Error(`people vectors: no op ${step.op}`); })();
        return { in: inn, ret: text(ret), extra: { asked } };
      });
      return { about: 'People: who is an unknown sender, and the four gates over it (3882x)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof menschenGates.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-menschen-gates', [
      ['a gate asked for the persons', (s) => (s as { asked?: { persons: boolean } }).asked?.persons === true],
      ['a gate answered without them', (s) => s.op === 'gate' && (s as { asked?: { persons: boolean } }).asked?.persons === false],
    ]);
  },
};

export const menschenList = {
  async build() {
    return withRig('people-menschen-list-3882x', LIST_KEYS, async (rig) => {
      const m = await import('../../../src/app/lib/menschen');
      const scenarios = await play(rig, LIST, commonOps(rig, () => ({})), async (raw) => {
        const step = raw as ListStep;
        if (step.op !== 'build') throw new Error(`people vectors: no op ${step.op}`);
        const g = { ...BASE_G, ...(step.g ?? {}) };
        const asked = { names: [] as string[], requests: [] as string[], previews: [] as string[], hidden: [] as string[] };
        const hidden = new Set(step.hidden ?? []);
        const ask = {
          name: (id: string) => { asked.names.push(id); return `Name ${id.slice(0, 4)}`; },
          requestName: (req: { deviceId: string; displayName?: string }) => { asked.requests.push(j({ deviceId: req.deviceId, displayName: req.displayName })); return `Anfrage-Name ${req.deviceId.slice(0, 4)}`; },
          sharePreview: (from: { deviceId: string; displayName?: string }) => { asked.previews.push(j({ deviceId: from.deviceId, displayName: from.displayName })); return `Von ${from.displayName || from.deviceId.slice(0, 4)} empfohlen`; },
          hidden: (id: string) => { asked.hidden.push(id); return hidden.has(id); },
        };
        const inn = give(j(g));
        const ret = m.buildMenschenFrom(JSON.parse(j(g)), ask);
        return { in: inn, ret: text(ret), extra: { asked, hiddenIds: [...hidden] } };
      });
      return { about: 'People: the Menschen list over all sources, one row per proven person (3882x)', scenarios };
    });
  },
  async check(doc: Awaited<ReturnType<typeof menschenList.build>>): Promise<string[]> {
    return problemsOf(doc, 'people-menschen-list', [['nothing was built', (s) => s.op === 'build' && typeof s.ret === 'string' && s.ret.length > 2]]);
  },
};
