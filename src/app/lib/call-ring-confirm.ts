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
 * `RING_CONFIRM_FALLBACK_MS` — the caller then shows „Es klingelt …" as it did
 * before the answer existed, and is never stuck on the connecting screen.
 *
 * N2 (3851j): the gate is part of the call's state machine (`call-machine.ts`,
 * its `ringConfirm` deadline and `peerRinging`); this file keeps what the call
 * window shows of it — `tests/call-ring-confirm.smoke.mjs`.
 */

import type { CallState as ManagerCallState } from "@/app/lib/call-manager";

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
