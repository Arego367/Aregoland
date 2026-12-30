/**
 * 5192 (Aras 5117m): a member who joins a Circle group gets what the group
 * already holds — not only what is written after the join. Until 5192 every
 * area item travelled only to the members of the moment it was made or
 * changed; the invitation (`group_announce`) carries the name, picture, area
 * switches and member list, nothing of the content. Aras' mother joined his
 * group and saw only the timetable (it happened to change after her join).
 *
 * ## The way: the newcomer asks, every member answers with its own items
 *
 *  1. **The ask.** When this device takes a group in through the line — the
 *     mirror is written for a group it did not hold (`upsertGroupMirror` in
 *     the invitation and the first-message path, and the held invitation a
 *     guardian said yes to), or it is taken back in — it sends one group
 *     event `catch_up` to every member ({@link askGroupCatchUp}, sent by
 *     `App.tsx` through `sendGroupEventToMembers`). It rides the group
 *     timeline row like every group event: parked per member, resent until
 *     the member's receipt, one per group and line (core
 *     `room_pending.rs`, key `catch_up:<group>`).
 *  2. **The answer.** A member's device that gets the ask checks that the
 *     sender is a member in ITS mirror (account-proven) — not yet: the
 *     `member_added` is still on its way, the ask comes again. Then it sends
 *     the asker the items IT made for the whole group ({@link answerGroupCatchUp}).
 *
 * Asking instead of pushing at the add is deliberate: only the newcomer knows
 * when the group stands on its device. A push at the add met a device that
 * did not hold the group yet — an area item from a „stranger" there asks the
 * share question, and on a child under 12 waiting for its guardian it is
 * dropped for good.
 *
 * ## What goes, and what does not
 *
 * Each item within its own audience: only items WITHOUT an audience — made
 * for the whole group (card 11.13: „everybody ticked = no audience") — go to
 * the newcomer; an item assigned to some members never does, the newcomer was
 * not chosen for it. Deleted items do not go. Each through its area's own
 * `announce…` (the audience gate, the own-name gate, receipts and the pending
 * queue — card 11.18 ff.), towards the asking device only; its own other
 * devices get it from there by their sync.
 *
 * Only the AUTHOR's devices answer for an item: the Pinnwand takes an entry
 * only from its author's account, a new timetable only from someone who may
 * change it, and one answer per item instead of one per member. The honest
 * remainder: an item whose author has left the group reaches no newcomer.
 * The POINTS (6791f) answer by their own rule (`owedPoints`): the manager
 * passes on what was given or taken, and to somebody who comes back also what
 * they had earned — the ranking would be another one without it.
 *
 * NOT the chat: messages written before the join stay with those who were
 * there (Aras 5117m), as in other messengers.
 *
 * Covered areas: Pinnwand, polls, „Wer bringt was", Essen, timetable (part
 * 5192b), moments (5192c), appointments (5192d), lists (5192e).
 */
import { announcePinboardEntry, loadPinboardEntries } from "@/app/lib/pinboard";
import { announcePoll, loadPolls } from "@/app/lib/poll";
import { announceBringList, loadBringLists } from "@/app/lib/bring-list";
import { announceFoodOffer, loadFoodOffers } from "@/app/lib/food-offers";
import { announceTimetablePlan, loadTimetablePlans } from "@/app/lib/group-timetable";
import { answerGroupPoints } from "@/app/lib/group-points";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { catchUpReach, pickCatchUp, type CatchUpItem, type ReachItem } from "@/app/lib/group-catch-up-rules";
import { addMomentRecipient, loadMoments, type Moment } from "@/app/lib/moments";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { NO_NAME } from "@/app/lib/shareable-name";
import { loadCalendarEvents, saveCalendarEvents } from "@/app/lib/calendar-events-store";
import { broadcastEventUpsert, stampUpdatedAt } from "@/app/lib/calendar-sync";
import type { CalendarEvent, TaskList } from "@/app/types";
import { loadTaskLists, setListMembers, updateTaskList } from "@/app/lib/tasks";
import { ownShareableNameAs } from "@/app/lib/app-helpers";
import type { TaskListInviteMessage } from "@/app/lib/p2p-manager";

/** The window event `App.tsx` turns into the `catch_up` group event. */
export const GROUP_CATCH_UP_ASK_EVENT = "aregoland-group-catch-up-ask";

/**
 * Ask the group's members for what it already holds. Fired after the
 * current handler is done (the mirror, the area switches and the chat card
 * stand by then); `App.tsx` sends it.
 */
export function askGroupCatchUp(groupId: string): void {
  if (!groupId || typeof window === "undefined") return;
  setTimeout(() => {
    try { window.dispatchEvent(new CustomEvent(GROUP_CATCH_UP_ASK_EVENT, { detail: { groupId } })); } catch { /* noop */ }
  }, 0);
}

