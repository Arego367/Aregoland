/**
 * Dashboard vectors (N2, 3642q; card 3): the start page as the web app keeps
 * it, written by the web app's own functions —
 *
 *   * the tiles: the per-device prefs `aregoland.dashboard.tiles.v1.<device>`
 *     (`dashboard-tiles.ts`) after every save/reset and what the loader makes
 *     of any stored text (broken rows, unknown ids, doubles, new tiles merged
 *     at their standard place, own names/tones/icons), the column count, the
 *     storage-key filter, the label rule, the tone and icon tables
 *     (`tile-personalization.ts`) and which images the orphan sweep keeps;
 *   * the start screen `aregoland_start_screen` (`start-screen.ts`): the boot
 *     decision with the gate's answers, the landing read, the own choice;
 *   * the weather the mini display shows (`weather.ts`): the location list,
 *     removal markers and active place after every writer, the device-sync
 *     value both ways and its merge, the forecast cache read (a malformed one
 *     is dropped), the header hours, the view configuration, the next hours,
 *     the stale rule, today at the place;
 *   * the first start (`identity.ts`, `BootProblemScreen.tsx`): the
 *     quarantine of an unreadable identity, the boot problem a failure
 *     names and the one a staged device link leaves.
 *
 * Objects whose member order the app keeps are recorded as their JSON TEXT —
 * the file sorts object members. The clock is set per step (`now`); the store
 * is the stand-in's (`env.ts`), and `full` makes it refuse every write.
 *
 * Since 3642q these functions are adapters over the core, so writing this
 * file runs the core — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep (`core/tests/vectors_dashboard.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
/** The store keys (and prefixes) this card's parts read and write. */
const OWN_KEYS = [
  'aregoland.dashboard.', 'aregoland_start_screen', 'aregoland_weather_', 'aregoland_air_cache_', 'aregoland_marine_cache_',
  'aregoland_climate_cache_', 'aregoland.weather.', 'aregoland_identity_quarantine',
];
const HOUR = 60 * MIN;
const T0 = FIXED_NOW;

type Step = Record<string, unknown> & { op: string; now?: number };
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

const ident = (deviceId: string) => JSON.stringify({ deviceId, displayName: '', publicKeyJwk: { kty: 'EC' }, createdAt: '2026-01-01T00:00:00.000Z' });
const pref = (rows: unknown[]) => JSON.stringify(rows);

// ── tiles ───────────────────────────────────────────────────────────────────

const TILES = 'aregoland.dashboard.tiles.v1.';
const COLS = 'aregoland.dashboard.columns.v1.';

const TILE_SCENARIOS: Scenario[] = [
  {
    name: 'tiles-without-identity',
    steps: [
      { op: 'tilesLoad' },
      { op: 'tilesSave', prefs: pref([{ id: 'diary', visible: false }]) },
      { op: 'columnsSave', cols: 3 },
      { op: 'columnsLoad' },
      { op: 'tilesReset' },
      { op: 'prune', images: ['diary', 'money'] },
    ],
  },
  {
    name: 'tiles-save-load-reset',
    steps: [
      { op: 'raw', key: 'aregoland_identity', value: ident('dev1') },
      { op: 'tilesLoad' },
      { op: 'tilesSave', prefs: pref([{ id: 'diary', visible: true }, { id: 'menschen', visible: false, customLabel: '  Meine Leute  ' }, { id: 'kreis', visible: true, customTone: 'pink', customIcon: 'rocket', hasImage: true }]) },
      { op: 'tilesSave', prefs: '[{"visible":true,"id":"money","customTone":"rot","customIcon":"nope","hasImage":"yes","extra":1}]' },
      { op: 'tilesReset' },
      { op: 'tilesReset' },
      { op: 'columnsLoad' },
      { op: 'columnsSave', cols: 3 },
      { op: 'columnsSave', cols: 2 },
      { op: 'columnsSave', cols: 4 },
      { op: 'raw', key: `${COLS}dev1`, value: ' 3' },
      { op: 'raw', key: `${COLS}dev1`, value: '3' },
      { op: 'raw', key: 'aregoland_identity', value: ident('dev2') },
      { op: 'tilesSave', prefs: pref([{ id: 'world', visible: false }]) },
      { op: 'raw', key: 'aregoland_identity', value: ident('dev1') },
    ],
  },
  {
    name: 'tiles-stored-forms',
    steps: [
      { op: 'raw', key: 'aregoland_identity', value: ident('dev1') },
      ...[
        '', 'kaputt', '{}', 'null', '"x"', '5', '[]',
        pref([null, 1, 'menschen', [], { id: 'nope' }, { id: 'world' }, { id: 'world', visible: false }, { id: 'calendar', visible: 0 }, { id: 'money', visible: null }]),
        pref([{ id: 'diary' }, { id: 'menschen' }]),
        pref([{ id: 'passwords' }]),
        pref([{ id: 'cloud' }, { id: 'menschen' }]),
        pref([{ id: 'kreis', customLabel: 'x'.repeat(30) }, { id: 'cooking', customLabel: '   ' }, { id: 'world', customLabel: 7 }, { id: 'cloud', customLabel: '  Wolke  ' }, { id: 'diary', customLabel: 'abcdefghijklmnopqrstuvw yz' }]),
        pref([{ id: 'kreis', customTone: 'amber', customIcon: 'toString' }, { id: 'world', customTone: 'toString', customIcon: '__proto__' }, { id: 'cloud', customIcon: 'constructor', customTone: 'AMBER' }, { id: 'diary', customIcon: 'hasOwnProperty', hasImage: 1 }, { id: 'money', customIcon: 'gamepad', hasImage: true }]),
        '[{"id":"calendar","visible":true,"id":"world"}]',
      ].map((value) => ({ op: 'raw', key: `${TILES}dev1`, value })),
      { op: 'raw', key: `${TILES}dev1`, value: null },
    ],
  },
  {
    name: 'tiles-orphan-images',
    steps: [
      { op: 'raw', key: 'aregoland_identity', value: ident('dev1') },
      { op: 'prune', images: ['diary', 'money'] },
      { op: 'raw', key: `${TILES}dev1`, value: pref([{ id: 'diary', visible: true, hasImage: true }, { id: 'kreis', visible: false, hasImage: true }]) },
      { op: 'prune', images: ['diary', 'money', 'kreis', 'world'] },
      { op: 'raw', key: `${TILES}dev1`, value: '{"not":"a list"}' },
      { op: 'prune', images: ['diary', 'money'] },
      { op: 'raw', key: `${TILES}dev1`, value: 'kaputt' },
      { op: 'prune', images: ['diary', 'money'] },
      { op: 'raw', key: `${TILES}dev1`, value: '' },
      { op: 'prune', images: ['diary', 'money'] },
    ],
  },
  {
    name: 'tiles-store-refuses',
    steps: [
      { op: 'raw', key: 'aregoland_identity', value: ident('dev1') },
      { op: 'full', on: true },
      { op: 'tilesSave', prefs: pref([{ id: 'world', visible: false }]) },
      { op: 'columnsSave', cols: 3 },
      { op: 'tilesLoad' },
      { op: 'columnsLoad' },
      { op: 'full', on: false },
      { op: 'tilesReset' },
    ],
  },
];

