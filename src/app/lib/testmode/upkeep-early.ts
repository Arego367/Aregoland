/**
 * 6527j (cards 0.130, 6.73): a role set up anew is a new account. The Testhaus
 * does not know it, and a new `kind` has no guardian. Two upkeep scenarios put
 * that right, but each only once a day: kind's test app was cleared on 23.12.
 * 14:32Z, 26 minutes after the founder's `house.testhaus`; the new kind stood
 * outside until the next one, and for 20 hours every check that reads kind in
 * the Testhaus was skipped. So a standing role asks here, before each pick,
 * whether such a piece is missing, and runs its upkeep then:
 *  - on the Testhaus' founder `house.testhaus`, when a role is no member;
 *  - on elternteil `house.child-care-times`, when `kind` is a member but not
 *    its linked child (standing-child.ts links it).
 */

import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { isContact, partnersNow } from '@/app/lib/testmode/peer';
import { ownTesthaus } from '@/app/lib/testmode/post-block-partner';
import { TESTHAUS_FOUNDER_ROLE, type Partner } from '@/app/lib/testmode/roles-api';
import type { LastRun } from '@/app/lib/testmode/scenarios';
import { isScriptRole } from '@/app/lib/testmode/script-roles';
import { isMyChild } from '@/app/lib/guardian-children';
import { memberHasDevice, type Space } from '@/app/lib/spaces-domain';

/** Missing this long before it counts: a device just set up first gets its contacts and lines. */
export const MISSING_FOR_MS = 5 * 60_000;
/** A run that changed nothing is not repeated at once. A red one keeps its own pause (`RED_AGAIN_MS`). */
export const EARLY_AGAIN_MS = 60 * 60_000;

/** Since when each account is seen missing (memory only — a page load starts anew). */
const missingSince = new Map<string, number>();

export interface EarlyFacts {
  /** The Testhaus as this device holds it, or null. */
  house: Pick<Space, 'members'> | null;
  /** The device roles' accounts; roles asleep are not among them. */
  partners: readonly Partner[];
  contact(deviceId: string): boolean;
  myChild(deviceId: string): boolean;
}

/** The accounts `role` has to take care of now, and with which scenario. */
function missingFor(role: string, f: EarlyFacts): { scenario: string; ids: string[] } | null {
  const { house } = f;
  if (!house) return null;
  const member = (id: string) => house.members.some((m) => memberHasDevice(m, id));
  // Without the contact the upkeep could only turn red; `connection.contacts` makes it.
  const able = f.partners.filter((p) => !isScriptRole(p.role) && f.contact(p.deviceId));
  if (role === TESTHAUS_FOUNDER_ROLE) {
    return { scenario: 'house.testhaus', ids: able.filter((p) => !member(p.deviceId)).map((p) => p.deviceId) };
  }
  if (role === 'elternteil') {
    return { scenario: 'house.child-care-times', ids: able.filter((p) => p.role === 'kind' && member(p.deviceId) && !f.myChild(p.deviceId)).map((p) => p.deviceId) };
  }
  return null;
}

/** The upkeep scenario due early on `role`, or null. `seen` keeps since when each account is missing. */
export function earlyOf(
  role: string,
  f: EarlyFacts,
  last: (id: string) => LastRun | undefined,
  now: number,
  seen: Map<string, number> = missingSince,
): string | null {
  const m = missingFor(role, f);
  for (const id of [...seen.keys()]) if (!m?.ids.includes(id)) seen.delete(id);
  if (!m) return null;
  for (const id of m.ids) if (!seen.has(id)) seen.set(id, now);
  if (!m.ids.some((id) => now - seen.get(id)! >= MISSING_FOR_MS)) return null;
  const run = last(m.scenario);
  return run && (run.red || now - run.at < EARLY_AGAIN_MS) ? null : m.scenario;
}

/** {@link earlyOf} with what this device holds; null too when it cannot be told. */
export async function earlyUpkeep(role: string, last: (id: string) => LastRun | undefined, now = Date.now()): Promise<string | null> {
  if (role !== TESTHAUS_FOUNDER_ROLE && role !== 'elternteil') return null;
  try {
    const partners = await partnersNow(now);
    if (!partners) return null;
    const founderId = role === TESTHAUS_FOUNDER_ROLE
      ? getTestBridge().identity.deviceId
      : partners.find((p) => p.role === TESTHAUS_FOUNDER_ROLE)?.deviceId;
    return earlyOf(role, { house: founderId ? ownTesthaus(founderId) : null, partners, contact: isContact, myChild: isMyChild }, last, now);
  } catch {
    return null;
  }
}
