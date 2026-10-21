/**
 * The resend wake (2076v, Aras at 2076u: „wecken, aber nicht zu viel").
 *
 * WHY. A wake-up went out only when something was first sent. A resend from a
 * wave never woke anybody, so an item for a device that was off at that moment
 * waited silently until that device happened to be online at the same time as
 * the sender — a day and more in Support #129 (2076d).
 *
 * WHEN. A wave hands it the rooms without a line (`consider`), and it also
 * looks by itself every {@link RESEND_SWEEP_MS} (`start`, 2076az): waves come
 * only on start, network back, app in front, unlock or an incoming wake, so a
 * foreground app on a steady network could otherwise wait without end.
 *
 * WHAT. For a room whose other side is MEASURED to be off the line
 * (`peerPresence === "absent"`) and whose target still has an item being tried,
 * the sender knocks again — on the per-target curve 1924 built in `sendWakeup`
 * (window, growing pause up to an hour, reset on every sign of life). It reads
 * the curve's next slot ({@link nextWakeDueAt}) and knocks only then, so a send
 * and a resend to the same device share one window, and nothing here sets a
 * second timing. The bounds, one per line of 2076v:
 *
 *  1. Only a target measured off the line: `absent`, never `unknown` or present.
 *  2. One curve: the knock IS `sendWakeup`, the wait IS the curve's next slot.
 *  3. It ends with the item: without an order or a pending file still being
 *     tried (deadline not passed, no receipt), the driver stops for that target.
 *  4. A throttled or refused answer is not swallowed: whatever came back, the
 *     next knock is simply the curve's next slot — never „given up".
 *  5. Nothing towards the user: the knock is the silent kind `revoke`, which the
 *     server lets through without a sound slot and both shells show nothing for
 *     (`WakeupNotifier.kt`, `sw.ts`); the receiving app joins the room and fetches.
 *  6. It ends with the absence too (3435b): an item with no deadline (the
 *     guardian bridge ends on an event, a stock entry has no `triesUntil` yet)
 *     never ends bound 3, and the curve's pause stops growing at five minutes —
 *     a Windows guardian knocked its child's phone every five minutes for six
 *     hours and more (#48, #66). So a target gets at most
 *     {@link RESEND_KNOCKS_PER_ABSENCE} resend knocks while it stays away; the
 *     count starts over once it is measured on the line again or the app
 *     starts. More knocks would not help either: Google keeps only the latest
 *     wake for a device that is off, web push drops one after a minute. A new
 *     send still wakes on its own (`sendWakeup` at the send).
 *     3491: „back" means the room got its LINE (`connected`), not that the
 *     other side showed up on the signaling server. A woken phone joins its
 *     rooms for the 45 s of a thaw and freezes again before any line stands;
 *     counting that as a return started the count over at every thaw, and a
 *     Windows app knocked its targets three times every five minutes all day
 *     (#89, 20.10.).
 *
 * THE SENDER-WIDE CAP. The server takes 5 wake-ups per minute per SENDER, across
 * all kinds (ARE-345). The house path takes at most 2 of them (880). Resend
 * knocks are background traffic with nobody waiting at that moment, so they take
 * at most {@link RESEND_WAKE_PER_MINUTE}; a direct message to an offline person
 * keeps the rest. With several waiting targets this spreads the knocks out; the
 * curve's times are maxima, not a schedule.
 *
 * NOT covered: the queues that have no deadline row (the ones that are not
 * delivery orders or pending files). They have no deadline the waking could end
 * with (bound 3), so they do not drive it.
 */

import type { PeerPresence } from "@/app/lib/delivery-diag";

/** Resend knocks per minute from this device, all targets together (see head). */
export const RESEND_WAKE_PER_MINUTE = 1;
/** Bound 6: resend knocks at one target while it stays off the line. */
export const RESEND_KNOCKS_PER_ABSENCE = 12;
const MINUTE_MS = 60_000;

/**
 * 2076az: how often the waker looks for waiting rooms by itself. A wave comes
 * only on start, network back, app in front, unlock or an incoming wake — a
 * foreground app on a steady network can go without one for as long as it stays
 * open. Sweeping more often than the waker may knock gains nothing.
 */
export const RESEND_SWEEP_MS = MINUTE_MS / RESEND_WAKE_PER_MINUTE;