/**
 * The items one member owes a newcomer (5987d: the core's, card 11 part
 * `round`, in `group-catch-up-rules.ts`). The test-mode scenario
 * `family.group-catch-up` asks it with made-up items.
 */
export { pickCatchUp, type CatchUpItem };

/** The account facts the reach asks: whether a device proved another's account (card 4). */
const proven = (x: string, y: string): boolean => isSenderAccountProven(x, y);

/** How many items of each area went to the asker. */
export interface CatchUpSent {
  pinboard: number;
  polls: number;
  bring: number;
  food: number;
  timetable: number;
  moments: number;
  events: number;
  lists: number;
  points: number;
}

/**
 * Send the asking device the items I made for the whole group. `me` is this
 * device's id in the group (its identity); an item is mine when its author is
 * this device or a proven device of my account. The caller has checked that
 * the asker is a member here.
 */
export function answerGroupCatchUp(groupId: string, askerDeviceId: string, me: string): CatchUpSent {
  const mine = (author: string): boolean => author === me || isSenderAccountProven(author, me);
  const to = [askerDeviceId];
  const pinboard = pickCatchUp(loadPinboardEntries(groupId), (e) => e.authorDeviceId, mine);
  const polls = pickCatchUp(loadPolls(groupId), (p) => p.createdBy, mine);
  const bring = pickCatchUp(loadBringLists(groupId), (l) => l.createdBy, mine);
  const food = pickCatchUp(loadFoodOffers(groupId), (o) => o.createdBy, mine);
  // A timetable has no audience: it is the group's (11.31).
  const timetable = pickCatchUp(loadTimetablePlans(groupId), (t) => t.createdBy, mine);
  for (const e of pinboard) announcePinboardEntry(e, to);
  for (const p of polls) announcePoll(p, to);
  for (const l of bring) announceBringList(l, to);
  for (const o of food) announceFoodOffer(o, to);
  for (const t of timetable) announceTimetablePlan(t, to);
  return { pinboard: pinboard.length, polls: polls.length, bring: bring.length, food: food.length, timetable: timetable.length, moments: answerMoments(groupId, askerDeviceId, me, mine), events: answerEvents(groupId, askerDeviceId, mine), lists: answerLists(groupId, askerDeviceId, me, mine), points: answerGroupPoints(groupId, askerDeviceId) };
}

/**
 * 5192c: my moments of this group that went to the whole group. A moment
 * carries no audience mark — whom it reaches is its `recipients` (people):
 * it is the whole group's when every other member (the asker and my own
 * people aside) stands among them; one member missing makes it an assigned
 * moment, and it does not go. The newcomer is added to the recipients first
 * (`addMomentRecipient`) — the receiving door takes a moment only when it
 * names the receiver — then the moment goes through its own send path
 * (media inlined there, receipts, pending queue) to the asking device only.
 * Only the warm feed: a moment already in the cold archive (11.39) stays
 * with those who had it.
 */
function answerMoments(groupId: string, askerDeviceId: string, me: string, mine: (author: string) => boolean): number {
  const members = loadGroupMembers(groupId);
  const ofGroup = loadMoments().filter((m) => m.groupId === groupId && !m.family);
  const reach = catchUpReach("moment", {
    members: members.map((m) => m.deviceId), askerId: askerDeviceId, today: todayIso(), mine, proven,
    items: ofGroup.map((m): ReachItem => ({ author: m.authorDeviceId, reached: (m.recipients ?? []).map((r) => r.deviceId), viewers: 0, removed: m.removedBy })),
  });
  const asker = reach.asker === null ? undefined : members[reach.asker];
  if (typeof window === "undefined") return 0;
  let n = 0;
  for (const m of reach.picks.map((p) => ofGroup[p.i] as Moment)) {
    const moment = addMomentRecipient(m.id, { deviceId: askerDeviceId, name: asker?.displayName ?? NO_NAME });
    if (!moment) continue;
    try {
      window.dispatchEvent(new CustomEvent("aregoland-send-moment", { detail: { moment, recipientDeviceIds: [askerDeviceId] } }));
      n++;
    } catch { /* noop */ }
  }
  return n;
}

/** Today as `YYYY-MM-DD` in the device's time, as the appointments' dates. */
function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * 5192d: my upcoming appointments of this group that reached every member —
 * as invitees, or as „Für alle in der Gruppe sichtbar" viewers (4699). One
 * member reached by neither makes it a chosen-people appointment, and it does
 * not go (the same core rule, the missing count as the audience). Past ones
 * (start and end before today, no series) and shielded ones (1179) do not go.
 * The newcomer joins the way the others are in: as a viewer when the
 * appointment has viewers (it sees it, view only), else as an invitee with no
 * answer yet. Then the appointment goes through the invitation path to the
 * asking device only — there the invitation from a fellow member asks first,
 * as every one does (4175, 4.81). My own devices take the new list by sync.
 */
