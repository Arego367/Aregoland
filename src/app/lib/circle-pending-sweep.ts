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
 *
 * 3911 (Aras): AN INVITATION TO SOMEBODY WHO IS ALREADY IN. The row stood on
 * „In Zustellung" and then on „Nicht zugestellt" with „Erneut senden" over a
 * group his children sat in. The waiting `group_announce` towards them never
 * came back acknowledged: an app that already holds the group and refuses
 * what else the invitation carries kept quiet instead of saying „got it" (the
 * receiver side is fixed in `use-p2p-handlers.ts`, `TIMELINE_ANNOUNCE_ALREADY_IN_WHY`).
 * Here the sender side: whoever wrote in the group after my invitation was
 * built holds the group — the invitation has done its job and goes, at start
 * from the group's history ({@link sweepCirclePendingAtStart}) and the moment
 * such a message arrives ({@link settleGroupInviteHeardFrom}). Only the
 * invitation: what else waits for that member still waits.
 */

import { sweepCirclePending, type CircleSweepEntry } from "@/app/lib/circle-receipt-queues";
import { loadGroupMembers, loadGroupMeta } from "@/app/lib/menschen-group-members";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { targetDevice } from "@/app/lib/delivery-queue";
import {
  GROUP_EVENT_PENDING_PREFIX, loadGroupEventPending, writeGroupEventPending, type PendingGroupEvent,
} from "@/app/lib/group-event-pending";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { loadHistory } from "@/app/lib/chats";
import { listLocalKeys } from "@/app/lib/local-store";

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

/**
 * 3911: the newest moment a device of this person wrote into the group, as
 * this device's history of it holds it (`at`, ms) — `null` when it holds none.
 */
function lastWordInGroup(
  history: ReadonlyArray<{ sender?: string; senderDeviceId?: string; at?: number }>,
  device: string,
  samePerson: (a: string, b: string) => boolean,
): number | null {
  let newest: number | null = null;
  for (const m of history) {
    if (m.sender !== "them" || !m.senderDeviceId || typeof m.at !== "number") continue;
    if (m.senderDeviceId !== device && !samePerson(m.senderDeviceId, device)) continue;
    newest = newest === null ? m.at : Math.max(newest, m.at);
  }
  return newest;
}

/** 3911: is this entry my invitation into a group, and when was it built? */
function invitationOf(item: object): { groupId: string; builtAt: number } | null {
  const evt = (item as PendingGroupEvent).evt;
  if (evt?.action !== "group_announce" || !evt.groupId) return null;
  const builtAt = typeof evt.ts === "string" ? Date.parse(evt.ts) : NaN;
  return { groupId: evt.groupId, builtAt: Number.isFinite(builtAt) ? builtAt : Number.POSITIVE_INFINITY };
}

/**
 * 3911: a message of `senderDeviceId` in `groupId` was just filed here — he
 * holds the group, so my invitation to him (and to his person's other devices)
 * has done its job. Returns how many waiting invitations went.
 */
export function settleGroupInviteHeardFrom(groupId: string, senderDeviceId: string): number {
  if (!groupId || !senderDeviceId) return 0;
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  let removed = 0;
  for (const storageKey of listLocalKeys(GROUP_EVENT_PENDING_PREFIX)) {
    const roomId = storageKey.slice(GROUP_EVENT_PENDING_PREFIX.length);
    const target = targetOfRoom(roomId);
    if (!target) continue;
    const device = targetDevice(target);
    if (device !== senderDeviceId && !(index ??= buildDeliveryIndex()).sameAccount(device, senderDeviceId)) continue;
    const items = loadGroupEventPending(roomId);
    const keep = items.filter((q) => invitationOf(q)?.groupId !== groupId);
    if (keep.length === items.length) continue;
    if (writeGroupEventPending(roomId, keep)) removed += items.length - keep.length;
  }
  return removed;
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
  const histories = new Map<string, ReturnType<typeof loadHistory>>();
  const historyOf = (groupId: string) => {
    let h = histories.get(groupId);
    if (!h) {
      // A history that cannot be read proves nothing — the invitation stays.
      try { h = loadHistory(groupId); } catch { h = []; }
      histories.set(groupId, h);
    }
    return h;
  };
  const keep = (e: CircleSweepEntry): boolean => {
    if (!e.groupId) return true;
    if (e.kind === "group-timeline" && BEYOND_THE_LIST.has((e.item as PendingGroupEvent).evt?.action ?? "")) return true;
    const list = membersOf(e.groupId);
    if (!list) return true;
    const device = targetDevice(e.target);
    index ??= buildDeliveryIndex();
    if (!list.includes(device) && !list.some((m) => index!.sameAccount(m, device))) return false;
    // 3911: a member who wrote in the group after my invitation was built is in.
    const invitation = e.kind === "group-timeline" ? invitationOf(e.item) : null;
    if (!invitation) return true;
    const spoke = lastWordInGroup(historyOf(invitation.groupId), device, (a, b) => index!.sameAccount(a, b));
    return spoke === null || spoke < invitation.builtAt;
  };
  return sweepCirclePending({ keep, parkedAt: newestStampOf, now });
}
