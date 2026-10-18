/**
 * The listen latch: no shared signaling line opens before everything that
 * listens on it is registered (Deckblatt 1966, card 0.35).
 *
 * WHY IT EXISTS. `P2PManager` and `device-sync-mesh` keep ONE callback slot per
 * message kind and call it as `cb?.(…)` — a frame that arrives while the slot is
 * empty is gone. The server is no mailbox (S2), so nothing brings it back. Until
 * 1966 the order „register, then connect" held only because the registering
 * hooks and the connecting effect sat in the same component of `App.tsx`, one
 * declared after the other: a property of one file's layout, not of the code.
 * Since the receive wiring loads after the first paint (`BackgroundPiece`), the
 * order is enforced here instead.
 *
 * WHAT IT GATES. Exactly one thing: `SignalingMux.boot()`, the single place that
 * opens the shared line. Every P2P room, every own-device link and every peer
 * connection they build hangs on that line — a peer connection only comes into
 * being inside a signaling handler, so nothing reaches the wire around it (S12).
 * There is no way to skip it, not for calls and not for our own code.
 *
 * WHAT IT DOES NOT TOUCH. How a frame is handled, acknowledged or retried. A
 * room joined while the latch is shut stays registered on the mux — the same
 * state as a line that is still connecting — and joins when the line opens; a
 * frame sent meanwhile gets `false` from `sendToRoom`, which every caller already
 * treats as „not sent, keep it pending". The latch adds no queue of its own
 * beyond the one line waiting to boot.
 *
 * WHO ARMS IT. `App.tsx`, at module level, next to the lazy `BackgroundPiece` —
 * the latch exists exactly where the late registration exists. A context that
 * never loads `App.tsx` (a test page importing the mux or `P2PManager` on its
 * own) has nothing that registers late, so an unarmed latch counts as open.
 * Arming is not an opt-out a caller can choose: no caller of `connect`,
 * `ensureFreshConnection` or `wake` sees it, and the one module that loads the
 * piece cannot be loaded without arming.
 *
 * WHO OPENS IT. Only `BackgroundPiece`, as the last step of a COMPLETE setup.
 * A half-registered piece leaves it shut. If it never opens, `ListenLatchBanner`
 * says so — the app must never sit silently „offline" (P14).
 */

import { armEarlyEvents, stopEarlyEvents } from "@/app/lib/early-events";

let armed = false;
let open = false;
const waiters = new Set<() => void>();

/** Event fired once when the latch opens — for the banner and the measurement. */
export const LISTEN_LATCH_OPEN_EVENT = "aregoland-listen-latch-open";

/** Event fired when the setup that would open the latch failed. */
export const LISTEN_SETUP_FAILED_EVENT = "aregoland-listen-setup-failed";

let setupFailed = false;
let armedAt: number | null = null;

/** Is everything that listens on the shared line registered? */
export function isListening(): boolean {
  return open || !armed;
}

/** Is there a latch at all — i.e. was `App.tsx` loaded? */
export function isListenLatchArmed(): boolean {
  return armed;
}

/** Called once by `App.tsx` at module level. Never un-arms. */
export function armListenLatch(): void {
  if (open || armed) return;
  armed = true;
  armedAt = typeof performance !== "undefined" ? performance.now() : null;
  // Was vor dem Stück ankommt, hebt es auf (`early-events.ts`). Läuft der
  // Rückstand über, steht das im Banner — nichts geht still verloren (P16).
  armEarlyEvents(() => {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(EARLY_EVENTS_OVERFLOW_EVENT));
  });
}

/** Event fired when the early-event backlog hit its bound. */
export const EARLY_EVENTS_OVERFLOW_EVENT = "aregoland-early-events-overflow";

/** `performance.now()` at the moment the latch was armed, or `null`. */
export function listenLatchArmedAt(): number | null {
  return armedAt;
}

/** Why the latch stayed shut: the piece never arrived, or its setup threw. */
export type ListenSetupFailure = "load" | "setup";

let failureKind: ListenSetupFailure | null = null;

/**
 * The piece could not be loaded (`"load"`), or its setup threw before it opened
 * the latch (`"setup"`). The latch stays shut — a half-registered piece must not
 * listen — and `ListenLatchBanner` shows why (P14). A load failure wins: with
 * the piece missing, not only receiving is gone but every surface in it, and the
 * notice has to say that too.
 */