export interface ResendWakeDeps {
  now(): number;
  /** Is the other side of this pair room on the signaling line? */
  presence(roomId: string): PeerPresence;
  /** 3491: does this room have its line (the P2P connection stands)? Only that ends an absence. */
  connected(roomId: string): boolean;
  /** The target device of a pair room of this account, else `null`. */
  targetOfRoom(roomId: string): string | null;
  /** Does this target still have an item being tried — an order or a pending file, deadline not passed? */
  hasLiveItem(target: string, roomId: string, now: number): Promise<boolean>;
  /** The curve's next slot for this target (`nextWakeDueAt`). */
  nextWakeDueAt(target: string, now: number): number;
  /** Knock once — `sendWakeup(…, 'revoke')`. The result is not read (bound 4). */
  knock(target: string): Promise<string>;
  /** The shortest wait after a knock, whatever it answered (the 20-s rhythm). */
  minGapMs: number;
  /** How long a room gets to learn whether its other side is there before the first look. */
  firstLookMs: number;
  /** 2076az: rooms with a waiting item and no line — what the sweep looks at. */
  listWaitingRooms(): Promise<string[]>;
  /** `fn` hands back the tick's promise, so a test clock can wait for it to settle. */
  setTimer(fn: () => Promise<void>, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface ResendWaker {
  /** A wave found these rooms without a line — look at each of them. */
  consider(roomIds: readonly string[]): void;
  /** 2076az: look by itself every RESEND_SWEEP_MS, without waiting for a wave. */
  start(): void;
  /** Stop everything (unmount). */
  stop(): void;
}

export function createResendWaker(deps: ResendWakeDeps): ResendWaker {
  const timers = new Map<string, unknown>();
  const knocks: number[] = [];
  /** Bound 6: resend knocks per target since it was last measured on the line. */
  const spent = new Map<string, { roomId: string; count: number }>();
  const capped = (target: string) => (spent.get(target)?.count ?? 0) >= RESEND_KNOCKS_PER_ABSENCE;
  /** A target whose room got its line starts its count over — looked at on every sweep. */
  const forgetReturned = () => {
    for (const [target, s] of spent) if (deps.connected(s.roomId)) spent.delete(target);
  };
  let stopped = false;
  let sweepTimer: unknown = undefined;

  const budgetFreeAt = (now: number): number => {
    while (knocks.length > 0 && now - knocks[0] >= MINUTE_MS) knocks.shift();
    return knocks.length < RESEND_WAKE_PER_MINUTE ? now : knocks[0] + MINUTE_MS;
  };

  const schedule = (target: string, roomId: string, ms: number) => {
    if (stopped) return;
    const before = timers.get(target);
    if (before !== undefined) deps.clearTimer(before);
    timers.set(target, deps.setTimer(() => tick(target, roomId), Math.max(0, ms)));
  };

  const tick = async (target: string, roomId: string) => {
    timers.delete(target);
    if (stopped) return;
    const now = deps.now();
    // Bound 1 and 3: stop — the next wave looks again.
    if (deps.connected(roomId)) spent.delete(target);
    if (deps.presence(roomId) !== "absent") return;
    // Bound 6: enough knocks for this absence.
    if (capped(target)) return;
    if (!(await deps.hasLiveItem(target, roomId, now))) return;
    const due = Math.max(deps.nextWakeDueAt(target, now), budgetFreeAt(now));
    if (due > now) { schedule(target, roomId, due - now); return; }
    knocks.push(now);
    spent.set(target, { roomId, count: (spent.get(target)?.count ?? 0) + 1 });
    try { await deps.knock(target); } catch { /* bound 4: the next slot is the answer */ }
    const after = deps.now();
    schedule(target, roomId, Math.max(deps.minGapMs, deps.nextWakeDueAt(target, after) - after));
  };

  const consider = (roomIds: readonly string[]) => {
    for (const roomId of roomIds) {
      const target = deps.targetOfRoom(roomId);
      if (!target || timers.has(target)) continue;
      // Bound 6: a target whose knocks are spent waits until it was back.
      if (capped(target) && deps.presence(roomId) === "absent") continue;
      schedule(target, roomId, deps.firstLookMs);
    }
  };

  const sweep = async () => {
    sweepTimer = undefined;
    if (stopped) return;
    forgetReturned();
    try { consider(await deps.listWaitingRooms()); } catch { /* the next sweep looks again */ }
    if (!stopped) sweepTimer = deps.setTimer(sweep, RESEND_SWEEP_MS);
  };

  return {
    consider,
    start() {
      if (stopped || sweepTimer !== undefined) return;
      sweepTimer = deps.setTimer(sweep, RESEND_SWEEP_MS);
    },
    stop() {
      stopped = true;
      if (sweepTimer !== undefined) deps.clearTimer(sweepTimer);
      sweepTimer = undefined;
      for (const h of timers.values()) deps.clearTimer(h);
      timers.clear();
    },
  };
}
