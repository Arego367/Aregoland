/**
 * Scenarios on the tester's order (3964, card 0.130). A few scenarios do not
 * run in the round: they set up a state a person checks by hand — P152's
 * house call with a question standing, about 50 hand steps on two devices —
 * and hold it until the tester ends it. They carry `onOrder` (scenarios.ts);
 * the round leaves them out, and a device runs one only when the tester
 * ordered it for its role:
 *
 *   kz-host action app dev-testauftrag <rolle> <szenario>        start
 *   kz-host action app dev-testauftrag <rolle> <szenario> ende   end the hold
 *
 * The order lies at the server (`/testgeraete/auftrag`, testgeraete.js), one
 * per role. A device runs it once — when it has not run that scenario since
 * the order's time — and the running scenario asks while it holds whether its
 * order still stands (`orderStands`).
 */

import type { Scenario } from '@/app/lib/testmode/scenarios';
import type { TestOrder } from '@/app/lib/testmode/roles-api';

/** Orders this page ran (`<scenario>@<at>`) — the run's own clock need not match the server's. */
const taken = new Set<string>();

export function markOrderTaken(order: TestOrder): void {
  taken.add(`${order.scenario}@${order.at}`);
}

/**
 * The scenario the order asks for now, or null: open, on order only, and not
 * run here since — neither by this page nor (after a reload) since the
 * order's time.
 */
export function orderedScenario(
  order: TestOrder | null | undefined,
  catalog: readonly Scenario[],
  lastAt: (id: string) => number | undefined,
): Scenario | null {
  if (!order || order.endedAt !== null || taken.has(`${order.scenario}@${order.at}`)) return null;
  const s = catalog.find((x) => x.id === order.scenario && x.onOrder);
  if (!s) return null;
  const last = lastAt(s.id);
  return last !== undefined && last >= order.at ? null : s;
}

/**
 * Does the order a held scenario started on still stand? Ended, replaced by a
 * newer one or gone: no. A server that did not answer (`undefined`) keeps it
 * standing — the hold has its own time limit.
 */
export function orderStands(order: TestOrder | null | undefined, startedOn: TestOrder): boolean {
  if (order === undefined) return true;
  return !!order && order.scenario === startedOn.scenario && order.at === startedOn.at && order.endedAt === null;
}
