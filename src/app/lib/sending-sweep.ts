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
import { foldSendingState } from "@/app/lib/sending-state";
import { listHistoryRoomIds, loadHistory, loadPersistedChats } from "@/app/lib/chats";
import { loadCalendarEvents } from "@/app/lib/calendar-events-store";
import { loadInvitations } from "@/app/lib/calendar-invitations";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { loadOrdersOfFamily } from "@/app/lib/delivery-queue";
import {
  firstInvitationSending, firstTaskInvitationSending, listItemStatusPrefix, taskInvitationSending, taskStatusSending,
  withdrawalSending, type WithdrawalObject,
} from "@/app/lib/sending-ledger";
import { loadWithdrawalEchoes } from "@/app/lib/withdrawal-echo";
import { loadTaskLists, loadTasks } from "@/app/lib/tasks";
import { circleSending } from "@/app/lib/sending-ledger";
import { readCirclePending } from "@/app/lib/circle-receipt-queues";
import { loadMoments } from "@/app/lib/moments";
import { loadPinboardEntries } from "@/app/lib/pinboard";
import { loadBringLists } from "@/app/lib/bring-list";
import { loadFoodOffers } from "@/app/lib/food-offers";
import { loadPolls } from "@/app/lib/poll";
import { loadTimetablePlans } from "@/app/lib/group-timetable";
import { loadExpenses } from "@/app/lib/cost-split";
import { budgetSendingKey, listAllBudgetConfigs, loadBudgetLedger } from "@/app/lib/group-budget";

export function sweepSendingLedgerAtStart(): { removed: number; folded: number } {
  const shown = new Set<string>();
  for (const roomId of listHistoryRoomIds()) {
    for (const m of loadHistory(roomId)) if (m.sender === "me") shown.add(`chat:${m.id}`);
  }
  for (const ev of loadCalendarEvents()) {
    shown.add(`invite:${ev.id}`);
    // 2076: the appointment line reads these two as well — the word
    // („Einladung"/„Änderung") and the un-invitations it folds.
    shown.add(firstInvitationSending(ev.id));
    shown.add(withdrawalSending("event", ev.id));
  }
  // 2076: a withdrawal is shown as long as its Nachklang stands, as long as an
  // order of it still waits (its state and „Erneut senden" read the record's
  // targets), and — for a task or a list that still exists — as long as the
  // object does (an un-invitation from it).
  for (const e of loadWithdrawalEchoes()) shown.add(withdrawalSending(e.object, e.id));
  const orderOf: Array<[WithdrawalObject, "calendar" | "task", string, string]> = [
    ["event", "calendar", "invite_cancel", "eventId"],
    ["task", "task", "task_invite_revoke", "taskId"],
    ["task-list", "task", "task_list_invite_revoke", "listId"],
  ];
  for (const [object, family, kind, key] of orderOf) {
    for (const o of loadOrdersOfFamily(family)) {
      const q = o.order as Record<string, unknown>;
      if (q?.kind === kind && typeof q[key] === "string") shown.add(withdrawalSending(object, q[key] as string));
    }
  }
  // 2755: the line above a task's or a list's member picker reads its
  // invitation, its first invitation, the states it sent on — for a list one
  // record per entry, so they are kept by their common start.
  const listPrefixes: string[] = [];
  for (const t of loadTasks()) {
    shown.add(withdrawalSending("task", t.id));
    shown.add(taskInvitationSending("task", t.id));
    shown.add(firstTaskInvitationSending("task", t.id));
    shown.add(taskStatusSending(t.id));
  }
  for (const l of loadTaskLists()) {
    shown.add(withdrawalSending("task-list", l.id));
    shown.add(taskInvitationSending("task-list", l.id));
    shown.add(firstTaskInvitationSending("task-list", l.id));
    listPrefixes.push(listItemStatusPrefix(l.id));
  }
  for (const inv of loadInvitations()) shown.add(`answer:${inv.eventId}`);
  // 2754: a circle object's record lives as long as the object stands here —
  // a moment, an area object of a group I am in — or one of its entries still
  // waits in a queue (its state reads the record's targets).
  for (const m of loadMoments()) shown.add(circleSending("moment", m.id));
  for (const g of loadPersistedChats().filter((c) => c.isGroup)) {
    for (const e of loadPinboardEntries(g.id)) shown.add(circleSending("pinboard", e.id));
    for (const l of loadBringLists(g.id)) shown.add(circleSending("bring", l.id));
    for (const o of loadFoodOffers(g.id)) shown.add(circleSending("food", o.id));
    for (const p of loadPolls(g.id)) shown.add(circleSending("poll", p.id));
    for (const p of loadTimetablePlans(g.id)) shown.add(circleSending("timetable", p.id));
    for (const e of loadExpenses(g.id)) shown.add(circleSending("cost", e.id));
  }
  for (const c of listAllBudgetConfigs()) {
    shown.add(circleSending("budget", budgetSendingKey({ kind: "config", item: c })));
    for (const e of loadBudgetLedger(c.groupId, c.memberDeviceId)) {
      shown.add(circleSending("budget", budgetSendingKey({ kind: "entry", item: e })));
    }
  }
  for (const e of readCirclePending()) shown.add(e.key);
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  return sweepSendingLedger(
    (id) => shown.has(id) || listPrefixes.some((p) => id.startsWith(p)),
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
