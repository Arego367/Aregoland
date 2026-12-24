/**
 * The test device's figures (3653F/3653S, card 0.130; Aras 3653a: „können wir
 * alles monitoren, was die App macht? Sonst wüssten wir das nicht, bis uns
 * Nutzer es melden"). Only in the test app's bundle (reached from
 * TestModeHost, behind TEST_APP); the store bundle has none of it.
 *
 * Every minute while the device holds its role, one row goes through the
 * result door (`POST /testgeraete/ergebnis`, scenario `device.metrics`, the
 * figures in `metrics`): what the page itself can measure, and what the test
 * app's shell answers to `device_metrics` (memory footprint, heat, battery,
 * crashes — part 2; a shell without it answers nothing and the row says so).
 * CC keeps the rows per device over time and raises the alarm (part 3).
 *
 * What travels: numbers and a few short words about the device's state —
 * never a person's content (the test accounts hold none, and nothing here
 * reads it).
 */

import { getSessionToken } from '@/app/auth/session-token';
import { localKey, measureLocalStore, readLocal, writeLocal } from '@/app/lib/local-store';
import { isTauri } from '@/app/lib/tauri-bridge';
import { socketCount, type SocketCount } from '@/app/lib/socket-census';
import { editionFields, postRow } from '@/app/lib/testmode/report';
import type { DeliveryFamily } from '@/app/lib/delivery-queue';
import { startWatch, watchFigures, type Fund, type HostZeile } from '@/app/lib/testmode/watch';

export const METRICS_SCENARIO = 'device.metrics';
export const METRICS_EVERY_MS = 60_000;
/** The timer the main-thread drift is measured on (where long tasks are not observable). */
const DRIFT_TICK_MS = 1_000;

const STARTS_KEY = localKey('aregoland_testmesswerte_starts', {
  stays: 'device',
  why: 'Wie oft die Seite der Test-App mit diesem Stand neu gestartet ist (3653F), und wann sie zuletzt in den Hintergrund ging (3720) und wie oft die Linux-Hülle ihren Web-Prozess bis dahin erneuert hatte (4681) — eine Eigenschaft dieses Testgeräts, kein Datum eines Menschen; nur die Zahl reist mit den Messwerten zum Testserver.',
});

/** What the shell's `device_metrics` may answer (part 2): flat numbers, booleans, short words. */
export type ShellFigures = Record<string, number | boolean | string>;

export interface Figures {
  v: 1;
  /** ms since this page started. */
  up: number;
  /** Page starts with this build on this device (a restart counter, 3653F); a start after a close in the background does not count (3720), nor the shell's renewal of its web process (4681). */
  starts: number;
  /** ms visible / hidden in the window. */
  vis: number;
  hid: number;
  /** JS heap in use and its limit (bytes; Chromium only, else null). */
  heap: number | null;
  heapLimit: number | null;
  /** Long tasks (≥ 50 ms) in the window and the longest (ms); null where the engine does not report them. */
  lt: number | null;
  ltMax: number | null;
  /** The worst lateness of a 1 s timer while visible (ms) — the main-thread block where long tasks are unseen. */
  drift: number;
  online: boolean;
  /** The test app shell's own figures, or null (no shell, or one without `device_metrics`). */
  shell: ShellFigures | null;
  /** 4247: the page's WebSockets now (open, connecting, closing) and made since its start (socket-census.ts). */
  ws?: SocketCount;
  /** 3653ac — the security view (watch.ts): hosts talked to, requests, permissions, storage findings. */
  hosts?: HostZeile[];
  net?: { n: number; hidden: number };
  perm?: Record<string, string>;
  secrets?: Fund[];
  /**
   * 5701: the delivery queue's shape (counts only, {@link QueueShape}), counted
   * at most every {@link QUEUE_SHAPE_EVERY_MS}. Four flat objects, because the
   * result door keeps one level of nesting and keys of letters and digits only.
   */
  dq?: QueueShape['sum'];
  dqFam?: Record<string, number>;
  dqKind?: Record<string, number>;
  dqQueue?: Record<string, number>;
  /** 6897: what fills the key store ({@link StoreShape}) — only in the row of the minute it was measured. */
  st?: StoreShape['sum'];
  stFam?: Record<string, number>;
  stCnt?: Record<string, number>;
  stNote?: Record<string, number>;
}

