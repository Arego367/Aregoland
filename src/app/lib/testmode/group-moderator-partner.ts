/**
 * 7308 — the callee's half of `calls.group-moderator`: the caller asks twice,
 * before and after its line to our server dropped, who has the moderator's
 * buttons here. The group call itself is served by `serveGroupCall`.
 */

import type { TestGroupCall } from '@/app/lib/testmode/app-bridge';
import { sendReport } from '@/app/lib/testmode/partner-half';
import { hasReceipt } from '@/app/lib/testmode/peer';
import { trailText } from '@/app/lib/testmode/test-text';

/** The caller's question; its answer carries the same nonce. */
export function groupModeratorNonce(nonce: string, when: 'before' | 'after'): string {
  return `${nonce}${when === 'before' ? 'p' : 'q'}`;
}

/** The answer „the caller moderates, and nobody else" — so this side has no buttons. */
export const GROUP_LED_BY_CALLER = 'Leiter: nur der Anrufer';

/** Who has the moderator's buttons, as this device's call screen draws them. */
export function groupModeratorText(moderators: string[], caller: string): string {
  if (moderators.length === 1 && moderators[0] === caller) return GROUP_LED_BY_CALLER;
  return `Leiter: ${moderators.map((id) => (id === caller ? 'der Anrufer' : `${id.slice(0, 12)}…`)).join(', ') || 'niemand'}`;
}

const LOOK_MS = 1_000;
/** As long as such a call is watched at most. */
const WATCH_MS = 200_000;

/** Answers each of the two questions once, while the call runs. */
export function answerWhoModerates(group: Pick<TestGroupCall, 'now'>, caller: string, nonce: string, note: (text: string) => void): void {
  const open = new Set([groupModeratorNonce(nonce, 'before'), groupModeratorNonce(nonce, 'after')]);
  const end = Date.now() + WATCH_MS;
  let seen = false;
  const tick = setInterval(() => {
    const g = group.now();
    if (g) seen = true;
    if (!open.size || Date.now() > end || (seen && !g)) { clearInterval(tick); return; }
    if (!g) return;
    for (const ask of open) {
      if (!hasReceipt(caller, ask)) continue;
      open.delete(ask);
      const text = groupModeratorText(g.moderators ?? [], caller);
      note(text);
      void sendReport(caller, trailText(ask, text), (why) => note(`Antwort zum Leiter nicht gesendet (${why})`));
    }
  }, LOOK_MS);
}
