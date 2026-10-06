/**
 * Ring confirmation for the 1:1 call (caller side).
 *
 * The caller's call manager sits in 'ringing' from the moment the offer goes
 * out — that only says the call signals CAN be delivered, not that anything
 * rings over there. The callee's device answers with a `ringing` call signal
 * once it really shows the incoming ring (call window or in-app banner). Until
 * that answer comes, the caller keeps the connecting screen („Sichere
 * Verbindung wird erstellt …", only „Abbrechen"); with it, „Es klingelt …".
 *
 * Older callees never send that answer. So the gate opens on its own after
 * {@link RING_CONFIRM_FALLBACK_MS} — the caller then shows „Es klingelt …" as it
 * did before the answer existed, and is never stuck on the connecting screen.
 *
 * Pure (timer functions injectable) so the transitions can be tested without a
 * browser — `tests/call-ring-confirm.smoke.mjs`.
 */

import type { CallState as ManagerCallState } from "@/app/lib/call-manager";

/**
 * How long the caller waits for the callee's `ringing` answer before showing
 * „Es klingelt …" anyway. A callee that is awake answers within a second (offer
 * received → ring shown → one sealed signal back over relay/DataChannel); 4 s
 * leaves room for a slow relay round trip without making the old-callee case
 * (no answer ever) feel like a hang — today the caller shows „Es klingelt …"
 * right away, so the fallback costs at most these few seconds.
 */
export const RING_CONFIRM_FALLBACK_MS = 4_000;

type TimerFns = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const defaultTimers: TimerFns = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** Why the gate opened — for the call diagnostics only. */
export type RingConfirmReason = "peer" | "fallback";

/**
 * One outgoing call attempt's „does it really ring over there?" flag.
 * `arm()` when the offer goes out; `confirm()` on the callee's answer;
 * `reset()` when the attempt ends. `onChange` fires on every flip.
 */
export class RingConfirmGate {
  private confirmed = false;
  private timer: unknown = null;

  constructor(
    private readonly onChange: (confirmed: boolean, reason: RingConfirmReason | null) => void,
    private readonly timers: TimerFns = defaultTimers,
    private readonly fallbackMs: number = RING_CONFIRM_FALLBACK_MS,
  ) {}

  isConfirmed(): boolean { return this.confirmed; }

  /** Start waiting for the answer (idempotent while armed or confirmed). */
  arm(): void {
    if (this.confirmed || this.timer !== null) return;
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      this.open("fallback");
    }, this.fallbackMs);
  }

  /** The callee's device rings (or already accepted — it rang before that). */
  confirm(): void { this.open("peer"); }

  /** The attempt is over — back to „not confirmed" for the next one. */
  reset(): void {
    this.clearTimer();
    if (!this.confirmed) return;
    this.confirmed = false;
    this.onChange(false, null);
  }

  private open(reason: RingConfirmReason): void {
    this.clearTimer();
    if (this.confirmed) return;
    this.confirmed = true;
    this.onChange(true, reason);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    this.timers.clearTimeout(this.timer);
    this.timer = null;
  }
}

/** The call window's state ('dialing' = connecting screen with only „Abbrechen"). */
export type DialOverlayState = ManagerCallState | "dialing";

/**
 * Which state the call window shows. `outgoingDialing` is the waiting phase
 * before any call manager runs (no secure line yet); `peerRinging` is the ring
 * confirmation above. Only the caller's 'ringing' depends on it — every other
 * state passes through unchanged.
 */
export function dialOverlayState(
  callState: ManagerCallState,
  outgoingDialing: boolean,
  peerRinging: boolean,
): DialOverlayState {
  if (callState === "idle") return outgoingDialing ? "dialing" : "idle";
  if (callState === "ringing" && !peerRinging) return "dialing";
  return callState;
}