/**
 * 6897: what lies in the page's key store, as counts. WebKit ends at 5 MiB
 * (~2.62 M characters); five times a test device stood full before anyone saw
 * it, and the red's text (500 characters) was cut before it named the filler.
 * Names of the code's own keys only, ids left out — never a value.
 */
export interface StoreShape {
  sum: {
    /** Keys and characters in the store. */
    n: number;
    chars: number;
    /** Own sender keys, and the device entries noted on them. */
    ownKeys: number;
    ownShared: number;
    /** Of them: a call's (`call:…`) and a house's global channel's (`ch-global-…`). */
    ownCall: number;
    ownGlobal: number;
  };
  /** Characters per kind of key, the sixteen heaviest. */
  fam: Record<string, number>;
  /** How many keys such a kind has (only kinds with more than one). */
  cnt: Record<string, number>;
  /** Deletion notes per pot, the ten largest. */
  note: Record<string, number>;
}

/** 6897: the store is measured at most this often — it reads (and unseals) every key once. */
export const STORE_SHAPE_EVERY_MS = 60 * 60_000;
/** 6897: not in the busy minutes after a page start. */
export const STORE_SHAPE_AFTER_MS = 5 * 60_000;

/**
 * 5701: what the delivery queue (`aregoland_delivery_queue`) holds, as counts —
 * kind2's queue stood at ~480 k characters for days and the boot catch-up
 * read it ~1,300 times (5700). Never a target, a receipt or a payload: only
 * how many orders, of which family, kind and queue (names from the code's
 * own tables, as camelCase keys), how many still trying or ended, and how old.
 */
export interface QueueShape {
  sum: {
    /** When this was counted (ms epoch). */
    at: number;
    n: number;
    /** Characters of all orders as stored (JSON), and of the largest one. */
    chars: number;
    maxChars: number;
    /** Orders carrying a sealed Nest packet, and their characters. */
    carry: number;
    carryChars: number;
    trying: number;
    noDeadline: number;
    ended: number;
    /** Ended longer ago than the keep time (an absence may still hold them). */
    endedPastKeep: number;
    targets: number;
    /** Orders towards the one target with the most. */
    topTarget: number;
    /** Created by this device / by a sister device. */
    own: number;
    sister: number;
    /** Hours since the oldest `queuedAt`, and since the oldest end (null: none). */
    oldestH: number | null;
    endedOldestH: number | null;
  };
  fam: Record<string, number>;
  /** Per kind (`none` = no row), the twelve largest. */
  kind: Record<string, number>;
  /** Per queue name (circle/chat queues), the twelve largest. */
  queue: Record<string, number>;
}

/** 5701: the queue's shape is counted at most this often (one parse of the whole queue). */
export const QUEUE_SHAPE_EVERY_MS = 10 * 60_000;

/** A code name as a key the result door keeps: `task-list-item-status` → `taskListItemStatus`. */
export function figureKey(name: string): string {
  const k = name.replace(/[^a-zA-Z0-9]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : '')).replace(/^[^a-zA-Z]+/, '');
  return (k || 'x').slice(0, 24);
}

function top(m: Map<string, number>, k: number): Record<string, number> {
  return Object.fromEntries([...m].sort((a, b) => b[1] - a[1]).slice(0, k));
}

/** 6897: a key's kind: its name without the common head and without every id part. */
export function storeKind(key: string): string {
  return figureKey(key.replace(/^aregoland_/, '').split(/[_:.]/).filter((part) => !(/\d/.test(part) && part.length >= 6)).join('_'));
}

function parsed(raw: string | null): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(raw ?? '{}');
    return v && typeof v === 'object' ? v as Record<string, unknown> : {};
  } catch { return {}; }
}

