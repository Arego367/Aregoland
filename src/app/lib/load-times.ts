/**
 * Real load times, measured on the device itself (4433g, card 0 App Module
 * 0.136 „Ladezeiten").
 *
 * Aras 4433: „Echte Ladezeiten messen" — not what a fast developer machine
 * says, but what the slow phone in someone's hand takes. The page measures
 * itself and writes it into the diagnostics probe „Ladezeiten" (`speed`):
 *
 * - **The start**, once per page: from the page's own start (the browser's
 *   time origin, 0) to the first picture the browser drew (`paint`), the
 *   device vault open (`vault`), the core started (`core`) and the first
 *   screen of the app standing (`usable`, two frames after its first render —
 *   the same point the boot splash goes).
 * - **Opening a screen:** from the render that brings it (App.tsx, right
 *   after the tap) to the first frame the screen stands in —
 *   its piece loaded and rendered (`noteScreenRender` / `noteScreenStanding`).
 *
 * Only durations in milliseconds and the screen's name stand in a line — no
 * content, no ids, no person. They stay in the probe on this device and leave
 * it only inside the diagnose report like every other probe (the same door,
 * no new kind).
 *
 * **A start that began hidden (5315)** — a push wake-up on a locked phone, a
 * tab opened in the background — would count the hours the page lay unseen
 * as „usable" (diagnose #308: `usable=2441877 ms`) and skew the baseline.
 * Such a start writes `start hidden` instead of `start`, with `visible=…`
 * (ms since the page's start until it was first seen) and every point counted
 * from that first visible moment (a point reached while still hidden reads 0).
 * The ordinary `start` line stays for pages that began visible.
 *
 * **A start that waited for another window (6067)** — a page that found the
 * app already running in another window of the same profile stands on the
 * notice „Aregoland ist in einem anderen Fenster offen" (`app-instance.ts`)
 * until that window goes or the person takes it over; diagnose #372 (Windows)
 * counted 45 h of that wait into every point (`vault=164028769`). Such a start
 * writes `start waited` with `waited=…` (ms since the page's start until it
 * held the app) and every point counted from that moment, like a hidden one.
 *
 * **The steps between (6067):** besides `vault`, `core` and `usable` the line
 * names `claim` (the one-window lock answered), `restore` (the native IndexedDB
 * restore through, after the vault) and `wasm` (the core's module fetched and
 * compiled, before it starts) — so a slow start says where it hung
 * (diagnose #374: 7 s between vault and core, no point in between).
 *
 * This module is imported by `main.tsx` before the vault opens, so it touches
 * no store at load and imports nothing: the start's numbers wait in memory
 * until `main-app.tsx` hands over the writer once the app stands.
 */

/** In start order: the one-window lock, vault, native restore, core module, core, first screen. */
export type BootPoint = "claim" | "vault" | "restore" | "wasm" | "core" | "usable";
const LINE_POINTS: readonly BootPoint[] = ["claim", "vault", "restore", "wasm", "core", "usable"];

type Writer = (ev: string, detail: string) => void;

const boot: Partial<Record<BootPoint, number>> = {};
let writer: Writer | null = null;
let startWritten = false;
let askedAt: number | null = null;