const LABELS: unknown[] = [
  'Leute', '  Leute  ', '', '   ', null, 7, true, { a: 1 }, ['x'], 'x'.repeat(24), 'x'.repeat(25), `${'y'.repeat(23)} z`,
  ' Zeile ', '﻿BOM', 'ä'.repeat(30), '😀'.repeat(12), '\t\n Name \r', '​Zero', '᠎Mongol',
];
const STORAGE_KEYS: (string | null)[] = [
  null, '', TILES, `${TILES}dev1`, COLS, `${COLS}x`, 'aregoland.dashboard.tiles.v2.x', 'aregoland_start_screen', 'Aregoland.dashboard.tiles.v1.x',
];
const TONE_INPUTS: unknown[] = ['amber', 'pink', 'AMBER', 'red', '', null, 3, 'toString', '__proto__', ['amber']];
const ICON_INPUTS: unknown[] = [
  'rocket', 'users', 'gamepad', 'Rocket', '', null, 1, ['rocket'], 'toString', 'constructor', '__proto__', 'valueOf',
  'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__defineGetter__', '__defineSetter__',
  '__lookupGetter__', '__lookupSetter__', 'prototype', 'length', 'name',
];

// ── start screen ────────────────────────────────────────────────────────────

const ALL_START = ['dashboard', 'menschen', 'calendar', 'spaces', 'discover', 'world', 'cloud'];

const START_SCENARIOS: Scenario[] = [
  {
    name: 'start-screen',
    steps: [
      { op: 'boot', reachable: ALL_START },
      { op: 'landing' },
      ...['menschen', 'chats', 'community', 'connect', 'discover', 'kreis', 'money', 'dashboard', '', 'weather', 'Menschen', 'calls']
        .flatMap((value) => [
          { op: 'raw', key: 'aregoland_start_screen', value },
          { op: 'landing' },
          { op: 'saved' },
          { op: 'boot', reachable: ['dashboard', 'menschen', 'calendar', 'spaces', 'cloud'] },
          { op: 'boot', reachable: ALL_START },
        ]),
      { op: 'save', screen: 'world' },
      { op: 'boot', reachable: ['dashboard'] },
      { op: 'full', on: true },
      { op: 'save', screen: 'calendar' },
      { op: 'saved' },
      { op: 'landing' },
      { op: 'boot', reachable: ALL_START },
      { op: 'full', on: false },
      { op: 'raw', key: 'aregoland_start_screen', value: 'contacts' },
      { op: 'full', on: true },
      { op: 'boot', reachable: ALL_START },
      { op: 'saved' },
      { op: 'landing' },
      { op: 'full', on: false },
    ],
  },
];

// ── weather ─────────────────────────────────────────────────────────────────

