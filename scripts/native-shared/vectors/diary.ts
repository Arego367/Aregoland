/**
 * Diary vectors (N2, 3642y; card 12): the private diary as the web app keeps
 * it, written by the web app's own functions —
 *
 *   * the entries `aregoland_diary_entries` after every writer, step by step:
 *     saving (new, edited, a title, a name-only place, answers, the day of the
 *     entry in the device's zone), deleting, entries from an own device (LWW
 *     over `updatedAt`), a removal from an own device, broken stored entries
 *     (the normaliser), a store that refuses — and what every step sends to
 *     the own devices (`sync_change` events, member order kept as text);
 *   * the look back „An diesem Tag" and the mood week over the entries;
 *   * the own daily questions `aregoland_diary_settings` (max 5, refused and
 *     shelved writes, a value from an own device);
 *   * the media wants `aregoland_diary_media_wants` (asked for missing media
 *     of arriving entries, answered with real bytes only, withdrawn when the
 *     bytes lie here or the entry is gone), bytes arriving from own devices
 *     and from the own cloud, the orphan sweep;
 *   * the sealed at-rest record of a diary medium in IndexedDB (3406) with
 *     the at-rest key, so the core opens and seals the same record.
 *
 * The device's zone is Europe/Berlin while this runs (entries saved near
 * midnight fall on the local day, not the UTC day); every step records the
 * zone offsets of the instants involved (`zone`), as the web hands them to
 * the core. Objects whose member order the app keeps are recorded as TEXT.
 *
 * Since 3642y these functions are adapters over the core, so writing this
 * file runs the core — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep (`core/tests/vectors_diary.rs`).
 */
import { createHash } from 'node:crypto';
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = FIXED_NOW; // 2026-10-21T12:00:00Z — 14:00 in Berlin (CEST)
const iso = (ms: number) => new Date(ms).toISOString();

const ENTRIES = 'aregoland_diary_entries';
const SETTINGS = 'aregoland_diary_settings';
const WANTS = 'aregoland_diary_media_wants';
const KEYS = [ENTRIES, SETTINGS, WANTS] as const;

type Step = Record<string, unknown> & { op: string; now: number };
interface Scenario { name: string; steps: Step[] }

const OLD = '2026-01-01T00:00:00.000Z';
const entry = (over: Record<string, unknown>) => ({
  id: 'e', date: '2026-10-01', text: '', mood: null, photos: [], voices: [], createdAt: OLD, updatedAt: OLD, ...over,
});
const J = (v: unknown) => JSON.stringify(v);
/** Stands for 600 KiB of `x` (too large for the store's shelf); expanded where a step runs. */
const BIG = '@BIG@';
const expand = <T,>(v: T): T => (typeof v === 'string' ? (v.replace(BIG, 'x'.repeat(600 * 1024)) as T) : v);
const PHOTO = 'data:image/jpeg;base64,/9j/AAEC';
const VOICE = 'data:audio/webm;base64,GkXfo0AB';

