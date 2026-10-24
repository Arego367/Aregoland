/**
 * Diagnostics vectors (N2, 3642bk; card 0, card 2.3.6): the device-local
 * recordings of the diagnostics probes as the app keeps them, written by the
 * web app's own functions —
 *
 *   * the switches `aregoland_diag_<id>_enabled` (on where nobody chose in the
 *     development phase, a stored „false" wins) and the master switch;
 *   * the ring of each probe `aregoland_diag_<id>` after every step: what a
 *     line stores, the repeat collapse (3630j), the cap, the lazy load of a
 *     stored ring (broken, foreign, too long), the batched write, clear;
 *   * the native push mirror (3360: own time, watermark, only `fcm:push`);
 *   * the network probe's line (what a request may leave in the recording:
 *     no query, a foreign host only as its kind, its path hidden, 3396/2941i);
 *   * the shareable text (`getProbeText`, `entryLines`, the day markers) in a
 *     zone with a daylight-saving change (Europe/Berlin, 25.10.2026);
 *   * „Automatisch senden" and „Jetzt senden" (2166/3329af): the outcomes and
 *     the stored time of the last send;
 *   * the privacy rules as tables: `shortId`, `maskDiagPath`, `diagHostLabel`,
 *     the refusal code's shape.
 *
 * The clock is set per step (`now`), timers are run by the `flush` step. The
 * store is the stand-in's (`env.ts`). Since 3642bk these functions are
 * adapters over the core, so writing this file runs the core — and the
 * committed file is the web app's behaviour from before the switch, which the
 * core must keep (`core/tests/vectors_diag.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const SEC = 1000;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = FIXED_NOW;
/** 25.10.2026 01:00Z: Europe/Berlin goes from 03:00 CEST back to 02:00 CET. */
const DST_END = Date.UTC(2026, 9, 25, 1, 0, 0);
const ZONE = 'Europe/Berlin';

type Op = Record<string, unknown> & { op: string; now: number };
interface Scenario { name: string; steps: Op[] }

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

/**
 * The probes' 250 ms batched writes, held until a `flush` step runs them. Any
 * other timer runs for real: the store door's shelf chain (IndexedDB) of an
 * earlier writer may still be settling, and its timers are no write of a probe.
 */
const pending = new Map<number, () => void>();
let nextTimer = 1;
function installTimers(): () => void {
  const g = globalThis as Record<string, unknown>;
  const saved = { setTimeout: g.setTimeout as typeof setTimeout, clearTimeout: g.clearTimeout as typeof clearTimeout };
  g.setTimeout = ((fn: () => void, ms?: number) => {
    if (ms !== 250) return saved.setTimeout(fn, ms);
    const id = nextTimer++;
    pending.set(id, fn);
    return id;
  }) as unknown;
  g.clearTimeout = ((id: unknown) => { if (typeof id === 'number') pending.delete(id); else saved.clearTimeout(id as never); }) as unknown;
  return () => { g.setTimeout = saved.setTimeout; g.clearTimeout = saved.clearTimeout; };
}
function runTimers(): number {
  let n = 0;
  for (const [id, fn] of [...pending]) {
    pending.delete(id);
    fn();
    n++;
  }
  return n;
}

const PROBES = ['connection', 'delivery', 'push', 'sync', 'day', 'guardian', 'chat', 'cloud', 'discover', 'network', 'sensors'];

/** A stored ring of `n` lines, oldest first. */
const ring = (n: number, from: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ t: from + i * SEC, ev: `alt ${i}` })));

/** A native shell's call-diagnostics ring (the shell hands on the whole ring at every wake). */
const nativeRing = [
  { t: T0 + 5 * MIN, ev: 'fcm:push', d: 'type=chat room=r:abc…' },
  { t: T0 + 2 * MIN, ev: 'fcm:push', d: 'type=call room=r:def… sichtbar=nein' },
  { t: T0 + 3 * MIN, ev: 'call:ring', d: 'room=r:def…' },
  { t: T0 + 4 * MIN, ev: 'fcm:push', d: 7 },
  { t: String(T0 + 6 * MIN), ev: 'fcm:push' },
  { ev: 'fcm:push' },
  null,
];