export function reportListenSetupFailure(reason: unknown, kind: ListenSetupFailure = "setup"): void {
  if (open) return;
  setupFailed = true;
  if (failureKind !== "load") failureKind = kind;
  console.warn("[listen-latch] setup failed, the shared line stays shut:", reason);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LISTEN_SETUP_FAILED_EVENT));
}

/**
 * How long the latch may stay shut before it counts as failed, without a
 * reported failure. The piece is precached, so it normally opens well within the
 * first second; this bound only catches a setup that hangs without throwing.
 */
export const LISTEN_LATCH_WATCH_MS = 30_000;

/** Event fired when the watch clock is held or restarted — the banner re-times. */
export const LISTEN_LATCH_WATCH_EVENT = "aregoland-listen-latch-watch";

let waitingForAccount = false;

function announceWatch(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LISTEN_LATCH_WATCH_EVENT));
}

/**
 * No account on this device yet (first start, the person is still in the
 * welcome flow): there is nothing to receive, so the watch does not run. Until
 * 3202bb the clock ran from `armListenLatch` at load, and a first start whose
 * account took longer than `LISTEN_LATCH_WATCH_MS` showed „Nachrichten kommen
 * gerade nicht an" right after the account stood. Called by `BackgroundPiece`.
 */
export function holdListenLatchWatch(): void {
  if (open || waitingForAccount) return;
  waitingForAccount = true;
  announceWatch();
}

/** The setup starts now (an account stands) — the watch counts from here. */
export function startListenLatchWatch(): void {
  if (open || !waitingForAccount) return;
  waitingForAccount = false;
  armedAt = typeof performance !== "undefined" ? performance.now() : null;
  announceWatch();
}

/** A shut latch that is KNOWN to fail — not the ordinary first moment after start. */
export type ListenLatchFailure = ListenSetupFailure | "stuck";

/**
 * The one answer to „is receiving known to be down right now?" (1966z).
 *
 * `null` in the ordinary first moment after start, while the piece is still
 * coming: then waiting is right, the line opens a moment later. A value only
 * when the notice stands — the piece did not arrive (`"load"`), its setup threw
 * (`"setup"`), or it is still shut after `LISTEN_LATCH_WATCH_MS` (`"stuck"`).
 * Whatever would otherwise wait on the shared line and then blame the other
 * side (a call, a device that „is not reachable") asks this first and gives the
 * notice's reason instead.
 */
export function listenLatchFailure(): ListenLatchFailure | null {
  if (!armed || open) return null;
  if (setupFailed) return failureKind ?? "setup";
  if (waitingForAccount) return null;
  return armedAt !== null && typeof performance !== "undefined" && performance.now() - armedAt >= LISTEN_LATCH_WATCH_MS
    ? "stuck"
    : null;
}

/**
 * The notice's own text for that state — one statement, used by the notice and
 * by every place that has to give the reason (A22). `null` when nothing fails.
 */
export function listenLatchReasonKeys(
  failure: ListenLatchFailure | null = listenLatchFailure(),
): { title: string; desc: string } | null {
  if (failure === null) return null;
  return failure === "load"
    ? { title: "listenLatch.loadTitle", desc: "listenLatch.loadDesc" }
    : { title: "listenLatch.title", desc: "listenLatch.desc" };
}

/**
 * Run `fn` once the latch is open — immediately if it already is. The same
 * function passed twice runs once (a Set), so a caller that asks again while
 * waiting does not pile up.
 */
export function whenListening(fn: () => void): void {
  if (isListening()) {
    fn();
    return;
  }
  waiters.add(fn);
}

/** Opened by `BackgroundPiece` after its complete setup — and only there. */
export function openListening(): void {
  if (open) return;
  open = true;
  try {
    performance.mark("aregoland:listen-latch-open");
  } catch {
    /* no User Timing (tests) */
  }
  // Alles registriert: der Rückstand hat gedient, ab hier hört das Stück selbst.
  stopEarlyEvents();
  const pending = [...waiters];
  waiters.clear();
  for (const fn of pending) {
    try {
      fn();
    } catch {
      /* one waiter must not keep the others shut */
    }
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LISTEN_LATCH_OPEN_EVENT));
}