/** A forecast snapshot of the shape the cache keeps (fetchForecast's member order). */
function snapshot(fetchedAt: number, offsetS: number, hours: string[], over: Record<string, unknown> = {}): string {
  const n = hours.length;
  const fill = (v: number) => Array.from({ length: n }, (_, i) => v + i);
  return JSON.stringify({
    fetchedAt,
    timezone: 'Europe/Berlin',
    utcOffsetSeconds: offsetS,
    current: {
      temperature: 18.5, windSpeed: 12, weatherCode: 3, time: hours[0] ?? '2026-10-21T12:00', isDay: true, uvIndex: 2.1,
      humidity: 70, precipitation: 0, cloudCover: 80, apparentTemperature: 17.2, surfacePressure: 1012.5, visibility: 24000,
      windDirection: 230, windGusts: 30, dewPoint: 9.1, cloudCoverLow: 10, cloudCoverMid: 20, cloudCoverHigh: 30,
    },
    hourly: {
      time: hours, temperature: fill(10), weatherCode: fill(0), precipitationProbability: fill(5), precipitation: fill(0),
      humidity: fill(60), snowfall: fill(0), isDay: hours.map((_, i) => (i % 2)),
    },
    daily: {
      time: ['2026-10-21'], weatherCode: [3], temperatureMax: [20], temperatureMin: [8], precipitationProbabilityMax: [40],
      uvIndexMax: [3], sunrise: ['2026-10-21T07:50'], sunset: ['2026-10-21T18:20'], precipitationSum: [1.2], snowfallSum: [0],
      sunshineDuration: [3600],
    },
    ...over,
  });
}

/** Place-local hour stamps around T0 (offset in seconds, no zone suffix). */
const hoursAround = (offsetS: number, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => new Date(Math.floor(T0 / HOUR) * HOUR + (from + i) * HOUR + offsetS * 1000).toISOString().slice(0, 16));

const city = (id: string, name: string, updatedAt?: number, lat = 50, lon = 8) =>
  ({ id, kind: 'manual', name, latitude: lat, longitude: lon, ...(updatedAt === undefined ? {} : { updatedAt }) });