const SCENARIOS: Scenario[] = [
  {
    name: 'switches-and-lines',
    steps: [
      { op: 'enabled', now: T0, probe: 'connection' },
      { op: 'setEnabled', now: T0, probe: 'sync', on: false },
      { op: 'enabled', now: T0, probe: 'sync' },
      { op: 'setEnabled', now: T0, probe: 'sync', on: true },
      { op: 'enabled', now: T0, probe: 'sync' },
      { op: 'raw', now: T0, key: 'aregoland_diag_sync_enabled', value: 'ja' },
      { op: 'enabled', now: T0, probe: 'sync' },
      { op: 'log', now: T0 + 1, probe: 'sync', ev: 'abgeschaltet', detail: 'nichts' },
      { op: 'log', now: T0 + 2, probe: 'connection', ev: 'socket open', detail: 'url=wss://app.aregoland.eu/ws' },
      { op: 'flush', now: T0 + 300 },
      { op: 'log', now: T0 + SEC, probe: 'connection', ev: 'socket open', detail: 'url=wss://app.aregoland.eu/ws' },
      { op: 'log', now: T0 + 2 * SEC, probe: 'connection', ev: 'GET 200', detail: 'host=app.aregoland.eu path=/identity/list +885ms' },
      { op: 'log', now: T0 + 3 * SEC, probe: 'connection', ev: 'GET 200', detail: 'host=app.aregoland.eu path=/identity/list +12ms' },
      { op: 'log', now: T0 + 4 * SEC, probe: 'connection', ev: 'GET 200', detail: 'host=app.aregoland.eu path=/identity/mine +12ms' },
      // Three steps back: a, b, c, a collapses; a, b, c, d, a does not.
      { op: 'log', now: T0 + 5 * SEC, probe: 'connection', ev: 'a' },
      { op: 'log', now: T0 + 6 * SEC, probe: 'connection', ev: 'b' },
      { op: 'log', now: T0 + 7 * SEC, probe: 'connection', ev: 'c' },
      { op: 'log', now: T0 + 8 * SEC, probe: 'connection', ev: 'a' },
      { op: 'log', now: T0 + 9 * SEC, probe: 'connection', ev: 'd' },
      { op: 'log', now: T0 + 10 * SEC, probe: 'connection', ev: 'a' },
      { op: 'log', now: T0 + 11 * SEC, probe: 'connection', ev: 'leer', detail: '' },
      { op: 'log', now: T0 + 12 * SEC, probe: 'connection', ev: 'leer' },
      { op: 'log', now: T0 + 13 * SEC, probe: 'connection', ev: 'leer' },
      // Past the window: a new line, even right behind its twin.
      { op: 'log', now: T0 + 13 * SEC + 10 * MIN + 1, probe: 'connection', ev: 'leer' },
      { op: 'log', now: T0 + 14 * SEC + 10 * MIN, probe: 'connection', ev: 'leer' },
      { op: 'count', now: T0 + 20 * MIN, probe: 'connection', since: 0 },
      { op: 'count', now: T0 + 20 * MIN, probe: 'connection', since: T0 + 7 * SEC },
      { op: 'count', now: T0 + 20 * MIN, probe: 'connection', since: -5 },
      { op: 'text', now: T0 + 20 * MIN, probe: 'connection', title: 'Verbindung', since: 0 },
      { op: 'text', now: T0 + 20 * MIN, probe: 'connection', title: 'Verbindung', since: T0 + 9 * SEC },
      { op: 'text', now: T0 + 20 * MIN, probe: 'sync', title: 'Abgleich', since: 0 },
      { op: 'flush', now: T0 + 21 * MIN },
      { op: 'clear', now: T0 + 22 * MIN, probe: 'connection' },
      { op: 'count', now: T0 + 22 * MIN, probe: 'connection', since: 0 },
      { op: 'log', now: T0 + 23 * MIN, probe: 'connection', ev: 'nach dem Leeren' },
      { op: 'clear', now: T0 + 23 * MIN, probe: 'connection' },
      { op: 'flush', now: T0 + 24 * MIN },
    ],
  },
  {
    name: 'ring-cap',
    steps: [
      { op: 'burst', now: T0, probe: 'day', count: 250 },
      { op: 'count', now: T0 + HOUR, probe: 'day', since: 0 },
      { op: 'flush', now: T0 + HOUR },
      { op: 'log', now: T0 + HOUR, probe: 'day', ev: 'line 249' },
      { op: 'log', now: T0 + HOUR + 1, probe: 'day', ev: 'neu' },
      { op: 'count', now: T0 + HOUR, probe: 'day', since: T0 + 245 * SEC },
      { op: 'flush', now: T0 + HOUR + 2 },
    ],
  },
  {
    // Rings that were already stored (fresh probe ids, so each loads lazily).
    name: 'stored-rings',
    steps: [
      { op: 'raw', now: T0, key: 'aregoland_diag_load1', value: ring(300, T0 - DAY) },
      { op: 'count', now: T0, probe: 'load1', since: 0 },
      { op: 'log', now: T0, probe: 'load1', ev: 'alt 299' },
      { op: 'log', now: T0 + 1, probe: 'load1', ev: 'neu' },
      { op: 'count', now: T0, probe: 'load1', since: T0 - DAY + 290 * SEC },
      { op: 'raw', now: T0, key: 'aregoland_diag_load2', value: 'kaputt' },
      { op: 'count', now: T0, probe: 'load2', since: 0 },
      { op: 'raw', now: T0, key: 'aregoland_diag_load3', value: '{"t":1,"ev":"x"}' },
      { op: 'count', now: T0, probe: 'load3', since: 0 },
      { op: 'log', now: T0 + 2, probe: 'load3', ev: 'erste' },
      // A line that is not an object: the old code throws on it.
      { op: 'raw', now: T0, key: 'aregoland_diag_load4', value: '[null]' },
      { op: 'count', now: T0, probe: 'load4', since: 0 },
      { op: 'log', now: T0 + 3, probe: 'load4', ev: 'x' },
      { op: 'count', now: T0, probe: 'load4', since: 5 },
      // Members of other shapes, as a foreign or older writer may have left them.
      {
        op: 'raw', now: T0, key: 'aregoland_diag_load5',
        value: JSON.stringify([5, 'x', [1], { ev: 'ohne Zeit' }, { t: T0 - 3 * MIN, ev: 's', d: 'x', n: '3', token: 'geheim' }, { t: T0 - 2 * MIN + 0.5, n: 2, ev: 'z', tl: T0 - MIN, d: 5 }]),
      },
      { op: 'count', now: T0, probe: 'load5', since: T0 - 10 * MIN },
      { op: 'log', now: T0 + 4, probe: 'load5', ev: 's', detail: 'x' },
      { op: 'log', now: T0 + 5, probe: 'load5', ev: 'z' },
      { op: 'log', now: T0 + 6, probe: 'load5', ev: 'z', detail: '5' },
      { op: 'text', now: T0 + 7, probe: 'load5', title: 'Gemischt', since: 0 },
      { op: 'flush', now: T0 + 8 },
      { op: 'raw', now: T0, key: 'aregoland_diag_load6', value: '[{"n":2,"tl":5,"t":1,"ev":"q","d":"a +1ms"}]' },
      { op: 'log', now: T0 + 9, probe: 'load6', ev: 'q', detail: 'a +77ms' },
      { op: 'log', now: T0 + 10, probe: 'load6', ev: 'q', detail: 'a +77ms' },
      { op: 'flush', now: T0 + 11 },
      // Memory wins over a store written behind its back.
      { op: 'raw', now: T0 + 12, key: 'aregoland_diag_load6', value: '[]' },
      { op: 'count', now: T0 + 12, probe: 'load6', since: 0 },
    ],
  },
  {
    name: 'native-push-mirror',
    steps: [
      { op: 'log', now: T0 + 4 * MIN + 30 * SEC, probe: 'push', ev: 'push-wakeup', detail: 'type=chat room=r:abc…' },
      { op: 'native', now: T0 + 10 * MIN, entries: JSON.stringify(nativeRing) },
      { op: 'native', now: T0 + 11 * MIN, entries: nativeRing },
      { op: 'native', now: T0 + 12 * MIN, entries: 'kaputt' },
      { op: 'native', now: T0 + 12 * MIN, entries: { t: 1 } },
      { op: 'native', now: T0 + 12 * MIN },
      { op: 'setEnabled', now: T0 + 13 * MIN, probe: 'push', on: false },
      { op: 'native', now: T0 + 14 * MIN, entries: [{ t: T0 + 13 * MIN, ev: 'fcm:push', d: 'aus' }] },
      { op: 'setEnabled', now: T0 + 15 * MIN, probe: 'push', on: true },
      { op: 'native', now: T0 + 16 * MIN, entries: [{ t: T0 + 13 * MIN, ev: 'fcm:push', d: 'aus' }, { t: T0 + 15 * MIN + 1.5, ev: 'fcm:push', d: 'an' }] },
      { op: 'raw', now: T0 + 17 * MIN, key: 'aregoland_diag_native_push_seen', value: 'kaputt' },
      { op: 'native', now: T0 + 18 * MIN, entries: [{ t: T0 + 2 * MIN, ev: 'fcm:push', d: 'wieder' }] },
      { op: 'text', now: T0 + 19 * MIN, probe: 'push', title: 'Push-Zustellung', since: T0 + 3 * MIN },
      { op: 'flush', now: T0 + 20 * MIN },
    ],
  },
  {
    name: 'network-probe',
    steps: [
      { op: 'fetch', now: T0, url: 'https://app.aregoland.eu/spaces/mine', status: 200 },
      { op: 'fetch', now: T0 + SEC, url: 'https://familienfotos-mueller.nbg1.your-objectstorage.com/familienfotos-mueller/blob-1?X-Amz-Signature=abc', method: 'put', body: 'abcd', status: 200 },
      { op: 'fetch', now: T0 + 2 * SEC, url: 'https://app.aregoland.eu/code/K7M2XQ?token=geheim', status: 403, json: { error: 'invalid_signature' } },
      { op: 'fetch', now: T0 + 3 * SEC, url: 'https://app.aregoland.eu/whoami/AC-1234', status: 404, json: { error: 'Kein Konto für Max Mustermann' } },
      { op: 'fetch', now: T0 + 4 * SEC, url: 'https://app.aregoland.eu/push/reminders', method: 'POST', body: '{"a":1}', status: 429, json: { message: 'zu oft' } },
      { op: 'fetch', now: T0 + 5 * SEC, url: 'https://app.aregoland.eu/push/reminders', status: 401, text: 'nein' },
      { op: 'fetch', now: T0 + 6 * SEC, url: 'http://192.168.1.20:9555/nest/sync', status: 500 },
      { op: 'fetch', now: T0 + 7 * SEC, url: 'https://familie-mueller.dyndns.org/nest/sync', reject: 'TypeError: fetch failed — getaddrinfo ENOTFOUND familie-mueller.dyndns.org (lange Meldung)' },
      { op: 'fetch', now: T0 + 8 * SEC, url: 'http://ipc.localhost/app_storage_write', status: 200 },
      { op: 'fetch', now: T0 + 9 * SEC, url: '/spaces/a1b2c3/space-sync', status: 200 },
      { op: 'fetch', now: T0 + 10 * SEC, url: 'https://www.googleapis.com/drive/v3/files', status: 200 },
      { op: 'fetch', now: T0 + 11 * SEC, url: 'http://[::1]:8080/x', status: 200 },
      { op: 'setEnabled', now: T0 + 12 * SEC, probe: 'network', on: false },
      { op: 'fetch', now: T0 + 13 * SEC, url: 'https://app.aregoland.eu/spaces/mine', status: 200 },
      { op: 'setEnabled', now: T0 + 14 * SEC, probe: 'network', on: true },
      { op: 'text', now: T0 + 15 * SEC, probe: 'network', title: 'Server- & Netz-Anfragen', since: 0 },
      { op: 'flush', now: T0 + 16 * SEC },
    ],
  },
  {
    name: 'master-switch',
    steps: [
      { op: 'summary', now: T0 },
      { op: 'setAll', now: T0, on: false },
      { op: 'summary', now: T0 },
      { op: 'setProbe', now: T0, probe: 'chat', on: true },
      { op: 'summary', now: T0 },
      { op: 'setAll', now: T0 + SEC, on: true },
      { op: 'summary', now: T0 + SEC },
      { op: 'setAll', now: T0 + 2 * SEC, on: true },
      { op: 'flush', now: T0 + 3 * SEC },
    ],
  },
  {
    name: 'auto-send',
    steps: [
      { op: 'autoOn', now: T0 },
      { op: 'autoLast', now: T0 },
      { op: 'tick', now: T0, session: false, status: 200, json: { ok: true } },
      { op: 'tick', now: T0, session: true, status: 200, json: { ok: true } },
      { op: 'log', now: T0 + 1, probe: 'connection', ev: 'alt' },
      { op: 'tick', now: T0 + 2, session: true, status: 200, json: { ok: true } },
      { op: 'autoLast', now: T0 + 3 },
      { op: 'tick', now: T0 + 2 + DAY - 1, session: true, status: 200, json: { ok: true } },
      { op: 'tick', now: T0 + 2 + DAY, session: true, status: 200, json: { ok: true } },
      { op: 'log', now: T0 + DAY + HOUR, probe: 'push', ev: 'später' },
      { op: 'tick', now: T0 + 2 * DAY + 10, session: true, status: 503, json: { error: 'support_not_configured' } },
      { op: 'tick', now: T0 + 2 * DAY + 10, session: true, status: 429, json: { error: 'daily_done' } },
      { op: 'autoLast', now: T0 + 2 * DAY + 11 },
      { op: 'tick', now: T0 + 4 * DAY, session: true, status: 500, text: 'kein JSON' },
      { op: 'autoSet', now: T0 + 4 * DAY, on: false },
      { op: 'autoOn', now: T0 + 4 * DAY },
      { op: 'tick', now: T0 + 5 * DAY, session: true, status: 200, json: { ok: true } },
      { op: 'autoSet', now: T0 + 4 * DAY, on: true },
      { op: 'raw', now: T0 + 4 * DAY, key: 'aregoland_diag_auto_send', value: 'nein' },
      { op: 'autoOn', now: T0 + 4 * DAY },
      { op: 'sendNow', now: T0 + 5 * DAY, session: true, status: 200, json: { ok: true } },
      { op: 'autoLast', now: T0 + 5 * DAY },
      { op: 'sendNow', now: T0 + 5 * DAY + 1, session: true, status: 429, json: { error: 'manual_rate_limited' } },
      { op: 'sendNow', now: T0 + 5 * DAY + 2, session: true, status: 502, json: { error: 'support_unreachable' } },
      { op: 'sendNow', now: T0 + 5 * DAY + 3, session: true, status: 200, json: { error: 'daily_done' } },
      { op: 'sendNow', now: T0 + 5 * DAY + 4, session: false, status: 200, json: { ok: true } },
      { op: 'raw', now: T0 + 5 * DAY, key: 'aregoland_diag_auto_sent_at', value: 'abc' },
      { op: 'autoLast', now: T0 + 5 * DAY },
      { op: 'raw', now: T0 + 5 * DAY, key: 'aregoland_diag_auto_sent_at', value: '-5' },
      { op: 'autoLast', now: T0 + 5 * DAY },
      { op: 'raw', now: T0 + 5 * DAY, key: 'aregoland_diag_auto_sent_at', value: ' 1e3 ' },
      { op: 'autoLast', now: T0 + 5 * DAY },
      { op: 'clear', now: T0 + 6 * DAY, probe: 'connection' },
      { op: 'clear', now: T0 + 6 * DAY, probe: 'push' },
      { op: 'sendNow', now: T0 + 6 * DAY, session: true, status: 200, json: { ok: true } },
      { op: 'flush', now: T0 + 6 * DAY },
    ],
  },
  {
    // Device time across midnight and the end of daylight saving time.
    name: 'days-and-zone',
    steps: [
      { op: 'log', now: DST_END - 2 * DAY - HOUR - 1, probe: 'guardian', ev: 'Bitte raus', detail: 'sorte=contact' },
      { op: 'log', now: DST_END - 2 * DAY - HOUR + 1, probe: 'guardian', ev: 'Bitte raus', detail: 'sorte=contact' },
      { op: 'log', now: DST_END - 3 * HOUR, probe: 'guardian', ev: 'nachts' },
      { op: 'log', now: DST_END - 1, probe: 'guardian', ev: 'vor der Umstellung' },
      { op: 'log', now: DST_END, probe: 'guardian', ev: 'nach der Umstellung' },
      { op: 'log', now: DST_END + 9 * MIN, probe: 'guardian', ev: 'nach der Umstellung' },
      { op: 'log', now: DST_END + 23 * HOUR, probe: 'guardian', ev: 'nächster Tag' },
      { op: 'text', now: DST_END + DAY, probe: 'guardian', title: 'Verwalter-Brücke', since: 0 },
      { op: 'text', now: DST_END + DAY, probe: 'guardian', title: 'Verwalter-Brücke', since: DST_END - 1 },
      { op: 'flush', now: DST_END + DAY },
    ],
  },
];

