/**
 * 6932 (card 0.130) — a red that only says „the partner was off the server".
 *
 * Some house checks need a device really away (away.ts): the Testhaus' founder
 * is off for up to 8 min in `house.member-join-away`. Whoever asks it for
 * something in that window gets no answer, and that is no finding. Such a red
 * is not sent; the scenario runs again once the partner is back. It stays a
 * red when the partner was there, when the absence belonged to this device's
 * own scenario (then it is what is being checked), or when the test server
 * did not say.
 */

import type { ScenarioResult } from '@/app/lib/testmode/runner';
import { fetchPartners, TESTHAUS_FOUNDER_ROLE, type Partner, type TestRoleName } from '@/app/lib/testmode/roles-api';
import { askedPartnersSince } from '@/app/lib/testmode/peer';

/** After its return a partner's lines come up one by one (24.12.: the last 2.5 min after) — its silence counts from here on. */
export const BACK_SETTLE_MS = 3 * 60_000;

/**
 * Scenarios that need a partner without a test text to it: one role by a frame
 * of the house, or any partner by its pair line (6991: `connection.pair-rooms`
 * waits for every partner's line, 24.12. it went red over the founder's 8 min).
 */
const NEEDS_WITHOUT_TEXT: Readonly<Record<string, TestRoleName | 'any'>> = {
  'house.transport': TESTHAUS_FOUNDER_ROLE,
  'connection.pair-rooms': 'any',
  'connection.line-rebuild': 'any',
};

/**
 * Until when the scenario of the red `r` is put off: the latest return of a
 * partner it asked that was off for somebody else during the run; null = the
 * red counts.
 */
export function putOffUntil(
  r: Pick<ScenarioResult, 'scenario' | 'ok' | 'at'>,
  partners: readonly Partner[],
  asked: ReadonlySet<string>,
  now: number,
): number | null {
  if (r.ok) return null;
  const needs = NEEDS_WITHOUT_TEXT[r.scenario];
  let until: number | null = null;
  for (const p of partners) {
    const a = p.away;
    if (!a || a.forMe) continue;
    if (!asked.has(p.deviceId) && needs !== 'any' && needs !== p.role) continue;
    const settled = now + a.leftMs + BACK_SETTLE_MS;
    if (settled <= r.at) continue;
    until = Math.max(until ?? 0, settled, now);
  }
  return until;
}

/** {@link putOffUntil} with what the test server says now. */
export async function heldForAwayPartner(r: ScenarioResult): Promise<number | null> {
  if (r.ok) return null;
  const list = await fetchPartners();
  return list ? putOffUntil(r, list, askedPartnersSince(r.at), Date.now()) : null;
}