/** 6897: counts the key store (see {@link StoreShape}); pure over what is given. */
export function storeShape(
  store: { chars: number; entries: ReadonlyArray<{ key: string; chars: number }> },
  notesText: string | null,
  ownKeysText: string | null,
): StoreShape {
  const fam = new Map<string, number>();
  const cnt = new Map<string, number>();
  for (const e of store.entries) {
    const k = storeKind(e.key);
    fam.set(k, (fam.get(k) ?? 0) + e.chars);
    cnt.set(k, (cnt.get(k) ?? 0) + 1);
  }
  const heaviest = top(fam, 16);
  const note = new Map(Object.entries(parsed(notesText)).map(([pot, set]): [string, number] => [figureKey(pot), Object.keys(set ?? {}).length]));
  const ownMap = parsed(ownKeysText);
  const own = Object.values(ownMap);
  const ownOf = (head: string) => Object.keys(ownMap).filter((c) => c.startsWith(head)).length;
  const shared = own.reduce<number>((n, k) => {
    const list = (k as { sharedWith?: unknown } | null)?.sharedWith;
    return n + (Array.isArray(list) ? list.length : 0);
  }, 0);
  return {
    sum: { n: store.entries.length, chars: store.chars, ownKeys: own.length, ownShared: shared, ownCall: ownOf('call:'), ownGlobal: ownOf('ch-global-') },
    fam: heaviest,
    cnt: Object.fromEntries(Object.keys(heaviest).map((k): [string, number] => [k, cnt.get(k) ?? 0]).filter(([, n]) => n > 1)),
    note: top(note, 10),
  };
}

let storeShapeAt = 0;

/** 6897: the store's figures for this minute's row — nothing unless they are due. */
function storeFigures(now: number, up: number): Pick<Figures, 'st' | 'stFam' | 'stCnt' | 'stNote'> {
  if (up < STORE_SHAPE_AFTER_MS || now - storeShapeAt < STORE_SHAPE_EVERY_MS) return {};
  storeShapeAt = now;
  try {
    const s = storeShape(measureLocalStore(), readLocal('aregoland_sync_tombstones'), readLocal('aregoland_sender_keys'));
    return { st: s.sum, stFam: s.fam, stCnt: s.cnt, stNote: s.note };
  } catch {
    return {}; // the row goes without them
  }
}

/** 5701: counts the delivery queue (see {@link QueueShape}); pure over the given orders. */
export function queueShape(
  orders: ReadonlyArray<{ family?: unknown; kind?: unknown; target?: unknown; createdBy?: unknown; queuedAt?: unknown; triesUntil?: unknown; carry?: unknown; queue?: unknown; order?: unknown }>,
  me: string,
  now: number,
  keepMs: number,
): QueueShape {
  const fam = new Map<string, number>();
  const kind = new Map<string, number>();
  const queue = new Map<string, number>();
  const perTarget = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  const sum: QueueShape['sum'] = {
    at: now, n: orders.length, chars: 0, maxChars: 0, carry: 0, carryChars: 0, trying: 0, noDeadline: 0, ended: 0,
    endedPastKeep: 0, targets: 0, topTarget: 0, own: 0, sister: 0, oldestH: null, endedOldestH: null,
  };
  let oldest = Infinity;
  let endedOldest = Infinity;
  for (const o of orders) {
    const len = JSON.stringify(o).length;
    sum.chars += len;
    sum.maxChars = Math.max(sum.maxChars, len);
    if (o.carry) { sum.carry++; sum.carryChars += JSON.stringify(o.carry).length; }
    bump(fam, figureKey(typeof o.family === 'string' ? o.family : 'unknown'));
    bump(kind, figureKey(typeof o.kind === 'string' ? o.kind : 'none'));
    const inner = o.order && typeof o.order === 'object' ? (o.order as { queue?: unknown }).queue : undefined;
    const q = typeof o.queue === 'string' ? o.queue : typeof inner === 'string' ? inner : null;
    if (q) bump(queue, figureKey(q));
    bump(perTarget, typeof o.target === 'string' ? o.target : '');
    if (o.createdBy === me) sum.own++; else sum.sister++;
    const queuedAt = typeof o.queuedAt === 'string' ? Date.parse(o.queuedAt) : NaN;
    if (Number.isFinite(queuedAt)) oldest = Math.min(oldest, queuedAt);
    const until = typeof o.triesUntil === 'number' && Number.isFinite(o.triesUntil) ? o.triesUntil : null;
    if (until === null) { sum.noDeadline++; sum.trying++; }
    else if (until > now) sum.trying++;
    else {
      sum.ended++;
      if (now - until >= keepMs) sum.endedPastKeep++;
      endedOldest = Math.min(endedOldest, until);
    }
  }
  const hours = (t: number) => (Number.isFinite(t) ? Math.round((now - t) / 360_000) / 10 : null);
  sum.targets = perTarget.size;
  sum.topTarget = Math.max(0, ...perTarget.values());
  sum.oldestH = hours(oldest);
  sum.endedOldestH = hours(endedOldest);
  return { sum, fam: Object.fromEntries(fam), kind: top(kind, 12), queue: top(queue, 12) };
}