/** `entryLines` / `clockTime` / `dayMarker` called directly (call-diagnostics.ts uses them). */
const LINES: unknown[][] = [
  [],
  [{ t: T0, ev: 'a' }],
  [
    { t: T0, ev: 'a', d: 'x' },
    { t: T0 + 10767.02587890625, ev: 'b', n: 3, tl: T0 + 20_000 },
    { t: T0 + 10767.02587890625, ev: 'c', n: 1, tl: T0 + 1 },
    { t: T0 + 5000, ev: 'zurück', d: '', n: 2, tl: T0 + 5000 },
    { t: T0 + DAY * 4, ev: 'später', n: '4', d: 0 },
    { t: DST_END - 1, ev: 'd', n: 5, tl: DST_END + 1 },
  ],
];
const CLOCK_INPUTS: unknown[] = [T0, T0 + 0.9, -1, 0, null, DST_END - 1, DST_END, Date.UTC(1999, 11, 31, 23, 0, 0), 8.64e15 + 1, true];

const SHORT_IDS: unknown[] = ['r:abcdef123456', 'r:abcdef1234567', '', null, 'kurz', 'AC-0123456789ABCDEF', 42, 0, ['a', 'b'], 'x'.repeat(40)];
const PATHS = [
  '/', '', '/spaces/mine', '/code/K7M2XQ', '/invite/abc-def', '/whoami/AC-1234', '/space-sync/push', '/v1/x', '/a_b-c/d__e', '/-a', '/A',
  `/${'a'.repeat(40)}`, `/${'a'.repeat(41)}`, '//double', '/spaces/', '/ümlaut', '/files/f.txt',
];
const HOSTS: [string, string][] = [
  ['https://app.aregoland.eu/push', 'app.aregoland.eu'],
  ['https://s3.aregoland.de:8443/x', 'app.aregoland.eu'],
  ['https://aregoland.com/x', ''],
  ['http://tauri.localhost/assets/x.js', 'tauri.localhost'],
  ['http://TAURI.localhost/x', 'Tauri.Localhost'],
  ['https://www.googleapis.com/drive/v3/files', 'app.aregoland.eu'],
  ['https://google.com/', ''],
  ['http://192.168.1.20:9555/nest/sync', ''],
  ['http://10.0.0.1/', ''],
  ['http://172.16.5.4/', ''],
  ['http://172.32.5.4/', ''],
  ['http://169.254.1.1/', ''],
  ['http://100.64.0.1/', ''],
  ['http://100.128.0.1/', ''],
  ['http://127.0.0.1:8080/', ''],
  ['http://localhost:8080/x', ''],
  ['http://nas.local/dav', ''],
  ['http://84.12.3.4:9555/nest', ''],
  ['http://[2a01:4f8::1]/x', ''],
  ['http://[::1]/x', ''],
  ['http://[fd12:3456::1]/x', ''],
  ['http://[fe80::1]/x', ''],
  ['https://api.open-meteo.com/v1/forecast', ''],
  ['https://raw.githubusercontent.com/x', ''],
  ['https://user.gitlab.io/list.txt', ''],
  ['https://meine-nextcloud.de/remote.php/dav', ''],
  ['https://familie-mueller.dyndns.org/nest', ''],
  ['https://aregoland.eu.evil.example/x', ''],
  ['https://evilaregoland.eu/x', ''],
];
const REFUSALS: unknown[] = ['invalid_signature', 'fsk_zu_niedrig', 'Kein Zugriff', 'a', '9abc', `a${'b'.repeat(47)}`, `a${'b'.repeat(48)}`, 'abc-def', '', null, 42, { code: 'x' }];