const WEATHER_SCENARIOS: Scenario[] = [
  {
    name: 'weather-locations',
    steps: [
      { op: 'locations', now: T0 },
      { op: 'active', now: T0 },
      { op: 'add', now: T0, loc: '{"name":"Köln","kind":"home","latitude":50.9375,"longitude":6.9603,"shortLabel":"DE","timezone":"Europe/Berlin"}' },
      { op: 'add', now: T0 + MIN, loc: '{"kind":"manual","name":"  Berlin  ","latitude":52.52,"longitude":13.405,"shortLabel":"","timezone":"  "}' },
      { op: 'add', now: T0 + 2 * MIN, loc: '{"kind":"gps","name":"Egal","latitude":48.137154,"longitude":11.576124,"timezone":"Europe/Berlin"}' },
      { op: 'raw', key: 'aregoland_weather_cache_gps', value: '{}' },
      { op: 'raw', key: 'aregoland_air_cache_gps', value: '{}' },
      { op: 'add', now: T0 + 3 * MIN, loc: '{"kind":"gps","name":"","latitude":-33.868820,"longitude":151.209295}' },
      { op: 'add', now: T0 + 4 * MIN, loc: '{"kind":"gps","name":"","latitude":0.005,"longitude":-0.005}' },
      { op: 'add', now: T0 + 4 * MIN, loc: '{"kind":"gps","name":"","latitude":-0.004,"longitude":1.005}' },
      { op: 'add', now: T0 + 5 * MIN, loc: '{"kind":"manual","name":"   ","latitude":1,"longitude":1}' },
      { op: 'add', now: T0 + 5 * MIN, loc: '{"kind":"manual","name":"Weit","latitude":91,"longitude":1}' },
      { op: 'add', now: T0 + 5 * MIN, loc: '{"kind":"other","name":"X","latitude":1,"longitude":1}' },
      { op: 'add', now: T0 + 6 * MIN, loc: '{"kind":"home","name":"Bonn","latitude":50.7374,"longitude":7.0982}' },
      { op: 'active', now: T0 + 6 * MIN },
      { op: 'setActive', now: T0 + 7 * MIN, id: 'gps' },
      { op: 'active', now: T0 + 7 * MIN },
      { op: 'setActive', now: T0 + 7 * MIN, id: 'nicht-da' },
      { op: 'active', now: T0 + 7 * MIN },
      { op: 'stillStands', now: T0 + 7 * MIN, loc: '{"id":"home","kind":"home","name":"Bonn","latitude":50.7374,"longitude":7.0982}' },
      { op: 'stillStands', now: T0 + 7 * MIN, loc: '{"id":"home","kind":"home","name":"Bonn","latitude":50.9375,"longitude":7.0982}' },
      { op: 'stillStands', now: T0 + 7 * MIN, loc: '{"id":"weg","kind":"manual","name":"Weg","latitude":1,"longitude":1}' },
      { op: 'gpsName', now: T0 + 8 * MIN, entry: '{"id":"gps","kind":"gps","name":"","latitude":-0,"longitude":1.01}', name: 'Accra' },
      { op: 'gpsName', now: T0 + 8 * MIN, entry: '{"id":"gps","kind":"gps","name":"","latitude":-0,"longitude":1}', name: 'Accra' },
      { op: 'gpsName', now: T0 + 8 * MIN, entry: '{"id":"gps","kind":"gps","name":"","latitude":-0,"longitude":1}', name: 'Accra' },
      { op: 'setActive', now: T0 + 9 * MIN, id: 'home' },
      { op: 'raw', key: 'aregoland_weather_cache_home', value: '{"x":1}' },
      { op: 'raw', key: 'aregoland_marine_cache_home', value: '{"x":1}' },
      { op: 'remove', now: T0 + 10 * MIN, id: 'home' },
      { op: 'active', now: T0 + 10 * MIN },
      { op: 'remove', now: T0 + 11 * MIN, id: 'gps' },
      { op: 'remove', now: T0 + 11 * MIN, id: 'nicht-da' },
      { op: 'add', now: T0 + 12 * MIN, loc: '{"kind":"home","name":"Köln","latitude":50.9375,"longitude":6.9603}' },
      { op: 'setActive', now: T0 + 13 * MIN, id: null },
      { op: 'active', now: T0 + 13 * MIN },
      { op: 'syncValue', now: T0 + 13 * MIN },
    ],
  },
  {
    name: 'weather-stored-forms',
    steps: [
      ...[
        'kaputt', '{}', 'null', '[]',
        JSON.stringify([
          null, 5, { id: 'a', kind: 'manual', name: { evil: 1 }, latitude: 1, longitude: 1 },
          { id: 'gps', kind: 'manual', name: 'Fake', latitude: 1, longitude: 1 },
          { id: 'home', kind: 'manual', name: 'Fake', latitude: 1, longitude: 1 },
          { id: 'x', kind: 'home', name: 'Fake', latitude: 1, longitude: 1 },
          { id: '', kind: 'manual', name: 'Leer', latitude: 1, longitude: 1 },
          { id: 'i'.repeat(65), kind: 'manual', name: 'Lang', latitude: 1, longitude: 1 },
          { id: 'i'.repeat(64), kind: 'manual', name: 'n'.repeat(130), latitude: 90, longitude: -180, shortLabel: 's'.repeat(121), timezone: 3, updatedAt: 0 },
          { id: 'c', kind: 'manual', name: 'Celle', latitude: 52.6, longitude: 10.1, updatedAt: 5, extra: true },
          { id: 'c', kind: 'manual', name: 'Celle again', latitude: 52.6, longitude: 10.1 },
          { id: 'd', kind: 'manual', name: 'Dorf', latitude: '1', longitude: 1 },
          { longitude: 2.5, latitude: -1.25, name: ' Rückwärts ', kind: 'manual', id: 'r', timezone: 'UTC', updatedAt: 1.5 },
          { id: 'u', kind: 'manual', name: 'U', latitude: 1, longitude: 1, updatedAt: -1 },
          { id: 'gps', kind: 'gps', latitude: 1e-7, longitude: 1e21 },
          { id: 'gps', kind: 'gps', latitude: 1e-7, longitude: 170, name: 7 },
        ]),
      ].map((value) => ({ op: 'raw', key: 'aregoland_weather_locations', value })),
      { op: 'raw', key: 'aregoland_weather_active_id', value: 'r' },
      { op: 'active' },
      { op: 'raw', key: 'aregoland_weather_active_id', value: '' },
      { op: 'active' },
      ...[
        'kaputt', '{}', '[]',
        JSON.stringify([{ id: 'a', removedAt: 5 }, { id: 'b', removedAt: 9 }, { id: 'a', removedAt: 7 }, { id: 'gps', removedAt: 9 }, { id: 'c', removedAt: 0 }, { id: 'd', removedAt: '5' }, null, { id: 'e', removedAt: 9 }, { id: 'B', removedAt: 9 }]),
      ].map((value) => ({ op: 'raw', key: 'aregoland_weather_removed', value })),
      { op: 'syncValue' },
    ],
  },
  {
    name: 'weather-sync',
    steps: [
      { op: 'raw', key: 'aregoland_weather_locations', value: JSON.stringify([
        { id: 'gps', kind: 'gps', name: '', latitude: 48.1, longitude: 11.6 },
        { id: 'home', kind: 'home', name: 'Köln', latitude: 50.94, longitude: 6.96, updatedAt: 100 },
        city('loc-a', 'Aachen', 100),
      ]) },
      { op: 'raw', key: 'aregoland_weather_cache_home', value: '{}' },
      { op: 'raw', key: 'aregoland_weather_cache_loc-a', value: '{}' },
      { op: 'raw', key: 'aregoland_weather_active_id', value: 'loc-a' },
      { op: 'parse', value: 'null' },
      { op: 'parse', value: '{"foo":1}' },
      { op: 'parse', value: '{"v":"2","locations":[]}' },
      { op: 'parse', value: JSON.stringify([{ id: 'gps', kind: 'gps', name: '', latitude: 1, longitude: 1 }, city('x', 'Xanten', 1)]) },
      { op: 'parse', value: JSON.stringify({ v: 2, locations: [city('x', 'Xanten', 1)], removed: [{ id: 'y', removedAt: 3 }] }) },
      { op: 'parse', value: JSON.stringify({ v: 2 }) },
      { op: 'merge', local: JSON.stringify({ locations: [city('loc-a', 'Aachen', 100)], removed: [] }), incoming: JSON.stringify({ locations: [city('loc-b', 'Berlin', 200)], removed: [] }) },
      { op: 'merge', local: JSON.stringify({ locations: [city('loc-a', 'Aachen alt', 100), city('loc-c', 'C', 5)], removed: [{ id: 'loc-z', removedAt: 1 }] }), incoming: JSON.stringify({ locations: [city('loc-a', 'Aachen neu', 300)], removed: [{ id: 'loc-c', removedAt: 5 }] }) },
      { op: 'merge', local: JSON.stringify({ locations: [city('loc-a', 'Aachen lokal', 400)], removed: [] }), incoming: JSON.stringify({ locations: [city('loc-a', 'Aachen fern', 400), city('loc-q', 'Q')], removed: [{ id: 'loc-q', removedAt: 0.5 }] }) },
      { op: 'merge', local: JSON.stringify({ locations: [], removed: [{ id: 'loc-a', removedAt: 500 }] }), incoming: JSON.stringify({ locations: [city('loc-a', 'Aachen', 900)], removed: [] }) },
      { op: 'apply', now: T0, value: JSON.stringify({ v: 2, locations: [{ id: 'home', kind: 'home', name: 'Bonn', latitude: 50.73, longitude: 7.1, updatedAt: 200 }, city('loc-b', 'Berlin', 150)], removed: [{ id: 'loc-a', removedAt: 300 }] }) },
      { op: 'apply', now: T0 + MIN, value: 'null' },
      { op: 'apply', now: T0 + 2 * MIN, value: JSON.stringify([city('loc-c', 'Celle', 10), { id: 'gps', kind: 'gps', name: '', latitude: 2, longitude: 2 }]) },
      { op: 'raw', key: 'aregoland_weather_locations', value: JSON.stringify([city('loc-b', 'Berlin', 150), { id: 'gps', kind: 'gps', name: 'Hier', latitude: 48.1, longitude: 11.6 }]) },
      { op: 'apply', now: T0 + 3 * MIN, value: JSON.stringify({ v: 2, locations: [city('loc-d', 'Dresden', 400)], removed: [] }) },
      { op: 'apply', now: T0 + 4 * MIN, value: JSON.stringify({ v: 2, locations: [], removed: [{ id: 'loc-b', removedAt: 500 }, { id: 'loc-d', removedAt: 500 }] }) },
      { op: 'syncValue', now: T0 + 4 * MIN },
      { op: 'full', on: true },
      { op: 'apply', now: T0 + 5 * MIN, value: JSON.stringify({ v: 2, locations: [city('loc-e', 'Essen', 600)], removed: [] }) },
      { op: 'add', now: T0 + 6 * MIN, loc: '{"kind":"manual","name":"Fulda","latitude":50.55,"longitude":9.68}' },
      { op: 'remove', now: T0 + 7 * MIN, id: 'loc-e' },
      { op: 'locations', now: T0 + 7 * MIN },
      { op: 'setActive', now: T0 + 8 * MIN, id: 'loc-e' },
      { op: 'full', on: false },
    ],
  },
  {
    name: 'weather-snapshot',
    steps: [
      { op: 'snapshot', id: 'home' },
      { op: 'raw', key: 'aregoland_weather_cache_home', value: snapshot(T0 - HOUR, 7200, hoursAround(7200, -1, 3)) },
      { op: 'snapshot', id: 'home' },
      { op: 'raw', key: 'aregoland_weather_cache_home', value: '' },
      { op: 'snapshot', id: 'home' },
      { op: 'raw', key: 'aregoland_weather_cache_home', value: 'kaputt' },
      { op: 'snapshot', id: 'home' },
      { op: 'raw', key: 'aregoland_weather_cache_home', value: JSON.stringify({ fetchedAt: 1, current: {}, hourly: {}, daily: {} }) },
      { op: 'snapshot', id: 'home' },
      ...[
        { utcOffsetSeconds: '7200' }, { timezone: null }, { fetchedAt: '1' },
        { current: { temperature: 1, windSpeed: 1, weatherCode: 1, time: 'x', isDay: 1 } },
        { hourly: { time: [], temperature: [], weatherCode: [], precipitationProbability: [], precipitation: [], humidity: [], snowfall: [] } },
        { daily: { time: [], weatherCode: [], temperatureMax: [], temperatureMin: [], precipitationProbabilityMax: [], uvIndexMax: [], sunrise: [], sunset: [], precipitationSum: [], snowfallSum: [], sunshineDuration: {} } },
      ].flatMap((over) => [
        { op: 'raw', key: 'aregoland_weather_cache_home', value: snapshot(T0, 0, ['2026-10-21T12:00'], over) },
        { op: 'snapshot', id: 'home' },
      ]),
      { op: 'raw', key: 'aregoland_weather_cache_home', value: snapshot(T0, 0, ['2026-10-21T12:00'], { extra: { b: 1, a: [1.5, null] }, current: { temperature: 1, windSpeed: 1, weatherCode: 1, time: 'x', isDay: false, uvIndex: 0, humidity: 0, precipitation: 0, cloudCover: 0, apparentTemperature: 0, surfacePressure: 0, visibility: 0, windDirection: 0, windGusts: 0, dewPoint: 0, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 1e-7, more: 'x' } }) },
      { op: 'snapshot', id: 'home' },
      { op: 'full', on: true },
      { op: 'raw', key: 'aregoland_weather_cache_x', value: 'kaputt' },
      { op: 'snapshot', id: 'x' },
      { op: 'full', on: false },
    ],
  },
  {
    name: 'weather-view-and-hours',
    steps: [
      ...[null, '', 'dev1'].flatMap((device) => [
        { op: 'viewLoad', device },
        { op: 'hoursLoad', device },
      ]),
      { op: 'viewSave', device: 'dev1', items: '[{"id":"weekly","visible":false},{"id":"current","visible":true}]' },
      { op: 'viewLoad', device: 'dev1' },
      { op: 'viewSave', device: null, items: '[{"visible":false,"id":"climate"}]' },
      { op: 'viewLoad', device: '' },
      ...[
        'kaputt', '{}', '[]', '[null,1,{"id":"uv"},{"id":"uv","visible":"no"},{"id":"nope","visible":false},{"id":"moon","visible":false},{"id":"moon","visible":true},{"visible":true,"id":"sun","x":1}]',
      ].flatMap((value) => [
        { op: 'raw', key: 'aregoland.weather.view.v1.dev1', value },
        { op: 'viewLoad', device: 'dev1' },
      ]),
      { op: 'viewReset', device: 'dev1' },
      { op: 'viewReset', device: undefined },
      ...['3', '0', '6', '7', '-2', 'abc', '2.9', '', ' 4', '4abc', '0x5', '1e3', '-0', '9007199254740993'].flatMap((value) => [
        { op: 'raw', key: 'aregoland.weather.headerHours.v1.dev1', value },
        { op: 'hoursLoad', device: 'dev1' },
      ]),
      ...[2, 2.5, 3.5, -0.5, 7, -1, 0, 6, 1e21, 'NaN', 'Infinity', '4', null, '2.5', true, [3]].map((hours) => ({ op: 'hoursSave', device: 'dev1', hours })),
      { op: 'full', on: true },
      { op: 'hoursSave', device: 'dev1', hours: 5 },
      { op: 'hoursLoad', device: 'dev1' },
      { op: 'viewSave', device: 'dev1', items: '[{"id":"uv","visible":false}]' },
      { op: 'viewLoad', device: 'dev1' },
      { op: 'viewReset', device: 'dev1' },
      { op: 'full', on: false },
    ],
  },
];