/** Every family, so a new one in `DeliveryFamily` fails the type check here until it is counted. */
const QUEUE_FAMILIES: Record<DeliveryFamily, true> = { text: true, task: true, calendar: true, circle: true, chat: true, house: true, file: true, relay: true };

let shapeCache: QueueShape | null = null;

/** 5701: the queue's shape, counted again when the last count is older than {@link QUEUE_SHAPE_EVERY_MS}. */
async function deliveryQueueShape(now: number): Promise<QueueShape | null> {
  if (shapeCache && now - shapeCache.sum.at < QUEUE_SHAPE_EVERY_MS) return shapeCache;
  // Loaded late: the queue sits in the big lib cycle (3421), off this module's start graph.
  const [{ loadOrdersOfFamily }, { endedOrderKeepMs }, { loadIdentity }] = await Promise.all([
    import('@/app/lib/delivery-queue'),
    import('@/app/lib/ended-orders'),
    import('@/app/auth/identity'),
  ]);
  const orders = (Object.keys(QUEUE_FAMILIES) as DeliveryFamily[]).flatMap((f) => loadOrdersOfFamily(f));
  shapeCache = queueShape(orders, loadIdentity()?.deviceId ?? '', now, endedOrderKeepMs());
  return shapeCache;
}

/** 5701: the shape as the row's four flat fields; nothing when it could not be counted. */
export function queueFigures(shape: QueueShape | null): Pick<Figures, 'dq' | 'dqFam' | 'dqKind' | 'dqQueue'> {
  return shape ? { dq: shape.sum, dqFam: shape.fam, dqKind: shape.kind, dqQueue: shape.queue } : {};
}

/**
 * 3720: a page that stood hidden this long before the next start was closed
 * in the background (swiped away, or a test step's HOME + `am kill`) — that
 * next start is a cold start, not a restart. A reload or a page that died in
 * front comes back within a second of going hidden, or was never hidden.
 */
export const CLOSED_HIDDEN_MS = 3_000;

/**
 * Counts this start for `build` and answers the count (a new build starts at
 * 1). A start after the page was closed in the background (`markHidden`, at
 * least {@link CLOSED_HIDDEN_MS} before `startedAt`) does not count up, nor a
 * start the shell made itself by renewing its aged web process (4681: the
 * Linux shell's `webRenewals` figure, `renewals`, grew since the page before).
 * `closedAt` (4890) stands for a missing `hiddenAt`: when a script driver's run
 * that was killed hard began ({@link killedRunAt}) — its page closed then.
 */
export function countStart(build: string, startedAt: number = Date.now(), renewals: number | null = null, closedAt: number | null = null): number {
  let prev: { build?: unknown; n?: unknown; hiddenAt?: unknown; r?: unknown } | null = null;
  try { prev = JSON.parse(readLocal(STARTS_KEY) ?? 'null'); } catch { prev = null; }
  const same = prev && prev.build === build && typeof prev.n === 'number';
  const hiddenAt = same && typeof prev!.hiddenAt === 'number' ? (prev!.hiddenAt as number) : closedAt;
  const closed = same && hiddenAt !== null && startedAt - hiddenAt >= CLOSED_HIDDEN_MS;
  const renewed = same && renewals !== null && typeof prev!.r === 'number' && renewals > (prev!.r as number);
  const n = same ? (prev!.n as number) + (closed || renewed ? 0 : 1) : 1;
  seenRenewals = renewals;
  writeLocal(STARTS_KEY, JSON.stringify(record(build, n, null)));
  return n;
}

