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
 *
 * 4120 (Aras): IT CAME BACK. His children do not write in „Mit Mama und
 * Papa." — they post moments and files there (reports #150/#156: their
 * moments reach his phone and are receipted). „Wrote in the group" counted
 * chat words alone, so the invitation to them stayed. Now anything a member
 * placed in the group counts: at start the chat history, the group's moments,
 * their comments and the Pinnwand ({@link groupWordsAtStart}); live every
 * circle packet of theirs this device filed (`use-p2p-handlers.ts`).
 *
 * SINCE 4001 THE RULE IS CARD 11'S IN THE CORE (`core/src/cards/circle/receipts.rs`,
 * `sweep`, `newest_stamp`, `drop_invites`): it reads the group records itself
 * and asks here what is not its own — whether two devices are one account
 * (card 4's delivery index) and a group's history (the chat store).
 */

import { sweepCirclePending } from "@/app/lib/circle-receipt-queues";
import { receiptsAsk, type ReceiptRules } from "@/app/lib/circle-receipts";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { targetDevice, targetOfRoom } from "@/app/lib/delivery-queue";
import {
  GROUP_EVENT_PENDING_PREFIX, loadGroupEventPending, writeGroupEventPending,
} from "@/app/lib/group-event-pending";
import { loadHistory } from "@/app/lib/chats";
import { loadMoments } from "@/app/lib/moments";
import { loadPinboardEntries } from "@/app/lib/pinboard";
import { logDiag } from "@/app/lib/diagnostics";
import { listLocalKeys } from "@/app/lib/local-store";

/**
 * The newest time stamp an entry carries — on itself or one level down (the
 * object a queue wraps: `evt`, `item`, `moment`, `msg`). Keys ending in `At`
 * and `ts`; `null` when it carries none.
 */
export function newestStampOf(item: object): number | null {
  return receiptsAsk<number | null>({ q: "newestStamp", item: JSON.stringify(item) });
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
    const d = receiptsAsk<{ items: string | null; n: number }>({
      q: "dropInvites", items: JSON.stringify(loadGroupEventPending(roomId)), groupId,
    });
    if (d.items === null) continue;
    if (writeGroupEventPending(roomId, JSON.parse(d.items))) removed += d.n;
  }
  return removed;
}

/** A word of a member in a group, as the core's rule reads it (`last_word`). */
interface GroupWord { sender: unknown; senderDeviceId: unknown; at: unknown }

function wordAt(author: string | undefined, stamp: string | undefined): GroupWord | null {
  const at = stamp ? Date.parse(stamp) : NaN;
  return author && Number.isFinite(at) ? { sender: "them", senderDeviceId: author, at } : null;
}

/**
 * 3911/4120: everything this device holds that a member placed in the group —
 * the chat history, the group's moments with their comments, the Pinnwand.
 * Who it came from is the author the receiver bound to the line when it
 * filed it. A store that cannot be read adds nothing: proof only comes from
 * what is there.
 */
export function groupWordsAtStart(groupId: string): unknown[] {
  const words: unknown[] = [];
  try {
    for (const m of loadHistory(groupId)) {
      words.push(m === null || typeof m !== "object" ? m : { sender: m.sender, senderDeviceId: m.senderDeviceId, at: (m as { at?: unknown }).at });
    }
  } catch { /* nothing from the history */ }
  try {
    for (const m of loadMoments()) {
      if (m.groupId !== groupId) continue;
      const w = wordAt(m.authorDeviceId, m.createdAt);
      if (w) words.push(w);
      for (const c of m.comments ?? []) {
        const cw = wordAt(c.authorDeviceId, c.createdAt);
        if (cw) words.push(cw);
      }
    }
  } catch { /* nothing from the moments */ }
  try {
    for (const e of loadPinboardEntries(groupId)) {
      const w = wordAt(e.authorDeviceId, e.createdAt);
      if (w) words.push(w);
    }
  } catch { /* nothing from the Pinnwand */ }
  return words;
}

export function sweepCirclePendingAtStart(now: number = Date.now()): { removed: number; stamped: number } {
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  const histories = new Map<string, unknown[]>();
  const rules: ReceiptRules = {
    deliverySameAccount: (a, b) => (index ??= buildDeliveryIndex()).sameAccount(a as string, b as string),
    // A history that cannot be read proves nothing — the invitation stays.
    groupWords: (groupId) => {
      const id = groupId as string;
      let h = histories.get(id);
      if (!h) {
        h = groupWordsAtStart(id);
        histories.set(id, h);
      }
      return h;
    },
  };
  const swept = sweepCirclePending({ rules, now });
  // 4120: the report says what the start cleared — a row that stays after it
  // is then something else than an invitation to a member who is in.
  if (swept.removed + swept.stamped > 0) logDiag("delivery", "Kreis-Warteschlangen beim Start", `weg=${swept.removed} mit Frist=${swept.stamped}`);
  return swept;
}
