/**
 * What keeps a test page busy (3644). The elternteil iPhone's page is ended by
 * iOS every few minutes — its main thread runs JavaScript at ~90 % and its
 * memory climbs to ~0.7 GB — and nothing on the phone can be watched from
 * outside (no inspector on iOS 27). So the page measures itself and says it in
 * its own result, `connection.page-load`: how much of each window the main
 * thread was blocked (a 200 ms tick that comes late), and what it did with the
 * key store meanwhile — reads and writes per key with their characters, and
 * the large `JSON.parse` calls. A busy window is red with these numbers, a
 * quiet one green. A hidden page is not measured (3656): the browser clamps
 * its timers to one a second there, so every tick came ~0.8 s late and an idle
 * background tab read as 52–80 % blocked; the time hidden is named instead.
 * Nor is a paused test run (3657): a device job pauses the loop and then drives
 * the phone itself — permission dialogs, other apps, the screen read out — and
 * the Galaxy's WebView stood 11.9 s still under it; the time paused is named.
 * Nor are the browser's own whole-second timer steps (3703): WebKit on the Mac
 * aligns a repeating timer to whole seconds while a visible page sits still on
 * screen, and both Mac pages read 35–80 % blocked with every block ~1.0 s on a
 * page doing next to nothing — so the tick is never a repeating timer (below).
 * Only in the test world (test-run.ts starts it with the
 * start watch); a person's page never counts anything.
 *
 * Counts, sizes and key names only — never a value.
 */

import type { ScenarioResult } from '@/app/lib/testmode/runner';

/** When a window is reported, from the page's start; the last one repeats. */
export const PAGE_LOAD_REPORT_AT_MS = [60_000, 120_000, 300_000] as const;
const TICK_MS = 200;
/** A window counts as busy from this share of blocked time on. */
export const BUSY_SHARE = 0.25;
/** …or when one block alone was this long. */
export const BLOCK_MS = 3_000;
const BIG_PARSE = 10_000;
/** Below this much visible time a window says nothing about the share. */
export const MIN_VISIBLE_MS = 10_000;

interface Count { n: number; chars: number }

export interface PageLoadWindow {
  ms: number;
  /** Time the page was hidden — its ticks are throttled, not blocked. */
  hiddenMs: number;
  /** Time the test run was paused — a device job drives the device then. */
  pausedMs: number;
  blockedMs: number;
  longestBlockMs: number;
  gets: Map<string, Count>;
  sets: Map<string, Count>;
  parses: Count;
  storeChars: number;
}

function add(map: Map<string, Count>, key: string, chars: number): void {
  const c = map.get(key);
  if (c) { c.n++; c.chars += chars; } else map.set(key, { n: 1, chars });
}