/**
 * 4890: a script driver (scripts/devices/killed-run.mjs) whose run before was
 * killed hard leaves no `hiddenAt` — its page never went hidden. The driver
 * cannot add one itself: the record lies sealed in the device vault (0.88),
 * unreadable before the app opens it. So it hands the time that run began to
 * this page's first load as `__aregolandKilledRunAt`; only a number counts.
 */
function killedRunAt(): number | null {
  const at = (globalThis as { __aregolandKilledRunAt?: unknown }).__aregolandKilledRunAt;
  return typeof at === 'number' && Number.isFinite(at) ? at : renewedAt;
}

/**
 * 5272: devices/browser-roles.ps1 `renew` ends a browser member that ran 24 h
 * (5085) and opens it again as `#testwelt=1&erneuert=<ms>`: the time it ended
 * the old browser. That hard stop leaves no `hiddenAt` either, so every daily
 * renewal counted as a restart (chrome-laptop's neustart alarm, 24.11). The
 * time is the closed time for {@link countStart}, as a killed script run's is;
 * only when recent — an old fragment must not hide a real restart.
 */
export const RENEWED_MAX_AGE_MS = 10 * 60_000;

export function renewedAtFromHash(hash: string, now: number = Date.now()): number | null {
  const m = /(?:^#?|&)erneuert=(\d{10,16})(?:&|$)/.exec(hash);
  if (!m) return null;
  const at = Number(m[1]);
  return at <= now && now - at <= RENEWED_MAX_AGE_MS ? at : null;
}

/** Read before the arrival mark leaves the address (test-start.ts); taken over by `killedRunAt`. */
let renewedAt: number | null = null;

export function noteRenewal(hash: string, now: number = Date.now()): void {
  renewedAt = renewedAtFromHash(hash, now) ?? renewedAt;
}

/** The shell's renewal count this page started with (4681), kept beside the count. */
let seenRenewals: number | null = null;

function record(build: string, n: number, hiddenAt: number | null): Record<string, unknown> {
  return { build, n, ...(hiddenAt === null ? {} : { hiddenAt }), ...(seenRenewals === null ? {} : { r: seenRenewals }) };
}

/** Notes when this page went hidden (`at`), or that it stands in front again (`null`). */
export function markHidden(build: string, n: number, at: number | null): void {
  writeLocal(STARTS_KEY, JSON.stringify(record(build, n, at)));
}

/** Only flat, small values from the shell — anything else is left out. */
export function shellFigures(raw: unknown): ShellFigures | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: ShellFigures = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 30)) {
    if (!/^[a-zA-Z][a-zA-Z0-9]{0,23}$/.test(k)) continue;
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(v * 1000) / 1000;
    else if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string' && v.length <= 40) out[k] = v;
  }
  return out;
}

/** The window's running measurements. */
export class Window {
  vis = 0;
  hid = 0;
  lt = 0;
  ltMax = 0;
  drift = 0;
  private since: number;
  private visible: boolean;
  constructor(now: number, visible: boolean) { this.since = now; this.visible = visible; }

  visibility(now: number, visible: boolean): void {
    this.account(now);
    this.visible = visible;
  }

  longTask(durationMs: number): void {
    this.lt += 1;
    this.ltMax = Math.max(this.ltMax, durationMs);
  }

  lateness(ms: number): void {
    if (this.visible) this.drift = Math.max(this.drift, ms);
  }

  /** Closes the window at `now` and starts the next one. */
  take(now: number): { vis: number; hid: number; lt: number; ltMax: number; drift: number } {
    this.account(now);
    const out = { vis: this.vis, hid: this.hid, lt: this.lt, ltMax: Math.round(this.ltMax), drift: Math.round(this.drift) };
    this.vis = 0; this.hid = 0; this.lt = 0; this.ltMax = 0; this.drift = 0;
    return out;
  }

