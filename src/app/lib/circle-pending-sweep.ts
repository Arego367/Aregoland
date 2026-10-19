/**
 * The circle queues at start — what may still wait, and until when (3460,
 * Support #74, Card 0.89 / surfaces 0.1.68).
 *
 * WHAT WAS MEASURED. The row above the group list said „In Zustellung" under a
 * group for weeks, about a Sendung from the time the children could not get
 * into it yet. The row reads the queues alone (`readCircleGroupStates`), and
 * two kinds of entry kept it on the clock for good:
 *
 *  1. An entry WITHOUT A DEADLINE. Parked before the deadline column (1758l,
 *     1758m), it gets its deadline on the first flush of its line
 *     (`ensureDeadlines`) — and a line that never comes up again (a device
 *     that is gone, a child reached only over the guardian's relay) never
 *     flushes. Without a deadline the fold reads it as „still trying".
 *  2. An entry TOWARDS A DEVICE THAT IS NO MEMBER ANY MORE. Nobody in the group
 *     waits for it, and it must not go out either: it would hand group content
 *     to a device outside the group.
 *
 * WHAT THE SWEEP DOES. The second kind goes. The first gets its deadline, counted
 * from the newest time stamp the entry carries — it was parked no earlier — and
 * never later than now; past that deadline the row says „Nicht zugestellt" with
 * „Erneut senden", which is the truth (**P16**). Nothing else is touched: an
 * entry whose group or member list this device does not hold is kept, and so
 * are the two timeline events that are MEANT for a device outside the list —
 * `member_removed` (it tells the removed one) and `left` (the group is gone here).
 *
 * Locally only, once at start, like the ledger sweep — and before it, so the
 * ledger lets go of records whose last entry went here.
 */

import { sweepCirclePending, type CircleSweepEntry } from "@/app/lib/circle-receipt-queues";
import { loadGroupMembers, loadGroupMeta } from "@/app/lib/menschen-group-members";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { targetDevice } from "@/app/lib/delivery-queue";
import type { PendingGroupEvent } from "@/app/lib/group-event-pending";

/** Timeline events that go to a device the member list does not name, on purpose. */
const BEYOND_THE_LIST: ReadonlySet<string> = new Set(["member_removed", "left"]);

/**
 * The newest time stamp an entry carries — on itself or one level down (the
 * object a queue wraps: `evt`, `item`, `moment`, `msg`). Keys ending in `At`
 * and `ts`; `null` when it carries none.
 */
export function newestStampOf(item: object): number | null {
  let newest: number | null = null;
  const look = (o: unknown, depth: number) => {
    if (!o || typeof o !== "object" || Array.isArray(o)) return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (k === "_receipt") continue;
      if (typeof v === "string" && (k === "ts" || k.endsWith("At"))) {
        const t = Date.parse(v);
        if (Number.isFinite(t)) newest = newest === null ? t : Math.max(newest, t);
      } else if (depth > 0 && v && typeof v === "object") {
        look(v, depth - 1);
      }
    }
  };
  look(item, 1);
  return newest;
}

export function sweepCirclePendingAtStart(now: number = Date.now()): { removed: number; stamped: number } {
  const members = new Map<string, string[] | null>();
  const membersOf = (groupId: string): string[] | null => {
    if (!members.has(groupId)) {
      const ids = loadGroupMeta(groupId)
        ? loadGroupMembers(groupId).map((m) => m.deviceId).filter((d) => !!d)
        : [];
      // No group here, or no list: this device cannot say who is in it.
      members.set(groupId, ids.length > 0 ? ids : null);
    }
    return members.get(groupId) ?? null;
  };
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  const keep = (e: CircleSweepEntry): boolean => {
    if (!e.groupId) return true;
    if (e.kind === "group-timeline" && BEYOND_THE_LIST.has((e.item as PendingGroupEvent).evt?.action ?? "")) return true;
    const list = membersOf(e.groupId);
    if (!list) return true;
    const device = targetDevice(e.target);
    if (list.includes(device)) return true;
    index ??= buildDeliveryIndex();
    return list.some((m) => index!.sameAccount(m, device));
  };
  return sweepCirclePending({ keep, parkedAt: newestStampOf, now });
}