function now(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

/** 5315: did this page begin hidden, and when was it first seen (ms since its start)? */
let startedHidden = false;
let visibleAt: number | undefined;

function pageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/** The page was first seen (or is seen at the start already: nothing to note). */
export function noteVisible(at: number = now()): void {
  if (startedHidden && visibleAt === undefined) visibleAt = at;
}

/** Test seam (and module load): the page begins hidden or visible. */
export function noteStartVisibility(hidden: boolean): void {
  startedHidden = hidden;
  visibleAt = undefined;
}

if (pageHidden()) {
  noteStartVisibility(true);
  const onChange = () => {
    if (pageHidden()) return;
    noteVisible();
    document.removeEventListener("visibilitychange", onChange);
  };
  document.addEventListener("visibilitychange", onChange);
}

/** 6067: when this page got the app after waiting for another window (ms since its start); undefined = it never waited. */
let waitedUntil: number | undefined;

/**
 * `main.tsx`, once the one-window lock is held: did this page wait for another
 * window first (`app-instance.ts` stand-back)? Then that moment is where the
 * start begins for the person. The first note counts.
 */
export function noteClaim(waited: boolean, at: number = now()): void {
  markBoot("claim", at);
  if (waited && waitedUntil === undefined) waitedUntil = at;
}

/**
 * A point of the start as the person waited for it: from the first visible
 * moment on a hidden start (5315), from the moment the app came to this page
 * on a start that waited for another window (6067) — the later of both.
 */
function fromVisible(v: number | undefined): number | undefined {
  if (v === undefined) return v;
  const seen = startedHidden ? visibleAt : undefined;
  const from = Math.max(seen ?? 0, waitedUntil ?? 0);
  return from > 0 ? Math.max(0, v - from) : v;
}

/** Mark a point of the start (ms since the page's own start). The first mark of a point counts. */
export function markBoot(point: BootPoint, at: number = now()): void {
  if (boot[point] === undefined) boot[point] = at;
}

/** The browser's first drawn picture, if it says (Chromium/WebKit `paint` entries). */
function firstPaint(): number | undefined {
  try {
    const entries = typeof performance !== "undefined" && typeof performance.getEntriesByType === "function"
      ? performance.getEntriesByType("paint")
      : [];
    const fcp = entries.find((e) => e.name === "first-contentful-paint") ?? entries.find((e) => e.name === "first-paint");
    return fcp ? fcp.startTime : undefined;
  } catch {
    return undefined;
  }
}

const ms = (v: number | undefined): string => (v === undefined ? "–" : `${Math.round(v)}`);

/**
 * The start line: `paint=… vault=… core=… usable=… ms` (a point the page never
 * reached reads „–"); on a hidden start (5315) led by `visible=…` and counted
 * from that moment (`visible=–`: not seen yet, the points as measured).
 */
export function bootLine(): string {
  const points = [`paint=${ms(fromVisible(firstPaint()))}`, ...LINE_POINTS.map((p) => `${p}=${ms(fromVisible(boot[p]))}`)].join(" ") + " ms";
  const lead = [startedHidden ? `visible=${ms(visibleAt)}` : null, waitedUntil !== undefined ? `waited=${ms(waitedUntil)}` : null].filter(Boolean);
  return lead.length ? `${lead.join(" ")} ${points}` : points;
}

/**
 * The start line's event: `start`, `start hidden` for a page that began hidden
 * (5315), `start waited` for one that waited for another window (6067), both
 * words when both. Only a plain `start` belongs to the speed baseline.
 */
export function bootEvent(): string {
  return ["start", startedHidden ? "hidden" : null, waitedUntil !== undefined ? "waited" : null].filter(Boolean).join(" ");
}

/**
 * `main-app.tsx`, once the first screen stands: hands over the probe's writer
 * and writes the start line — once per page.
 */
export function finishBoot(write: Writer, at: number = now()): void {
  writer = write;
  markBoot("usable", at);
  if (startWritten) return;
  startWritten = true;
  write(bootEvent(), bootLine());
  startHeapWatch();
}

/**
 * 6678c: how the web layer's memory grows over the page's life. Diagnose #439
 * (Android, 19.12.) read 595 MB two minutes after a fresh start where the same
 * phone read 48 and 190 MB in other reports — one sample at report time could
 * not say whether the start itself was that big or something later filled it.
 * Now the probe writes `memory used=… MB page=… min screen=…` at the start and
 * again each time the heap stands HEAP_STEP_MB above the last line (checked
 * once a minute; a frozen page checks nothing, its next minute does). Only the
 * size, the page's age and the screen name — no content.
 */
export const HEAP_STEP_MB = 100;
const HEAP_CHECK_MS = 60_000;
let heapTimer: ReturnType<typeof setInterval> | null = null;
let heapLoggedMb: number | null = null;

function usedHeapMb(): number | null {
  const mem = (globalThis.performance as { memory?: { usedJSHeapSize?: number } } | undefined)?.memory;
  const used = mem?.usedJSHeapSize;
  return typeof used === "number" && used > 0 ? Math.round(used / (1024 * 1024)) : null;
}

/** One check: writes a line at the first reading and whenever the heap rose a step above the last line. */
export function checkHeap(at: number = now(), readMb: () => number | null = usedHeapMb): void {
  const mb = readMb();
  if (mb === null || !writer) return;
  if (heapLoggedMb !== null && mb < heapLoggedMb + HEAP_STEP_MB) return;
  heapLoggedMb = mb;
  writer("memory", `used=${mb} MB page=${Math.round(at / 60_000)} min screen=${lastScreen ?? "–"}`);
}

function startHeapWatch(): void {
  if (heapTimer !== null || usedHeapMb() === null) return;
  checkHeap();
  heapTimer = setInterval(() => checkHeap(), HEAP_CHECK_MS);
}

/** App.tsx: the app was asked for another screen (a tap, a link, a notification). */
export function noteScreenAsked(at: number = now()): void {
  askedAt = at;
}

let lastScreen: string | null = null;

/**
 * App.tsx, on every render: the first render that carries another screen than
 * the one before is the ask — React renders it right after the tap, the link
 * or the notification that set it (one hook point instead of every
 * `setCurrentScreen`). The very first screen is no ask; a second render of
 * the same screen (StrictMode, any state change) asks nothing.
 */
export function noteScreenRender(screen: string, at: number = now()): void {
  if (lastScreen !== null && lastScreen !== screen) noteScreenAsked(at);
  lastScreen = screen;
}

/** A screen asked for longer ago than this is not a screen opening any more (a hung piece says itself, 0.35). */
export const SCREEN_ASK_WINDOW_MS = 60_000;

/**
 * App.tsx, in the first frame a screen stands in: writes `screen <name>` with
 * the time since it was asked. Without an ask (the start's own first screen)
 * nothing is written — the start line has that one.
 */
export function noteScreenStanding(screen: string, at: number = now()): number | null {
  if (askedAt === null) return null;
  const took = at - askedAt;
  askedAt = null;
  if (took < 0 || took > SCREEN_ASK_WINDOW_MS) return null;
  writer?.(`screen ${screen}`, `${Math.round(took)} ms`);
  for (const w of [...waiters]) if (w.screen === screen) { waiters.delete(w); w.resolve(took); }
  return took;
}

const waiters = new Set<{ screen: string; resolve: (ms: number) => void }>();

/**
 * 4433t (test mode, `connection.load-times`): the next opening time of
 * `screen`, as written into the probe; null after `timeoutMs` (the screen did
 * not stand, or not by an ask).
 */
export function nextScreenTime(screen: string, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve) => {
    const w = { screen, resolve: (ms: number) => { clearTimeout(timer); resolve(ms); } };
    const timer = setTimeout(() => { waiters.delete(w); resolve(null); }, timeoutMs);
    waiters.add(w);
  });
}

/** 4433t: this page's start in ms since its own start (null = a point never reached); a hidden start from its first visible moment (5315), a waited one from when it got the app (6067). */
export function bootTimes(): { paint: number | null; vault: number | null; core: number | null; usable: number | null } {
  const r = (v: number | undefined) => (v === undefined ? null : Math.round(v));
  return { paint: r(fromVisible(firstPaint())), vault: r(fromVisible(boot.vault)), core: r(fromVisible(boot.core)), usable: r(fromVisible(boot.usable)) };
}

/** Test seam: forget everything (one page = one start). */
export function resetLoadTimesForTest(): void {
  for (const k of Object.keys(boot) as BootPoint[]) delete boot[k];
  writer = null;
  startWritten = false;
  askedAt = null;
  lastScreen = null;
  waiters.clear();
  noteStartVisibility(false);
  waitedUntil = undefined;
  if (heapTimer !== null) clearInterval(heapTimer);
  heapTimer = null;
  heapLoggedMb = null;
}
