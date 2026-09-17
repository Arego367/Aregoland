/**
 * Keep the sending ledger as long as its sendings are shown — and not a day
 * longer (Card 0.89, **R6**).
 *
 * A record belongs to a message in a history, to one of my appointments or to
 * an invitation I answered. Once that is gone here — deleted, cleared, trimmed
 * off the 500-message end of a history — the record goes too. Locally only
 * (see {@link sweepSendingLedger}); runs once at start.
 */

import { sweepSendingLedger } from "@/app/lib/sending-ledger";
import { foldSendingState } from "@/app/lib/sending-state";
import { listHistoryRoomIds, loadHistory } from "@/app/lib/chats";
import { loadCalendarEvents } from "@/app/lib/calendar-events-store";
import { loadInvitations } from "@/app/lib/calendar-invitations";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";

export function sweepSendingLedgerAtStart(): { removed: number; folded: number } {
  const shown = new Set<string>();
  for (const roomId of listHistoryRoomIds()) {
    for (const m of loadHistory(roomId)) if (m.sender === "me") shown.add(`chat:${m.id}`);
  }
  for (const ev of loadCalendarEvents()) shown.add(`invite:${ev.id}`);
  for (const inv of loadInvitations()) shown.add(`answer:${inv.eventId}`);
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  return sweepSendingLedger(
    (id) => shown.has(id),
    // Every parked person reached, read without any order: a person without a
    // receipt comes out unknown and holds the fold back — so „delivered" here
    // means exactly „everyone acknowledged".
    (record) => foldSendingState({
      recipients: Object.keys(record.parked),
      parked: record.parked,
      reached: record.reached,
      orders: [],
      samePerson: (a, b) => (index ??= buildDeliveryIndex()).sameAccount(a, b),
      now: Date.now(),
    }).state === "delivered",
  );
}