const SCENARIOS: Scenario[] = [
  {
    name: 'write-and-read',
    steps: [
      { op: 'load', now: T0 },
      { op: 'save', now: T0 + MIN, input: J({ text: 'Erster Eintrag', mood: 4 }) },
      // A title with spaces around it (kept trimmed), a name-only place (the
      // coordinates the caller sends are dropped), answers in the caller's
      // order with integer keys, a day of its own.
      { op: 'save', now: T0 + 2 * MIN, input: J({ text: '  ', mood: null, title: '  Titel  ', date: '2025-10-21', photos: ['p1'], voices: ['v1'], place: { name: 'Garten', lat: 1.5, lon: 2 }, answers: { q2: 'b', q1: 'a', 10: 'x', 2: 'y' } }) },
      { op: 'saveLast', now: T0 + 3 * MIN, input: J({ text: 'Geändert', mood: 5, answers: {} }) },
      // An id that is not there: a new entry under a new id.
      { op: 'save', now: T0 + 4 * MIN, input: J({ id: 'gibt-es-nicht', text: 'x', mood: 2, title: '   ' }) },
      { op: 'save', now: T0 + 5 * MIN, input: J({ id: '', text: 'leer', mood: 1, photos: [], voices: [] }) },
      // 22:30 UTC is 00:30 the next day in Berlin: the entry's day is the local one.
      { op: 'save', now: Date.UTC(2026, 9, 21, 22, 30), input: J({ text: 'nach Mitternacht', mood: 3 }) },
      { op: 'save', now: Date.UTC(2026, 9, 21, 22, 31), input: J({ text: 'früher', mood: 4, date: '2024-10-22' }) },
      { op: 'save', now: Date.UTC(2026, 9, 21, 22, 32), input: J({ text: 'vorletztes Jahr', mood: 1, date: '2023-10-22', place: { name: '' } }) },
      { op: 'load', now: Date.UTC(2026, 9, 21, 23, 0) },
      { op: 'onThisDay', now: Date.UTC(2026, 9, 21, 23, 0), at: Date.UTC(2026, 9, 21, 23, 0) },
      { op: 'onThisDay', now: Date.UTC(2026, 9, 21, 23, 0), at: Date.UTC(2026, 9, 21, 12, 0) },
      { op: 'moodWeek', now: Date.UTC(2026, 9, 21, 23, 0), at: Date.UTC(2026, 9, 21, 23, 0) },
      { op: 'moodWeek', now: Date.UTC(2026, 9, 21, 23, 0), at: Date.UTC(2026, 9, 27, 12, 0) },
      { op: 'delete', now: T0 + DAY, id: 'nope' },
      { op: 'deleteIndex', now: T0 + DAY + MIN, index: 0 },
    ],
  },
  {
    name: 'stored-entries-normalised',
    steps: [
      {
        op: 'raw', now: T0, key: ENTRIES, value: J([
          { id: 'no-date', text: 'a', mood: 3, photos: [], voices: [], createdAt: '2026-03-04T23:30:00.000Z', updatedAt: '2026-03-04T23:30:00.000Z' },
          { id: 'bad-date', date: 'gestern', text: 'b', mood: 9, createdAt: '2026-05-06T10:00:00.000Z', updatedAt: '2026-05-06T10:00:00.000Z' },
          { text: 'no id' },
          { id: '', text: 'empty id' },
          null, 7, 'text', [1],
          { id: 'ok', date: '2026-07-08', text: 5, mood: null, photos: ['p', 7, '', null], voices: null, createdAt: OLD, updatedAt: OLD },
          { id: 'odd', date: '2026-13-45', title: '   ', text: 'c', mood: 2.5, place: { name: 'Haus', lat: '52', lon: 13 }, answers: { b: 'B', a: 1, 3: 'drei', 1: 'eins' }, createdAt: 'kaputt' },
          { id: 'odd2', date: ' 2026-07-08', title: '﻿T', mood: 4.0, place: { lat: 1, lon: 2 }, answers: ['x'], createdAt: '2026-08-01', updatedAt: 5 },
          { id: 'odd3', date: '2026-07-08\n', mood: '4', place: 'Berlin', answers: { x: 'y' }, photos: 'p', updatedAt: '2026-08-02T00:00:00Z', createdAt: '2026-02-30T10:00:00.000Z' },
          { id: 'dup', id2: 1, text: 'erst', createdAt: '2026-06-01T12:00:00+02:00', updatedAt: '2026-06-01T12:00:00+02:00' },
        ]),
      },
      { op: 'load', now: T0 },
      { op: 'state', now: T0 },
      // The normaliser as exported, on single values.
      ...[
        'null', '7', '"x"', '[]', '{}', '{"id":""}', '{"id":5}',
        J({ id: 'n1', createdAt: '2026-01-15T23:30:00.000Z' }),
        J({ id: 'n2', createdAt: '2026-07-15T22:30:00.000Z', updatedAt: '2026-07-16T00:00:00.000Z' }),
        J({ id: 'n3', createdAt: '2026-03-04T23:30:00', mood: 5, title: 'a', text: 't' }),
        J({ id: 'n4', createdAt: '2026-03-04', date: '' }),
        J({ id: 'n5', place: { name: 'X', lat: 1 }, answers: {}, photos: [], voices: ['v', 'v'] }),
      ].map((raw) => ({ op: 'normalize', now: T0, raw })),
      // A raw duplicate member and a place with coordinates, as JSON.parse reads them.
      { op: 'raw', now: T0, key: ENTRIES, value: '[{"id":"a","id":"b","date":"2026-01-02","text":"t","place":{"name":"P","lat":52.52,"lon":-13.4,"x":1},"answers":{"z":"1","10":"2","y":"3"},"createdAt":"2026-01-02T00:00:00.000Z","updatedAt":"2026-01-02T00:00:00.000Z"}]' },
      { op: 'load', now: T0 },
      { op: 'save', now: T0 + MIN, input: J({ id: 'b', text: 'neu', mood: 5, place: { name: 'P', lat: 52.52, lon: -13.4 } }) },
      { op: 'raw', now: T0, key: ENTRIES, value: '{kaputt' },
      { op: 'load', now: T0 },
      { op: 'save', now: T0 + 2 * MIN, input: J({ text: 'nach kaputt', mood: null }) },
      { op: 'raw', now: T0, key: ENTRIES, value: '{"id":"x"}' },
      { op: 'load', now: T0 },
      { op: 'raw', now: T0, key: ENTRIES, value: null },
      { op: 'load', now: T0 },
    ],
  },
  {
    name: 'from-own-devices',
    steps: [
      { op: 'incoming', now: T0, entry: J(entry({ id: 'r1', text: 'fern', updatedAt: '2026-10-20T10:00:00.000Z' })) },
      { op: 'incoming', now: T0 + MIN, entry: J(entry({ id: 'r1', text: 'älter', updatedAt: '2026-10-19T10:00:00.000Z' })) },
      { op: 'incoming', now: T0 + 2 * MIN, entry: J(entry({ id: 'r1', text: 'gleich', updatedAt: '2026-10-20T10:00:00.000Z' })) },
      { op: 'incoming', now: T0 + 3 * MIN, entry: J(entry({ id: 'r1', text: 'neuer', updatedAt: '2026-10-20T11:00:00.000Z', title: 'T', answers: { q: 'a' } })) },
      { op: 'incoming', now: T0 + 4 * MIN, entry: J(entry({ id: 'r1', text: 'kaputt', updatedAt: 'kaputt' })) },
      { op: 'incoming', now: T0 + 5 * MIN, entry: J({ id: 'r2', text: 'ohne Tag', createdAt: '2026-02-03T23:15:00.000Z', updatedAt: '2026-02-03T23:15:00.000Z' }) },
      { op: 'incoming', now: T0 + 6 * MIN, entry: J({ text: 'ohne id' }) },
      { op: 'incoming', now: T0 + 7 * MIN, entry: 'null' },
      { op: 'incoming', now: T0 + 8 * MIN, entry: J({ id: 'r3', text: 'ohne Stempel' }) },
      { op: 'incoming', now: T0 + 9 * MIN, entry: J({ id: 'r3', text: 'mit Stempel', updatedAt: '2026-10-21T00:00:00.000Z' }) },
      { op: 'raw', now: T0, key: ENTRIES, value: J([entry({ id: 'r4', updatedAt: 'kaputt' })]) },
      { op: 'incoming', now: T0 + 10 * MIN, entry: J(entry({ id: 'r4', text: 'gegen kaputt', updatedAt: '2026-10-21T00:00:00.000Z' })) },
      { op: 'incoming', now: T0 + 11 * MIN, entry: J(entry({ id: 'r4', text: 'kaputt gegen gut', updatedAt: 'auch kaputt' })) },
      { op: 'remove', now: T0 + 12 * MIN, id: 'r4' },
      { op: 'remove', now: T0 + 13 * MIN, id: 'r4' },
      { op: 'load', now: T0 + 14 * MIN },
    ],
  },
  {
    name: 'store-refuses',
    steps: [
      { op: 'save', now: T0, input: J({ text: 'liegt', mood: 3 }) },
      { op: 'full', now: T0, keys: [ENTRIES, WANTS] },
      { op: 'save', now: T0 + MIN, input: J({ text: 'abgelehnt, auf dem Brett', mood: 2 }) },
      { op: 'load', now: T0 + MIN },
      { op: 'deleteIndex', now: T0 + 2 * MIN, index: 0 },
      { op: 'incoming', now: T0 + 3 * MIN, entry: J(entry({ id: 'f1', updatedAt: '2026-10-21T00:00:00.000Z' })) },
      // Too large for the shelf: it lies nowhere.
      { op: 'save', now: T0 + 4 * MIN, input: J({ text: BIG, mood: null }) },
      { op: 'load', now: T0 + 4 * MIN },
      { op: 'full', now: T0 + 5 * MIN, keys: [] },
      { op: 'save', now: T0 + 6 * MIN, input: J({ text: 'wieder Platz', mood: 5 }) },
      { op: 'load', now: T0 + 6 * MIN },
    ],
  },
  {
    name: 'daily-questions',
    steps: [
      { op: 'settings', now: T0 },
      { op: 'qEnabled', now: T0 + MIN, on: true },
      { op: 'qAdd', now: T0 + 2 * MIN, text: '  Wofür bin ich dankbar?  ' },
      { op: 'qAdd', now: T0 + 3 * MIN, text: '   ' },
      { op: 'qAdd', now: T0 + 4 * MIN, text: 'Zwei' },
      { op: 'qAdd', now: T0 + 5 * MIN, text: 'Drei' },
      { op: 'qAdd', now: T0 + 6 * MIN, text: 'Vier' },
      { op: 'qAdd', now: T0 + 7 * MIN, text: 'Fünf' },
      // The sixth: no new question, but the stamp moves and the value is written.
      { op: 'qAdd', now: T0 + 8 * MIN, text: 'Sechs' },
      { op: 'qUpdateIndex', now: T0 + 9 * MIN, index: 1, text: ' Zwei, neu ' },
      { op: 'qUpdate', now: T0 + 10 * MIN, id: 'gibt-es-nicht', text: 'egal' },
      { op: 'qUpdate', now: T0 + 11 * MIN, id: 'gibt-es-nicht', text: ' ' },
      { op: 'qRemoveIndex', now: T0 + 12 * MIN, index: 0 },
      { op: 'qRemove', now: T0 + 13 * MIN, id: 'gibt-es-nicht' },
      { op: 'qEnabled', now: T0 + 14 * MIN, on: false },
      { op: 'raw', now: T0, key: SETTINGS, value: '{"questionsEnabled":"ja","questions":[{"id":"a","text":"A","extra":1},{"id":2,"text":"x"},null,{"text":"t","id":"b"},{"id":"c","text":"C"},{"id":"d","text":"D"},{"id":"e","text":"E"},{"id":"f","text":"F"}],"updatedAt":7}' },
      { op: 'settings', now: T0 },
      { op: 'qAdd', now: T0 + 15 * MIN, text: 'Voll' },
      { op: 'raw', now: T0, key: SETTINGS, value: '{"questionsEnabled":true,"questions":{"a":1}}' },
      { op: 'settings', now: T0 },
      { op: 'qRemove', now: T0 + 16 * MIN, id: 'a' },
      { op: 'raw', now: T0, key: SETTINGS, value: 'kaputt' },
      { op: 'settings', now: T0 },
      { op: 'raw', now: T0, key: SETTINGS, value: '[1,2]' },
      { op: 'settings', now: T0 },
      { op: 'qEnabled', now: T0 + 17 * MIN, on: true },
      { op: 'raw', now: T0, key: SETTINGS, value: null },
      // A value from an own device (through the sync engine's value pot).
      { op: 'qIncoming', now: T0 + 18 * MIN, item: J({ value: { questionsEnabled: true, questions: [{ text: 'T', id: 'x', y: 1 }, 'kaputt'], updatedAt: '2030-01-01T00:00:00.000Z' }, updatedAt: '2030-01-01T00:00:00.000Z' }) },
      { op: 'qIncoming', now: T0 + 19 * MIN, item: J({ value: { questionsEnabled: 1, questions: 'x' }, updatedAt: '2030-01-02T00:00:00.000Z' }) },
      { op: 'qIncoming', now: T0 + 20 * MIN, item: J({ value: 'kein Objekt', updatedAt: '2030-01-03T00:00:00.000Z' }) },
      { op: 'settings', now: T0 + 21 * MIN },
      // The store refuses: shelved (true, shown) or nowhere (false, not shown).
      { op: 'full', now: T0 + 22 * MIN, keys: [SETTINGS] },
      { op: 'qEnabled', now: T0 + 22 * MIN, on: false },
      { op: 'settings', now: T0 + 22 * MIN },
      { op: 'qAdd', now: T0 + 23 * MIN, text: BIG },
      { op: 'settings', now: T0 + 23 * MIN },
      { op: 'qIncoming', now: T0 + 24 * MIN, item: J({ value: { questionsEnabled: true, questions: [{ id: 'g', text: BIG }], updatedAt: '2030-02-01T00:00:00.000Z' }, updatedAt: '2030-02-01T00:00:00.000Z' }) },
      { op: 'settings', now: T0 + 24 * MIN },
      { op: 'full', now: T0 + 25 * MIN, keys: [] },
      { op: 'settings', now: T0 + 25 * MIN },
    ],
  },
  {
    name: 'media-between-own-devices',
    steps: [
      { op: 'media', now: T0, id: 'have', kind: 'photo', dataUrl: PHOTO },
      { op: 'media', now: T0, id: 'mirror', kind: 'photo', dataUrl: '', preview: 'data:image/jpeg;base64,mini' },
      { op: 'media', now: T0, id: 'shell', kind: 'photo', dataUrl: '' },
      // Entries arrive (through the sync engine): wants for what is missing here.
      { op: 'stateEntries', now: T0 + MIN, items: J([
        entry({ id: 'm1', photos: ['have', 'miss1', 'miss1'], voices: ['vmiss'], updatedAt: '2026-10-21T00:00:00.000Z' }),
        entry({ id: 'm2', photos: ['miss2', 'mirror', 'shell'], voices: [], updatedAt: '2026-10-21T00:00:00.000Z' }),
      ]) },
      { op: 'stateEntries', now: T0 + 2 * MIN, items: J([entry({ id: 'm3', photos: ['miss1'], updatedAt: '2026-10-21T00:00:00.000Z' })]) },
      // Bytes from an own device: not a DataURL → refused, the want stays.
      { op: 'stateMedia', now: T0 + 3 * MIN, items: J([{ id: 'miss1', kind: 'photo', dataUrl: '', updatedAt: OLD }, { id: 'miss1', kind: 'photo', dataUrl: 'https://x', updatedAt: OLD }, { id: 'miss1', kind: 'photo', dataUrl: 5, updatedAt: OLD }]) },
      { op: 'stateMedia', now: T0 + 4 * MIN, items: J([{ id: 'miss1', kind: 'photo', dataUrl: PHOTO, updatedAt: OLD }, { id: 'vmiss', kind: 'voice', dataUrl: VOICE, updatedAt: OLD }, { id: 'miss2', kind: 'irgendwas', dataUrl: PHOTO, updatedAt: OLD }]) },
      // Something viewable already lies here: kept, the want is answered.
      { op: 'stateMedia', now: T0 + 5 * MIN, items: J([{ id: 'mirror', kind: 'photo', dataUrl: PHOTO, updatedAt: OLD }]) },
      // Bytes nobody's entry refers to: not stored, a want is withdrawn.
      { op: 'stateWants', now: T0 + 6 * MIN, items: J([{ id: 'orphan', updatedAt: '2026-10-20T00:00:00.000Z' }]) },
      { op: 'stateMedia', now: T0 + 7 * MIN, items: J([{ id: 'orphan', kind: 'photo', dataUrl: PHOTO, updatedAt: OLD }]) },
      // Wants from an own device: answered with real bytes only; a known want is answered again.
      { op: 'stateWants', now: T0 + 8 * MIN, items: J([{ id: 'have', updatedAt: '2026-10-21T00:00:00.000Z' }, { id: 'shell', updatedAt: '2026-10-21T00:00:00.000Z' }, { id: 'nowhere' }, { id: 'n2', updatedAt: 17 }]) },
      { op: 'stateWants', now: T0 + 9 * MIN, items: J([{ id: 'have', updatedAt: '2026-10-21T00:00:00.000Z' }]) },
      { op: 'state', now: T0 + 9 * MIN },
      // A want withdrawn on an own device (through the sync engine).
      { op: 'stateRemoveWants', now: T0 + 9 * MIN, items: J([{ id: 'n2', at: T0 + 9 * MIN }, { id: 'gibt-es-nicht', at: T0 + 9 * MIN }]) },
      // Deleting an entry withdraws the wants of media no other entry names.
      { op: 'stateEntries', now: T0 + 10 * MIN, items: J([entry({ id: 'm4', photos: ['m4a', 'm4b'], updatedAt: '2026-10-21T00:00:00.000Z' }), entry({ id: 'm5', photos: ['m4b'], updatedAt: '2026-10-21T00:00:00.000Z' })]) },
      { op: 'delete', now: T0 + 11 * MIN, id: 'm4' },
      { op: 'remove', now: T0 + 12 * MIN, id: 'm5' },
      { op: 'remove', now: T0 + 13 * MIN, id: 'm1' },
      // The own cloud: a find lands like bytes from an own device.
      { op: 'cloud', now: T0 + 14 * MIN, id: 'miss2', kind: 'photo', answer: 'not-a-data-url' },
      { op: 'cloud', now: T0 + 15 * MIN, id: 'c1', kind: 'voice', answer: null },
      { op: 'cloud', now: T0 + 16 * MIN, id: 'c1', kind: 'voice', answer: VOICE },
      { op: 'cloud', now: T0 + 17 * MIN, id: 'have', kind: 'photo', answer: PHOTO },
      // A refused want write: no want, nothing sent.
      { op: 'full', now: T0 + 18 * MIN, keys: [WANTS] },
      { op: 'stateEntries', now: T0 + 18 * MIN, items: J([entry({ id: 'm6', photos: ['m6a'], updatedAt: '2026-10-21T00:00:00.000Z' })]) },
      { op: 'stateWants', now: T0 + 19 * MIN, items: J([{ id: 'w-full', updatedAt: '2026-10-21T00:00:00.000Z' }]) },
      { op: 'full', now: T0 + 20 * MIN, keys: [] },
      // A broken want list: a `null` want throws where the web read `w.id`.
      { op: 'raw', now: T0 + 21 * MIN, key: WANTS, value: '[{"id":"a","updatedAt":"x"},7,"s"]' },
      { op: 'stateEntries', now: T0 + 21 * MIN, items: J([entry({ id: 'm7', photos: ['m7a', 'a'], updatedAt: '2026-10-21T00:00:00.000Z' })]) },
      { op: 'raw', now: T0 + 22 * MIN, key: WANTS, value: 'kaputt' },
      { op: 'stateWants', now: T0 + 22 * MIN, items: J([{ id: 'nach-kaputt', updatedAt: '2026-10-21T00:00:00.000Z' }]) },
    ],
  },
  {
    name: 'orphan-sweep',
    steps: [
      { op: 'raw', now: T0, key: ENTRIES, value: J([entry({ id: 'e1', photos: ['ref'], voices: ['vref'] })]) },
      { op: 'media', now: T0, id: 'ref', kind: 'photo', dataUrl: PHOTO, storedAt: OLD },
      { op: 'media', now: T0, id: 'vref', kind: 'voice', dataUrl: VOICE, storedAt: OLD },
      { op: 'media', now: T0, id: 'orphan', kind: 'photo', dataUrl: PHOTO, storedAt: OLD },
      { op: 'media', now: T0, id: 'fresh', kind: 'photo', dataUrl: PHOTO, storedAt: iso(T0 - HOUR) },
      { op: 'media', now: T0, id: 'edge', kind: 'photo', dataUrl: PHOTO, storedAt: iso(T0 - DAY) },
      { op: 'media', now: T0, id: 'draft', kind: 'photo', dataUrl: PHOTO, storedAt: OLD },
      { op: 'media', now: T0, id: 'nostamp', kind: 'photo', dataUrl: PHOTO, storedAt: 'kaputt' },
      { op: 'raw', now: T0, key: WANTS, value: J([{ id: 'ref', updatedAt: OLD }, { id: 'gone-old', updatedAt: OLD }, { id: 'gone-new', updatedAt: iso(T0 - DAY) }, { id: 'gone-edge', updatedAt: iso(T0 - 7 * DAY) }, { id: 'gone-bad', updatedAt: 'kaputt' }, { id: 'draft', updatedAt: OLD }]) },
      { op: 'sweep', now: T0, keep: ['draft'], at: T0 },
      { op: 'sweep', now: T0, keep: [], at: T0 + 2 * DAY },
      { op: 'raw', now: T0, key: ENTRIES, value: '{kaputt' },
      { op: 'media', now: T0, id: 'kept', kind: 'photo', dataUrl: PHOTO, storedAt: OLD },
      { op: 'sweep', now: T0, keep: [], at: T0 },
      { op: 'raw', now: T0, key: ENTRIES, value: J({ e1: { id: 'e1', photos: ['kept'] } }) },
      { op: 'sweep', now: T0, keep: [], at: T0 },
      { op: 'raw', now: T0, key: ENTRIES, value: J([{ date: '2026-10-01', photos: ['kept'] }]) },
      { op: 'sweep', now: T0, keep: [], at: T0 },
      { op: 'raw', now: T0, key: ENTRIES, value: J([entry({ id: 'e2', photos: ['kept'] })]) },
      { op: 'sweepLocked', now: T0, keep: [], at: T0 },
      { op: 'sweep', now: T0, keep: [], at: T0 },
      { op: 'raw', now: T0, key: ENTRIES, value: '[]' },
      { op: 'raw', now: T0, key: WANTS, value: '[{"id":"x","updatedAt":"2020-01-01T00:00:00.000Z"},null]' },
      { op: 'sweep', now: T0, keep: [], at: T0 },
      { op: 'raw', now: T0, key: WANTS, value: null },
      { op: 'sweep', now: T0, keep: [], at: T0 },
    ],
  },
];

