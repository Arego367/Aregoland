/**
 * 7184: the sign of life of a house's lines.
 *
 * A WebSocket can be dead and still read OPEN: no `close` comes, nothing
 * arrives, nothing leaves (5346, 6674, 7157). Whoever rebuilds only on `close`
 * then stays deaf until the page is opened anew. So each line asks the server
 * for a `pong` and is told dead when nothing at all comes back.
 *
 * ONE BEAT FOR ALL. The inbox line pings every 15 s anyway; its tick calls
 * {@link lineBeat}, and every house line pings in that same moment. A phone in
 * the background is therefore not woken once more for them (rule 140). Only
 * when that tick stays out does the spare timer beat by itself.
 *
 * WITHIN HALF A MINUTE: {@link FRESH_MS} + {@link SPARE_BEAT_MS} +
 * {@link ANSWER_WAIT_MS} = 30 s from the last thing heard to the word „dead".
 */
import { logDiag } from '@/app/lib/diagnostics';

/** The spare beat: longer than the inbox line's 15 s, so it only fires when that one stays out. */
export const SPARE_BEAT_MS = 17_000;
/** Nothing heard this long after a ping: the line is dead. */
export const ANSWER_WAIT_MS = 10_000;
/** A line heard this recently is not asked again. */
const FRESH_MS = 3_000;

const listeners = new Set<() => void>();
let spare: ReturnType<typeof setTimeout> | null = null;

function armSpare(): void {
  if (spare !== null) clearTimeout(spare);
  spare = listeners.size > 0 ? setTimeout(lineBeat, SPARE_BEAT_MS) : null;
}

/** The tick. Called by the inbox line's own beat, else by the spare timer. */
export function lineBeat(): void {
  armSpare();
  for (const fn of [...listeners]) {
    try { fn(); } catch (err) { console.warn('[line-beat] listener failed', err); }
  }
}

/** Hears every tick. Returns the unsubscribe. */
export function onLineBeat(fn: () => void): () => void {
  listeners.add(fn);
  if (spare === null) armSpare();
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) armSpare();
  };
}

/** `silent`: open, but nothing comes back. `not-open`: the connect hangs. `shut`: closed or closing without its event. */
export type DeadLineWhy = 'silent' | 'not-open' | 'shut';

export interface WatchLineOptions {
  socket: WebSocket;
  /** What the diagnosis (probe `connection`) calls the line. */
  name: string;
  /** Called at most once; the watch has ended by then. */
  onDead: (why: DeadLineWhy) => void;
  /** Beat, timers and clock — a check run passes its own. */
  beatOn?: (fn: () => void) => () => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
}

/** Watches one socket until it is dead or the returned function is called. */
export function watchLine(opts: WatchLineOptions): () => void {
  const { socket } = opts;
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const now = opts.now ?? (() => Date.now());
  let timer: unknown = null;
  let heardAt = -Infinity;
  let ended = false;

  const calm = () => { if (timer !== null) { clearTimer(timer); timer = null; } };
  const heard = () => { heardAt = now(); calm(); };
  const end = () => {
    if (ended) return;
    ended = true;
    calm();
    unhook();
    socket.removeEventListener('message', heard);
  };
  const dead = (why: DeadLineWhy) => {
    if (ended) return;
    end();
    logDiag('connection', 'line dead, reconnect', `${opts.name} ${why}`);
    opts.onDead(why);
  };
  /** Dead after the wait, unless something was heard or the state moved on. */
  const wait = (why: DeadLineWhy, state: number, waiting: number) => {
    timer = setTimer(() => {
      timer = null;
      if (ended || socket.readyState !== state) return;
      // A large frame of our own still going out holds the pong back: as long
      // as the rest shrinks, the line lives.
      const rest = socket.bufferedAmount;
      if (why === 'silent' && rest > 0 && rest < waiting) { wait(why, state, rest); return; }
      dead(why);
    }, ANSWER_WAIT_MS);
  };
  const ask = () => {
    if (ended) return;
    const state = socket.readyState;
    if (state === WebSocket.CLOSED) { dead('shut'); return; }
    if (timer !== null) return;
    if (state === WebSocket.CLOSING) { wait('shut', state, 0); return; }
    if (state === WebSocket.CONNECTING) { wait('not-open', state, 0); return; }
    if (state !== WebSocket.OPEN || now() - heardAt < FRESH_MS) return;
    // Armed before the ping goes, so no answer can come ahead of its wait.
    wait('silent', state, socket.bufferedAmount + 1);
    try { socket.send(JSON.stringify({ type: 'ping' })); } catch { dead('silent'); }
  };

  socket.addEventListener('message', heard);
  const unhook = (opts.beatOn ?? onLineBeat)(ask);
  return end;
}
