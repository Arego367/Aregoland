/**
 * Keep the sending ledger as long as its sendings are shown — and not a day
 * longer (Card 0.89, **R6**).
 *
 * A record belongs to a message in a history, to one of my appointments or to
 * an invitation I answered — or (2076) to a withdrawal whose Nachklang, order,
 * task or list still stands — and (2755) to the Sendungen of a task or a list
 * that still stands — and (2754) to a moment or a circle area object that
 * still stands. Once that is gone here — deleted, cleared, trimmed
 * off the 500-message end of a history — the record goes too. Locally only
 * (see {@link sweepSendingLedger}); runs once at start.
 */

import { sweepSendingLedger } from "@/app/lib/sending-ledger";
import { recordDevices, sweepReached } from "@/app/lib/sending-rules";
import { listHistoryRoomIds, loadHistory, loadPersistedChats } from "@/app/lib/chats";
import { loadCalendarEvents } from "@/app/lib/calendar-events-store";
import { loadInvitations } from "@/app/lib/calendar-invitations";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { loadOrdersOfFamily } from "@/app/lib/delivery-queue";
import { loadWithdrawalEchoes, readShownEchoes } from "@/app/lib/withdrawal-echo";
import { loadTaskLists, loadTasks } from "@/app/lib/tasks";
import { readCirclePending } from "@/app/lib/circle-receipt-queues";
import { loadMoments } from "@/app/lib/moments";
import { loadPinboardEntries } from "@/app/lib/pinboard";
import { loadBringLists } from "@/app/lib/bring-list";
import { loadFoodOffers } from "@/app/lib/food-offers";
import { loadPolls } from "@/app/lib/poll";
import { loadTimetablePlans } from "@/app/lib/group-timetable";
import { loadExpenses } from "@/app/lib/cost-split";
import { pointsRecords } from "@/app/lib/points";
import { pointsSendingKey } from "@/app/lib/shared-points";
import { budgetSendingKey, listAllBudgetConfigs, loadBudgetLedger } from "@/app/lib/group-budget";
import { deliveryAsk } from "@/app/lib/core/delivery-core";

/*
 * 4454ac: which records count as shown is the core's (card 0 part
 * `delivery`, `transport::delivery::start_sweep`): the id forms and which
 * source stands for which. What stands is read here from the other cards'
 * stores and handed over as ids; the sweep itself and the fold to done are
 * the ledger's and the fold's, on the core as well.
 */
export function sweepSendingLedgerAtStart(): { removed: number; folded: number } {
  // 6929: a Nachklang that is over goes first, or its record would stay for one more start.
  readShownEchoes();
  const mine: string[] = [];
  for (const roomId of listHistoryRoomIds()) {
    for (const m of loadHistory(roomId)) if (m.sender === "me") mine.push(m.id);
  }
  const areas: Array<[string, string]> = [];
  for (const g of loadPersistedChats().filter((c) => c.isGroup)) {
    for (const e of loadPinboardEntries(g.id)) areas.push(["pinboard", e.id]);
    for (const l of loadBringLists(g.id)) areas.push(["bring", l.id]);
    for (const o of loadFoodOffers(g.id)) areas.push(["food", o.id]);
    for (const p of loadPolls(g.id)) areas.push(["poll", p.id]);
    for (const p of loadTimetablePlans(g.id)) areas.push(["timetable", p.id]);
    for (const e of loadExpenses(g.id)) areas.push(["cost", e.id]);
  }
  const inGroup = (x: { scope: string }) => x.scope.startsWith("group:");
  for (const s of pointsRecords("system").filter(inGroup)) areas.push(["points", pointsSendingKey({ kind: "system", id: s.scope })]);
  for (const kind of ["entry", "redemption"] as const) for (const r of pointsRecords(kind).filter(inGroup)) areas.push(["points", pointsSendingKey({ kind, id: r.id })]);
  const budget: string[] = [];
  for (const c of listAllBudgetConfigs()) {
    budget.push(budgetSendingKey({ kind: "config", item: c }));
    for (const e of loadBudgetLedger(c.groupId, c.memberDeviceId)) budget.push(budgetSendingKey({ kind: "entry", item: e }));
  }
  const orders = (["calendar", "task"] as const).flatMap((family) =>
    loadOrdersOfFamily(family).map((o) => ({ family, order: JSON.stringify(o.order ?? null) })));
  const { ids, prefixes } = deliveryAsk<{ ids: string[]; prefixes: string[] }>({
    q: "shownSendings",
    stands: {
      mine,
      events: loadCalendarEvents().map((e) => e.id),
      echoes: loadWithdrawalEchoes().map((e) => [e.object, e.id]),
      orders,
      tasks: loadTasks().map((t) => t.id),
      lists: loadTaskLists().map((l) => l.id),
      answers: loadInvitations().map((i) => i.eventId),
      moments: loadMoments().map((m) => m.id),
      areas,
      budget,
      pending: readCirclePending().map((e) => e.key),
    },
  });
  return sweepSendingLedger(ids, prefixes, (candidates) => {
    // Every parked person reached, read without any order: a person without a
    // receipt comes out unknown and holds the fold back — so „delivered" here
    // means exactly „everyone acknowledged" (the core's `sweepReached`, 5987h).
    const devices = [...new Set(recordDevices(candidates, true).filter(Boolean))];
    const same: string[][] = [];
    if (devices.length > 1) {
      const index = buildDeliveryIndex();
      for (const x of devices) for (const y of devices) if (x !== y && index.sameAccount(x, y)) same.push([x, y]);
    }
    return sweepReached(candidates, same, Date.now());
  });
}
