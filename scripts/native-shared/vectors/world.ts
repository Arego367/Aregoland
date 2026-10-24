/**
 * World vectors (N2, 3642t; card 7, `Doku/7 World Module.md` 7.16–7.25): the
 * world's own filters, lists, seen marks and settings as the web app keeps
 * them, and the age ceiling of its content, written by the web app's own
 * functions —
 *
 *   * the four pots `aregoland_world_filters` / `_lists` / `_seen` /
 *     `_settings`, the seeding marker `aregoland_world_seeded_v1` and the
 *     deletion notes `aregoland_sync_tombstones` after every step of
 *     `world-storage.ts`: the shape check at the door (`normalize*`), the
 *     legacy tone migration, the built-in lists, last-write-wins with the
 *     deletion notes, the entry-by-entry merge of a list, the 180-day expiry
 *     of seen marks, the UI wrappers with their strictly-later stamps, the
 *     seeding, and a store that refuses — each with its answer and the window
 *     events it fired;
 *   * the ceiling of `world-content-source.ts`: the account cap, the cap of a
 *     filter with its override, the show search, the shows a filter counts,
 *     the feed of a filter and the single item by id, at every level, over the
 *     mock catalogue (`world-items-fsk*.ts`, recorded here as the adapter
 *     loads it level by level); and the three tables of `world-mock-data.ts`.
 *
 * The clock is set per step (`now`). Records a caller builds are carried as
 * their JSON TEXT (the file sorts object members, the store keeps the
 * caller's order); a top-level member whose value is the text `"\u0000undef"`
 * stands for a member that is there with the value `undefined` (the editors
 * hand such drafts in). Answers that are records are their JSON text.
 *
 * Since 3642t these functions are adapters over the core, so writing this
 * file runs the core — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep (`core/tests/vectors_world.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;
const UNDEF = '\u0000undef';

const KEYS = [
  'aregoland_world_filters',
  'aregoland_world_lists',
  'aregoland_world_seen',
  'aregoland_world_settings',
  'aregoland_world_seeded_v1',
  'aregoland_sync_tombstones',
] as const;

type Step = Record<string, unknown> & { op: string; now: number };
interface Scenario { name: string; steps: Step[] }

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

const iso = (ms: number) => new Date(ms).toISOString();

/** A caller-built record: JSON text, `UNDEF` members as `undefined` in place. */
function record(text: string): Record<string, unknown> {
  const v = JSON.parse(text) as unknown;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of Object.keys(v)) if ((v as Record<string, unknown>)[k] === UNDEF) (v as Record<string, unknown>)[k] = undefined;
  }
  return v as Record<string, unknown>;
}

const filter = (over: Record<string, unknown> = {}) => JSON.stringify({
  id: 'world-filter-a', kind: 'filter', name: 'A', icon: 'Newspaper', tone: 'blue', source: 'ard-zdf',
  broadcasters: [], categories: [], shows: [], fskOverride: UNDEF, hideKeywords: [], hideSeen: true, sort: 'newest',
  contentTypes: [], displayMode: UNDEF, createdAt: iso(T0), updatedAt: iso(T0), ...over,
});
const list = (over: Record<string, unknown> = {}) => JSON.stringify({
  id: 'world-list-a', kind: 'list', name: 'L', icon: 'Bookmark', tone: 'green', sort: 'newest',
  contentTypes: [], hideSeen: false, displayMode: UNDEF, itemIds: [], createdAt: iso(T0), updatedAt: iso(T0), ...over,
});

