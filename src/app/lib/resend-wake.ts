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
 *  3. It ends with the item: without an order, a pending file or a circle
 *     queue entry still being tried (deadline not passed, no receipt), the
 *     driver stops for that target. 3642x (CEO 3642au item 5): the circle
 *     queues were not asked before — a group entry for a device that was off
 *     never woke it (`circleQueueLive`, card 11 in the core).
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
 *     count starts over once its room got the line again (3536c: no longer at
 *     an app start — see below). More knocks would not help either: Google keeps only the latest
 *     wake for a device that is off, web push drops one after a minute. A new
 *     send still wakes on its own (`sendWakeup` at the send).
 *     3491: „back" means the room got its LINE (`connected`), not that the
 *     other side showed up on the signaling server. A woken phone joins its
 *     rooms for the 45 s of a thaw and freezes again before any line stands;
 *     counting that as a return started the count over at every thaw, and a
 *     Windows app knocked its targets three times every five minutes all day
 *     (#89, 20.10.).
 *     3536c: the count is kept on the device ({@link ResendWakeDeps.spentStore}),
 *     so an app START no longer starts it over. A phone that a wake brings up
 *     from a killed process starts its WebView fresh — with the count in memory,
 *     every such start knocked its own absent targets twelve times again, and
 *     two frozen phones with an item for each other woke each other around the
 *     clock (#100: a silent wake every 30–60 s for hours, 21.10.). A kept count
 *     ends with the line as before (housekeeping: {@link RESEND_COUNT_KEEP_MS}).
 *
 * THE SENDER-WIDE CAP. The server takes 5 wake-ups per minute per SENDER
 * (ARE-345); since 3536c the silent kinds (`revoke`, `deliver`) count in a pot
 * of their own, so a resend knock no longer takes a direct message's slot (#106:
 * a group message got 429 behind the knocks). The house path takes at most 2 of
 * the audible ones (880). Resend knocks are background traffic with nobody
 * waiting at that moment, so they still take at most
 * {@link RESEND_WAKE_PER_MINUTE}, leaving the silent pot to the wake-back. With
 * several waiting targets this spreads the knocks out; the curve's times are
 * maxima, not a schedule.
 *
 * THE GAP PER TARGET (5579). Within one absence a target's knocks spread out:
 * the first goes at once, each further one waits {@link RESEND_BACKOFF_FIRST_MS}
 * after the last, doubling, up to {@link RESEND_BACKOFF_MAX_MS} (1, 2, 4, 8, 16,
 * 30, 30 … minutes; twelve knocks span about three and a half hours). Before,
 * the curve's flat first five minutes and the minute's budget knocked a dead
 * phone once a minute (#331: 13 pushes in 14 minutes to a phone whose app
 * process had ended, 4.132 „honest limit"): high-priority pushes that open no
 * window, which FCM may answer by lowering the priority. The time of the last
 * knock is kept with the count, so an app start does not shorten a gap; the
 * line back ends the absence and the next one starts immediate again. A new
 * SEND still wakes at once (`sendWakeup` at the send), and what the phone gets
 * on opening stays as it was (`PendingWakeStore`, the wave).
 *
 * NOT covered: the queues that have no deadline row (the ones that are not
 * delivery orders, pending files or circle queues). They have no deadline the
 * waking could end with (bound 3), so they do not drive it.
 */

import type { PeerPresence } from "@/app/lib/delivery-diag";
import { localKey, readLocal, writeLocalBackground } from "@/app/lib/local-store";
import { deliveryAct } from "@/app/lib/core/delivery-core";

/** Resend knocks per minute from this device, all targets together (see head) — the core's numbers, named here for callers. */
export const RESEND_WAKE_PER_MINUTE = 1;
/** Bound 6: resend knocks at one target while it stays off the line. */
export const RESEND_KNOCKS_PER_ABSENCE = 12;
/**
 * 3536c: how long a kept count holds after its first knock. It is housekeeping,
 * not a second round: a target gone for a week (a removed contact, a phone in a
 * drawer) should not leave its line behind for ever. Within it the count ends
 * only with the line — however often the app starts.
 */
export const RESEND_COUNT_KEEP_MS = 7 * 24 * 60 * 60_000;

/** 5579: the gap after a target's first knock of an absence; it doubles per knock — the core's number. */
export const RESEND_BACKOFF_FIRST_MS = 60_000;
/** 5579: the longest gap between two knocks at one target — the core's number. */
export const RESEND_BACKOFF_MAX_MS = 30 * 60_000;

/** 3536c: one kept count — the room it was spent at, how many knocks, since when; 5579: when the last one went. */
export interface ResendSpent {
  roomId: string;
  count: number;
  since: number;
  /** 5579: the last knock's time (a count kept before 5579 has none — it counts from `since`). */
  last?: number;
}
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
  /** Does this target still have an item being tried — an order, a pending file or a circle queue entry, deadline not passed? */
  hasLiveItem(target: string, roomId: string, now: number): Promise<boolean>;
  /** The curve's next slot for this target (`nextWakeDueAt`). */
  nextWakeDueAt(target: string, now: number): number;
  /**
   * Knock once — `sendWakeup(…, 'revoke')`. The result decides no timing
   * (bound 4); only a knock that never left (`Netzfehler`) is not counted (4691c).
   * `nth` is this knock's place in the target's count (bound 6), for the log:
   * „wakeup gesendet typ=revoke" alone did not say a series ends (3737b).
   */
  knock(target: string, nth: number): Promise<string>;
  /** The shortest wait after a knock, whatever it answered (the 20-s rhythm). */
  minGapMs: number;
  /** How long a room gets to learn whether its other side is there before the first look. */
  firstLookMs: number;
  /** 2076az: rooms with a waiting item and no line — what the sweep looks at. */
  listWaitingRooms(): Promise<string[]>;
  /** `fn` hands back the tick's promise, so a test clock can wait for it to settle. */
  setTimer(fn: () => Promise<void>, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** 3536c: where the counts survive an app start; without it they live in memory only. */
  spentStore?: {
    load(): Record<string, ResendSpent>;
    save(spent: Record<string, ResendSpent>): void;
  };
}

export interface ResendWaker {
  /** A wave found these rooms without a line — look at each of them. */
  consider(roomIds: readonly string[]): void;
  /** 2076az: look by itself every RESEND_SWEEP_MS, without waiting for a wave. */
  start(): void;
  /** Stop everything (unmount). */
  stop(): void;
}

/*
 * 4454ax: which rooms get a look, whom a look knocks, the minute's budget, the
 * cap per absence, the counts kept across a start and the sweep's forgetting
 * are the core's (card 0 part `delivery`, `transport::delivery::resend_wake`,
 * card 0 0.134.8). Here the readings come in through `deps`, the timers run,
 * the knock goes out and the counts are stored where the core says.
 */
export function createResendWaker(deps: ResendWakeDeps): ResendWaker {
  const timers = new Map<string, unknown>();
  let kept: string | null = null;
  try { kept = JSON.stringify(deps.spentStore?.load() ?? {}); } catch { /* nothing kept — start from zero, as before 3536c */ }
  const id = deliveryAct<{ id: number }>({ op: "rwNew", kept, now: deps.now() }).id;
  const persist = (saves: ReadonlyArray<Record<string, ResendSpent>>) => {
    for (const spent of saves) {
      try { deps.spentStore?.save(spent); } catch { /* the count in memory still holds */ }
    }
  };
  let stopped = false;
  /** Looks past their first answer: a stop lets them finish as before, the core's waker leaves after the last. */
  let inFlight = 0;
  const dropIfDone = () => { if (stopped && inFlight === 0) deliveryAct({ op: "rwDrop", id }); };
  let sweepTimer: unknown = undefined;

  const schedule = (target: string, roomId: string, ms: number) => {
    if (stopped) return;
    const before = timers.get(target);
    if (before !== undefined) deps.clearTimer(before);
    timers.set(target, deps.setTimer(() => tick(target, roomId), Math.max(0, ms)));
  };

  type Saves = { saves: Array<Record<string, ResendSpent>> };
  const tick = async (target: string, roomId: string) => {
    timers.delete(target);
    if (stopped) return;
    const now = deps.now();
    const look = deliveryAct<{ do: string } & Saves>({
      op: "rwTick", id, target, now, connected: deps.connected(roomId), absent: deps.presence(roomId) === "absent",
    });
    persist(look.saves);
    if (look.do !== "live") return;
    inFlight++;
    try { await look2(target, roomId, now); } finally { inFlight--; dropIfDone(); }
  };
  const look2 = async (target: string, roomId: string, now: number) => {
    const live = await deps.hasLiveItem(target, roomId, now);
    const step = deliveryAct<{ do: string; ms?: number; nth?: number } & Saves>({
      op: "rwLive", id, target, room: roomId, now, live, nextDue: live ? deps.nextWakeDueAt(target, now) : now,
    });
    persist(step.saves);
    if (step.do === "again") { schedule(target, roomId, step.ms ?? 0); return; }
    if (step.do !== "knock") return;
    const nth = step.nth ?? 1;
    let answer = "";
    try { answer = await deps.knock(target, nth); } catch { /* bound 4: the next slot is the answer */ }
    const after = deps.now();
    const next = deliveryAct<{ ms: number } & Saves>({
      op: "rwKnocked", id, target, nth, answer, after, gap: deps.minGapMs, nextDue: deps.nextWakeDueAt(target, after),
    });
    persist(next.saves);
    schedule(target, roomId, next.ms);
  };

  const consider = (roomIds: readonly string[]) => {
    const rooms = roomIds.map((roomId) => {
      const target = deps.targetOfRoom(roomId);
      return { room: roomId, target, busy: target ? timers.has(target) : false, absent: target && !timers.has(target) ? deps.presence(roomId) === "absent" : false };
    });
    for (const [target, roomId] of deliveryAct<Array<[string, string]>>({ op: "rwConsider", id, rooms })) {
      schedule(target, roomId, deps.firstLookMs);
    }
  };

  const sweep = async () => {
    sweepTimer = undefined;
    if (stopped) return;
    const spentRooms = deliveryAct<string[]>({ op: "rwSweepRooms", id, now: deps.now() });
    const done = deliveryAct<{ save: Record<string, ResendSpent> | null }>({ op: "rwSweepDone", id, connected: spentRooms.map((r) => deps.connected(r)) });
    if (done.save) persist([done.save]);
    try { consider(await deps.listWaitingRooms()); } catch { /* the next sweep looks again */ }
    if (!stopped) sweepTimer = deps.setTimer(sweep, RESEND_SWEEP_MS);
  };

  return {
    consider(roomIds) { if (!stopped) consider(roomIds); },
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
      dropIfDone();
    },
  };
}

/** 3536c: the kept counts (bound 6) — see {@link ResendWakeDeps.spentStore}. */
const RESEND_SPENT_KEY = localKey("aregoland_resend_knocks", {
  stays: "transport",
  why: "How often this device already knocked each absent target since its last line — this device's own knocking, which no other device does for it.",
});

/** 3536c: the kept counts in the key storage. Losing them costs one more round of knocks, nothing else. */
export const resendSpentLocalStore: NonNullable<ResendWakeDeps["spentStore"]> = {
  load() {
    const raw = readLocal(RESEND_SPENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, ResendSpent>) : {};
  },
  save(spent) {
    writeLocalBackground(RESEND_SPENT_KEY, JSON.stringify(spent));
  },
};
