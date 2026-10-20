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