const SCENARIOS: Scenario[] = [
  {
    name: 'fresh-seed',
    steps: [
      { op: 'settings', now: T0 },
      { op: 'seed', now: T0 },
      { op: 'filters', now: T0 + MIN },
      { op: 'lists', now: T0 + MIN },
      { op: 'forLater', now: T0 + MIN },
      { op: 'seed', now: T0 + 2 * MIN },
      { op: 'raw', now: T0 + 3 * MIN, key: 'aregoland_world_seeded_v1', value: null },
      { op: 'seed', now: T0 + 3 * MIN },
    ],
  },
  {
    name: 'lists-first',
    steps: [
      { op: 'filters', now: T0 },
      { op: 'lists', now: T0 },
      { op: 'raw', now: T0, key: 'aregoland_world_lists', value: JSON.stringify([{ id: 'u', kind: 'list', name: 'U', icon: 'Film', tone: 'pink', sort: 'oldest', contentTypes: ['audio'], hideSeen: true, itemIds: ['x'], createdAt: iso(T0), updatedAt: iso(T0) }]) },
      { op: 'lists', now: T0 + MIN },
      { op: 'raw', now: T0, key: 'aregoland_world_lists', value: JSON.stringify([{ id: 'world-list-my-houses', builtin: 'myHouses', tone: 'cyan' }]) },
      { op: 'lists', now: T0 + MIN },
      { op: 'forLater', now: T0 + MIN },
      { op: 'seed', now: T0 + 2 * MIN },
    ],
  },
  {
    name: 'seed-refused',
    steps: [
      { op: 'full', now: T0, on: true },
      { op: 'seed', now: T0 },
      { op: 'lists', now: T0 },
      { op: 'full', now: T0 + MIN, on: false },
      { op: 'seed', now: T0 + MIN },
      { op: 'raw', now: T0 + MIN, key: 'aregoland_world_seeded_v1', value: null },
      { op: 'raw', now: T0 + MIN, key: 'aregoland_world_filters', value: '[]' },
      { op: 'seed', now: T0 + 2 * MIN },
    ],
  },
  {
    name: 'legacy-tones',
    steps: [
      {
        op: 'raw', now: T0, key: 'aregoland_world_filters', value: JSON.stringify([
          { id: 'g1', kind: 'filter', name: 'G1', icon: 'Tv', gradient: 'from-emerald-500 to-teal-500', source: 'ard-zdf', broadcasters: [], categories: [], shows: [], hideKeywords: [], hideSeen: true, sort: 'newest', contentTypes: [], createdAt: iso(T0), updatedAt: iso(T0) },
          { id: 'g2', gradient: 'from-red-600 to-pink-500', tone: '#ff0000', '7': 'sieben', zeta: { b: 1, a: 2 } },
          { id: 'g3', tone: 'violet', gradient: 'from-sky-500 to-blue-500' },
          { id: 'g4', gradient: 12 },
          { id: 'g5' },
          { id: 'g6', tone: 'purple', gradient: 'from-purple-500 to-violet-500' },
          { id: 'g7', gradient: 'from-rot-500 to-x' },
          { id: 'g8', gradient: 'emerald' },
        ]),
      },
      { op: 'filters', now: T0 + MIN },
      { op: 'filters', now: T0 + 2 * MIN },
      {
        op: 'raw', now: T0, key: 'aregoland_world_lists', value: JSON.stringify([
          { id: 'world-list-for-later', builtin: 'forLater', gradient: 'from-amber-500 to-orange-500', itemIds: ['a', 'b'], name: 'Spaeter' },
          { id: 'l2', gradient: 'from-indigo-500 to-blue-500', itemIds: ['q'] },
        ]),
      },
      { op: 'lists', now: T0 + 3 * MIN },
      { op: 'saveFilterIn', now: T0 + 4 * MIN, record: JSON.stringify({ id: 'g9', gradient: 'from-lime-400 to-green-500', name: 'Neu', updatedAt: iso(T0 + 4 * MIN) }) },
      { op: 'saveListIn', now: T0 + 5 * MIN, record: JSON.stringify({ id: 'l3', tone: 'nope', gradient: 'from-fuchsia-400 to-pink-500', itemIds: ['z'], updatedAt: iso(T0 + 5 * MIN) }) },
      { op: 'filters', now: T0 + 6 * MIN },
    ],
  },
  {
    name: 'shape-at-the-door',
    steps: [
      ...['5', 'null', '"str"', '[]', '{}', '{"id":""}', '{"id":7}', '{"kind":"filter","name":"x"}'].map((r) => ({ op: 'saveFilterIn', now: T0, record: r })),
      {
        op: 'saveFilterIn', now: T0 + MIN, record: JSON.stringify({
          '3': 'drei', id: 'f-wide', extra: { b: [1, 'x'], a: null }, name: 'y'.repeat(59) + '😀' + 'z',
          icon: 'I'.repeat(45), tone: 'teal', source: 'other', kind: 'list',
          broadcasters: ['zdf', 'zdf', '', 5, null, 'w'.repeat(250), 'w'.repeat(200), 'arte'],
          categories: 'news', shows: Array.from({ length: 510 }, (_, i) => `s${i}`),
          fskOverride: 7, hideKeywords: Array.from({ length: 35 }, (_, i) => `k${i}-${'x'.repeat(i)}`),
          hideSeen: 'yes', sort: 'random', contentTypes: ['video', 'film', 'audio', 'video'], displayMode: 'huge',
          createdAt: 'gestern', updatedAt: iso(T0 + MIN), '1': 'eins',
        }),
      },
      { op: 'saveFilterIn', now: T0 + MIN, record: JSON.stringify({ id: 'f-over-6', fskOverride: 6, displayMode: 'grid', hideSeen: false, sort: 'longest', createdAt: iso(T0 - DAY) }) },
      { op: 'saveFilterIn', now: T0 + MIN, record: JSON.stringify({ id: 'f-over-str', fskOverride: '12', updatedAt: '2026-10-21T13:00:00+02:00' }) },
      { op: 'saveFilterIn', now: T0 + MIN, record: JSON.stringify({ id: 'f-over-null', fskOverride: null, updatedAt: '2026-10-21', name: 12 }) },
      { op: 'filters', now: T0 + 2 * MIN },
      ...['5', '{"id":""}', '[1]'].map((r) => ({ op: 'saveListIn', now: T0 + 3 * MIN, record: r })),
      {
        op: 'saveListIn', now: T0 + 3 * MIN, record: JSON.stringify({
          id: 'l-wide', builtin: 'other', itemIds: ['a', 'a', 'b', 3, ''], itemAddedAt: { a: iso(T0), b: 'kaputt', '': iso(T0), c: 5, '9': iso(T0 - MIN) },
          itemRemovedAt: [iso(T0)], contentTypes: ['text', 'mixed'], hideSeen: 1, updatedAt: iso(T0 + 3 * MIN),
        }),
      },
      { op: 'saveListIn', now: T0 + 3 * MIN, record: JSON.stringify({ id: 'l-builtin-new', builtin: 'forLater', name: 'Mein Später', itemIds: ['m'], updatedAt: iso(T0 + 3 * MIN) }) },
      { op: 'lists', now: T0 + 4 * MIN },
      { op: 'normalizeFilter', now: T0, record: JSON.stringify({ id: 'n', tone: 'x', name: 5, broadcasters: ['a', 'a'] }) },
      { op: 'normalizeFilter', now: T0, record: 'null' },
      { op: 'normalizeList', now: T0, record: JSON.stringify({ id: 'n', itemAddedAt: 'x', itemRemovedAt: {} }) },
      { op: 'normalizeList', now: T0, record: '"x"' },
    ],
  },
  {
    name: 'broken-pots',
    steps: [
      { op: 'raw', now: T0, key: 'aregoland_world_filters', value: 'kaputt' },
      { op: 'filters', now: T0 },
      { op: 'raw', now: T0, key: 'aregoland_world_filters', value: '{"id":"x"}' },
      { op: 'filters', now: T0 },
      { op: 'raw', now: T0, key: 'aregoland_world_filters', value: '[5,"x",{"id":"ok","tone":"blue"},[],{"name":"no id"}]' },
      { op: 'filters', now: T0 },
      { op: 'removeFilterIn', now: T0 + MIN, id: 'ok' },
      { op: 'raw', now: T0, key: 'aregoland_world_filters', value: '[{"id":"a","tone":"blue"},null]' },
      { op: 'removeFilterIn', now: T0 + 2 * MIN, id: 'a' },
      { op: 'raw', now: T0, key: 'aregoland_world_seen', value: '[{"itemId":"s1","updatedAt":"2026-10-21T11:00:00.000Z"},7,{"itemId":""},{"itemId":"s2","seenAt":"bad"}]' },
      { op: 'seenIds', now: T0 },
      { op: 'removeSeenIn', now: T0 + MIN, id: 's1' },
      { op: 'raw', now: T0, key: 'aregoland_world_seen', value: '[null,{"itemId":"s2"}]' },
      { op: 'removeSeenIn', now: T0 + 2 * MIN, id: 's2' },
      { op: 'raw', now: T0, key: 'aregoland_world_seen', value: '{"itemId":"s3"}' },
      { op: 'isSeen', now: T0, id: 's3' },
      { op: 'raw', now: T0, key: 'aregoland_world_lists', value: '[{"id":"q","tone":"blue","itemIds":["i"]},"x"]' },
      { op: 'removeListIn', now: T0 + 3 * MIN, id: 'q' },
    ],
  },
  {
    name: 'filters-lww',
    steps: [
      { op: 'saveFilter', now: T0, record: filter() },
      { op: 'saveFilter', now: T0, record: filter({ name: 'A2', fskOverride: 12, displayMode: 'rows' }) },
      { op: 'saveFilter', now: T0, record: filter({ name: 'A3' }) },
      { op: 'saveFilterIn', now: T0 + MIN, record: filter({ name: 'alt', updatedAt: iso(T0 - MIN) }) },
      { op: 'saveFilterIn', now: T0 + MIN, record: filter({ name: 'gleich', updatedAt: iso(T0 + 2) }) },
      { op: 'saveFilterIn', now: T0 + MIN, record: filter({ name: 'neu', updatedAt: iso(T0 + MIN) }) },
      { op: 'removeFilter', now: T0 + 2 * MIN, id: 'world-filter-a' },
      { op: 'saveFilterIn', now: T0 + 3 * MIN, record: filter({ name: 'wieder', updatedAt: iso(T0 + 2 * MIN) }) },
      { op: 'saveFilterIn', now: T0 + 3 * MIN, record: filter({ name: 'neuer', updatedAt: iso(T0 + 2 * MIN + 1) }) },
      { op: 'removeFilter', now: T0 + 4 * MIN, id: 'gibt-es-nicht' },
      { op: 'removeFilterIn', now: T0 + 5 * MIN, id: 'world-filter-a', deletedAtMs: T0 + 4 * MIN },
      { op: 'saveFilter', now: T0 + 6 * MIN, record: filter({ id: 'world-filter-b', updatedAt: UNDEF, createdAt: UNDEF }) },
      { op: 'saveFilter', now: T0 + 6 * MIN, record: filter({ id: 'world-filter-c', updatedAt: iso(T0 + DAY) }) },
      { op: 'saveFilter', now: T0 + 6 * MIN, record: filter({ id: 'world-filter-c', name: 'C2' }) },
      { op: 'filters', now: T0 + 7 * MIN },
    ],
  },
  {
    name: 'lists-merge',
    steps: [
      { op: 'saveList', now: T0, record: list({ itemIds: ['x0', 'x1'] }) },
      { op: 'addItem', now: T0, listId: 'world-list-a', itemId: 'item-x' },
      { op: 'addItem', now: T0, listId: 'world-list-a', itemId: 'item-x' },
      { op: 'addItem', now: T0, listId: 'gibt-es-nicht', itemId: 'item-x' },
      { op: 'saveListIn', now: T0 + MIN, record: list({ itemIds: ['item-y'], itemAddedAt: { 'item-y': iso(T0 + 30_000) }, updatedAt: iso(T0 + 30_000) }) },
      { op: 'saveListIn', now: T0 + MIN, record: list({ itemIds: ['x0'], updatedAt: iso(T0 - MIN) }) },
      { op: 'saveListIn', now: T0 + MIN, record: list({ itemIds: ['old-new'], itemAddedAt: { 'old-new': iso(T0 + 10) }, name: 'alt', updatedAt: iso(T0 - MIN) }) },
      { op: 'removeItem', now: T0 + 2 * MIN, listId: 'world-list-a', itemId: 'item-x' },
      { op: 'removeItem', now: T0 + 2 * MIN, listId: 'world-list-a', itemId: 'item-x' },
      { op: 'removeItem', now: T0 + 2 * MIN, listId: 'nix', itemId: 'item-x' },
      { op: 'saveListIn', now: T0 + 3 * MIN, record: list({ name: 'Umbenannt', itemIds: ['item-x', 'item-y'], itemAddedAt: { 'item-x': iso(T0), 'item-y': iso(T0 + 30_000) }, updatedAt: iso(T0 + 3 * MIN) }) },
      { op: 'saveListIn', now: T0 + 4 * MIN, record: list({ name: 'Umbenannt', itemIds: ['item-z', '5'], updatedAt: iso(T0 + 4 * MIN) }) },
      { op: 'addItem', now: T0 + 2 * MIN, listId: 'world-list-a', itemId: 'item-x' },
      { op: 'saveList', now: T0 + 5 * MIN, record: list({ name: 'Editor', itemIds: [], icon: 'Music', sort: 'shortest', contentTypes: ['video'], displayMode: 'grid' }) },
      { op: 'saveListIn', now: T0 + 5 * MIN, record: list({ itemIds: ['r'], itemAddedAt: { r: iso(T0 + 5 * MIN) }, itemRemovedAt: { r: iso(T0 + 5 * MIN) }, updatedAt: iso(T0 + 6 * MIN) }) },
      { op: 'lists', now: T0 + 6 * MIN },
      // 180 days later the removal notes of entries fall out at the next merge.
      { op: 'addItem', now: T0 + 181 * DAY, listId: 'world-list-a', itemId: 'late' },
      { op: 'saveListIn', now: T0 + 181 * DAY, record: list({ itemIds: [], updatedAt: iso(T0 + 181 * DAY + 5) }) },
      { op: 'removeList', now: T0 + 182 * DAY, id: 'world-list-a' },
      { op: 'saveListIn', now: T0 + 182 * DAY, record: list({ itemIds: ['zombie'], updatedAt: iso(T0 + 181 * DAY + 9) }) },
      { op: 'removeList', now: T0 + 182 * DAY, id: 'nix-da' },
      { op: 'lists', now: T0 + 182 * DAY },
    ],
  },
  {
    name: 'builtin-lists',
    steps: [
      { op: 'forLater', now: T0 },
      { op: 'addItem', now: T0, listId: 'world-list-for-later', itemId: 'p' },
      { op: 'saveListIn', now: T0 + MIN, record: JSON.stringify({ id: 'world-list-for-later', name: 'Anders', builtin: 'myHouses', tone: 'pink', itemIds: ['q'], updatedAt: iso(T0 + MIN) }) },
      { op: 'saveList', now: T0 + 2 * MIN, record: JSON.stringify({ id: 'world-list-my-houses', kind: 'list', name: 'Häuser', icon: 'X', tone: 'blue', sort: 'oldest', contentTypes: [], hideSeen: true, itemIds: ['h'] }) },
      { op: 'removeList', now: T0 + 3 * MIN, id: 'world-list-for-later' },
      { op: 'removeListIn', now: T0 + 3 * MIN, id: 'world-list-my-houses', deletedAtMs: T0 },
      { op: 'lists', now: T0 + 4 * MIN },
      { op: 'build', now: T0 },
    ],
  },
  {
    name: 'seen',
    steps: [
      { op: 'markSeen', now: T0, id: 'item-s' },
      { op: 'markSeen', now: T0, id: 'item-s' },
      { op: 'isSeen', now: T0, id: 'item-s' },
      { op: 'unmarkSeen', now: T0, id: 'item-s' },
      { op: 'unmarkSeen', now: T0, id: 'item-s' },
      { op: 'markSeen', now: T0, id: 'item-s' },
      { op: 'markSeen', now: T0 + MIN, id: 'item-t' },
      { op: 'saveSeenIn', now: T0 + MIN, record: JSON.stringify({ itemId: 'item-u', seenAt: iso(T0 - 179 * DAY), updatedAt: iso(T0 - 179 * DAY), extra: 1 }) },
      { op: 'saveSeenIn', now: T0 + MIN, record: JSON.stringify({ itemId: 'item-v', updatedAt: iso(T0 - 181 * DAY) }) },
      { op: 'saveSeenIn', now: T0 + MIN, record: JSON.stringify({ itemId: 'item-t', updatedAt: iso(T0) }) },
      { op: 'saveSeenIn', now: T0 + MIN, record: JSON.stringify({ itemId: 'item-t', seenAt: 'x', updatedAt: iso(T0 + 2 * MIN) }) },
      { op: 'saveSeenIn', now: T0 + MIN, record: JSON.stringify({ itemId: 'w'.repeat(210) + 'x' }) },
      { op: 'saveSeenIn', now: T0 + MIN, record: '{"itemId":5}' },
      { op: 'seenIds', now: T0 + 2 * DAY },
      { op: 'seenIds', now: T0 + 180 * DAY },
      { op: 'markSeen', now: T0 + 180 * DAY, id: 'item-new' },
      { op: 'removeSeenIn', now: T0 + 180 * DAY, id: 'item-t', deletedAtMs: T0 + 3 * MIN },
      { op: 'saveSeenIn', now: T0 + 180 * DAY, record: JSON.stringify({ itemId: 'item-t', updatedAt: iso(T0 + 3 * MIN) }) },
    ],
  },
  {
    name: 'settings',
    steps: [
      { op: 'settings', now: T0 },
      { op: 'saveSettings', now: T0, patch: JSON.stringify({ displayMode: 'grid' }) },
      { op: 'saveSettings', now: T0, patch: JSON.stringify({ startEntityId: 'world-filter-a' }) },
      { op: 'saveSettings', now: T0, patch: JSON.stringify({}) },
      { op: 'saveSettings', now: T0 + MIN, patch: JSON.stringify({ startEntityId: UNDEF }) },
      { op: 'saveSettings', now: T0 + MIN, patch: JSON.stringify({ displayMode: 'weird', startEntityId: '' }) },
      { op: 'saveSettings', now: T0 + MIN, patch: JSON.stringify({ displayMode: null, startEntityId: 5 }) },
      { op: 'saveSettingsIn', now: T0 + MIN, record: JSON.stringify({ displayMode: 'rows', updatedAt: iso(T0) }) },
      { op: 'saveSettingsIn', now: T0 + 2 * MIN, record: JSON.stringify({ displayMode: 'list', startEntityId: 'x', updatedAt: iso(T0 + 2 * MIN), extra: true }) },
      { op: 'saveSettingsIn', now: T0 + 2 * MIN, record: '[]' },
      ...['kaputt', 'null', '[]', '""', '{"displayMode":"rows","startEntityId":"","updatedAt":"bad"}', '{"updatedAt":"2026-10-21T12:00:00Z","startEntityId":"s"}'].flatMap((value) => [
        { op: 'raw', now: T0 + 3 * MIN, key: 'aregoland_world_settings', value },
        { op: 'settings', now: T0 + 3 * MIN },
      ]),
      { op: 'saveSettings', now: T0 + 3 * MIN, patch: JSON.stringify({ displayMode: 'list' }) },
    ],
  },
  {
    name: 'store-refuses',
    steps: [
      { op: 'saveList', now: T0, record: list({ itemIds: ['x'] }) },
      { op: 'saveFilter', now: T0, record: filter() },
      { op: 'markSeen', now: T0, id: 's' },
      { op: 'full', now: T0 + MIN, on: true },
      { op: 'saveFilter', now: T0 + MIN, record: filter({ id: 'world-filter-q' }) },
      { op: 'filters', now: T0 + MIN },
      { op: 'addItem', now: T0 + MIN, listId: 'world-list-a', itemId: 'q' },
      { op: 'removeItem', now: T0 + MIN, listId: 'world-list-a', itemId: 'x' },
      { op: 'markSeen', now: T0 + MIN, id: 't' },
      { op: 'unmarkSeen', now: T0 + MIN, id: 's' },
      { op: 'saveSettings', now: T0 + MIN, patch: JSON.stringify({ displayMode: 'rows' }) },
      { op: 'removeFilter', now: T0 + MIN, id: 'world-filter-a' },
      { op: 'saveList', now: T0 + MIN, record: list({ name: 'voll' }) },
      { op: 'full', now: T0 + 2 * MIN, on: false },
      { op: 'raw', now: T0 + 2 * MIN, key: 'aregoland_world_lists', value: '[]' },
      { op: 'full', now: T0 + 2 * MIN, on: true },
      { op: 'lists', now: T0 + 2 * MIN },
      { op: 'addItem', now: T0 + 2 * MIN, listId: 'world-list-for-later', itemId: 'f' },
      { op: 'full', now: T0 + 3 * MIN, on: false },
      { op: 'lists', now: T0 + 3 * MIN },
    ],
  },
];