  private account(now: number): void {
    const d = Math.max(0, now - this.since);
    if (this.visible) this.vis += d; else this.hid += d;
    this.since = now;
  }
}

/** 3653bf: a question that hangs answers null after `ms` — it must never hold the minute row back. */
export function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

export async function askShell(): Promise<ShellFigures | null> {
  if (!isTauri()) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return shellFigures(await within(invoke('device_metrics'), 5_000, null));
  } catch {
    return null; // a shell without the command (the store app never has one)
  }
}

let started = false;

/** Starts the minute rows (once per page). */
export function startMetrics(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  // 3653ac: the security view rides in the same row. 3653bo: should it fail
  // as a whole, the figures go on without it — a throw here once ended them on
  // every shell.
  try { startWatch(); } catch { /* the row carries no hosts then */ }
  const pageStart = Date.now();
  const doc = typeof document !== 'undefined' ? document : null;
  const win = new Window(pageStart, doc ? doc.visibilityState === 'visible' : true);
  doc?.addEventListener('visibilitychange', () => win.visibility(Date.now(), doc.visibilityState === 'visible'));

  let longTasksSeen = false;
  try {
    if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      new PerformanceObserver((list) => { for (const e of list.getEntries()) win.longTask(e.duration); })
        .observe({ type: 'longtask', buffered: true });
      longTasksSeen = true;
    }
  } catch { longTasksSeen = false; }

  let expected = Date.now() + DRIFT_TICK_MS;
  setInterval(() => {
    const now = Date.now();
    win.lateness(now - expected);
    expected = now + DRIFT_TICK_MS;
  }, DRIFT_TICK_MS);

  let starts = 0;
  let build = '';
  // The navigation's own start: a reload's comes right after the old page went hidden.
  const navStart = typeof performance !== 'undefined' && performance.timeOrigin ? Math.round(performance.timeOrigin) : pageStart;
  void Promise.all([editionFields(), askShell()]).then(([e, shell]) => {
    build = e.version || 'unknown';
    const renewals = typeof shell?.webRenewals === 'number' ? shell.webRenewals : null;
    starts = countStart(build, navStart, renewals, killedRunAt());
    if (doc && doc.visibilityState !== 'visible') markHidden(build, starts, Date.now());
  });
  doc?.addEventListener('visibilitychange', () => {
    if (build) markHidden(build, starts, doc.visibilityState === 'visible' ? null : Date.now());
  });

  setInterval(() => {
    void (async () => {
      const token = getSessionToken();
      const w = win.take(Date.now());
      if (!token) return; // no session yet: this minute's row is not kept (results are, report.ts)
      const mem = (performance as unknown as { memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number } }).memory;
      const figures: Figures = {
        v: 1,
        up: Date.now() - pageStart,
        starts,
        vis: w.vis,
        hid: w.hid,
        heap: typeof mem?.usedJSHeapSize === 'number' ? mem.usedJSHeapSize : null,
        heapLimit: typeof mem?.jsHeapSizeLimit === 'number' ? mem.jsHeapSizeLimit : null,
        lt: longTasksSeen ? w.lt : null,
        ltMax: longTasksSeen ? w.ltMax : null,
        drift: w.drift,
        online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
        shell: await askShell(),
        ws: socketCount(),
        ...(await watchFigures(Date.now()).catch(() => ({}))),
        ...queueFigures(await deliveryQueueShape(Date.now()).catch(() => null)),
        ...storeFigures(Date.now(), Date.now() - pageStart),
      };
      await postRow(metricsBody(figures, Date.now(), await editionFields()), token);
    })().catch(() => {});
  }, METRICS_EVERY_MS);
}

/** The door's row for one minute of figures. */
export function metricsBody(figures: Figures, at: number, edition: { platform: string; version: string }): Record<string, unknown> {
  return {
    scenario: METRICS_SCENARIO,
    category: 'metrics',
    sections: [],
    ok: true,
    durationMs: 0,
    at,
    ...edition,
    metrics: figures,
  };
}
