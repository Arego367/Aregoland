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
import { localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { isTauri } from '@/app/lib/tauri-bridge';
import { socketCount, type SocketCount } from '@/app/lib/socket-census';
import { editionFields, postRow } from '@/app/lib/testmode/report';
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

async function askShell(): Promise<ShellFigures | null> {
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