/** `upcomingHours(snap, count)` at a set time; snap as text (shapes the screen and the smoke pass in). */
const UPCOMING: { snap: string; count: unknown; now: number }[] = [
  { snap: snapshot(T0, 7200, hoursAround(7200, -2, 5)), count: 3, now: T0 },
  { snap: snapshot(T0, 7200, hoursAround(7200, -2, 5)), count: 0, now: T0 },
  { snap: snapshot(T0, 7200, hoursAround(7200, -2, 5)), count: -1, now: T0 },
  { snap: snapshot(T0, 7200, hoursAround(7200, -2, 5)), count: 20, now: T0 },
  { snap: snapshot(T0, 7200, hoursAround(7200, -2, 5)), count: 2, now: T0 + 30 * MIN },
  { snap: snapshot(T0, -18000, hoursAround(-18000, -2, 3)), count: 6, now: T0 },
  { snap: snapshot(T0, 0, hoursAround(0, 0, 3)), count: 2, now: T0 },
  { snap: snapshot(T0, 0, hoursAround(0, 0, 3)), count: 2.5, now: T0 },
  { snap: snapshot(T0, 0, hoursAround(0, 0, 3)), count: '2', now: T0 },
  { snap: JSON.stringify({ hourly: { time: hoursAround(0, -1, 3), temperature: [1, 2], weatherCode: [null, 5], precipitationProbability: [], isDay: [1, 0, 2, '1'] } }), count: 4, now: T0 },
  { snap: JSON.stringify({ utcOffsetSeconds: '3600', hourly: { time: hoursAround(0, 0, 3), temperature: [1, 2, 3, 4], weatherCode: [1, 2, 3, 4], precipitationProbability: [1, 2, 3, 4] } }), count: 3, now: T0 },
  { snap: JSON.stringify({ utcOffsetSeconds: 1800, hourly: { time: ['kaputt', '2026-10-21T13:00', '2026-10-21T14:00:30', '2026-10-21T15:00:00.5', '2026-10-21', '2026-10-22T00:00Z', '2026-10-21T16:00+01:00', '2026-02-30T10:00', '2026-10-21T24:00'], temperature: [], weatherCode: [], precipitationProbability: [], isDay: [] } }), count: 9, now: T0 },
];