/** DataURLs the binary source's `write` restores, and the kind it reads from each. */
const RESTORED = [PHOTO, VOICE, 'data:audio', 'data:Audio/x', 'data:video/webm;base64,AA', 'nicht-data', ''];

// ── the clock ───────────────────────────────────────────────────────────────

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

// ── IndexedDB: the subset diary-media.ts, media-at-rest.ts and the local store's shelf use ──

interface FakeStore { keyPath: string | null; rows: Map<unknown, unknown>; indexes: Map<string, string> }

function makeIdb() {
  const dbs = new Map<string, { version: number; stores: Map<string, FakeStore> }>();
  const req = (run: () => unknown) => {
    const r: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      try { r.result = run(); (r.onsuccess as (() => void) | null)?.(); } catch (e) { r.error = e; (r.onerror as (() => void) | null)?.(); }
    });
    return r;
  };
  const cmp = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
  const makeDb = (name: string) => {
    const entry = dbs.get(name)!;
    const db: Record<string, unknown> = {
      objectStoreNames: { contains: (n: string) => entry.stores.has(n) },
      createObjectStore(n: string, opts?: { keyPath?: string }) {
        const def: FakeStore = { keyPath: opts?.keyPath ?? null, rows: new Map(), indexes: new Map() };
        entry.stores.set(n, def);
        return storeFace(def, null);
      },
      close() { /* nothing */ },
      onversionchange: null,
      transaction(_names: unknown, mode?: string) {
        const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null, error: null };
        let wrote = false;
        tx.objectStore = (n: string) => {
          const def = entry.stores.get(n);
          if (!def) throw new Error(`fake-idb: no store ${n}`);
          return storeFace(def, () => { wrote = true; });
        };
        setTimeout(() => {
          void mode;
          void wrote;
          (tx.oncomplete as (() => void) | null)?.();
        }, 0);
        return tx;
      },
    };
    return db;
  };
  const storeFace = (def: FakeStore, wrote: (() => void) | null) => {
    const keyOf = (v: unknown, k?: unknown) => (k !== undefined ? k : def.keyPath ? (v as Record<string, unknown>)[def.keyPath] : undefined);
    return {
      indexNames: { contains: (n: string) => def.indexes.has(n) },
      createIndex(n: string, kp: string) { def.indexes.set(n, kp); },
      get: (k: unknown) => req(() => def.rows.get(k)),
      getKey: (k: unknown) => req(() => (def.rows.has(k) ? k : undefined)),
      put: (v: unknown, k?: unknown) => { wrote?.(); return req(() => { def.rows.set(keyOf(v, k), v); return keyOf(v, k); }); },
      delete: (k: unknown) => { wrote?.(); return req(() => { def.rows.delete(k); }); },
      clear: () => { wrote?.(); return req(() => { def.rows.clear(); }); },
      index: (n: string) => {
        const kp = def.indexes.get(n)!;
        return {
          openKeyCursor: () => {
            const list = [...def.rows.entries()].map(([pk, v]) => ({ pk, key: (v as Record<string, unknown>)[kp] }))
              .sort((a, b) => cmp(a.key, b.key) || cmp(a.pk, b.pk));
            const r: Record<string, unknown> = { result: null, onsuccess: null, onerror: null };
            let i = 0;
            const step = () => queueMicrotask(() => {
              const row = list[i++];
              r.result = row ? { primaryKey: row.pk, key: row.key, continue: step } : null;
              (r.onsuccess as (() => void) | null)?.();
            });
            step();
            return r;
          },
        };
      },
    };
  };
  const idb = {
    open(name: string, version = 1) {
      const r: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null, transaction: null };
      queueMicrotask(() => {
        // 4617: the catch-up shelf's disk copy is refused, as in `env.ts`.
        if (name === 'aregoland-local-shelf') { r.error = new Error('blocked'); (r.onerror as (() => void) | null)?.(); return; }
        let entry = dbs.get(name);
        const upgrade = !entry || entry.version < version;
        if (!entry) { entry = { version, stores: new Map() }; dbs.set(name, entry); }
        if (upgrade) entry.version = version;
        r.result = makeDb(name);
        r.transaction = { objectStore: (n: string) => storeFace(entry!.stores.get(n)!, null) };
        if (upgrade) (r.onupgradeneeded as (() => void) | null)?.();
        (r.onsuccess as (() => void) | null)?.();
      });
      return r;
    },
  };
  return { idb, rows: (db: string, store: string) => dbs.get(db)?.stores.get(store)?.rows ?? new Map() };
}