// ── The ceiling of the content ──────────────────────────────────────────────

const LEVELS = [0, 6, 12, 16, 18];
const OVERRIDES: unknown[] = [UNDEF, 0, 6, 12, 16, 18, null, '6', 7, true];
const QUERIES: (string | null)[] = [null, '', 'tat', 'TAT', 'maus', 'MAUS', 'e', ' ', '!', 'ü', 'Die Sendung', 'heute'];
const SHOW_SETS: string[][] = [[], ['maus'], ['maus', 'tatort'], ['markus-lanz', 'maybrit-illner', 'anne-will'], ['gibt-es-nicht', 'logo', 'logo']];
const FEED_FILTERS: string[] = [
  '{}',
  '{"broadcasters":["zdf"]}',
  '{"broadcasters":["das-erste","wdr"],"categories":["news","children"]}',
  '{"shows":["maus","heute","tatort"]}',
  '{"shows":["kulturzeit"],"contentTypes":["audio"]}',
  '{"contentTypes":["video"]}',
  '{"hideKeywords":["KINDER"]}',
  '{"hideKeywords":["doku","münster"]}',
  '{"hideKeywords":["tiefsee"],"fskOverride":6}',
  '{"hideKeywords":[""]}',
  '{"hideKeywords":["sendung mit"]}',
  '{"categories":["series"],"fskOverride":0}',
  '{"fskOverride":12}',
];
const ITEM_IDS = [
  'ard-zdf:maus-2026-05-25-0930', 'ard-zdf:logo-2026-05-25-1950', 'ard-zdf:terra-x-2026-05-18',
  'ard-zdf:tagesschau-2026-05-25-2000', 'ard-zdf:tatort-2026-05-24', 'ard-zdf:gibt-es-nicht', '',
];