export async function build() {
  // A writer that ran before this one may have left a real 250 ms write timer
  // of a probe behind (the delivery probe); let it fire now, not in the middle
  // of a scenario, where it would write whenever the real clock says so.
  await new Promise((r) => setTimeout(r, 300));
  const env = installEnv('diag-vectors-3642bk');
  const restoreClock = installClock();
  const restoreTimers = installTimers();
  const g = globalThis as Record<string, unknown>;
  const savedTz = process.env.TZ;
  process.env.TZ = ZONE;
  const savedFetch = g.fetch;
  const savedLocation = Object.getOwnPropertyDescriptor(g, 'location');
  const savedAdd = Object.getOwnPropertyDescriptor(g, 'addEventListener');
  const listeners = new Map<string, (e: { detail: unknown }) => void>();
  Object.defineProperty(g, 'location', { value: { href: 'https://app.aregoland.eu/', origin: 'https://app.aregoland.eu', hostname: 'app.aregoland.eu', host: 'app.aregoland.eu', protocol: 'https:' }, configurable: true, writable: true });
  Object.defineProperty(g, 'addEventListener', { value: (type: string, fn: (e: { detail: unknown }) => void) => { listeners.set(type, fn); }, configurable: true, writable: true });
  // What the next request answers (the `fetch` and `tick`/`sendNow` steps set it).
  let answer: { status?: number; json?: unknown; text?: string; reject?: string } = { status: 200 };
  const posted: { url: string; manual: boolean; body: Record<string, unknown>; size: number }[] = [];
  g.fetch = async (input: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
    const url = String(input);
    if (url.endsWith('/support/diagnostics')) {
      posted.push({ url, manual: init?.headers?.['x-diagnostics-kind'] === 'manual', body: JSON.parse(String(init?.body)), size: String(init?.body).length });
    }
    if (answer.reject) throw new Error(answer.reject);
    const json = answer.json !== undefined;
    return new Response(json ? JSON.stringify(answer.json) : (answer.text ?? null), {
      status: answer.status ?? 200,
      headers: json ? { 'content-type': 'application/json; charset=utf-8' } : {},
    });
  };
  try {
    const diag = await import('../../../src/app/lib/diagnostics');
    const time = await import('../../../src/app/lib/diag-time');
    const auto = await import('../../../src/app/lib/diagnostics-auto-send');
    const call = await import('../../../src/app/lib/call-diagnostics');
    const session = await import('../../../src/app/auth/session-token');
    const bridge = await import('../../../src/app/lib/native/bridge');
    const versionSync = await import('../../../src/app/lib/version-sync');
    const appState = await import('../../../src/app/lib/app-state');
    const notif = await import('../../../src/app/lib/notif-capability');

    diag.initDiagnosticsProbes();
    const header = () => ({
      freshness: versionSync.nativeFreshnessLine(),
      appState: appState.appStateLabel(),
      shell: bridge.getShellInfo(),
      nativeShell: bridge.isNativeShell(),
      heap: diag.webHeapLine(),
      driven: typeof navigator !== 'undefined' && navigator.webdriver === true,
    });

    const times = new Set<number>();
    const seeTimes = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(seeTimes);
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) if ((k === 't' || k === 'tl') && typeof x === 'number') times.add(x); else seeTimes(x);
      }
    };
    const stored = () => {
      const out: Record<string, string> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        if (k.startsWith('aregoland_diag_')) out[k] = localStorage.getItem(k)!;
      }
      return out;
    };

    const scenarios = [];
    for (const sc of SCENARIOS) {
      // Every probe starts empty in memory and in the store (earlier writers of
      // this run may have logged into them), the call diagnostics too.
      for (const id of PROBES) diag.clearProbe(id as never);
      call.clearCallDiagnostics();
      runTimers();
      localStorage.clear();
      session.clearSessionToken();
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        times.add(step.now);
        let ret: unknown = null;
        const extra: Record<string, unknown> = {};
        try {
          switch (step.op) {
            case 'enabled': ret = diag.isProbeEnabled(step.probe as never); break;
            case 'setEnabled': diag.setProbeEnabled(step.probe as never, step.on as boolean); break;
            case 'setProbe': diag.setProbeEnabled(step.probe as never, step.on as boolean); break;
            case 'log':
              if ('detail' in step) diag.logDiag(step.probe as never, step.ev as string, step.detail as string);
              else diag.logDiag(step.probe as never, step.ev as string);
              break;
            case 'burst':
              for (let i = 0; i < (step.count as number); i++) {
                clock = step.now + i * SEC;
                times.add(clock);
                diag.logDiag(step.probe as never, `line ${i}`, `n=${i}`);
              }
              break;
            case 'flush': ret = runTimers(); break;
            case 'clear': diag.clearProbe(step.probe as never); break;
            case 'count': ret = diag.probeCount(step.probe as never, step.since as number); break;
            case 'text':
              extra.header = header();
              ret = diag.getProbeText(step.probe as never, step.title as string, step.since as number);
              break;
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, step.value as string);
              seeTimes(typeof step.value === 'string' && step.value.startsWith('[') ? JSON.parse(step.value) : null);
              break;
            case 'native':
              seeTimes(step.entries);
              listeners.get('aregolandnative:call-native-diag')!({ detail: 'entries' in step ? { entries: step.entries } : {} });
              break;
            case 'fetch': {
              answer = { status: step.status as number, json: step.json, text: step.text as string, reject: step.reject as string };
              const init: Record<string, unknown> = {};
              if (step.method) init.method = step.method;
              if (step.body) init.body = step.body;
              // What the probe's URL parsing makes of the address (an input of the core's line).
              const u = new URL(step.url as string, 'https://app.aregoland.eu/');
              extra.parts = { hostname: u.hostname, host: u.host, path: u.pathname };
              try {
                const res = await (g.fetch as (u: string, i: unknown) => Promise<Response>)(step.url as string, init);
                ret = res.status;
              } catch (err) {
                ret = `rejected: ${String(err)}`;
              }
              // The refusal code is read from a copy, after the answer returned.
              for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
              break;
            }
            case 'summary':
              extra.call = call.isCallDiagnosticsEnabled();
              ret = diag.diagnosticsEnabledSummary();
              break;
            case 'setAll':
              extra.snapshotDetail = `Berechtigung=unbekannt Weck-Kanal=${notif.wakeChannelText()}`;
              diag.setAllDiagnosticsEnabled(step.on as boolean);
              break;
            case 'autoOn': ret = auto.isDiagnosticsAutoSendOn(); break;
            case 'autoSet': auto.setDiagnosticsAutoSend(step.on as boolean); break;
            case 'autoLast': ret = auto.lastDiagnosticsAutoSend(); break;
            case 'tick':
            case 'sendNow': {
              answer = { status: step.status as number, json: step.json, text: step.text as string };
              if (step.session) session.setSessionToken('tok-1'); else session.clearSessionToken();
              const before = posted.length;
              ret = step.op === 'tick' ? await auto.diagnosticsAutoSendTick(step.now) : await auto.sendDiagnosticsNow(step.now);
              extra.posted = posted.slice(before).map((p) => ({ manual: p.manual, diagnostics: p.body.diagnostics, size: p.size }));
              break;
            }
            default: throw new Error(`diag vectors: no op ${step.op}`);
          }
        } catch (err) {
          if (String(err).startsWith('Error: diag vectors')) throw err;
          extra.threw = true;
          ret = null;
        }
        out.push({ ...step, ...extra, ret: ret === undefined ? null : ret, after: { store: stored(), pendingWrites: pending.size } });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    for (const id of PROBES) diag.clearProbe(id as never);
    runTimers();
    localStorage.clear();

    seeTimes(LINES);
    for (const c of CLOCK_INPUTS) if (typeof c === 'number') times.add(c);
    const zone = [...times]
      .filter((t) => Number.isFinite(new Date(t).getTime()))
      .sort((a, b) => a - b)
      .map((t) => [t, new Date(t).getTimezoneOffset()]);

    return {
      about: 'Diagnostics probes: switches, the ring per probe and its lines, the native push mirror, the network line, the shareable text in device time, the daily send (3642bk)',
      zoneName: ZONE,
      zone,
      constants: {
        probes: [...diag.DIAG_PROBES],
        repeatWindowMs: diag.REPEAT_WINDOW_MS,
        repeatLookback: diag.REPEAT_LOOKBACK,
        autoSendEveryMs: auto.AUTO_SEND_EVERY_MS,
      },
      scenarios,
      lines: LINES.map((entries) => ({ entries, lines: time.entryLines(entries as never) })),
      clock: CLOCK_INPUTS.map((ms) => ({ ms, clockTime: time.clockTime(ms as number), dayLabel: time.dayLabel(ms as number), dayMarker: time.dayMarker(ms as number) })),
      shortIds: SHORT_IDS.map((id) => ({ id, short: diag.shortId(id as string) })),
      paths: PATHS.map((path) => ({ path, masked: diag.maskDiagPath(path) })),
      hosts: HOSTS.map(([url, app]) => {
        const u = new URL(url);
        return { url, app, hostname: u.hostname, host: u.host, label: diag.diagHostLabel(u, app) };
      }),
      refusals: await Promise.all(REFUSALS.map(async (error) => ({
        error,
        code: await diag.refusalCode(new Response(JSON.stringify({ error }), { headers: { 'content-type': 'application/json' } })),
      }))),
    };
  } finally {
    runTimers();
    if (savedLocation) Object.defineProperty(g, 'location', savedLocation); else delete g.location;
    if (savedAdd) Object.defineProperty(g, 'addEventListener', savedAdd); else delete g.addEventListener;
    g.fetch = savedFetch;
    if (savedTz === undefined) delete process.env.TZ; else process.env.TZ = savedTz;
    restoreTimers();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('diag: a scenario is missing');
  const net = doc.scenarios.find((s) => s.name === 'network-probe');
  const text = JSON.stringify(net);
  if (/geheim|familienfotos|your-objectstorage|K7M2XQ|Mustermann|X-Amz/.test(JSON.stringify(net?.steps.at(-1)?.after))) {
    problems.push('diag: a forbidden piece of a request landed in the network recording');
  }
  if (!text.includes('err=invalid_signature')) problems.push('diag: the refusal code is missing from the network recording');
  return problems;
}
