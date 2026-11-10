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
 * This module is imported by `main.tsx` before the vault opens, so it touches
 * no store at load and imports nothing: the start's numbers wait in memory
 * until `main-app.tsx` hands over the writer once the app stands.
 */

export type BootPoint = "vault" | "core" | "usable";

type Writer = (ev: string, detail: string) => void;

const boot: Partial<Record<BootPoint, number>> = {};
let writer: Writer | null = null;
let startWritten = false;
let askedAt: number | null = null;

function now(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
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

/** The start line: `paint=… vault=… core=… usable=… ms` (a point the page never reached reads „–"). */
export function bootLine(): string {
  return `paint=${ms(firstPaint())} vault=${ms(boot.vault)} core=${ms(boot.core)} usable=${ms(boot.usable)} ms`;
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
  write("start", bootLine());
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

/** 4433t: this page's start in ms since its own start (null = a point never reached). */
export function bootTimes(): { paint: number | null; vault: number | null; core: number | null; usable: number | null } {
  const r = (v: number | undefined) => (v === undefined ? null : Math.round(v));
  return { paint: r(firstPaint()), vault: r(boot.vault), core: r(boot.core), usable: r(boot.usable) };
}

/** Test seam: forget everything (one page = one start). */
export function resetLoadTimesForTest(): void {
  for (const k of Object.keys(boot) as BootPoint[]) delete boot[k];
  writer = null;
  startWritten = false;
  askedAt = null;
  lastScreen = null;
  waiters.clear();
}
