/**
 * A line that stays up: whoever loses it gets it back by itself — and the human
 * is told while it is gone.
 *
 * ── WHY THIS EXISTS (cover sheets 1535 and 1671) ───────────────────────────
 *
 * `reconnect-plan.ts` answers HOW LONG to wait between two attempts, and it
 * answers it once for the whole app. It does not answer how that plan is hung
 * onto a socket — and that half is where the drift happens. Written out, it is
 * four decisions, and three of them are invisible until they are wrong:
 *
 *  1. WHAT COUNTS AS "IT WORKED" — not `open`. A line that the join gate
 *     refuses opens first and dies a breath later; `open` fires in both cases.
 *     Observable is only the LIFETIME (see `reconnect-plan.ts`).
 *  2. THE BRACKET AROUND THE BUILD ITSELF. Building a socket can throw
 *     (`signalingWsUrl()` reads `window.location`). Then there is no line, so
 *     no `close` either — and the rebuild hangs off `close`. Without the
 *     bracket the whole thing dies exactly there: silently and for good, the
 *     very class of failure this is built against.
 *  3. THE GUARD AGAINST THE DOUBLE REBUILD. The `close` of a socket that has
 *     already been replaced must not start a second chain, or the attempts
 *     double with every round.
 *  4. WHAT THE HUMAN SEES. A silent rebuild fixes the sync and leaves **P14**
 *     open: „it does not work" without a reason is no answer.
 *
 * Measured (1671c) at the house meta line, which had none of it: 1 attempt
 * before the break and 1 after — dead until the person opened the house again,
 * with nothing on the screen saying so. Measured at the MLS receiver, which had
 * a fixed 3 s beat: 21 attempts a minute, for ever.
 *
 * ── WHY IT IS GENERIC AND NOT SEWN INTO ONE CALLER ─────────────────────────
 *
 * There are three lines with this shape (1671d): the MLS broadcast, the house
 * meta line, and the channel line (1684, the third caller since then). Two
 * versions of the same rebuild are the next two things to drift apart — so the
 * rebuild is ONE piece of code that knows neither MLS nor house, only a socket.
 *
 * ── BACK ON THE NETWORK (6580) ─────────────────────────────────────────────
 *
 * While offline every attempt dies at once, so the pause doubles 3→6→…→96 s.
 * Without a hook the line then waited out the pause already set when the
 * network came back, and the house warning (P14) stood 80+ s although the chat
 * list had synced in 17 s. So: on window `online` a pending retry is dropped,
 * the beat starts from the base again, and the line is built at once; on the
 * page turning visible a pending retry is built at once (beat kept — a line the
 * join gate refuses still dies fast and backs off). A standing line is never
 * touched — same as house-line.ts, signaling-mux.ts and device-sync.ts.
 *
 * ── THE SERVER IS BACK (6832) ──────────────────────────────────────────────
 *
 * Neither event comes when only the way to the server was gone: the router's
 * internet down with the Wi-Fi standing, or the server restarting. Seen on
 * a test device: the house's node line stood again, the MLS room of the same
 * founder, who had missed a commit, came 89 s later. So the main line says
 * {@link SERVER_BACK_EVENT} at its first confirmed join after an outage, and a
 * pending retry goes at once (beat kept, as on visible). The main line's own
 * beat has its jitter, so devices still do not come back all in one moment.
 *
 * ── DEAD WITHOUT A CLOSE (7184) ────────────────────────────────────────────
 *
 * A socket can die and still read OPEN; then no `close` comes and nothing here
 * was ever rebuilt. Each line is therefore watched (`line-beat.ts`): a ping on
 * the app's shared beat, and no answer means dead. A silent line is replaced at
 * once, without a pause — it had worked. One whose connect hangs, or that shut
 * without its event, takes the ordinary pause.
 *
 * SILENT IS NOT ALWAYS DEAD: a file up to 8 MB travels inside ONE frame, and
 * while it comes in over a slow network no pong gets through. Cutting there
 * would lose the frame and, asked for again, lose it again, for ever. So the
 * replaced line may still hand in what is on its way: it is closed after its
 * next frame, at the latest after {@link LAST_FRAME_MS}. Its caller has been
 * told `close` before, so the new line alone is the current one.
 *
 * ── WHAT THIS DOES NOT DO ──────────────────────────────────────────────────
 *
 * It never reads the close CODE. The reason stands in `reconnect-plan.ts` and
 * does not get repeated here: `4001` means two different things that look alike
 * on purpose, and giving up on it would leave a freshly accepted member outside.
 */

import { watchLine, type DeadLineWhy } from './line-beat';
import { SERVER_BACK_EVENT } from './server-back-event';
import {
  erzeugeWiederverbindePlan,
  reconnectNumbers,
  type WiederverbindePlan,
} from './reconnect-plan';