const STALE: { fetchedAt: unknown; now: number }[] = [
  { fetchedAt: T0, now: T0 }, { fetchedAt: T0 - 3 * HOUR, now: T0 }, { fetchedAt: T0 - 3 * HOUR - 1, now: T0 },
  { fetchedAt: T0 + HOUR, now: T0 }, { fetchedAt: 0, now: T0 },
];

const PLACE_TODAY: { offset: unknown; now: number }[] = [
  { offset: 0, now: T0 }, { offset: 13 * 3600, now: T0 }, { offset: -13 * 3600, now: T0 }, { offset: '3600', now: T0 },
  { offset: 43200, now: Date.UTC(2026, 11, 31, 12, 0, 0) }, { offset: -43200, now: Date.UTC(2026, 0, 1, 11, 59, 59, 999) },
];

// ── first start ─────────────────────────────────────────────────────────────

const BOOT_SCENARIOS: Scenario[] = [
  {
    name: 'boot-quarantine',
    steps: [
      { op: 'quarantine' },
      { op: 'raw', key: 'aregoland_identity', value: '{not json' },
      { op: 'quarantine' },
      { op: 'raw', key: 'aregoland_identity', value: '{"other":"blob"}' },
      { op: 'quarantine' },
      { op: 'raw', key: 'aregoland_identity_quarantine', value: null },
      { op: 'raw', key: 'aregoland_identity', value: '{"is_child":true,"guardians":["x"]}' },
      { op: 'quarantine' },
      { op: 'raw', key: 'aregoland_identity_quarantine', value: null },
      { op: 'raw', key: 'aregoland_identity', value: 'null' },
      { op: 'quarantine' },
      { op: 'raw', key: 'aregoland_identity', value: ident('dev1') },
      { op: 'quarantine' },
      { op: 'raw', key: 'aregoland_identity', value: '' },
      { op: 'quarantine' },
      { op: 'raw', key: 'aregoland_identity_quarantine', value: null },
      { op: 'raw', key: 'aregoland_identity', value: '{"deviceId":""}' },
      { op: 'full', on: true },
      { op: 'quarantine' },
      { op: 'full', on: false },
      { op: 'quarantine' },
    ],
  },
];