const settle = () => new Promise((r) => setTimeout(r, 80));

/** `[instant, getTimezoneOffset()]` for every instant `Date.parse` reads in the texts, and `extra`. */
function zoneOf(texts: Array<string | null>, extra: number[]): [number, number][] {
  const seen = new Set<number>(extra);
  for (const t of texts) {
    if (!t) continue;
    for (const m of t.matchAll(/"createdAt":"((?:[^"\\]|\\.)*)"/g)) {
      const ms = Date.parse(JSON.parse(`"${m[1]}"`));
      if (Number.isFinite(ms)) seen.add(ms);
    }
  }
  return [...seen].sort((a, b) => a - b).map((ms) => [ms, new Date(ms).getTimezoneOffset()]);
}

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('diary-vectors-3642y');
  // Card 12 lives in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const fake = makeIdb();
  const saved: Array<[string, PropertyDescriptor | undefined]> = ['indexedDB', 'addEventListener', 'removeEventListener', 'dispatchEvent'].map((k) => [k, Object.getOwnPropertyDescriptor(g, k)]);
  const target = new EventTarget();
  const events: string[] = [];
  const def = (k: string, v: unknown) => Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
  def('indexedDB', fake.idb);
  def('addEventListener', target.addEventListener.bind(target));
  def('removeEventListener', target.removeEventListener.bind(target));
  // The diary's own event and the store's refusal notice; the store's change
  // notice also follows the sync history's timed write, which is no diary matter.
  def('dispatchEvent', (e: Event) => { if (e.type !== 'aregoland-local-store-changed') events.push(e.type); return target.dispatchEvent(e); });
  const realSet = Storage.prototype.setItem;
  const realGet = Storage.prototype.getItem;
  try {
    const diary = await import('../../../src/app/lib/diary');
    const media = await import('../../../src/app/lib/diary-media');
    const store = await import('../../../src/app/lib/local-store');
    const engine = await import('../../../src/app/lib/sync-engine');
    const ds = await import('../../../src/app/lib/device-sync');
    const { encodeIdbValue } = await import('../../../src/app/lib/native/idb-mirror');

    const sent: unknown[] = [];
    ds.getDeviceSync().onBroadcast((ev) => {
      const e = ev as unknown as Record<string, unknown>;
      if (e.type !== 'sync_change') return;
      sent.push({ pot: e.pot, op: e.op, id: e.id, item: e.item === undefined ? null : JSON.stringify(e.item), updatedAt: e.updatedAt });
    });
    engine.initSyncEngine();
    diary.initDiarySync();

    let refused = new Set<string>();
    const setFull = (keys: string[]) => {
      refused = new Set(keys);
      Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
        if (refused.has(k)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        return realSet.call(this, k, v);
      };
    };
    const committed = () => Object.fromEntries(KEYS.map((k) => [k, realGet.call(localStorage, k)]));
    const shelf = () => Object.fromEntries(KEYS.map((k) => {
      const c = realGet.call(localStorage, k);
      const r = store.readLocal(k);
      return [k, r === c ? null : r];
    }));
    const restHash = () => {
      const all: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        // Not the diagnostics' log rings: they are written on a timer.
        if (!(KEYS as readonly string[]).includes(k) && !k.startsWith('aregoland_diag_')) all.push(`${k}=${realGet.call(localStorage, k)}`);
      }
      return createHash('sha256').update(all.sort().join('\n')).digest('hex');
    };
    const idbRows = async () => {
      const out = [];
      for (const m of await media.listDiaryMediaMeta()) {
        const got = await media.getDiaryMedia(m.id);
        out.push(got ? JSON.stringify(got) : { unopened: m.id });
      }
      return out;
    };
    const loaded = () => JSON.stringify(diary.loadDiaryEntries());

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      setFull([]);
      store.resetLocalWriteState();
      fake.rows('aregoland-diary-media', 'media').clear();
      await settle();
      sent.length = 0;
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        events.length = 0;
        sent.length = 0;
        const before = [store.readLocal(ENTRIES)];
        let ret: unknown;
        try {
        switch (step.op) {
          case 'load': ret = loaded(); break;
          case 'save': ret = JSON.stringify(diary.saveDiaryEntry(JSON.parse(expand(step.input as string)))); break;
          case 'saveLast': {
            const list = JSON.parse(store.readLocal(ENTRIES) ?? '[]');
            ret = JSON.stringify(diary.saveDiaryEntry({ ...JSON.parse(step.input as string), id: list[list.length - 1].id }));
            break;
          }
          case 'delete': ret = await diary.deleteDiaryEntry(step.id as string); break;
          case 'deleteIndex': ret = await diary.deleteDiaryEntry(diary.loadDiaryEntries()[step.index as number].id); break;
          case 'incoming': ret = diary.applyIncomingDiaryEntry(JSON.parse(step.entry as string)); break;
          case 'remove': ret = diary.applyRemoveDiaryEntry(step.id as string); break;
          case 'onThisDay':
            ret = diary.entriesOnThisDay(diary.loadDiaryEntries(), new Date(step.at as number)).map((m) => ({ yearsAgo: m.yearsAgo, id: m.entry.id }));
            break;
          case 'moodWeek': ret = diary.moodWeek(diary.loadDiaryEntries(), new Date(step.at as number)); break;
          case 'settings': ret = JSON.stringify(diary.loadDiarySettings()); break;
          case 'qEnabled': ret = diary.setDiaryQuestionsEnabled(step.on as boolean); break;
          case 'qAdd': ret = diary.addDiaryQuestion(expand(step.text as string)); break;
          case 'qUpdate': ret = diary.updateDiaryQuestion(step.id as string, step.text as string); break;
          case 'qUpdateIndex': ret = diary.updateDiaryQuestion(diary.loadDiarySettings().questions[step.index as number].id, step.text as string); break;
          case 'qRemove': ret = diary.removeDiaryQuestion(step.id as string); break;
          case 'qRemoveIndex': ret = diary.removeDiaryQuestion(diary.loadDiarySettings().questions[step.index as number].id); break;
          case 'qIncoming':
            await engine.applySyncState({ type: 'sync_state', full: false, maxSeq: 0, pots: { diary_settings: [{ id: 'v', ...JSON.parse(expand(step.item as string)) }] }, ts: iso(clock) } as never, 'cloud');
            ret = null;
            break;
          case 'normalize': ret = JSON.stringify(diary.normalizeDiaryEntry(JSON.parse(step.raw as string))) ?? null; break;
          case 'state': {
            // What the engine offers the own devices: the diary's pots of the full state.
            const full = engine.buildFullState((pot) => pot.startsWith('diary_'));
            ret = JSON.stringify(Object.fromEntries(Object.keys(full.pots).sort().map((k) => [k, full.pots[k]])));
            break;
          }
          case 'stateRemoveWants':
            await engine.applySyncState({ type: 'sync_state', full: false, maxSeq: 0, pots: {}, removes: { diary_media_want: JSON.parse(step.items as string) }, ts: iso(clock) } as never, 'cloud');
            ret = null;
            break;
          case 'stateEntries':
          case 'stateWants':
          case 'stateMedia': {
            const pot = step.op === 'stateEntries' ? 'diary_entry' : step.op === 'stateWants' ? 'diary_media_want' : 'diary_media';
            await engine.applySyncState({ type: 'sync_state', full: false, maxSeq: 0, pots: { [pot]: JSON.parse(step.items as string) }, ts: iso(clock) } as never, 'cloud');
            ret = null;
            break;
          }
          case 'media':
            await media.putDiaryMedia({ id: step.id as string, kind: step.kind as 'photo', dataUrl: step.dataUrl as string, ...(step.preview ? { preview: step.preview as string } : {}), storedAt: (step.storedAt as string | undefined) ?? iso(clock) });
            ret = null;
            break;
          case 'cloud': {
            const answer = step.answer as string | null;
            ret = await diary.retrieveDiaryMediaFromCloud(step.id as string, step.kind as 'photo', async () => answer);
            break;
          }
          case 'sweep': ret = await diary.sweepDiaryOrphans(step.keep as string[], step.at as number); break;
          case 'sweepLocked': {
            const realGetItem = Storage.prototype.getItem;
            Storage.prototype.getItem = function () { throw new DOMException('locked', 'SecurityError'); };
            try { ret = await diary.sweepDiaryOrphans(step.keep as string[], step.at as number); } finally { Storage.prototype.getItem = realGetItem; }
            break;
          }
          case 'full': setFull(step.keys as string[]); if (!(step.keys as string[]).length) store.resetLocalWriteState(); ret = null; break;
          case 'raw':
            if (step.value === null) localStorage.removeItem(step.key as string);
            else realSet.call(localStorage, step.key as string, step.value as string);
            ret = null;
            break;
          default: throw new Error(`diary vectors: no op ${step.op}`);
        }
        } catch (e) {
          if (String((e as Error).message).startsWith('diary vectors:')) throw e;
          // What the web code threw (a `null` want in the list: `w.id`).
          ret = { throws: (e as Error).name };
        }
        await settle();
        // The sync history is written on a timer (2 s): now, so `rest` does not depend on timing.
        engine.flushSyncHistory();
        const after = {
          store: committed(),
          shelf: shelf(),
          rest: restHash(),
          entries: loaded(),
          settings: JSON.stringify(diary.loadDiarySettings()),
          media: await idbRows(),
        };
        out.push({
          ...step,
          // The zone of every instant the step and its reads touch (the web hands it to the core).
          zone: zoneOf([...before, store.readLocal(ENTRIES), (step.input ?? step.entry ?? step.items ?? step.raw ?? null) as string | null], [clock, ...(typeof step.at === 'number' ? [step.at] : [])]),
          ret: ret === undefined ? null : ret,
          events: [...events],
          sent: [...sent],
          after,
        });
      }
      scenarios.push({ name: sc.name, steps: out });
    }

    // The binary source's restore: the kind it reads from a DataURL.
    const source = media.diaryBinarySource();
    const restored = [];
    for (const [i, dataUrl] of RESTORED.entries()) {
      await source.write({ id: `r${i}`, updatedAt: OLD } as never, new Blob([dataUrl]));
      restored.push({ dataUrl, kind: (await media.getDiaryMedia(`r${i}`))?.kind ?? null });
    }

    // The sealed record as it lies in IndexedDB (3406), and the key it is sealed under.
    clock = T0;
    await media.putDiaryMedia({ id: 'sealed-1', kind: 'photo', dataUrl: PHOTO, preview: 'data:image/jpeg;base64,mini', storedAt: OLD });
    await media.putDiaryMedia({ id: 'sealed-2', kind: 'voice', dataUrl: 'data:audio/webm;base64,Grüße', storedAt: iso(T0) });
    await settle();
    const rows = fake.rows('aregoland-diary-media', 'media');
    const key = env.generated.find((x) => x.algorithm === 'AES-GCM');
    if (!key?.raw) throw new Error('diary vectors: the at-rest key was not generated in the stand-in');
    const sealedRecords = [];
    for (const id of ['sealed-1', 'sealed-2']) {
      sealedRecords.push({ id, record: encodeIdbValue(rows.get(id)), opened: JSON.stringify(await media.getDiaryMedia(id)) });
    }

    setFull([]);
    store.resetLocalWriteState();
    localStorage.clear();
    await settle();

    return {
      about: 'the diary (3642y, card 12): entries and their writers, look back and mood week, the daily questions, media wants, the orphan sweep, the sealed media record',
      zoneName: 'Europe/Berlin',
      maxQuestions: diary.MAX_DIARY_QUESTIONS,
      scenarios,
      restored,
      atRestKey: key.raw,
      sealedRecords,
    };
  } finally {
    Storage.prototype.setItem = realSet;
    Storage.prototype.getItem = realGet;
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(g, k, d);
      else delete g[k];
    }
    restoreClock();
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('diary: a scenario is missing');
  const refused = doc.scenarios.find((s) => s.name === 'store-refuses');
  if (!refused?.steps.some((s) => s.ret === 'null')) problems.push('diary: the refusing store never refused a save');
  if (!doc.sealedRecords.every((r) => JSON.stringify(r.record).includes('sealed'))) problems.push('diary: a media record lies unsealed');
  return problems;
}