function answerEvents(groupId: string, askerDeviceId: string, mine: (author: string) => boolean): number {
  const members = loadGroupMembers(groupId);
  const all = loadCalendarEvents();
  const reached = (ev: CalendarEvent) => [...(ev.invitees ?? []).map((i) => i.deviceId), ...(ev.viewers ?? [])];
  const ofGroup = all.filter((ev) => ev.groupId === groupId);
  const reach = catchUpReach("event", {
    members: members.map((m) => m.deviceId), askerId: askerDeviceId, today: todayIso(), mine, proven,
    items: ofGroup.map((ev): ReachItem => ({ author: ev.organizerDeviceId, reached: reached(ev), viewers: ev.viewers?.length ?? 0, shielded: ev.shielded, rrule: ev.rrule, date: ev.date, endDate: ev.endDate })),
  });
  const asker = reach.asker === null ? undefined : members[reach.asker];
  if (!asker || reach.picks.length === 0 || typeof window === "undefined") return 0;
  const changed = new Map<string, CalendarEvent>();
  for (const { i, join } of reach.picks) {
    const ev = ofGroup[i];
    if (join === "none") { changed.set(ev.id, ev); continue; }
    const next = join === "viewer"
      ? { ...ev, viewers: [...(ev.viewers ?? []), asker.deviceId] }
      : { ...ev, invitees: [...(ev.invitees ?? []), { deviceId: asker.deviceId, displayName: asker.displayName ?? NO_NAME, status: "pending" as const }] };
    changed.set(ev.id, stampUpdatedAt(next));
  }
  saveCalendarEvents(all.map((ev) => changed.get(ev.id) ?? ev));
  let n = 0;
  for (const ev of changed.values()) {
    broadcastEventUpsert(ev);
    try {
      window.dispatchEvent(new CustomEvent("aregoland-send-calendar-invite", { detail: { event: ev, inviteeDeviceIds: [askerDeviceId] } }));
      n++;
    } catch { /* noop */ }
  }
  try { window.dispatchEvent(new CustomEvent("aregoland-calendar-changed")); } catch { /* noop */ }
  return n;
}

/**
 * 5192e: my lists of this group (11.7, `groupId`) that reached every member —
 * as list members or as viewers („Wer darf die Liste außerdem sehen?",
 * 4115t). One member reached by neither makes it a list for chosen people,
 * and it does not go (the same core rule). A list I only received (its owner
 * is someone else, or I am a viewer of it) or one that was withdrawn (817b)
 * is not mine to give. The newcomer joins the way the others are in: as a
 * viewer when the list has viewers, else as a list member (its items follow,
 * `setListMembers`). Then the list goes as a list invitation (the items ride
 * along, 1108d) to the asking device only; there it asks first like every
 * shared list (4.81).
 */
function answerLists(groupId: string, askerDeviceId: string, me: string, mine: (author: string) => boolean): number {
  const members = loadGroupMembers(groupId);
  const reached = (l: TaskList) => [...(l.invitedMembers ?? []).map((m) => m.deviceId), ...(l.viewers ?? [])];
  const ofGroup = loadTaskLists().filter((l) => l.groupId === groupId);
  const reach = catchUpReach("list", {
    members: members.map((m) => m.deviceId), askerId: askerDeviceId, today: todayIso(), mine, proven,
    items: ofGroup.map((l): ReachItem => ({ author: l.invitedBy ?? me, reached: reached(l), viewers: l.viewers?.length ?? 0, revoked: l.revoked, viewer: l.viewer })),
  });
  const asker = reach.asker === null ? undefined : members[reach.asker];
  if (!asker || reach.picks.length === 0 || typeof window === "undefined") return 0;
  let n = 0;
  for (const { i, join } of reach.picks) {
    const l = ofGroup[i];
    if (join !== "none") {
      if (join === "viewer") updateTaskList(l.id, { viewers: [...(l.viewers ?? []), asker.deviceId] });
      else setListMembers(l.id, [...(l.invitedMembers ?? []), { deviceId: asker.deviceId, name: asker.displayName ?? NO_NAME, role: "editor" }]);
    }
    const list = loadTaskLists().find((x) => x.id === l.id);
    if (!list) continue;
    const sender = l.invitedBy ?? me;
    const msg: TaskListInviteMessage = { _t: "task_list_invite", listId: list.id, senderDeviceId: sender, senderName: ownShareableNameAs(sender), list };
    try {
      window.dispatchEvent(new CustomEvent("aregoland-send-task-list-invite", { detail: { msg, recipientDeviceIds: [askerDeviceId] } }));
      n++;
    } catch { /* noop */ }
  }
  return n;
}
