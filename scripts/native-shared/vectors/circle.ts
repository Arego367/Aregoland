/**
 * Circle vectors (N2, 3642x; card 11 11.1, 11.51, CEO 3642au item 5): what the
 * Kreis keeps beside its groups, written by the web app's own functions —
 *
 *   * „What is new" (`kreis-news.ts`): the stored record `aregoland_kreis_news`
 *     after every note, take and prune, what `loadKreisNews` reads back from
 *     whatever lies there (broken JSON, no object, broken entries, unknown
 *     and repeated areas, integer keys, duplicate members), the places newest
 *     first, the place being looked at (not stored, announced live — with the
 *     app in front only), the area set, and the events each step fired;
 *   * the Kreis tile's count (`chats.ts getGroupUnread`): the group rows of
 *     `aregoland_chats` with JavaScript's `+`, a hidden identity's group left
 *     out, and the lists the code throws on;
 *   * the circle queues' liveness for the resend wake: does a pair room hold
 *     a circle queue entry whose trying has not ended, and which rooms do —
 *     read with each queue's own loader and `tryingEnded`, the same test the
 *     resend loop skips on (`flushReceiptQueue`).
 *
 * The clock is the step's `now`. Records the code keeps in their member order
 * are recorded as their JSON TEXT — the file sorts object members.
 *
 * Since 3642x these functions are adapters over the core (card 11 in the
 * cards module), so writing this file runs the core — and the committed file
 * is the web app's behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_circle.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const NEWS_SCENARIOS: Scenario[] = [
  {
    name: 'note-take-prune',
    steps: [
      { op: 'keys' },
      { op: 'note', key: 'g1', area: 'moments', now: T0 },
      { op: 'note', key: 'g1', area: 'moments', now: T0 + MIN },
      { op: 'note', key: 'g1', area: 'pinboard', now: T0 + 2 * MIN },
      { op: 'note', key: 'kids', area: 'pocketMoney', now: T0 + 3 * MIN },
      { op: 'note', key: 'g2', area: 'polls', now: T0 + 3 * MIN },
      // An area already there moves to the end; the place keeps its slot.
      { op: 'note', key: 'g1', area: 'moments', now: T0 + 4 * MIN },
      { op: 'keys' },
      { op: 'take', key: 'g1' },
      { op: 'take', key: 'g1' },
      { op: 'take', key: 'nirgends' },
      { op: 'note', key: 'g3', area: 'costs', now: T0 + 5 * MIN },
      { op: 'prune', keep: ['kids', 'g3'] },
      { op: 'prune', keep: ['kids', 'g3'] },
      { op: 'prune', keep: [] },
      { op: 'keys' },
    ],
  },
  {
    name: 'refused-notes',
    steps: [
      { op: 'note', key: '', area: 'moments', now: T0 },
      { op: 'note', key: 'g1', area: 'chat', now: T0 },
      { op: 'note', key: 'g1', area: 'Moments', now: T0 },
      { op: 'note', key: 'g1', area: '', now: T0 },
      ...['moments', 'pinboard', 'bring', 'food', 'polls', 'timetable', 'costs', 'budget', 'areas', 'pocketMoney', 'rewards']
        .map((area, i) => ({ op: 'note', key: 'alle', area, now: T0 + i })),
      // Integer-like keys go first in JavaScript's member order.
      { op: 'note', key: '42', area: 'polls', now: T0 + 20 },
      { op: 'note', key: '7', area: 'polls', now: T0 + 20 },
      { op: 'note', key: 'b', area: 'polls', now: T0 + 20 },
      { op: 'keys' },
      // Fractions and huge times as the caller gives them.
      { op: 'note', key: 'f', area: 'food', now: 1.5 },
      { op: 'note', key: 'h', area: 'food', now: 1e21 },
      { op: 'keys' },
    ],
  },
  {
    name: 'looking-at-it',
    steps: [
      { op: 'viewing', key: 'g2' },
      { op: 'note', key: 'g2', area: 'polls', now: T0, visible: true },
      { op: 'note', key: 'g3', area: 'costs', now: T0 + 1, visible: true },
      { op: 'note', key: 'g2', area: 'bring', now: T0 + 2, visible: false },
      { op: 'note', key: 'g2', area: 'polls', now: T0 + 3, visible: true },
      { op: 'note', key: 'g2', area: 'nope', now: T0 + 4, visible: true },
      { op: 'viewing', key: null },
      { op: 'note', key: 'g2', area: 'timetable', now: T0 + 5, visible: true },
      { op: 'viewing', key: '' },
      { op: 'note', key: 'g2', area: 'budget', now: T0 + 6, visible: true },
      { op: 'take', key: 'g2' },
      { op: 'keys' },
    ],
  },
  {
    name: 'stored-text',
    steps: [
      ...[
        null,
        '',
        'kaputt',
        'null',
        '[]',
        '[{"at":1,"areas":["moments"]}]',
        '"text"',
        '12',
        '{}',
        '{"g1":{"at":5,"areas":["moments","x","moments",3,"polls"]},"g2":{"at":"5","areas":["moments"]},"g3":{"at":6,"areas":"moments"},"g4":null,"g5":7,"":{"at":1,"areas":["food"]},"g6":{"at":8,"areas":[]},"g7":{"at":9,"areas":["x"]}}',
        '{"b":{"at":1,"areas":["food"]},"10":{"at":2,"areas":["bring"]},"a":{"at":3,"areas":["costs"]},"2":{"at":2,"areas":["polls"]}}',
        '{"g1":{"at":1,"areas":["food"]},"g2":{"at":2,"areas":["polls"]},"g1":{"at":3,"areas":["bring"]}}',
        '{"g1":{"areas":["food"],"at":4,"extra":true}}',
        '{"g1":{"at":1e400,"areas":["food"]},"g2":{"at":-1e400,"areas":["polls"]},"g3":{"at":0,"areas":["costs"]}}',
        '{"g1":{"at":-0,"areas":["food"]},"g2":{"at":1.25e-7,"areas":["polls"]}}',
        '{"g\\u00e4":{"at":1,"areas":["food"]},"\\ud83d\\ude00":{"at":2,"areas":["polls"]}}',
        '{"__proto__":{"at":1,"areas":["food"]},"g1":{"at":2,"areas":["polls"]}}',
        '{"constructor":{"at":1,"areas":["food"]},"toString":{"at":3,"areas":["areas"]}}',
        ' {"g1" : {"at" : 1 , "areas" : [ "food" ] } } ',
      ].flatMap((value) => [{ op: 'raw', value }, { op: 'keys' }]),
      // A write after a broken stand: what was dropped stays dropped.
      { op: 'raw', value: '{"g1":{"at":5,"areas":["moments","x"]},"g2":null,"g3":{"at":1,"areas":["polls"]}}' },
      { op: 'note', key: 'g3', area: 'polls', now: T0 },
      { op: 'raw', value: '{"10":{"at":2,"areas":["bring"]},"b":{"at":1,"areas":["food"]}}' },
      { op: 'take', key: '10' },
      { op: 'note', key: '10', area: 'bring', now: T0 },
      { op: 'raw', value: '{"a":{"at":1,"areas":["food"]},"b":{"at":1,"areas":["polls"]},"c":{"at":1,"areas":["bring"]}}' },
      { op: 'keys' },
      { op: 'prune', keep: ['c', 'a'] },
      // Names every JavaScript object answers through its prototype.
      { op: 'raw', value: '{"__proto__":{"at":1,"areas":["food"]},"g1":{"at":2,"areas":["polls"]}}' },
      { op: 'take', key: '__proto__' },
      { op: 'raw', value: '{"__proto__":{"at":1,"areas":["food"]},"g1":{"at":2,"areas":["polls"]}}' },
      { op: 'note', key: '__proto__', area: 'polls', now: T0 },
      { op: 'raw', value: '{"__proto__":{"at":1,"areas":["food"]},"g1":{"at":2,"areas":["polls"]}}' },
      { op: 'note', key: 'at', area: 'polls', now: T0 },
      { op: 'take', key: 'areas' },
      { op: 'raw', value: '{"g1":{"at":2,"areas":["polls"]}}' },
      { op: 'note', key: '__proto__', area: 'polls', now: T0 },
      { op: 'take', key: '__proto__' },
      { op: 'note', key: 'constructor', area: 'polls', now: T0 },
      { op: 'take', key: 'toString' },
      { op: 'note', key: 'at', area: 'polls', now: T0 },
      { op: 'raw', value: '{"constructor":{"at":1,"areas":["food"]}}' },
      { op: 'note', key: 'constructor', area: 'polls', now: T0 },
      { op: 'take', key: 'constructor' },
    ],
  },
];

const AREA_INPUTS: unknown[] = ['moments', 'rewards', 'pocketMoney', 'chat', '', 'MOMENTS', ' moments', null, 3, ['moments'], { a: 1 }, true, 'kids', 'events'];

/** Rows of `aregoland_chats` as text — the count follows JavaScript's `+`. */
const TILE_INPUTS: Array<{ name: string; chats: string | null; identities?: string; members?: string }> = [
  { name: 'nothing', chats: null },
  { name: 'empty', chats: '[]' },
  { name: 'groups-and-pairs', chats: '[{"id":"group-a","isGroup":true,"unreadCount":3},{"id":"p1","isGroup":false,"unreadCount":5},{"id":"group-b","isGroup":true,"unreadCount":0},{"id":"group-c","isGroup":true,"unreadCount":2}]' },
  { name: 'truthy-isGroup', chats: '[{"id":"a","isGroup":1,"unreadCount":1},{"id":"b","isGroup":"ja","unreadCount":1},{"id":"c","isGroup":0,"unreadCount":1},{"id":"d","isGroup":"","unreadCount":1},{"id":"e","isGroup":[],"unreadCount":1},{"id":"f","unreadCount":9}]' },
  { name: 'missing-count', chats: '[{"id":"a","isGroup":true,"unreadCount":2},{"id":"b","isGroup":true}]' },
  { name: 'null-count', chats: '[{"id":"a","isGroup":true,"unreadCount":2},{"id":"b","isGroup":true,"unreadCount":null}]' },
  { name: 'string-count', chats: '[{"id":"a","isGroup":true,"unreadCount":2},{"id":"b","isGroup":true,"unreadCount":"3"},{"id":"c","isGroup":true,"unreadCount":4}]' },
  { name: 'odd-counts', chats: '[{"id":"a","isGroup":true,"unreadCount":true},{"id":"b","isGroup":true,"unreadCount":1.5},{"id":"c","isGroup":true,"unreadCount":-1},{"id":"d","isGroup":true,"unreadCount":false}]' },
  { name: 'object-count', chats: '[{"id":"a","isGroup":true,"unreadCount":1},{"id":"b","isGroup":true,"unreadCount":{"n":1}}]' },
  { name: 'array-count', chats: '[{"id":"a","isGroup":true,"unreadCount":[2]},{"id":"b","isGroup":true,"unreadCount":[1,null,"x"]},{"id":"c","isGroup":true,"unreadCount":[]}]' },
  { name: 'array-then-number', chats: '[{"id":"a","isGroup":true,"unreadCount":[]},{"id":"b","isGroup":true,"unreadCount":5}]' },
  { name: 'huge', chats: '[{"id":"a","isGroup":true,"unreadCount":1e308},{"id":"b","isGroup":true,"unreadCount":1e308}]' },
  { name: 'huge-and-back', chats: '[{"id":"a","isGroup":true,"unreadCount":1e308},{"id":"b","isGroup":true,"unreadCount":1e308},{"id":"c","isGroup":true,"unreadCount":-1e308}]' },
  { name: 'pairs-only-null', chats: '[null]' },
  { name: 'group-then-null', chats: '[{"id":"a","isGroup":true,"unreadCount":1},null]' },
  { name: 'number-row', chats: '[5,"x",[1],{"isGroup":true,"unreadCount":1}]' },
  { name: 'broken', chats: 'kaputt' },
  { name: 'json-null', chats: 'null' },
  { name: 'object', chats: '{"a":{"isGroup":true,"unreadCount":1}}' },
  { name: 'string', chats: '"abc"' },
  { name: 'number', chats: '7' },
  {
    name: 'hidden-identity-group',
    chats: '[{"id":"group-a","isGroup":true,"unreadCount":3,"identityId":"hidden-1"},{"id":"group-b","isGroup":true,"unreadCount":4},{"id":"group-c","isGroup":true,"unreadCount":5,"identityId":"shown-1"},{"id":"peer@hidden-1","isGroup":false,"unreadCount":7}]',
    identities: '[{"id":"hidden-1","deviceIds":["dev-hidden-0001"],"nickname":"Versteckt","hidden":true},{"id":"shown-1","deviceIds":["dev-shown-00001"],"nickname":"Sichtbar","hidden":false}]',
  },
  {
    name: 'hidden-member-group',
    chats: '[{"id":"group-x","isGroup":true,"unreadCount":2},{"id":"group-y","isGroup":true,"unreadCount":6},{"id":"x@hidden-1","isGroup":true,"unreadCount":1}]',
    identities: '[{"id":"hidden-1","deviceIds":["dev-hidden-0001"],"nickname":"Versteckt","hidden":true}]',
    members: '{"group-x":[{"deviceId":"dev-hidden-0001"}],"group-y":[{"deviceId":"someone-else"}]}',
  },
];

