/**
 * Moment records of this device (N2, card 11 11.8, 4000a): „Ausgeblendet"
 * `aregoland_moments_hidden` (`moment-hidden.ts`), „An diesem Tag"
 * `aregoland_moments_on_this_day` / `…_hidden` (`moment-on-this-day.ts`),
 * the six switches of the moments (`moment-media-receive.ts`), „Nur bei dir"
 * `aregoland_moments_labels` (`moment-labels.ts`), „Momente aufbewahren"
 * `aregoland_moments_keep_rule` with its due originals and its announced
 * round (`moment-keep.ts`), and the record rules of the moments database:
 * the cold archive's stamp and restore (`moment-archive.ts`), a restored
 * medium's kind and which medium goes up (`moment-media.ts`) — written by the
 * web app's own functions, step by step: the writers, what the readers make
 * of stored texts JavaScript reads in its own way (foreign members, wrong
 * types, broken JSON), callers' values that make the code throw, a store that
 * refuses (shelf and nowhere).
 *
 * The clock moves one minute per step unless a step sets `now`. Callers'
 * values and every answer are recorded as JSON TEXT — the file sorts object
 * members, the store keeps the writer's order. Stamps in a form other than
 * `toISOString`'s are few and zone-free; the capture times „Nur bei dir"
 * keeps are local wall times, whose `Date.parse` is only asked whether it
 * reads (zone-free too).
 *
 * In a process of its own (`isolated.ts`): `moment-keep.ts` pulls in the
 * moments' feed and its distributor.
 *
 * Since this step these functions are adapters over the core, so writing
 * this file runs the core — and the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_circle_moment_records.rs`).
 */
import { FIXED_NOW, installEnv, sha256hex, utf8 } from './env';
import { makeIndexedDB } from '../../../tests/harness/fake-indexeddb.mjs';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;

const KEYS = [
  'aregoland_moments_hidden',
  'aregoland_moments_on_this_day',
  'aregoland_moments_on_this_day_hidden',
  'aregoland_moments_video_cellular',
  'aregoland_moments_original_always',
  'aregoland_moments_keep_small_default',
  'aregoland_moments_send_place_default',
  'aregoland_moments_tags_give',
  'aregoland_moments_tags_take',
  'aregoland_moments_labels',
  'aregoland_moments_keep_rule',
] as const;
const FLAGS = ['keep-round', 'keep-next-not-before', 'keep-planned-day'] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

const iso = (ms: number) => new Date(ms).toISOString();
const j = (v: unknown) => JSON.stringify(v);