function short(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}G`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(n);
}

function top(map: Map<string, Count>, k: number): string {
  return [...map].sort((a, b) => b[1].chars - a[1].chars || b[1].n - a[1].n).slice(0, k)
    .map(([key, c]) => `${key.replace(/^aregoland_/, '')}×${c.n}/${short(c.chars)}`).join(', ');
}

function visibleMs(w: Pick<PageLoadWindow, 'ms' | 'hiddenMs' | 'pausedMs'>): number {
  return Math.max(0, w.ms - w.hiddenMs - w.pausedMs);
}

export function isBusy(w: Pick<PageLoadWindow, 'ms' | 'hiddenMs' | 'pausedMs' | 'blockedMs' | 'longestBlockMs'>): boolean {
  const visible = visibleMs(w);
  return (visible >= MIN_VISIBLE_MS && w.blockedMs / visible >= BUSY_SHARE) || w.longestBlockMs >= BLOCK_MS;
}

export function windowResult(w: PageLoadWindow, at: number): ScenarioResult {
  const busy = isBusy(w);
  const visible = visibleMs(w);
  const text = `blockiert ${Math.round((100 * w.blockedMs) / Math.max(1, visible))} % von ${Math.round(visible / 1000)} s (längster Block ${(w.longestBlockMs / 1000).toFixed(1)} s); `
    + (w.hiddenMs > 0 ? `verborgen ${Math.round(w.hiddenMs / 1000)} s; ` : '')
    + (w.pausedMs > 0 ? `angehalten ${Math.round(w.pausedMs / 1000)} s; ` : '')
    + `Speicher ${short(w.storeChars)} Zeichen; gelesen: ${top(w.gets, 4) || '—'}; geschrieben: ${top(w.sets, 4) || '—'}; `
    + `große JSON.parse: ${w.parses.n}×/${short(w.parses.chars)}`;
  return {
    scenario: 'connection.page-load',
    category: 'connection',
    sections: ['0.130'],
    ok: !busy,
    failedStep: busy ? 'main-thread' : null,
    error: busy ? `Die Seite war beschäftigt: ${text}` : null,
    durationMs: w.ms,
    at,
  };
}

function storeChars(): number {
  let n = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? '';
      n += k.length + (localStorage.getItem(k)?.length ?? 0);
    }
  } catch { /* store locked */ }
  return n;
}

/**
 * Runs `fn` every `ms` on a timer the browser does not align (3703). WebKit
 * aligns only nested timers — one set inside a timer's own callback, as every
 * `setInterval` round is — to whole seconds on an idle page; a timer set from a
 * message task starts at nesting level 0 and fires on time. So each round is
 * set from a MessageChannel message. Where there is no MessageChannel, a plain
 * interval.
 */
export function unalignedTicker(fn: () => void, ms: number): () => void {
  if (typeof MessageChannel === 'undefined') {
    const id = setInterval(fn, ms);
    return () => clearInterval(id);
  }
  const channel = new MessageChannel();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  channel.port1.onmessage = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      if (stopped) return;
      try { fn(); } finally { channel.port2.postMessage(0); }
    }, ms);
  };
  channel.port2.postMessage(0);
  return () => {
    stopped = true;
    clearTimeout(timer);
    channel.port1.close();
  };
}

let running = false;

/**
 * Starts the measuring (once per page); the returned function ends it.
 * `paused` says whether the test run stands paused right now.
 */
export function startPageLoad(
  send: (r: ScenarioResult) => Promise<unknown>,
  now: () => number = Date.now,
  paused: () => boolean = () => false,
): () => void {
  if (running || typeof window === 'undefined' || typeof Storage === 'undefined') return () => {};
  running = true;
  const fresh = (): PageLoadWindow => ({ ms: 0, hiddenMs: 0, pausedMs: 0, blockedMs: 0, longestBlockMs: 0, gets: new Map(), sets: new Map(), parses: { n: 0, chars: 0 }, storeChars: 0 });
  let w = fresh();
  let measuring = false; // the store sum below reads every key — not counted

  const proto = Storage.prototype;
  const get = proto.getItem, set = proto.setItem;
  const parse = JSON.parse;
  proto.getItem = function getItem(this: Storage, key: string) {
    const v = get.call(this, key);
    if (!measuring) add(w.gets, String(key), v?.length ?? 0);
    return v;
  };
  proto.setItem = function setItem(this: Storage, key: string, value: string) {
    if (!measuring) add(w.sets, String(key), String(value).length);
    return set.call(this, key, value);
  };
  JSON.parse = function (text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown) {
    if (typeof text === 'string' && text.length >= BIG_PARSE) { w.parses.n++; w.parses.chars += text.length; }
    return parse.call(JSON, text, reviver);
  } as typeof JSON.parse;

  const startedAt = now();
  let windowStart = startedAt;
  let expected = startedAt + TICK_MS;
  let reports = 0;
  let lastTick = startedAt;
  const hidden = (): boolean => typeof document !== 'undefined' && document.visibilityState !== 'visible';
  // A tick that saw the page hidden at either end is throttled, not blocked.
  let hiddenSeen = hidden();
  const onVisibility = (): void => { hiddenSeen = true; };
  // Likewise a tick that saw the run paused at either end: the job's, not the page's.
  let pausedSeen = paused();
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
  const stopTick = unalignedTicker(() => {
    const t = now();
    const throttled = hiddenSeen || hidden();
    hiddenSeen = hidden();
    const held = pausedSeen || paused();
    pausedSeen = paused();
    if (throttled) {
      w.hiddenMs += t - lastTick;
    } else if (held) {
      w.pausedMs += t - lastTick;
    } else {
      const late = Math.max(0, t - expected);
      w.blockedMs += late;
      if (late > w.longestBlockMs) w.longestBlockMs = late;
    }
    lastTick = t;
    expected = t + TICK_MS;
    const due = PAGE_LOAD_REPORT_AT_MS[Math.min(reports, PAGE_LOAD_REPORT_AT_MS.length - 1)];
    if (t - (reports < PAGE_LOAD_REPORT_AT_MS.length ? startedAt : windowStart) < due) return;
    w.ms = t - windowStart;
    measuring = true;
    w.storeChars = storeChars();
    measuring = false;
    void send(windowResult(w, windowStart));
    reports++;
    windowStart = t;
    w = fresh();
  }, TICK_MS);

  return () => {
    stopTick();
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
    proto.getItem = get;
    proto.setItem = set;
    JSON.parse = parse;
    running = false;
  };
}