/**
 * The circle queues the wake check reads by their key family. 4348: the seven
 * areas, the shared meals and the timeline lie in the travelling pot — the
 * waker asks them with the other orders of the pot, not here
 * (`core/src/cards/circle/queues.rs`); `the-pot-queues-are-not-read-here` keeps that.
 */
const QUEUE_PREFIXES = [
  'aregoland_moments_pending_',
  'aregoland_attachment_pending_',
] as const;
const M = 'aregoland_moments_pending_';
const A = 'aregoland_attachment_pending_';

const R1 = 'me-0000000001:peer-000000001';
const R2 = 'me-0000000001:peer-000000002';
const R3 = 'me-0000000001:peer-000000003';
const rec = (r: Record<string, unknown>) => ({ _receipt: r });

/** Each scenario: what lies under which key, then the questions at `now`. */
const QUEUE_SCENARIOS: Array<{ name: string; put: Record<string, string>; asks: Array<{ room: string; now: number }> }> = [
  { name: 'nothing', put: {}, asks: [{ room: R1, now: T0 }] },
  ...QUEUE_PREFIXES.map((prefix) => ({
    name: `one-entry-${prefix}`,
    put: { [prefix + R1]: JSON.stringify([{ key: 'k1', id: 'e1', attachmentId: 'a1', ...rec({ ackId: 'ob1', triesUntil: T0 + MIN }) }]) },
    asks: [{ room: R1, now: T0 }, { room: R1, now: T0 + MIN - 1 }, { room: R1, now: T0 + MIN }, { room: R2, now: T0 }],
  })),
  {
    name: 'the-pot-queues-are-not-read-here',
    put: Object.fromEntries([
      'aregoland_pinboard_pending_', 'aregoland_bring_pending_', 'aregoland_food_pending_', 'aregoland_meal_suggestion_pending_',
      'aregoland_poll_pending_', 'aregoland_group_timetable_pending_', 'aregoland_cost_pending_', 'aregoland_budget_pending_',
      'aregoland_group_event_pending_',
    ].map((prefix) => [prefix + R1, JSON.stringify([{ key: 'k1', id: 'e1', ...rec({ ackId: 'ob1', triesUntil: T0 + MIN }) }])])),
    asks: [{ room: R1, now: T0 }],
  },
  {
    name: 'ended-and-live',
    put: {
      [M + R1]: JSON.stringify([{ kind: 'react', momentId: 'p1', ...rec({ ackId: 'a', triesUntil: T0 - 1 }) }, { kind: 'react', momentId: 'p2', ...rec({ ackId: 'b', triesUntil: T0 + 10 }) }]),
      [A + R2]: JSON.stringify([{ attachmentId: 'c1', ...rec({ triesUntil: T0 - 5 }) }]),
      [M + R3]: JSON.stringify([{ kind: 'react', momentId: 'b1', ...rec({ ackId: 'x', triesUntil: T0 + 1, attempts: 99 }) }]),
    },
    asks: [{ room: R1, now: T0 }, { room: R1, now: T0 + 10 }, { room: R2, now: T0 }, { room: R2, now: T0 - 6 }, { room: R3, now: T0 }],
  },
  {
    name: 'no-deadline-is-live',
    put: {
      [M + R1]: JSON.stringify([{ kind: 'react', momentId: 'e1' }]),
      [A + R2]: JSON.stringify([{ attachmentId: 'f1', _receipt: { ackId: 'z' } }]),
      [M + R3]: JSON.stringify([{ kind: 'react', momentId: 'b1', _receipt: { triesUntil: null } }]),
    },
    asks: [{ room: R1, now: T0 }, { room: R2, now: T0 + 1e12 }, { room: R3, now: T0 }],
  },
  {
    name: 'odd-deadlines',
    put: {
      [M + R1]: JSON.stringify([{ kind: 'react', momentId: 'e1', _receipt: { triesUntil: String(T0 - 1) } }]),
      [M + R2]: '[{"kind":"react","momentId":"p","_receipt":{"triesUntil":1e400}}]',
      [M + R3]: JSON.stringify([{ kind: 'react', momentId: 'b', _receipt: 'x' }, { kind: 'react', momentId: 'c', _receipt: [] }]),
      [A + R3]: JSON.stringify([{ attachmentId: 'f', _receipt: { triesUntil: true } }]),
    },
    asks: [{ room: R1, now: T0 }, { room: R2, now: T0 }, { room: R3, now: T0 }],
  },
  {
    name: 'odd-lists',
    put: {
      [M + R1]: 'kaputt',
      [A + R1]: '{"a":1}',
      [M + R2]: 'null',
      [A + R2]: '[]',
      [M + R3]: '[null]',
      [A + R3]: '[5,"x"]',
    },
    asks: [{ room: R1, now: T0 }, { room: R2, now: T0 }, { room: R3, now: T0 }],
  },
  {
    name: 'attachment-filters',
    put: {
      // Before 2950q only the id lay there: an entry without marks.
      ['aregoland_attachment_pending_' + R1]: JSON.stringify(['a-old', { attachmentId: 'a2', _receipt: { triesUntil: T0 - 1 } }]),
      // Neither a string nor an object with a string id: no entry.
      ['aregoland_attachment_pending_' + R2]: JSON.stringify([{ attachmentId: 5 }, null, 7, { id: 'x' }]),

    },
    asks: [{ room: R1, now: T0 }, { room: R2, now: T0 }, { room: R3, now: T0 }],
  },
  {
    name: 'moments-broken',
    put: {
      ['aregoland_moments_pending_' + R1]: '{"kind":"post"}',
      ['aregoland_moments_pending_' + R3]: JSON.stringify([{ kind: 'react', momentId: 'm1', _receipt: { ackId: 'r', triesUntil: T0 + 5 } }]),
    },
    asks: [{ room: R1, now: T0 }, { room: R2, now: T0 }, { room: R3, now: T0 }, { room: R3, now: T0 + 5 }],
  },
  {
    name: 'a-room-not-of-the-circle',
    put: {
      ['aregoland_room_tasks_pending_' + R1]: JSON.stringify([{ id: 't' }]),
      ['aregoland_shopping_pending_' + R2]: JSON.stringify([{ id: 's' }]),
    },
    asks: [{ room: R1, now: T0 }, { room: R2, now: T0 }],
  },
];

