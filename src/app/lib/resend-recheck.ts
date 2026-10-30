/**
 * 4126: a waiting entry the flush skipped because its last send is too fresh
 * is looked at again when its spacing ends.
 *
 * THE FINDING. 30.10 kind sent three test pictures right after its page start
 * for a new build; elternteil reloaded for the same build in that second. The
 * file door marks a file as sent the moment it parks it (`sendHistory:
 * "upfront"`), so when the pair room came up seconds later its flush skipped
 * all three as „receipt still on its way" (the 15 s throttle). The line then
 * stood for six minutes — and the flush only runs on a new line, a wave or a
 * wake. None came: 3 of 3 pictures still lay, line connected, 0 resends.
 *
 * WHAT IT DOES. The flush names each room it skipped something in and how long
 * until it is due; one timer per room, the earliest wins, runs the room's
 * flush once more then. It sends nothing itself and decides nothing — the
 * flush asks the spacing again, and the entry goes or waits as before.
 */

/** A skip never schedules sooner than this — a recheck that lands early only skips again. */
export const RECHECK_MIN_MS = 1_000;
/** Past the spacing's end, so the flush finds the entry due and not a millisecond short. */
export const RECHECK_MARGIN_MS = 250;

export interface ResendRecheck {
  /** Something in `roomId` was skipped; it is due in `inMs`. */
  later(roomId: string, inMs: number): void;
  /** Rooms with a recheck pending (tests and diagnostics). */
  pending(): string[];
  stop(): void;
}

export function createResendRecheck(opts: {
  run: (roomId: string) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}): ResendRecheck {
  const now = opts.now ?? Date.now;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const timers = new Map<string, { at: number; handle: unknown }>();
  return {
    later(roomId, inMs) {
      const wait = Math.max(RECHECK_MIN_MS, (Number.isFinite(inMs) ? inMs : 0) + RECHECK_MARGIN_MS);
      const at = now() + wait;
      const old = timers.get(roomId);
      if (old && old.at <= at) return;
      if (old) clearTimer(old.handle);
      const handle = setTimer(() => {
        if (timers.get(roomId)?.handle !== handle) return;
        timers.delete(roomId);
        opts.run(roomId);
      }, wait);
      timers.set(roomId, { at, handle });
    },
    pending: () => [...timers.keys()],
    stop() {
      for (const t of timers.values()) clearTimer(t.handle);
      timers.clear();
    },
  };
}