const SCENARIOS: Scenario[] = [
  {
    name: 'hidden',
    steps: [
      { op: 'hLoad' },
      { op: 'hPerson', person: j({ deviceId: 'ben', name: ' Ben ' }) },
      { op: 'hPerson', person: j({ deviceId: 'ben', name: 'Benno' }) },
      { op: 'hPerson', person: j({ deviceId: 'cara', name: '   ' }) },
      { op: 'hPerson', person: j({ name: 'Ohne' }) },
      { op: 'hPerson', person: j({ name: 'Wieder ohne' }) },
      { op: 'hPerson', person: j({ deviceId: 'dora' }) },
      { op: 'hPerson', person: j({ deviceId: 'emil', name: 5 }) },
      { op: 'hPerson', person: 'null' },
      { op: 'hPeriod', a: j('2025-06-10'), b: j('2025-06-01') },
      { op: 'hPeriod', a: j('2025-06-01'), b: j('2025-06-10') },
      { op: 'hPeriod', a: j('2025-07-01'), b: j('2025-07-01') },
      { op: 'hPeriod', a: j('2025-7-01'), b: j('2025-07-02') },
      { op: 'hPeriod', a: j('2025-07-01'), b: j('heute') },
      { op: 'hPeriod', a: j(['2025-08-01']), b: j('2025-08-02') },
      { op: 'hPeriod', a: j(20250801), b: j('2025-08-02') },
      { op: 'hPeriod', a: null, b: j('2025-08-02') },
      { op: 'hLoad' },
      { op: 'hShowPerson', deviceId: j('ben') },
      { op: 'hShowPerson', deviceId: j('niemand') },
      { op: 'hShowPerson', deviceId: null },
      { op: 'hShowPeriod', period: j({ from: '2025-06-01', to: '2025-06-10' }) },
      { op: 'hShowPeriod', period: j({ from: '2025-07-01' }) },
      { op: 'hShowPeriod', period: 'null' },
      { op: 'hLoad' },
      // Stored by another version, or broken.
      { op: 'raw', key: 'aregoland_moments_hidden', value: j({ people: [null, 5, 'x', { deviceId: '', name: 'Leer' }, { deviceId: 'a', name: 'A', extra: [1] }, { deviceId: 'b' }, { deviceId: 7, name: 'Sieben' }], periods: [{ from: '2025-02-01', to: '2025-01-01' }, { from: '2025-01-01', to: '2025-02-01', x: 1 }, { from: '2025-01-01' }, null, { from: '2025-1-1', to: '2025-01-02' }], more: true }) },
      { op: 'hLoad' },
      { op: 'hPerson', person: j({ deviceId: 'c', name: 'C' }) },
      { op: 'raw', key: 'aregoland_moments_hidden', value: '{"people": "ben", "periods": {"0": {"from": "2025-01-01", "to": "2025-01-02"}}}' },
      { op: 'hLoad' },
      { op: 'raw', key: 'aregoland_moments_hidden', value: '{kaputt' },
      { op: 'hLoad' },
      { op: 'hShowPeriod', period: 'null' },
      { op: 'raw', key: 'aregoland_moments_hidden', value: '[1,2]' },
      { op: 'hLoad' },
      { op: 'raw', key: 'aregoland_moments_hidden', value: 'null' },
      { op: 'hLoad' },
      { op: 'raw', key: 'aregoland_moments_hidden', value: '' },
      { op: 'hLoad' },
      // A full store: the shelf takes it, then nothing at all.
      { op: 'full', on: true },
      { op: 'hPerson', person: j({ deviceId: 'f', name: 'Voll' }) },
      { op: 'hLoad' },
      { op: 'raw', key: 'aregoland_moments_hidden', value: null },
      { op: 'hPeriod', a: j('2025-09-01'), b: j('2025-09-02') },
      { op: 'hPerson', person: j({ deviceId: 'g', name: '@BIG@' }), big: 600_000 },
      { op: 'full', on: false },
      { op: 'hLoad' },
    ],
  },
  {
    name: 'on-this-day',
    steps: [
      { op: 'oOn' },
      { op: 'oSetOn', on: false },
      { op: 'oOn' },
      { op: 'oSetOn', on: true },
      { op: 'oOn' },
      { op: 'raw', key: 'aregoland_moments_on_this_day', value: 'nein' },
      { op: 'oOn' },
      { op: 'oHidden' },
      { op: 'oHide', entry: j({ kind: 'moment', id: 'm1', year: 2024 }) },
      { op: 'oHide', entry: j({ kind: 'moment', id: 'm1', year: 2023 }) },
      { op: 'oHide', entry: j({ kind: 'day', date: '2024-10-28' }) },
      { op: 'oHide', entry: j({ kind: 'day', date: '2024-10-28' }) },
      { op: 'oHide', entry: j({ kind: 'album', name: 'Ostsee' }) },
      { op: 'oHide', entry: j({ kind: 'album', name: 'OSTSEE' }) },
      { op: 'oHide', entry: j({ kind: 'album', name: 'ÄRGER' }) },
      { op: 'oHide', entry: j({ kind: 'album', name: 'ärger' }) },
      { op: 'oHide', entry: j({ kind: 'album', name: 5 }) },
      { op: 'oHide', entry: j({ kind: 'other', x: 1 }) },
      { op: 'oHidden' },
      { op: 'oHide', entry: 'null' },
      { op: 'oShow', entry: j({ kind: 'album', name: 'ostsee' }) },
      { op: 'oShow', entry: j({ kind: 'moment', id: 'm1' }) },
      { op: 'oShow', entry: j({ kind: 'day', date: '2099-01-01' }) },
      { op: 'oHidden' },
      { op: 'raw', key: 'aregoland_moments_on_this_day_hidden', value: j([null, 1, { kind: 'moment', id: 'a', year: '2024' }, { kind: 'moment', id: 'b', year: 2020, extra: 'x' }, { kind: 'day', date: '2024-1-1' }, { kind: 'day', date: '2024-01-01' }, { kind: 'album', name: '  ' }, { kind: 'album', name: 'Rom' }]) },
      { op: 'oHidden' },
      { op: 'oShow', entry: j({ kind: 'album', name: 'ROM' }) },
      { op: 'raw', key: 'aregoland_moments_on_this_day_hidden', value: '{"0":1}' },
      { op: 'oHidden' },
      { op: 'oHide', entry: null },
      { op: 'oHidden' },
      { op: 'oShow', entry: null },
      { op: 'raw', key: 'aregoland_moments_on_this_day_hidden', value: 'nicht json' },
      { op: 'oHidden' },
      { op: 'full', on: true },
      { op: 'oSetOn', on: false },
      { op: 'oOn' },
      { op: 'oHide', entry: j({ kind: 'day', date: '2020-02-02' }) },
      { op: 'oHide', entry: j({ kind: 'album', name: '@BIG@' }), big: 600_000 },
      { op: 'full', on: false },
      { op: 'oHidden' },
    ],
  },
  {
    name: 'switches',
    steps: [
      ...(['videoCellular', 'originalAlways', 'keepSmallDefault', 'sendPlaceDefault', 'giveTags', 'takeTags'] as const).flatMap((name) => [
        { op: 'sLoad', name },
        { op: 'sSave', name, on: true },
        { op: 'sLoad', name },
        { op: 'sSave', name, on: false },
        { op: 'sLoad', name },
      ]),
      { op: 'raw', key: 'aregoland_moments_tags_take', value: 'true' },
      { op: 'sLoad', name: 'takeTags' },
      { op: 'raw', key: 'aregoland_moments_tags_take', value: '1' },
      { op: 'sLoad', name: 'takeTags' },
      { op: 'full', on: true },
      { op: 'sSave', name: 'giveTags', on: true },
      { op: 'sLoad', name: 'giveTags' },
      { op: 'full', on: false },
      { op: 'sLoad', name: 'giveTags' },
    ],
  },
  {
    name: 'labels',
    steps: [
      { op: 'lState' },
      { op: 'lTag', ids: j(['m1', 'm2']), tag: '  Ostsee   Urlaub  ' },
      { op: 'lTag', ids: j(['m2', 'm3']), tag: 'ostsee urlaub' },
      { op: 'lTag', ids: j(['m1']), tag: 'Strand' },
      { op: 'lTag', ids: j([]), tag: 'Leer' },
      { op: 'lTag', ids: j(['m1']), tag: '   ' },
      { op: 'lTag', ids: j(['m4']), tag: 'x'.repeat(70) },
      { op: 'lTag', ids: j('ab'), tag: 'Zeichen' },
      { op: 'lTag', ids: j(5), tag: 'Zahl' },
      { op: 'lTag', ids: 'null', tag: 'Nichts' },
      { op: 'lTag', ids: j(['m1']), tag: 5 },
      { op: 'lState' },
      { op: 'lAlbum', name: ' Sommer ', ids: j(['m1', 'm5']), now: T0 - DAY },
      { op: 'lAlbum', name: 'sommer', ids: j(['m6']) },
      { op: 'lAlbum', name: 'STRAND', ids: j(['m7']) },
      { op: 'lAlbum', name: 'Leer', ids: j([]) },
      { op: 'lAlbum', name: 'Kaputt', ids: j(['m8']), now: 'invalid' },
      { op: 'lAlbum', name: 'Sommer', ids: j(['m8']), now: 'invalid' },
      { op: 'lTag', ids: j(['m9']), tag: 'SOMMER' },
      { op: 'lPerson', momentId: 'm1', person: j({ deviceId: 'ben', name: ' Ben ' }) },
      { op: 'lPerson', momentId: 'm1', person: j({ deviceId: 'ben', name: 'Benjamin' }) },
      { op: 'lPerson', momentId: 'm1', person: j({ name: 'Oma' }) },
      { op: 'lPerson', momentId: 'm1', person: j({ name: ' OMA ' }) },
      { op: 'lPerson', momentId: 'm1', person: j({ name: 'Oma', deviceId: '' }) },
      { op: 'lPerson', momentId: 'm2', person: j({ name: '  ' }) },
      { op: 'lPerson', momentId: 'm2', person: j({ name: 'Zahl', deviceId: 7 }) },
      { op: 'lPerson', momentId: 'm2', person: j({ deviceId: 'x' }) },
      { op: 'lPerson', momentId: 'm2', person: 'null' },
      { op: 'lState' },
      { op: 'lUnperson', momentId: 'm1', person: j({ name: 'oma' }) },
      { op: 'lUnperson', momentId: 'm1', person: j({ deviceId: 'ben', name: 'x' }) },
      { op: 'lUnperson', momentId: 'm2', person: j({ deviceId: 7 }) },
      { op: 'lUnperson', momentId: 'm2', person: j({ deviceId: 'zz' }) },
      { op: 'lUnperson', momentId: 'nichts', person: 'null' },
      { op: 'lUnperson', momentId: 'm1', person: 'null' },
      { op: 'lUntag', momentId: 'm1', tag: 'strand ' },
      { op: 'lUntag', momentId: 'nichts', tag: 5 },
      { op: 'lUntag', momentId: 'm3', tag: 'OSTSEE URLAUB' },
      { op: 'lUntag', momentId: 'm2', tag: 5 },
      { op: 'lState' },
      // A new moment of one's own: capture time, place, tags, album in one write.
      { op: 'lNew', momentId: 'n1', input: j({ takenAt: '2025-06-01T10:20:30', place: { lat: 54.1, lon: 12.1 }, album: ' Ostsee ', tags: ['Meer', ' meer', 'Sommer'] }) },
      { op: 'lNew', momentId: 'n2', input: j({ takenAt: 'kaputt', place: { lat: 91, lon: 0 }, tags: [] }) },
      { op: 'lNew', momentId: 'n3', input: j({ takenAt: '2026-10-21T10:00:00.000Z', album: 'ostsee' }) },
      { op: 'lNew', momentId: 'n4', input: j({ place: { lat: '1', lon: 2 }, tags: 'ab' }) },
      { op: 'lNew', momentId: 'n5', input: j({ tags: 5 }) },
      { op: 'lNew', momentId: 'n6', input: j({ tags: [5] }) },
      { op: 'lNew', momentId: 'n7', input: 'null' },
      { op: 'lNew', momentId: 'n8', input: j({ album: 7 }) },
      { op: 'lNew', momentId: 'n9', input: j({}) },
      { op: 'lState' },
      // Stored by another version, or broken.
      { op: 'raw', key: 'aregoland_moments_labels', value: j({ v: 9, moments: { '2': { tags: ['a', '', ' ', 5] }, b: { people: [{ name: 'P', deviceId: null }, { name: 'Q', deviceId: 'q', x: 1 }, { name: ' ' }, null], takenAt: 'Wed, 21 Oct 2026 11:30:00 GMT', place: { lat: 1, lon: 2, alt: 3 } }, '1': { takenAt: 'nie' }, c: null, d: 'text' }, albums: [{ name: 'A', createdAt: '2025' }, { name: 'B' }, null, { name: ' ', createdAt: 'x' }], tags: ['t', 3, ''], extra: 1 }) },
      { op: 'lState' },
      { op: 'lTag', ids: j(['1', 'b']), tag: 'a' },
      { op: 'raw', key: 'aregoland_moments_labels', value: j({ moments: ['x', { tags: ['im Array'] }], albums: 'nein', tags: null }) },
      { op: 'lState' },
      { op: 'raw', key: 'aregoland_moments_labels', value: j({ moments: 'abc' }) },
      { op: 'lState' },
      { op: 'raw', key: 'aregoland_moments_labels', value: '[{"moments":{}}]' },
      { op: 'lState' },
      { op: 'raw', key: 'aregoland_moments_labels', value: '0' },
      { op: 'lState' },
      { op: 'raw', key: 'aregoland_moments_labels', value: '{"moments":' },
      { op: 'lState' },
      { op: 'raw', key: 'aregoland_moments_labels', value: null },
      { op: 'full', on: true },
      { op: 'lTag', ids: j(['f1']), tag: 'Voll' },
      { op: 'lState' },
      { op: 'lAlbum', name: 'Voll', ids: j(['f2']) },
      { op: 'raw', key: 'aregoland_moments_labels', value: null },
      { op: 'lNew', momentId: 'f3', input: j({ tags: ['@BIG@'] }), big: 600_000 },
      { op: 'lPerson', momentId: 'f3', person: j({ name: '@BIG@' }), big: 600_000 },
      { op: 'full', on: false },
      { op: 'lState' },
    ],
  },
  {
    name: 'keep-rule',
    steps: [
      { op: 'kRule' },
      { op: 'kActs', rule: j({ mode: 'all', freeGb: 2, age: '1y', groups: {} }) },
      { op: 'kActs', rule: j({ mode: 'all', groups: { g1: 'never', g2: '1y' } }) },
      { op: 'kActs', rule: j({ mode: 'space' }) },
      { op: 'kActs', rule: j({ mode: 'all' }) },
      { op: 'kActs', rule: 'null' },
      { op: 'kSave', rule: j({ mode: 'both', freeGb: 5, age: '2y', groups: { g1: 'same', g2: 'never', g3: '3m', g4: 'quatsch' }, extra: 1 }) },
      { op: 'kRule' },
      { op: 'kSave', rule: j({ groups: { '2': '1y', a: 'same', '1': 'never' }, mode: 'age' }) },
      { op: 'kRule' },
      { op: 'kSave', rule: j({ mode: 'age' }) },
      { op: 'kSave', rule: 'null' },
      { op: 'raw', key: 'aregoland_moments_keep_rule', value: j({ mode: 'sometimes', freeGb: 3, age: '10y', groups: { a: 'never', b: 'same', c: 'sometimes', '5': '3m', d: 5 } }) },
      { op: 'kRule' },
      { op: 'raw', key: 'aregoland_moments_keep_rule', value: j({ mode: 'space', freeGb: 10, age: '5y', groups: 'never' }) },
      { op: 'kRule' },
      { op: 'raw', key: 'aregoland_moments_keep_rule', value: j({ mode: 'age', freeGb: '1', groups: ['3m', 'x'] }) },
      { op: 'kRule' },
      { op: 'raw', key: 'aregoland_moments_keep_rule', value: '[]' },
      { op: 'kRule' },
      { op: 'raw', key: 'aregoland_moments_keep_rule', value: '"all"' },
      { op: 'kRule' },
      { op: 'raw', key: 'aregoland_moments_keep_rule', value: '{bad' },
      { op: 'kRule' },
      { op: 'full', on: true },
      { op: 'kSave', rule: j({ mode: 'space', freeGb: 1, age: '3m', groups: {} }) },
      { op: 'kRule' },
      { op: 'raw', key: 'aregoland_moments_keep_rule', value: null },
      { op: 'kSave', rule: j({ mode: 'space', freeGb: 1, age: '3m', groups: { big: '@BIG@' } }), big: 600_000 },
      { op: 'full', on: false },
      { op: 'kRule' },
    ],
  },
  {
    name: 'keep-due',
    steps: (() => {
      const GBB = 1024 * 1024 * 1024;
      const c = (id: string, createdAt: unknown, over: Record<string, unknown> = {}) => ({ mediaId: id, createdAt, bytes: 300 * 1024 * 1024, ...over });
      const list = [
        c('m-new', iso(T0 - 10 * DAY)),
        c('m-4m', iso(T0 - 120 * DAY), { groupId: 'g3' }),
        c('m-2y', iso(T0 - 800 * DAY)),
        c('m-1y', iso(T0 - 400 * DAY), { groupId: 'gNever' }),
        c('m-6y', iso(T0 - 6 * 365 * DAY), { bytes: 0 }),
        c('m-bad', 'kaputt'),
        c('m-plain', '2024-01-01'),
        c('m-gmt', 'Wed, 21 Oct 2026 11:30:00 GMT'),
        c('m-2y', iso(T0 - 801 * DAY)),
        c('m-g1y', iso(T0 - 200 * DAY), { groupId: 'g1y' }),
      ];
      const rule = (mode: string, over: Record<string, unknown> = {}) => ({ mode, freeGb: 2, age: '1y', groups: { gNever: 'never', g3: '3m', g1y: '1y' }, ...over });
      return [
        { op: 'kDue', candidates: j(list), rule: j(rule('all')), now: T0, free: null },
        { op: 'kDue', candidates: j(list), rule: j(rule('age')), now: T0, free: null },
        { op: 'kDue', candidates: j(list), rule: j(rule('age', { age: '5y' })), now: T0, free: null },
        { op: 'kDue', candidates: j(list), rule: j(rule('age', { age: 'nie' })), now: T0, free: null },
        { op: 'kDue', candidates: j(list), rule: j(rule('space')), now: T0, free: 1.5 * GBB },
        { op: 'kDue', candidates: j(list), rule: j(rule('space')), now: T0, free: null },
        { op: 'kDue', candidates: j(list), rule: j(rule('space')), now: T0, free: 3 * GBB },
        { op: 'kDue', candidates: j(list), rule: j(rule('space', { freeGb: 10 })), now: T0, free: 0 },
        { op: 'kDue', candidates: j(list), rule: j(rule('both')), now: T0, free: 1.9 * GBB },
        { op: 'kDue', candidates: j(list), rule: j(rule('both', { freeGb: '5' })), now: T0, free: 4 * GBB },
        { op: 'kDue', candidates: j([c('a', iso(T0 - DAY), { bytes: 'viel' }), c('b', iso(T0 - 2 * DAY))]), rule: j(rule('space')), now: T0, free: 1.99 * GBB },
        { op: 'kDue', candidates: j([c('a', iso(T0 - DAY), { bytes: -5 }), c('b', iso(T0 - 2 * DAY))]), rule: j(rule('space')), now: T0, free: 2 * GBB - 3 },
        { op: 'kDue', candidates: j([c('a', iso(T0 - DAY)), c('b', iso(T0 - 2 * DAY))]), rule: j(rule('space')), now: T0, free: 'NaN' },
        { op: 'kDue', candidates: j([c('a', iso(T0 - DAY)), c('b', 5)]), rule: j(rule('space')), now: T0, free: GBB },
        { op: 'kDue', candidates: j([c('a', 5), c('b', iso(T0 - DAY))]), rule: j(rule('space')), now: T0, free: GBB },
        { op: 'kDue', candidates: j([c('a', iso(T0 - 400 * DAY), { groupId: 'g' })]), rule: j({ mode: 'age', age: '1y' }), now: T0, free: null },
        { op: 'kDue', candidates: j([null]), rule: j(rule('age')), now: T0, free: null },
        { op: 'kDue', candidates: j([c('a', iso(T0 - 400 * DAY))]), rule: 'null', now: T0, free: null },
        { op: 'kDue', candidates: j([]), rule: 'null', now: T0, free: null },
        { op: 'kDue', candidates: j([c('x', iso(T0 - 400 * DAY), { mediaId: undefined }), c('y', iso(T0 - 500 * DAY))]), rule: j(rule('age')), now: T0, free: null },
      ];
    })(),
  },
  {
    name: 'keep-round',
    steps: [
      { op: 'kNotice', cloud: true },
      { op: 'flag', key: 'keep-round', value: { day: '2026-10-27', items: [{ mediaId: 'a', year: 2024 }, { mediaId: 'b', year: 2023 }, { mediaId: 'c', year: 2024 }, { mediaId: 'd', year: 2025 }] } },
      { op: 'kNotice', cloud: false },
      { op: 'kNotice', cloud: true },
      { op: 'kKeepYear', year: 2024 },
      { op: 'kNotice', cloud: true },
      { op: 'kKeepYear', year: 2024 },
      { op: 'kKeepYear', year: 2023 },
      { op: 'kNotice', cloud: true },
      { op: 'kKeepYear', year: 2025 },
      { op: 'kNotice', cloud: true },
      { op: 'kKeepYear', year: 2020 },
      { op: 'flag', key: 'keep-round', value: { day: '2026-11-01', items: [{ mediaId: 'a', year: 2021 }], kept: 'nein', extra: 1 } },
      { op: 'kNotice', cloud: true },
      { op: 'kKeepYear', year: 2022 },
      { op: 'flag', key: 'keep-round', value: { day: '2026-11-01', items: [{ mediaId: 'a', year: '2021' }, { mediaId: 'b', year: 2021 }, { mediaId: 'c', year: 2019 }, { mediaId: 'd', year: 2030 }], kept: [2019] } },
      { op: 'kNotice', cloud: true },
      { op: 'flag', key: 'keep-round', value: { day: '2026-11-01', items: [], kept: [] } },
      { op: 'kNotice', cloud: true },
      { op: 'flag', key: 'keep-round', value: { day: 20261101, items: [] } },
      { op: 'kNotice', cloud: true },
      { op: 'flag', key: 'keep-round', value: { day: '2026-11-01', items: {} } },
      { op: 'kNotice', cloud: true },
      { op: 'flag', key: 'keep-round', value: { day: '2026-11-01', items: [null] } },
      { op: 'kNotice', cloud: true },
      { op: 'flag', key: 'keep-round', value: 'eine Runde' },
      { op: 'kNotice', cloud: true },
      { op: 'flag', key: 'keep-round', value: { day: '2026-11-01', items: [{ mediaId: 'a', year: 2021 }] } },
      { op: 'kStop' },
      { op: 'kNotice', cloud: true },
      { op: 'kKeepYear', year: 2021 },
    ],
  },
  {
    name: 'media-records',
    steps: [
      { op: 'aArchive', moments: j([
        { id: 'a1', createdAt: iso(T0 - DAY), updatedAt: iso(T0 - DAY), text: 'gut' },
        { id: 'a2', createdAt: iso(T0 - DAY), updatedAt: 'z' },
        { id: 'a3', createdAt: 'Wed, 21 Oct 2026 11:30:00 GMT' },
        { id: 'a4', createdAt: 'kaputt', updatedAt: '' },
        { id: 'a5', createdAt: 5, updatedAt: 7 },
        { id: 'a6', updatedAt: '2024-01-01', text: 'altes Datum' },
      ]) },
      { op: 'aRestore', itemId: 'ma-b1', text: j({ id: 'b1', createdAt: iso(T0), updatedAt: iso(T0) }) },
      { op: 'aRestore', itemId: 'ma-b2', text: j({ id: 'b3', updatedAt: iso(T0) }) },
      { op: 'aRestore', itemId: 'ma-', text: j({ id: '' }) },
      { op: 'aRestore', itemId: 'xy-b4', text: j({ id: 'b4', updatedAt: 'z' }) },
      { op: 'aRestore', itemId: 'ma-b5', text: j(['b5']) },
      { op: 'aRestore', itemId: 'ma-b6', text: j('b6') },
      { op: 'aRestore', itemId: 'ma-b7', text: 'null' },
      { op: 'aRestore', itemId: 'ma-b8', text: '{kaputt' },
      { op: 'aRestore', itemId: 'm', text: j({ id: '' }) },
      { op: 'mRestore', id: 'mm-1', dataUrl: 'data:video/mp4;base64,AAAA', updatedAt: iso(T0) },
      { op: 'mRestore', id: 'mm-2', dataUrl: 'data:image/jpeg;base64,BBBB', updatedAt: iso(T0) },
      { op: 'mRestore', id: 'mm-3', dataUrl: 'data:vide', updatedAt: iso(T0) },
      { op: 'mRestore', id: 'mm-4', dataUrl: '', updatedAt: iso(T0) },
      { op: 'mPut', media: j({ id: 'mm-5', kind: 'photo', dataUrl: '', inCloud: true, storedAt: iso(T0) }) },
      { op: 'mPut', media: j({ id: 'mm-6', kind: 'photo', dataUrl: 'data:image/png;base64,CC', inCloud: true, storedAt: iso(T0) }) },
      { op: 'mPut', media: j({ id: 'mm-7', kind: 'photo', dataUrl: 'data:image/png;base64,DD', inCloud: false, storedAt: iso(T0) }) },
      ...['mm-1', 'mm-2', 'mm-3', 'mm-4', 'mm-5', 'mm-6', 'mm-7', 'mm-none'].map((id) => ({ op: 'mRead', id })),
    ],
  },
];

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