export async function build() {
  const env = installEnv('circle-vectors-3642x');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const hadDocument = Object.getOwnPropertyDescriptor(g, 'document');
  const events: unknown[] = [];
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => {
      const detail = (e as CustomEvent).detail;
      events.push(detail === undefined || detail === null ? e.type : { type: e.type, detail });
      return true;
    },
    configurable: true,
    writable: true,
  });
  let visibility = 'visible';
  Object.defineProperty(g, 'document', { value: { get visibilityState() { return visibility; } }, configurable: true, writable: true });
  try {
    // The cards module (card 0.134.5) — card 11 lives there since 3642x.
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const news = await import('../../../src/app/lib/kreis-news');
    const chats = await import('../../../src/app/lib/chats');
    const queues = await import('../../../src/app/lib/circle-receipt-queues');
    const receipts = await import('../../../src/app/lib/circle-receipts');
    const pipeline = await import('../../../src/app/lib/delivery-pipeline');
    const hidden = await import('../../../src/app/lib/identities/hidden-identities');

    // ── „What is new" ──
    const NEWS_KEY = 'aregoland_kreis_news';
    const scenarios = [];
    for (const sc of NEWS_SCENARIOS) {
      localStorage.clear();
      news.setKreisNewsViewing(null);
      visibility = 'visible';
      const out = [];
      for (const step of sc.steps) {
        events.length = 0;
        let ret: unknown;
        switch (step.op) {
          case 'note':
            visibility = step.visible === false ? 'hidden' : 'visible';
            try { ret = news.noteKreisNews(step.key as string, step.area as never, step.now as number); } catch (e) { ret = { throws: (e as Error).name }; }
            break;
          case 'viewing': ret = news.setKreisNewsViewing(step.key as string | null) ?? null; break;
          case 'take': try { ret = news.takeKreisNews(step.key as string); } catch (e) { ret = { throws: (e as Error).name }; } break;
          case 'prune': ret = news.pruneKreisNews(new Set(step.keep as string[])) ?? null; break;
          case 'keys': ret = news.kreisNewsKeys(); break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(NEWS_KEY);
            else localStorage.setItem(NEWS_KEY, step.value as string);
            ret = null;
            break;
          default: throw new Error(`circle vectors: no op ${step.op}`);
        }
        out.push({
          ...step,
          ret: ret === undefined ? null : ret,
          events: [...events],
          after: { stored: localStorage.getItem(NEWS_KEY), loaded: JSON.stringify(news.loadKreisNews()), keys: news.kreisNewsKeys() },
        });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    news.setKreisNewsViewing(null);
    localStorage.clear();

    // ── the tile's count ──
    const show = (v: unknown) => ({ type: typeof v, text: String(v) });
    const tile = TILE_INPUTS.map((t) => {
      localStorage.clear();
      if (t.chats !== null) localStorage.setItem('aregoland_chats', t.chats);
      if (t.identities) localStorage.setItem('aregoland_identities', t.identities);
      if (t.members) localStorage.setItem('aregoland_group_members', t.members);
      let count: unknown;
      try { count = show(chats.getGroupUnread()); } catch (e) { count = { throws: (e as Error).name }; }
      // The rows the identities card hides — the input the core takes for them.
      let rows: unknown;
      try { rows = JSON.parse(t.chats ?? '[]'); } catch { rows = []; }
      const hiddenAt = Array.isArray(rows)
        ? rows.flatMap((c, i) => (c && (c as { isGroup?: unknown }).isGroup && hidden.isHiddenConversation(c as never) ? [i] : []))
        : [];
      return { ...t, count, hiddenAt };
    });
    localStorage.clear();

    // ── the circle queues' liveness ──
    // Before 3642x the resend wake did not ask the circle queues at all; the
    // reference here is today's loaders with `tryingEnded`, the test the
    // resend loop skips on. Since 3642x the two questions are the core's.
    const listRooms = (): string[] => {
      const rooms = new Set<string>();
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) ?? '';
        const p = QUEUE_PREFIXES.find((x) => k.startsWith(x) && k.length > x.length);
        if (p) rooms.add(k.slice(p.length));
      }
      return [...rooms];
    };
    const refLive = (roomId: string, now: number): boolean =>
      queues.CIRCLE_RECEIPT_QUEUES.some((q) => q.load(roomId).some((item) => !pipeline.tryingEnded(receipts.receiptOf(item).triesUntil, now)));
    const mod = queues as unknown as { circleQueueLive?: (r: string, n: number) => boolean; circleQueueLiveRooms?: (n: number) => string[] };
    const live = mod.circleQueueLive ?? refLive;
    const liveRooms = mod.circleQueueLiveRooms ?? ((now: number) => listRooms().filter((r) => refLive(r, now)).sort());
    const queueOut = QUEUE_SCENARIOS.map((sc) => {
      localStorage.clear();
      for (const [k, v] of Object.entries(sc.put)) localStorage.setItem(k, v);
      return {
        name: sc.name,
        put: sc.put,
        asks: sc.asks.map((a) => ({ ...a, live: live(a.room, a.now), rooms: liveRooms(a.now) })),
      };
    });
    localStorage.clear();

    return {
      about: 'the Kreis news record and its rules, the Kreis tile count, the circle queues liveness for the resend wake (3642x)',
      areas: AREA_INPUTS.map((v) => ({ v, isArea: news.isKreisNewsArea(v) })),
      kids: news.KREIS_NEWS_KIDS,
      scenarios,
      tile,
      queuePrefixes: [...QUEUE_PREFIXES],
      queues: queueOut,
    };
  } finally {
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (hadDocument) Object.defineProperty(g, 'document', hadDocument);
    else delete g.document;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== NEWS_SCENARIOS.length) problems.push('circle: a news scenario is missing');
  if (doc.tile.length !== TILE_INPUTS.length) problems.push('circle: a tile input is missing');
  if (!doc.queues.some((q) => q.asks.some((a) => a.live)) || !doc.queues.some((q) => q.asks.some((a) => !a.live))) {
    problems.push('circle: the queue liveness never changes');
  }
  return problems;
}