export async function build() {
  const env = installEnv('world-vectors-3642t');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    // A no-op before 3642t (the cards module had no card); the world lives there since.
    await core.whenCards();
    const ws = await import('../../../src/app/lib/world-storage');
    const src = await import('../../../src/app/lib/world-content-source');
    const mock = await import('../../../src/app/lib/world-mock-data');
    const fsk = await import('../../../src/app/auth/fsk');
    const lock = await import('../../../src/app/lib/child-lock');
    const store = await import('../../../src/app/lib/local-store');

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const stored = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const text = (v: unknown) => (v === null || v === undefined || typeof v !== 'object' ? (v ?? null) : JSON.stringify(v));
    const guarded = (fn: () => unknown) => {
      try { return fn(); } catch (e) { return { throws: (e as Error).name }; }
    };
    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      clock = sc.steps[0].now;
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        events.length = 0;
        let ret: unknown;
        const rec = () => record(step.record as string);
        switch (step.op) {
          case 'filters': ret = JSON.stringify(ws.listFilters()); break;
          case 'lists': ret = JSON.stringify(ws.listLists()); break;
          case 'forLater': ret = JSON.stringify(ws.findForLaterList()); break;
          case 'seed': ws.ensureWorldSeeded(); ret = null; break;
          case 'settings': ret = JSON.stringify(ws.loadWorldSettings()); break;
          case 'seenIds': ret = [...ws.seenIdSet()]; break;
          case 'isSeen': ret = ws.isSeen(step.id as string); break;
          case 'saveFilterIn': ret = guarded(() => ws.internalSaveFilter(rec() as never)); break;
          case 'saveListIn': ret = guarded(() => ws.internalSaveList(rec() as never)); break;
          case 'saveSeenIn': ret = guarded(() => ws.internalSaveSeen(rec() as never)); break;
          case 'saveSettingsIn': ret = guarded(() => ws.internalSaveSettings(rec() as never)); break;
          case 'removeFilterIn': ret = guarded(() => step.deletedAtMs === undefined ? ws.internalRemoveFilter(step.id as string) : ws.internalRemoveFilter(step.id as string, step.deletedAtMs as number)); break;
          case 'removeListIn': ret = guarded(() => step.deletedAtMs === undefined ? ws.internalRemoveList(step.id as string) : ws.internalRemoveList(step.id as string, step.deletedAtMs as number)); break;
          case 'removeSeenIn': ret = guarded(() => step.deletedAtMs === undefined ? ws.internalRemoveSeen(step.id as string) : ws.internalRemoveSeen(step.id as string, step.deletedAtMs as number)); break;
          case 'saveFilter': ret = text(ws.saveFilter(rec() as never)); break;
          case 'saveList': ret = text(ws.saveList(rec() as never)); break;
          case 'removeFilter': ws.removeFilter(step.id as string); ret = null; break;
          case 'removeList': ws.removeList(step.id as string); ret = null; break;
          case 'addItem': ret = text(ws.addItemToList(step.listId as string, step.itemId as string)); break;
          case 'removeItem': ret = text(ws.removeItemFromList(step.listId as string, step.itemId as string)); break;
          case 'markSeen': ret = text(ws.markSeen(step.id as string)); break;
          case 'unmarkSeen': ret = ws.unmarkSeen(step.id as string); break;
          case 'saveSettings': ret = text(ws.saveSettings(record(step.patch as string) as never)); break;
          case 'normalizeFilter': ret = text(ws.normalizeFilter(rec())); break;
          case 'normalizeList': ret = text(ws.normalizeList(rec())); break;
          case 'build':
            ret = {
              forLater: JSON.stringify(ws.buildForLaterList()),
              myHouses: JSON.stringify(ws.buildMyHousesList()),
              examples: JSON.stringify(ws.buildExampleFilters()),
              settings: JSON.stringify(ws.defaultWorldSettings()),
              limits: [ws.WORLD_NAME_MAX, ws.WORLD_KEYWORD_MAX, ws.WORLD_KEYWORDS_MAX],
            };
            break;
          case 'full': setFull(step.on as boolean); ret = null; break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else localStorage.setItem(step.key as string, step.value as string);
            ret = null;
            break;
          default: throw new Error(`world vectors: no op ${step.op}`);
        }
        out.push({
          ...step,
          ret: ret === undefined ? null : ret,
          events: [...events],
          after: {
            store: stored(),
            seen: JSON.stringify(ws.listSeen()),
            settings: JSON.stringify(ws.loadWorldSettings()),
          },
        });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;

    // The catalogue as the adapter loads it: level by level, each file in its order.
    const catalogue = {
      0: (await import('../../../src/app/lib/world-items-fsk0')).WORLD_ITEMS_FSK0,
      6: (await import('../../../src/app/lib/world-items-fsk6')).WORLD_ITEMS_FSK6,
      12: (await import('../../../src/app/lib/world-items-fsk12')).WORLD_ITEMS_FSK12,
    };
    const source = src.createContentSource('ard-zdf');
    const base = JSON.parse(filter({ fskOverride: 0, displayMode: 0 })) as Record<string, unknown>;
    delete base.fskOverride;
    delete base.displayMode;
    const content = [];
    for (const level of LEVELS) {
      localStorage.clear();
      lock.resetServerAccountState();
      fsk.saveFsk({ level: level as 0, verified: level > 0, verifiedAt: null, method: level > 0 ? 'self' : null });
      const inputs = { level: lock.loadFskLevel(), mode: lock.loadChildWorldMode() };
      const caps = OVERRIDES.map((o) => {
        const f = { ...base } as Record<string, unknown>;
        if (o !== UNDEF) f.fskOverride = o;
        return { override: o, cap: src.effectiveFskCap(f as never) };
      });
      const shows = QUERIES.map((q) => ({ query: q, shows: JSON.stringify(q === null ? source.listShows() : source.listShows(q)) }));
      const visible = SHOW_SETS.map((s) => ({ shows: s, visible: src.visibleShowIds({ ...base, shows: s } as never) }));
      const feeds = [];
      for (const f of FEED_FILTERS) {
        const over = JSON.parse(f) as Record<string, unknown>;
        const items = await source.fetchFeed({ ...base, ...over } as never);
        feeds.push({ filter: f, ids: items.map((i) => i.id) });
      }
      const items = [];
      for (const id of ITEM_IDS) items.push({ id, item: text(await source.fetchItem(id)) });
      content.push({ level, inputs, cap: src.accountWorldFskCap(), caps, shows, visible, feeds, items });
    }
    localStorage.clear();
    lock.resetServerAccountState();

    return {
      about: "the world's filters, lists, seen marks and settings, and the age ceiling of its content (3642t, card 7)",
      filterBase: JSON.stringify(base),
      scenarios,
      catalogue: Object.fromEntries(Object.entries(catalogue).map(([k, v]) => [k, JSON.stringify(v)])),
      content,
      tables: {
        broadcasters: JSON.stringify(mock.ARD_ZDF_BROADCASTERS),
        categories: JSON.stringify(mock.WORLD_CATEGORIES),
        shows: JSON.stringify(mock.WORLD_SHOWS),
        listBroadcasters: JSON.stringify(source.listBroadcasters()),
        listCategories: JSON.stringify(source.listCategories()),
      },
    };
  } finally {
    restoreClock();
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('world: a scenario is missing');
  const refused = doc.scenarios.find((s) => s.name === 'store-refuses');
  if (!refused?.steps.some((s) => s.op === 'saveFilter' && s.ret === null)) problems.push('world: the refusing store never refused a save');
  const zero = doc.content.find((c) => c.level === 0);
  if (!zero || zero.feeds[0].ids.length !== 1) problems.push('world: level 0 does not see exactly the one FSK-0 item');
  if (doc.content.some((c) => c.feeds.some((f) => f.ids.length > 8))) problems.push('world: a feed holds more than the catalogue');
  return problems;
}