export async function build() {
  const env = installEnv('circle-moment-records-vectors');
  // The moments database needs indexes and two kinds of stores — the smokes'
  // stand-in has them (`tests/harness/fake-indexeddb.mjs`).
  const hadIdb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { value: makeIndexedDB().indexedDB, configurable: true, writable: true });
  // Card 11 lives in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  try {
    const hidden = await import('../../../src/app/lib/moment-hidden');
    const otd = await import('../../../src/app/lib/moment-on-this-day');
    const recv = await import('../../../src/app/lib/moment-media-receive');
    const labels = await import('../../../src/app/lib/moment-labels');
    const keep = await import('../../../src/app/lib/moment-keep');
    const archive = await import('../../../src/app/lib/moment-archive');
    const media = await import('../../../src/app/lib/moment-media');
    const store = await import('../../../src/app/lib/local-store');
    const MINE = new Set([
      hidden.MOMENTS_HIDDEN_EVENT, otd.ON_THIS_DAY_EVENT, labels.MOMENT_LABELS_EVENT, keep.MOMENT_KEEP_EVENT,
      recv.MOMENT_VIDEO_CELLULAR_CHANGED_EVENT, media.MOMENT_MEDIA_STORED_EVENT,
    ]);
    const SWITCH: Record<string, [() => boolean, (on: boolean) => void]> = {
      videoCellular: [recv.loadVideoOnCellular, recv.saveVideoOnCellular],
      originalAlways: [recv.loadOriginalAlways, recv.saveOriginalAlways],
      keepSmallDefault: [recv.loadKeepSmallDefault, recv.saveKeepSmallDefault],
      sendPlaceDefault: [recv.loadSendPlaceDefault, recv.saveSendPlaceDefault],
      giveTags: [recv.loadGiveTags, recv.saveGiveTags],
      takeTags: [recv.loadTakeTags, recv.saveTakeTags],
    };

    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    // A text too long for the file stands as its length and SHA-256.
    const rec = (v: string | null) => (v !== null && v.length > 10_000 ? { length: v.length, sha256: sha256hex(utf8(v)) } : v);
    const committed = () => Object.fromEntries(KEYS.map((k) => [k, rec(localStorage.getItem(k))]));
    // What the app reads — a refused write lies on the shelf. Only where it differs.
    const shelved = () => Object.fromEntries(KEYS.filter((k) => store.readLocal(k) !== localStorage.getItem(k)).map((k) => [k, rec(store.readLocal(k))]));
    const text = (v: unknown) => (v === undefined ? null : rec(JSON.stringify(v)));
    const big = (s: unknown, step: Step) => (typeof s === 'string' ? s.replace('@BIG@', 'z'.repeat((step.big as number | undefined) ?? 0)) : s);
    const arg = (v: unknown, step: Step) => (v === null || v === undefined ? undefined : JSON.parse(big(v, step) as string));
    const deps = (cloud: boolean) => ({
      cloudReady: async () => cloud,
      ownIdsInCloud: async () => new Set<string>(),
      freeBytes: async () => null,
      now: () => clock,
    });
    const flags = async () => Object.fromEntries(await Promise.all(FLAGS.map(async (k) => [k, text(await media.readMomentMediaFlag(k)) ?? null])));
    const archived = async () => (await archive.readAllArchivedMoments()).map((m) => JSON.stringify(m));

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull(false);
      for (const k of FLAGS) await media.writeMomentMediaFlag(k, null);
      const out = [];
      let i = 0;
      for (const step of sc.steps) {
        clock = (step.now as number | undefined) ?? T0 + i * MIN;
        i += 1;
        events.length = 0;
        let ret: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, big(step.value, step) as string);
              ret = undefined;
              break;
            case 'full': setFull(step.on as boolean); ret = undefined; break;
            case 'flag': await media.writeMomentMediaFlag(step.key as string, step.value); ret = undefined; break;
            case 'hLoad': ret = hidden.loadMomentsHidden(); break;
            case 'hPerson': ret = hidden.hideMomentPerson(arg(step.person, step)); break;
            case 'hPeriod': ret = hidden.hideMomentPeriod(arg(step.a, step), arg(step.b, step)); break;
            case 'hShowPerson': ret = hidden.showMomentPerson(arg(step.deviceId, step)); break;
            case 'hShowPeriod': ret = hidden.showMomentPeriod(arg(step.period, step)); break;
            case 'oOn': ret = otd.loadOnThisDayOn(); break;
            case 'oSetOn': ret = otd.saveOnThisDayOn(step.on as boolean); break;
            case 'oHidden': ret = otd.loadOnThisDayHidden(); break;
            case 'oHide': ret = otd.hideOnThisDay(arg(step.entry, step)); break;
            case 'oShow': ret = otd.showOnThisDayAgain(arg(step.entry, step)); break;
            case 'sLoad': ret = SWITCH[step.name as string][0](); break;
            case 'sSave': ret = SWITCH[step.name as string][1](step.on as boolean); break;
            case 'lState': ret = labels.loadMomentLabelsState(); break;
            case 'lTag': ret = labels.addMomentTag(arg(step.ids, step), big(step.tag, step) as string); break;
            case 'lUntag': ret = labels.removeMomentTag(step.momentId as string, step.tag as string); break;
            case 'lAlbum': {
              const now = step.now === undefined ? undefined : new Date(step.now === 'invalid' ? NaN : (step.now as number));
              ret = labels.createMomentAlbum(step.name as string, arg(step.ids, step), now);
              break;
            }
            case 'lPerson': ret = labels.addMomentPerson(step.momentId as string, arg(step.person, step)); break;
            case 'lUnperson': ret = labels.removeMomentPerson(step.momentId as string, arg(step.person, step)); break;
            case 'lNew': ret = labels.setNewMomentLabels(step.momentId as string, arg(step.input, step)); break;
            case 'kRule': ret = keep.loadMomentKeepRule(); break;
            case 'kSave': ret = keep.saveMomentKeepRule(arg(step.rule, step)); await new Promise((r) => setTimeout(r, 0)); break;
            case 'kActs': ret = keep.momentKeepRuleActs(arg(step.rule, step)); break;
            case 'kDue': {
              const free = step.free === 'NaN' ? NaN : (step.free as number | null);
              ret = keep.dueMomentMedia(arg(step.candidates, step), arg(step.rule, step), step.now as number, free);
              break;
            }
            case 'kNotice': ret = await keep.readMomentKeepNotice(deps(step.cloud as boolean)); break;
            case 'kKeepYear': ret = await keep.keepMomentKeepYear(step.year as number, deps(true)); break;
            case 'kStop': ret = await keep.stopMomentKeepRound(deps(true)); break;
            case 'aArchive': ret = await archive.archiveMoments(arg(step.moments, step)); break;
            case 'aRestore': {
              const blob = new Blob([step.text as string]);
              ret = await archive.momentArchiveBinarySource().write({ id: step.itemId as string, updatedAt: iso(clock), kind: 'file' }, blob);
              break;
            }
            case 'mRestore': {
              const blob = new Blob([step.dataUrl as string]);
              ret = await media.momentMediaBinarySource().write({ id: step.id as string, updatedAt: step.updatedAt as string, kind: 'photo' }, blob);
              ret = await media.getMomentMedia(step.id as string);
              break;
            }
            case 'mPut': ret = await media.putMomentMedia(arg(step.media, step)); break;
            case 'mRead': {
              const blob = await media.momentMediaBinarySource().read(step.id as string);
              ret = blob === null ? null : await blob.text();
              break;
            }
            default: throw new Error(`circle-moment-records vectors: no op ${step.op}`);
          }
          ret = text(ret);
        } catch (e) {
          if (e instanceof Error && e.message.startsWith('circle-moment-records vectors:')) throw e;
          ret = { throws: (e as Error).name };
        }
        const mine = events.filter((t) => MINE.has(t));
        const after: Record<string, unknown> = { store: committed(), shelf: shelved() };
        if (sc.name.startsWith('keep')) after.flags = await flags();
        if (sc.name === 'media-records') after.archive = await archived();
        out.push({ ...step, now: clock, ret, events: mine, after });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    setFull(false);
    localStorage.clear();
    clock = T0;
    return {
      about: 'Moment records of this device (card 11 11.8, 4000a): hidden, on this day, switches, labels, keep rule and round, archive and media record rules',
      scenarios,
    };
  } finally {
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    restoreClock();
    if (hadIdb) Object.defineProperty(globalThis, 'indexedDB', hadIdb);
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('circle-moment-records: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown; after: { shelf: Record<string, unknown> } }[];
  if (!steps.some((s) => typeof s.ret === 'object' && s.ret !== null && 'throws' in s.ret)) problems.push('circle-moment-records: no step makes the code throw');
  if (!steps.some((s) => Object.keys(s.after.shelf).length > 0)) problems.push('circle-moment-records: no write lies on the shelf');
  if (!steps.some((s) => s.op === 'lState' && typeof s.ret === 'string' && s.ret.includes('takenAt'))) problems.push('circle-moment-records: no capture time is kept');
  if (!steps.some((s) => s.op === 'kDue' && s.ret !== '[]')) problems.push('circle-moment-records: nothing is ever due');
  return problems;
}
