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
