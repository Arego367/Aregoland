/**
 * „Vergangenes" (5.89, 7048): what is over in Alltag — appointments, done
 * tasks, ticked-off lists — by month, and the deletion of what is older than
 * the person's period (Vision: after a year, for the person alone).
 *
 * The rows, the setting's rules and the deletion run in the core (card 5,
 * `core/src/cards/day/past.rs`, inside the tasks' session); the functions here
 * are adapters. What only this side knows is handed in: the invitations as
 * appointments, the clock, the own devices and the lists an open house task
 * stands in. What a deletion touches outside the tasks' store — the
 * appointments' and invitations' notes for the own devices, their reminders —
 * is replayed here. Nothing goes to other people.
 *
 * The setting is one value of the person and travels between the own devices
 * (`setting_past`). Each device deletes by itself; the first run waits until
 * the start's sync had its time, so a series another device moved meanwhile
 * is not judged by its old state.
 */

import { localKey } from "@/app/lib/local-store";
import { defineValuePot, registerSyncedValue } from "@/app/lib/sync-engine";
import { callPast, ownDeviceIds, setPastEffects } from "@/app/lib/tasks";
import { broadcastEventRemoveMany, broadcastInvitationRemoveMany } from "@/app/lib/calendar-sync";
import { invitationsToEvents, loadInvitations } from "@/app/lib/calendar-invitations";
import { cancelReminder } from "@/app/lib/reminder-scheduler";
import { REWARD_EVENT } from "@/app/lib/task-rewards";
import { loadIdentity } from "@/app/auth/identity";
import { loadTaskPlaces } from "@/app/lib/task-places";
import { loadRoomTaskOwn, loadRoomTasks } from "@/app/lib/room-tasks";
import { logDiag } from "@/app/lib/diagnostics";
import { subscribeToday } from "@/app/hooks/use-today";
import { todayLocal } from "@/app/lib/calendar-grid";

export const PAST_KEY = localKey("aregoland_past", { travels: "pot", pot: "setting_past" });
export const PAST_SINCE_KEY = localKey("aregoland_past_since", {
  stays: "device",
  why: "The day this device first looked for something to delete: while nobody set the period, it deletes only a week later (5.89).",
});
/** The core names both keys itself; declared here for the door list (card 0.78). */
void PAST_KEY;
void PAST_SINCE_KEY;
export const PAST_EVENT = "aregoland-past-changed";

export type PastTab = "events" | "tasks" | "lists";
export type PastPeriod = 6 | 12 | 24;

export interface PastSettings {
  /** Delete by itself. */
  on: boolean;
  months: PastPeriod;
  /** „Verstanden" was tapped. */
  seen: boolean;
  choices: PastPeriod[];
}

/** `date` = the start of the time the row stands for, `endDate` its last day. */
export interface PastEventRow {
  id: string;
  date: string;
  endDate: string;
  startTime?: string;
  title: string;
  color: string;
  repeated: boolean;
}

export interface PastTaskRow {
  /** Of a repeated task with its day (`master@date`). */
  id: string;
  day: string;
  title: string;
  repeated: boolean;
  calledOff: boolean;
  /** Whether I may open it again. */
  acts: boolean;
}

export interface PastListRow {
  id: string;
  day: string;
  title: string;
  total: number;
}

export interface PastRows {
  events: PastEventRow;
  tasks: PastTaskRow;
  lists: PastListRow;
}

/** How many of each kind go. */
export interface PastCounts {
  events: number;
  tasks: number;
  lists: number;
}

function dispatch(name: string): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(name));
}

setPastEffects((e) => {
  switch (e.e) {
    case "pastChanged": dispatch(PAST_EVENT); break;
    case "rewardChanged": dispatch(REWARD_EVENT); break;
    case "eventsGone":
      // Also without ids: a series lost its old times, the views read it anew.
      broadcastEventRemoveMany(e.ids);
      for (const id of e.ids) cancelReminder(id).catch(() => {});
      dispatch("aregoland-calendar-events-changed");
      break;
    case "invitesGone":
      broadcastInvitationRemoveMany(e.ids);
      for (const id of e.ids) cancelReminder(id).catch(() => {});
      dispatch("aregoland-calendar-invitations-changed");
      break;
  }
});

/** The own lists an open house task stands in (this device's choice, 4894u): they are not ticked off. */
function heldLists(): string[] {
  const held = new Set<string>();
  for (const [house, place] of Object.entries(loadTaskPlaces().houses)) {
    if ((place?.stage ?? "none") === "none") continue;
    const own = loadRoomTaskOwn(house);
    if (!Object.values(own).some((o) => o.listId)) continue;
    for (const task of loadRoomTasks(house)) {
      const list = own[task.id]?.listId;
      if (list && task.status !== "done") held.add(list);
    }
  }
  return [...held];
}

function asker(): Record<string, unknown> {
  return { myDeviceId: loadIdentity()?.deviceId, own: [...ownDeviceIds()], held: heldLists() };
}

export function loadPastSettings(): PastSettings {
  return callPast(false, "pastSettings");
}

/** One change of the setting; only what changed is named. */
export function changePast(set: Partial<Pick<PastSettings, "on" | "months" | "seen">>): void {
  callPast(true, "pastSet", { set });
}

/** One tab's rows by month (`YYYY-MM`), the newest first. */
export function pastRows<T extends PastTab>(tab: T): { month: string; rows: PastRows[T][] }[] {
  const now = new Date();
  return callPast(false, "pastRows", {
    ...asker(),
    tab,
    invited: tab === "events" ? invitationsToEvents(loadInvitations()) : [],
    now: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`,
  });
}

/** What a period would delete at once. */
export function pastGoing(months: PastPeriod): PastCounts {
  return callPast(false, "pastGoing", { ...asker(), months });
}

/** Deletes what is due now; the core does nothing while the deletion is off. */
export function sweepPast(): PastCounts {
  const gone = callPast<PastCounts>(true, "pastSweep", asker());
  if (gone.events + gone.tasks + gone.lists > 0) logDiag("day", "past deleted", `events=${gone.events} tasks=${gone.tasks} lists=${gone.lists}`);
  return gone;
}

/** After the start the own devices' news come first. */
const FIRST_RUN_MS = 2 * 60_000;

let wired = false;
/** The setting at the data distributor, and the daily deletion. */
export function initPastSync(): void {
  if (wired) return;
  wired = true;
  registerSyncedValue({
    pot: defineValuePot("setting_past"),
    read: () => {
      const { on, months, seen, setAt } = callPast<PastSettings & { setAt?: string }>(false, "pastValue");
      return { on, months, seen, setAt };
    },
    apply: (value) => { callPast(true, "pastApply", { value }); },
    changeEvents: [PAST_EVENT],
  });
  let day = "";
  // By the clock, not by the timer alone: it stands still while the app sleeps.
  const from = Date.now() + FIRST_RUN_MS;
  const run = () => {
    if (Date.now() < from || day === todayLocal()) return;
    day = todayLocal();
    try {
      sweepPast();
    } catch (err) {
      logDiag("day", "past deletion failed", err instanceof Error ? err.message : String(err));
    }
  };
  setTimeout(run, FIRST_RUN_MS + 50);
  subscribeToday(run);
}