const CREATE_ERRORS: unknown[] = ['identity_storage_full', 'no_secure_context', 'something else', '', null, 42];
const STAGED = ['none', 'adopted', 'not_linked', 'unknown', 'other'];

export async function build() {
  const env = installEnv('dashboard-vectors-3642q');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const events: string[] = [];
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  const restoreClock = installClock();
  try {
    const tiles = await import('../../../src/app/lib/dashboard-tiles');
    const perso = await import('../../../src/app/lib/tile-personalization');
    const start = await import('../../../src/app/lib/start-screen');
    const chunks = await import('../../../src/app/screen-chunks');
    const W = await import('../../../src/app/lib/weather');
    const identity = await import('../../../src/app/auth/identity');
    const boot = await import('../../../src/app/components/BootProblemScreen');
    const store = await import('../../../src/app/lib/local-store');

    const setFull = (on: boolean, name = 'QuotaExceededError') => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('refused', name); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };
    const all = () => {
      const out: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        // Only this card's keys: a writer of another file may still finish
        // something late in the same store.
        if (!OWN_KEYS.some((p) => k.startsWith(p))) continue;
        out[k] = localStorage.getItem(k)!;
      }
      return out;
    };
    const imageIds = async () => Object.keys(await perso.getAllTileImages()).sort();
    const clearImages = async () => { for (const id of await imageIds()) await perso.clearTileImage(id as never); };

    const run = async (scenarios: Scenario[], step: (s: Step) => Promise<unknown> | unknown, after: () => Promise<unknown> | unknown) => {
      const done = [];
      for (const sc of scenarios) {
        localStorage.clear();
        setFull(false);
        await clearImages();
        clock = T0;
        const out = [];
        for (const s of sc.steps) {
          clock = s.now ?? clock;
          events.length = 0;
          let ret: unknown;
          if (s.op === 'raw') {
            // Past the refusal: the test puts the text there as a browser would have it.
            if (s.value === null) localStorage.removeItem(s.key as string);
            else realSet.call(localStorage, s.key as string, s.value as string);
            ret = null;
          } else if (s.op === 'full') {
            setFull(s.on as boolean);
            ret = null;
          } else {
            ret = await step(s);
          }
          out.push({ ...s, ret: ret === undefined ? null : ret, events: [...events], after: { store: all(), ...(await after() as object) } });
        }
        done.push({ name: sc.name, steps: out });
      }
      setFull(false);
      localStorage.clear();
      return done;
    };

    // ── tiles
    const tileScenarios = await run(TILE_SCENARIOS, async (s) => {
      switch (s.op) {
        case 'tilesLoad': return JSON.stringify(tiles.loadDashboardTilePrefs());
        case 'tilesSave': tiles.saveDashboardTilePrefs(JSON.parse(s.prefs as string)); return null;
        case 'tilesReset': tiles.resetDashboardTilePrefs(); return null;
        case 'columnsLoad': return tiles.loadDashboardColumns();
        case 'columnsSave': tiles.saveDashboardColumns(s.cols as 2 | 3); return null;
        case 'prune': {
          await clearImages();
          for (const id of s.images as string[]) await perso.setTileImage(id as never, `data:${id}`);
          events.length = 0;
          await tiles.pruneOrphanTileImages();
          return await imageIds();
        }
        default: throw new Error(`dashboard vectors: no tile op ${s.op}`);
      }
    }, () => ({ prefs: JSON.stringify(tiles.loadDashboardTilePrefs()), columns: tiles.loadDashboardColumns() }));

    // ── start screen
    const startScenarios = await run(START_SCENARIOS, (s) => {
      switch (s.op) {
        case 'boot': {
          const reachable = s.reachable as string[];
          return start.startScreenAtBoot((screen) => reachable.includes(screen));
        }
        case 'landing': return chunks.landingScreen();
        case 'saved': return start.savedStartScreen();
        case 'save': return start.saveStartScreen(s.screen as string);
        default: throw new Error(`dashboard vectors: no start op ${s.op}`);
      }
    }, () => ({ saved: start.savedStartScreen() }));

    // ── weather
    const loc = (t: unknown) => JSON.parse(t as string);
    const weatherScenarios = await run(WEATHER_SCENARIOS, (s) => {
      switch (s.op) {
        case 'locations': return JSON.stringify(W.loadLocations());
        case 'active': return { id: W.getActiveLocationId(), location: JSON.stringify(W.getActiveLocation()) };
        case 'setActive': return W.setActiveLocationId(s.id as string | null);
        case 'add': return JSON.stringify(W.addLocation(loc(s.loc)));
        case 'remove': return W.removeLocation(s.id as string);
        case 'stillStands': return W.locationStillStands(loc(s.loc));
        case 'gpsName': return W.storeGpsName(loc(s.entry), s.name as string);
        case 'syncValue': return JSON.stringify(W.syncedLocationsValue());
        case 'parse': return JSON.stringify(W.parseSyncedLocations(JSON.parse(s.value as string)));
        case 'merge': return JSON.stringify(W.mergeSyncedLocations(JSON.parse(s.local as string), JSON.parse(s.incoming as string)));
        case 'apply': return W.internalApplySyncableLocations(JSON.parse(s.value as string));
        case 'snapshot': return JSON.stringify(W.loadCachedSnapshot(s.id as string));
        case 'viewLoad': return JSON.stringify(W.loadWeatherView(s.device as string | null));
        case 'viewSave': return W.saveWeatherView(s.device as string | null, JSON.parse(s.items as string));
        case 'viewReset': return JSON.stringify(W.resetWeatherView(s.device as string | null));
        case 'hoursLoad': return W.loadWeatherHeaderHours(s.device as string | null);
        case 'hoursSave': return W.saveWeatherHeaderHours(s.device as string | null, s.hours as number);
        default: throw new Error(`dashboard vectors: no weather op ${s.op}`);
      }
    }, () => ({ locations: JSON.stringify(W.loadLocations()), activeId: W.getActiveLocationId() }));

    const upcoming = UPCOMING.map((u) => {
      clock = u.now;
      return { ...u, hours: JSON.stringify(W.upcomingHours(JSON.parse(u.snap), u.count as number)) };
    });
    clock = T0;
    const stale = STALE.map((x) => ({ ...x, stale: W.isSnapshotStale({ fetchedAt: x.fetchedAt as number }, x.now), staleNow: (clock = x.now, W.isSnapshotStale({ fetchedAt: x.fetchedAt as number })) }));
    const placeToday = PLACE_TODAY.map((x) => ({ ...x, today: W.placeToday({ utcOffsetSeconds: x.offset } as never, x.now) }));
    clock = T0;

    // ── first start
    const bootScenarios = await run(BOOT_SCENARIOS, (s) => {
      if (s.op === 'quarantine') return identity.quarantineUnreadableIdentity();
      throw new Error(`dashboard vectors: no boot op ${s.op}`);
    }, () => ({ identity: localStorage.getItem('aregoland_identity') }));

    const createErrors = [];
    const c = globalThis.crypto as unknown as Record<string, unknown>;
    for (const failure of [null, 'QuotaExceededError', 'SecurityError']) {
      for (const subtle of [true, false]) {
        for (const message of CREATE_ERRORS) {
          localStorage.clear();
          setFull(false);
          if (failure) {
            setFull(true, failure);
            store.writeLocal(identity.IDENTITY_STORAGE_KEY, 'x');
            Storage.prototype.setItem = realSet;
          }
          const hadSubtle = Object.getOwnPropertyDescriptor(c, 'subtle');
          if (!subtle) Object.defineProperty(c, 'subtle', { value: undefined, configurable: true });
          let problem: unknown;
          try {
            const err = typeof message === 'string' && message ? new Error(message) : message;
            problem = boot.classifyIdentityCreateError(err);
          } finally {
            if (hadSubtle) Object.defineProperty(c, 'subtle', hadSubtle);
            else delete c.subtle;
          }
          createErrors.push({ message, failure, subtle, problem });
        }
      }
    }
    setFull(false);
    const staged = STAGED.map((outcome) => ({ outcome, problem: identity.stagedLinkProblem(outcome as never) }));
    localStorage.clear();

    return {
      about: 'the start page: tiles, start screen, the weather the mini display shows, the first start (3642q)',
      tiles: {
        defaultOrder: [...tiles.DASHBOARD_TILE_DEFAULT_ORDER],
        labelMax: tiles.TILE_LABEL_MAX,
        tones: [...perso.TILE_TONES],
        icons: [...perso.TILE_ICON_KEYS],
        labels: LABELS.map((label) => ({ label: label === undefined ? null : label, normalized: tiles.normalizeTileLabel(label) ?? null })),
        storageKeys: STORAGE_KEYS.map((key) => ({ key, ours: tiles.isDashboardStorageKey(key) })),
        toneInputs: TONE_INPUTS.map((v) => ({ v, ok: perso.isIconTone(v) })),
        iconInputs: ICON_INPUTS.map((v) => ({ v, ok: perso.isTileIconKey(v) })),
        scenarios: tileScenarios,
      },
      start: { choices: [...start.START_SCREEN_CHOICES], scenarios: startScenarios },
      weather: {
        valueDefaults: [...W.WEATHER_VALUE_DEFAULTS],
        headerHoursDefault: W.WEATHER_HEADER_HOURS_DEFAULT,
        headerHoursMax: W.WEATHER_HEADER_HOURS_MAX,
        staleAfterMs: W.WEATHER_STALE_AFTER_MS,
        scenarios: weatherScenarios,
        upcoming,
        stale,
        placeToday,
      },
      boot: { scenarios: bootScenarios, createErrors, staged },
    };
  } finally {
    Storage.prototype.setItem = realSet;
    restoreClock();
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.tiles.scenarios.length !== TILE_SCENARIOS.length) problems.push('dashboard: a tile scenario is missing');
  if (doc.weather.scenarios.length !== WEATHER_SCENARIOS.length) problems.push('dashboard: a weather scenario is missing');
  if (!doc.weather.upcoming.some((u) => u.hours !== '[]')) problems.push('dashboard: no upcoming hour was found');
  if (!doc.boot.scenarios[0].steps.some((s) => s.ret === true)) problems.push('dashboard: nothing was quarantined');
  return problems;
}