export { SERVER_BACK_EVENT };

/** 7184: how long a replaced silent line may still hand in the frame on its way. */
export const LAST_FRAME_MS = 2 * 60_000;

/**
 * `connecting` — the first line is being built, nothing has failed yet. Not a
 *   state to announce: a banner in the first second of every screen is noise.
 * `down`      — the line is gone and the next attempt is pending. THIS is what
 *   the human has to see.
 * `up`        — a line has stood for `stableMs`. Deliberately not „the socket is
 *   open": whoever is refused at the join gate would flicker `up` for 90 ms on
 *   every attempt, and the banner would blink instead of standing.
 */
export type PersistentSocketState = 'connecting' | 'up' | 'down';

export interface PersistentSocketOptions<T> {
  /** Builds ONE line and wires it up. May throw — that is caught (see head). */
  open: () => T;
  /** 7184: what the diagnosis calls this line when it is found dead. */
  name?: string;
  /** Where the `close` event of that line sits. */
  socketOf: (line: T) => WebSocket;
  /** How that line is torn down for good. Default: close its socket. */
  closeLine?: (line: T) => void;
  /** Default: the shared plan from `reconnect-plan.ts`. Check runs pass their
   *  own to measure without waiting. */
  plan?: WiederverbindePlan;
  /** From which lifetime a line counts as healthy for the STATE. Same threshold
   *  the plan uses for the same question — one rule, not two. */
  stableMs?: number;
  /** Called before EVERY build attempt, the first one included. `waitedMs` is
   *  the pause that lay before this attempt (0 on the first). */
  onAttempt?: (attempt: number, waitedMs: number) => void;
  /** The BUILD threw — there is no line at all. Not the same as an error on a
   *  standing line, which the caller sees through its own line object. */
  onOpenFailed?: (err: unknown) => void;
  /**
   * The state changed. Only called on a real change, and never after `close()`
   * — whoever tore the line down knows.
   *
   * Passing this arms an additional timer (the one that decides `up`). Without
   * it none is armed at all: no callback, no timer.
   */
  onStateChange?: (state: PersistentSocketState) => void;
  /** Timers and clock, so a check run does not have to wait in real time. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
  /** 6580: hangs the "rebuild now" call onto the network/foreground events;
   *  returns the unhook. Default: window `online` (fresh beat) and document
   *  `visibilitychange` to visible, or {@link SERVER_BACK_EVENT}. Check runs pass their own or none. */
  wakeOn?: (onOnline: () => void, onVisible: () => void) => () => void;
  /** 7184: the beat the liveness ping hangs on. Default: the app's shared one
   *  (`onLineBeat`). Check runs pass their own. */
  beatOn?: (fn: () => void) => () => void;
}

export interface PersistentSocket<T> {
  /** The CURRENT line — changes with every rebuild, `null` while waiting. */
  current(): T | null;
  state(): PersistentSocketState;
  /** Tear down for good: no further attempt, open timers cleared. */
  close(): void;
}

