/**
 * The Nachklang — a cancelled appointment, a withdrawn task or task list that
 * stays at its place until the withdrawal is over there (0.1.68, 2076).
 *
 * WHY IT EXISTS. Deleting the object at the moment of the tap is exactly the
 * silent nothing 0.1.68 stands against (**P16**): the withdrawal can wait a day
 * and more, and nothing would say so. The object itself is gone from storage —
 * it has to be, the rest of the app must not treat it as live — so this keeps a
 * SNAPSHOT of what the surface needs to show it: title, and where it stood.
 *
 * WHAT IT HOLDS. Only the snapshot and the message that went out, so that
 * „Erneut senden" sends exactly that one again. Never a reason, never anything
 * about the other person (**P9**). The state comes from the ledger
 * ({@link readWithdrawalState}), not from here.
 *
 * WHEN IT GOES. Once the withdrawal is delivered — silently, without reporting
 * „zugestellt" (**P13**). And when this device knows nothing about its state
 * any more (a peer that does not acknowledge, an order gone without a receipt):
 * there is no sign where the device does not know, and a struck-through object
 * with no sign would say nothing true. A fresh snapshot gets a short grace for
 * that, because the withdrawal is parked a moment AFTER the tap.
 *
 * 4458h: the rules run in the core (card 0, part `echo`,
 * `core/src/cards/app/echo.rs`, start module): the snapshots read raw, a new
 * one replacing the older, which are shown and which go, the next change,
 * where a withdrawn free task stands. This file hands in each snapshot's
 * state from the sending ledger and sends the change event.
 */

import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { readWithdrawalState } from "@/app/lib/sending-read";
import type { SendingState } from "@/app/lib/sending-state";
import type { TaskInviteRevokeMessage, TaskListInviteRevokeMessage } from "@/app/lib/p2p-manager";
import type { CalendarEvent } from "@/app/types";

localKey("aregoland_withdrawal_echo", {
  stays: "transport",
  why: "Snapshot of an object this device deleted, kept only while the withdrawal it sent is on its way. Another own device learns the deletion over the object's own sync and shows no Nachklang — no sign where a device does not know (0.1.68).",
});

/** Fires after every change of the snapshots. */
export const WITHDRAWAL_ECHO_CHANGED = "aregoland-withdrawal-echo-changed";

/**
 * How long a snapshot waits for its withdrawal to be parked (the core's
 * `GRACE_MS`; the vectors hold both equal). The withdrawal goes through the
 * delivery door a moment after the tap; until then the ledger knows nothing,
 * and that must not read as „gone".
 */
export const ECHO_GRACE_MS = 60_000;

interface EchoBase {
  id: string;
  title: string;
  /** When the object was deleted (ms). */
  at: number;
}

export interface EventEcho extends EchoBase {
  object: "event";
  date: string;
  startTime: string;
  duration: CalendarEvent["duration"];
  customDurationMinutes?: number;
  /** The cancellation as it went out — sent again as it is. */
  cancel: { eventId: string; origin: "deleted"; senderDeviceId?: string; deletedAt: string };
}

export interface TaskEcho extends EchoBase {
  object: "task";
  listId?: string;
  dueDate?: string;
  recurring: boolean;
  color?: string;
  msg: TaskInviteRevokeMessage;
}

export interface TaskListEcho extends EchoBase {
  object: "task-list";
  msg: TaskListInviteRevokeMessage;
}

export type WithdrawalEcho = EventEcho | TaskEcho | TaskListEcho;

/** A snapshot with its state — only ever „in-delivery" or „not-delivered". */
export type ShownEcho<T extends WithdrawalEcho = WithdrawalEcho> = T & { state: Extract<SendingState, "in-delivery" | "not-delivered">; endedTargets: string[] };

export function loadWithdrawalEchoes(): WithdrawalEcho[] {
  return JSON.parse(queryCard<string>(CoreCard.App, { echo: { q: "load" } })) as WithdrawalEcho[];
}

function changed(saved: boolean): void {
  if (!saved || typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(WITHDRAWAL_ECHO_CHANGED)); } catch { /* no window */ }
}

/** Keep a snapshot of an object whose withdrawal is being sent. Replaces an older one of the same object. */
export function noteWithdrawalEcho(echo: WithdrawalEcho): void {
  changed(actCard<{ saved: boolean }>(CoreCard.App, { echo: { op: "note", echo: JSON.stringify(echo) } }).saved);
}

/**
 * The snapshots to show now, each with its state — and the ones that are over
 * are dropped from storage in the same pass (delivered, or unknown past the
 * grace). `nextChangeAt`: the next moment the answer changes by the clock alone.
 */
export function readShownEchoes(now: number = Date.now()): { echoes: ShownEcho[]; nextChangeAt: number | null } {
  const states = loadWithdrawalEchoes().map((e) => readWithdrawalState(e.object, e.id, now));
  const r = actCard<{ shown: string; saved: boolean }>(CoreCard.App, { echo: { op: "shown", states: JSON.stringify(states), now } });
  changed(r.saved);
  return JSON.parse(r.shown) as { echoes: ShownEcho[]; nextChangeAt: number | null };
}

/**
 * Does a withdrawn FREE task stand on this day? The rule of the open free tasks
 * in the day view (`dayTaskItems`): today every one that is due or undated,
 * another day only the ones due on it. A series stood on today — that is where
 * its withdrawal stands.
 *
 * A task counts as free when it had no list, OR when its list is gone (2076s):
 * deleting a list moves its tasks into the free tasks (`removeTaskList` drops
 * their `listId`), so that is where the withdrawn one would stand too. Without
 * `liveListIds` every task with a list counts as in its list.
 */
export function withdrawnFreeTaskStandsOn(
  echo: Pick<TaskEcho, "listId" | "dueDate" | "recurring">,
  day: string,
  today: string,
  liveListIds?: ReadonlySet<string>,
): boolean {
  return queryCard<boolean>(CoreCard.App, { echo: { q: "stands", echo: JSON.stringify(echo), day, today, live: liveListIds ? [...liveListIds] : null } });
}
