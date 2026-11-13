/**
 * 3483: the callee's „Ablehnen“ reaches the caller on the call's own line too.
 *
 * Until then the caller learned of a decline only from the server's push
 * (440an: `push-call-reject` in the service worker, `callreject` from the
 * native shell). A caller without that push — the desktop apps, the Mac and
 * iPhone test world — saw the callee's plain `hangup`: the ringing just
 * stopped, and „Anruf abgelehnt“ never came. The decline now says so on the
 * line itself (`reason: 'rejected'` on its hangup); the push stays as the path
 * for a line that is not up yet. Older versions ignore the field and end the
 * call as before.
 */

import type { CallSignal } from '@/app/lib/p2p-manager';

/** Is this signal the callee declining the call this side is still ringing? */
export function isDeclineOfRinging(signal: Pick<CallSignal, 'action' | 'reason'>, state: string): boolean {
  return signal.action === 'hangup' && signal.reason === 'rejected' && state === 'ringing';
}

/**
 * 4881 — the decline is said more than once. It went out ONCE, sealed on the
 * pair line; a caller that could not open that one frame (an Olm session it
 * lacks — the trail of 13.11.2026: `OlmNoSessionError ×1`) kept ringing until
 * its own timeout, and a caller without the server's push (the desktop apps)
 * never heard „declined“ at all. The unopened frame makes the caller open a
 * fresh session (p2p-manager, 4703v), so a copy sent a moment later opens.
 * The copies carry the first one's nonce: a caller that has it drops them.
 */
export const DECLINE_ECHO_MS: readonly number[] = [1_500, 4_000, 8_000, 15_000, 25_000];

/** Is this the callee's decline (a hangup that says „rejected“)? */
export function isDeclineSignal(signal: Pick<CallSignal, 'action' | 'reason'>): boolean {
  return signal.action === 'hangup' && signal.reason === 'rejected';
}

type EchoTimer = ReturnType<typeof setTimeout>;

/**
 * The copies of one decline per room. A new call on that room — an offer in
 * either direction — ends them: a late copy must never end the next call.
 */
export class DeclineEcho {
  private rooms = new Map<string, EchoTimer[]>();

  constructor(
    private readonly send: (roomId: string, signal: CallSignal) => void,
    private readonly arm: (fn: () => void, ms: number) => EchoTimer = (fn, ms) => setTimeout(fn, ms),
    private readonly disarm: (t: EchoTimer) => void = (t) => clearTimeout(t),
  ) {}

  start(roomId: string, signal: CallSignal): void {
    this.stop(roomId);
    const timers = DECLINE_ECHO_MS.map((ms, i) => this.arm(() => {
      if (i === DECLINE_ECHO_MS.length - 1) this.rooms.delete(roomId);
      this.send(roomId, signal);
    }, ms));
    this.rooms.set(roomId, timers);
  }

  stop(roomId: string): void {
    const timers = this.rooms.get(roomId);
    if (!timers) return;
    for (const t of timers) this.disarm(t);
    this.rooms.delete(roomId);
  }

  isRunning(roomId: string): boolean {
    return this.rooms.has(roomId);
  }
}