export function keepSocketOpen<T>(opts: PersistentSocketOptions<T>): PersistentSocket<T> {
  const plan = opts.plan ?? erzeugeWiederverbindePlan();
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const now = opts.now ?? (() => Date.now());
  const stableMs = opts.stableMs ?? reconnectNumbers().stableMs;
  const closeLine = opts.closeLine ?? ((line: T) => opts.socketOf(line).close());

  let line: T | null = null;
  let retryTimer: unknown = null;
  let stableTimer: unknown = null;
  let stopped = false;
  let attempt = 0;
  let state: PersistentSocketState = 'connecting';
  let endWatch: (() => void) | null = null;
  /** 7184: replaced silent lines that may still hand in their last frame. */
  const leaving = new Set<() => void>();

  const letLeave = (old: T) => {
    const sock = opts.socketOf(old);
    const gone = () => {
      if (!leaving.delete(gone)) return;
      clearTimer(limit);
      sock.removeEventListener('message', gone);
      closeLine(old);
    };
    const limit = setTimer(gone, LAST_FRAME_MS);
    leaving.add(gone);
    sock.addEventListener('message', gone);
  };

  const report = (next: PersistentSocketState) => {
    if (stopped || state === next) return;
    state = next;
    opts.onStateChange?.(next);
  };

  const dropStableTimer = () => {
    if (stableTimer === null) return;
    clearTimer(stableTimer);
    stableTimer = null;
  };

  const build = (waitedMs: number) => {
    if (stopped) return;
    attempt += 1;
    opts.onAttempt?.(attempt, waitedMs);
    // The callback may tear the whole thing down — a check run does exactly
    // that as soon as it has seen enough attempts. Without this second question
    // a line would stand here that belongs to nobody and that no `close()`
    // reaches any more.
    if (stopped) return;

    const startedAt = now();
    let fresh: T;
    try {
      fresh = opts.open();
    } catch (err) {
      opts.onOpenFailed?.(err);
      report('down');
      // A build that never came about has not worked — lifetime 0.
      const wait = plan.nachAbbruch(0);
      retryTimer = setTimer(() => { retryTimer = null; build(wait); }, wait);
      return;
    }
    line = fresh;

    // Only armed when somebody is watching: an unwatched timer would show up in
    // a check run's clock as a demanded pause that nobody demanded.
    if (opts.onStateChange) {
      const judge = () => {
        stableTimer = null;
        if (stopped || line !== fresh) return;
        // 7184: a connect that still hangs has not stood for a moment.
        if (opts.socketOf(fresh).readyState === WebSocket.CONNECTING) { stableTimer = setTimer(judge, stableMs); return; }
        report('up');
      };
      stableTimer = setTimer(judge, stableMs);
    }

    // `close` comes in EVERY situation exactly once: after an error, after the
    // join gate refuses, and on the ordinary network break. That is why the
    // rebuild hangs here and not on an error callback — otherwise an error that
    // takes the line with it would count twice.
    const sock = opts.socketOf(fresh);
    const lost = (lifetimeMs: number) => {
      line = null;
      endWatch?.();
      endWatch = null;
      dropStableTimer();
      report('down');
      const wait = plan.nachAbbruch(lifetimeMs);
      retryTimer = setTimer(() => { retryTimer = null; build(wait); }, wait);
    };
    sock.addEventListener('close', () => {
      if (stopped || line !== fresh) return;
      lost(now() - startedAt);
    });

    // 7184: the same for a line that dies without ever saying `close`. Its
    // caller hears the event it hangs its teardown on; the guard above keeps
    // that from counting as a second loss.
    endWatch = watchLine({
      socket: sock,
      name: opts.name ?? 'line',
      beatOn: opts.beatOn,
      setTimer,
      clearTimer,
      now,
      onDead: (why: DeadLineWhy) => {
        if (stopped || line !== fresh) return;
        line = null;
        sock.dispatchEvent(new CloseEvent('close', { code: 4800, reason: why }));
        if (stopped) return;
        if (why === 'silent') {
          endWatch = null;
          dropStableTimer();
          report('down');
          letLeave(fresh);
          build(0);
          return;
        }
        // A connect that hung has not worked — lifetime 0.
        lost(why === 'not-open' ? 0 : now() - startedAt);
        closeLine(fresh);
      },
    });
  };

  // 6580: only a PENDING retry is pulled forward; a standing or building line
  // is left alone, so a flapping network cannot start a second chain.
  const rebuildNow = (freshBeat: boolean) => {
    if (stopped || retryTimer === null) return;
    clearTimer(retryTimer);
    retryTimer = null;
    if (freshBeat) plan.neuAnfang();
    build(0);
  };
  const wakeOn = opts.wakeOn ?? defaultWakeOn;
  const unhookWake = wakeOn(() => rebuildNow(true), () => rebuildNow(false));

  build(0);

  return {
    current: () => line,
    state: () => state,
    close: () => {
      stopped = true;
      unhookWake();
      if (retryTimer !== null) { clearTimer(retryTimer); retryTimer = null; }
      dropStableTimer();
      endWatch?.();
      endWatch = null;
      for (const gone of [...leaving]) gone();
      if (line !== null) { closeLine(line); line = null; }
    },
  };
}

/** What pulls a waiting line forward everywhere; a house's line adds its own (house-rooms.ts `wakeWithHouseLine`). */
export function defaultWakeOn(onOnline: () => void, onVisible: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  return wakeOnEvents(window, document, onOnline, onVisible);
}

/** The default hook on any pair of targets — the scenario `house.line-online`
 *  hands its own, so it checks the event names without waking the whole page. */
export function wakeOnEvents(
  win: EventTarget,
  doc: EventTarget & { visibilityState: string },
  onOnline: () => void,
  onVisible: () => void,
): () => void {
  const visible = () => { if (doc.visibilityState === 'visible') onVisible(); };
  win.addEventListener('online', onOnline);
  win.addEventListener(SERVER_BACK_EVENT, onVisible);
  doc.addEventListener('visibilitychange', visible);
  return () => {
    win.removeEventListener('online', onOnline);
    win.removeEventListener(SERVER_BACK_EVENT, onVisible);
    doc.removeEventListener('visibilitychange', visible);
  };
}
