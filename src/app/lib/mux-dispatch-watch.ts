/**
 * 6491d: which signalling frames hold the page. The page-load measure
 * (`testmode/page-load.ts`) watches the mux line's frames: kind's page stood
 * still 23.6 s after a page start inside the line's `onmessage`
 * (`signaling-mux.ts`), and one handler serves every room's joins, peers and
 * signals — the long script named the line, never the frame. Free of imports,
 * so the measure can hold it without loading the line.
 */
export type MuxDispatchWatch = (type: string, ms: number) => void;

let watch: MuxDispatchWatch | null = null;

/** The measure's watcher, or `null` to end it. */
export function setMuxDispatchWatch(fn: MuxDispatchWatch | null): void {
  watch = fn;
}

/** Is somebody watching — the line takes the time only then. */
export function muxDispatchWatched(): boolean {
  return watch !== null;
}

/** One frame of the line was handled: its `type` and how long it held the page. */
export function noteMuxDispatch(type: unknown, ms: number): void {
  if (watch) watch(typeof type === 'string' ? type.slice(0, 24) : '?', ms);
}

/**
 * 6491k: the pieces inside a slow frame. kind's red named `reoffer` (×16,
 * 9.2 s, the longest 4.8 s); the frame's own work is a few core questions,
 * then the old line's teardown (`channel.close`, `pc.close` — in Chromium a
 * blocking call into the WebRTC threads) and the start of the signal session's
 * load. Each is timed here so the red says which of them holds the page.
 */
export type MuxPartWatch = (part: string, ms: number) => void;

let partWatch: MuxPartWatch | null = null;

/** The measure's watcher of the pieces, or `null` to end it. */
export function setMuxPartWatch(fn: MuxPartWatch | null): void {
  partWatch = fn;
}

/** Run `fn` and, while somebody watches, hand its time to the watch as `part`. */
export function timedMuxPart<T>(part: string, fn: () => T): T {
  if (!partWatch) return fn();
  const t0 = performance.now();
  try { return fn(); } finally { partWatch?.(part, performance.now() - t0); }
}
