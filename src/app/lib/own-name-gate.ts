/**
 * 3005e (card 4, Aras 2943t #2): my name on a packet I send — the same rule
 * wherever it travels. It reaches a recipient only if he may see my
 * „Persönliche Daten" ({@link memberListMayCarryMyName}); a packet that goes
 * to a fixed list unchanged follows the strictest of them. Otherwise the field
 * carries {@link NO_NAME} and the receiver resolves me himself (contact,
 * shared profile, AL-ID).
 *
 * A further own identity (a profile, 3301) speaks under the nickname the
 * person gave that profile — that name exists to be shown with it and is not
 * the page's name, so it is not held back here (as `sendOwnKeyToGuests`).
 *
 * The task and list helpers blank MY rows inside a member list / call-off
 * that rides along — the wire copy only; what is stored here stays.
 */
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import { memberListMayCarryMyName, ownRosterDeviceIds } from "@/app/lib/shared-contact-profiles";
import { furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import type { Task, TaskList } from "@/app/types";
import type { TaskInviteMessage, TaskListInviteMessage, MomentCommentMessage, MomentRevokeMessage, MomentWire } from "@/app/lib/p2p-manager";
import type { ShoppingListPayload } from "@/app/types";
import type { Moment } from "@/app/lib/moments";
import type { PinboardEntry } from "@/app/lib/pinboard";
import type { Poll } from "@/app/lib/poll";
import type { BringList } from "@/app/lib/bring-list";
import type { FoodOffer } from "@/app/lib/food-offers";
import type { Expense, Settlement } from "@/app/lib/cost-split";
import { isFieldVisibleTo, NEW_CONTACT_CATEGORIES } from "@/app/lib/privacy-visibility";

/** May my name (sent as `speakerDeviceId`) reach every one of `recipientIds`? */
export function ownNameMayReach(recipientIds: readonly string[], speakerDeviceId?: string | null): boolean {
  if (furtherIdentityOfDevice(speakerDeviceId)) return true;
  return memberListMayCarryMyName(recipientIds);
}

/** `name` if it may reach all of `recipientIds`, else {@link NO_NAME}. */
export function ownNameTo(
  name: ShareableName,
  recipientIds: readonly string[],
  speakerDeviceId?: string | null,
): ShareableName {
  return name && ownNameMayReach(recipientIds, speakerDeviceId) ? name : NO_NAME;
}

/** A packet whose own name sits in `field`, gated for `recipientIds`. */
export function withOwnNameField<T, K extends keyof T>(
  msg: T,
  field: K,
  recipientIds: readonly string[],
  speakerDeviceId?: string | null,
): T {
  const name = msg[field];
  if (!name || ownNameMayReach(recipientIds, speakerDeviceId)) return msg;
  return { ...msg, [field]: NO_NAME };
}

function mineSet(speakerDeviceId?: string | null): Set<string> {
  const own = ownRosterDeviceIds();
  if (speakerDeviceId) own.add(speakerDeviceId);
  return own;
}

/** Everyone a task names — its members and its originator. */
function taskPeople(task: Task): string[] {
  return [...(task.invitedMembers ?? []).map((m) => m.deviceId), ...(task.invitedBy ? [task.invitedBy] : [])];
}

/** My member rows and my call-offs in `task` without a name. */
function blankMineInTask(task: Task, mine: Set<string>): Task {
  const rows = task.invitedMembers;
  const marks = task.cancelMarks;
  const rowsHit = rows?.some((m) => mine.has(m.deviceId) && m.name);
  const marksHit = marks && Object.values(marks).some((m) => mine.has(m.by) && m.name);
  if (!rowsHit && !marksHit) return task;
  return {
    ...task,
    ...(rowsHit ? { invitedMembers: rows!.map((m) => (mine.has(m.deviceId) ? { ...m, name: NO_NAME } : m)) } : {}),
    ...(marksHit ? {
      cancelMarks: Object.fromEntries(Object.entries(marks!).map(([k, m]) => [k, mine.has(m.by) ? { ...m, name: NO_NAME } : m])),
    } : {}),
  };
}

/**
 * `task_invite`: the task (its member list, its call-offs) reaches every
 * member, so the whole-list rule over recipients, members and originator
 * decides — for `senderName`, my rows in `task` and in `members`.
 */
export function taskInviteWithOwnNameGated(msg: TaskInviteMessage, recipientIds: readonly string[]): TaskInviteMessage {
  const speaker = msg.senderDeviceId;
  const people = [...recipientIds, ...taskPeople(msg.task), ...msg.members.map((m) => m.deviceId)];
  if (ownNameMayReach(people, speaker)) return msg;
  const mine = mineSet(speaker);
  return {
    ...msg,
    senderName: NO_NAME,
    task: blankMineInTask(msg.task, mine),
    members: msg.members.map((m) => (mine.has(m.deviceId) && m.name ? { ...m, name: NO_NAME } : m)),
  };
}

/** `task_list_invite`: the list, its members and its items reach every list member. */
export function taskListInviteWithOwnNameGated(msg: TaskListInviteMessage, recipientIds: readonly string[]): TaskListInviteMessage {
  const speaker = msg.senderDeviceId;
  const list: TaskList = msg.list;
  const people = [
    ...recipientIds,
    ...(list.invitedMembers ?? []).map((m) => m.deviceId),
    ...(list.invitedBy ? [list.invitedBy] : []),
    ...(list.items ?? []).flatMap(taskPeople),
  ];
  if (ownNameMayReach(people, speaker)) return msg;
  const mine = mineSet(speaker);
  return {
    ...msg,
    senderName: NO_NAME,
    list: {
      ...list,
      ...(list.invitedMembers ? {
        invitedMembers: list.invitedMembers.map((m) => (mine.has(m.deviceId) && m.name ? { ...m, name: NO_NAME } : m)),
      } : {}),
      ...(list.items ? { items: list.items.map((t) => blankMineInTask(t, mine)) } : {}),
    },
  };
}

// ── 3005ai: Kreis area content, moments, meal suggestions, Häuser ──────────
//
// The Kreis areas (pinboard, polls, „Wer bringt was", „Essen", costs) and the
// shared shopping list travel as WHOLE state, and every member who changes
// something sends that state on to all the others — my vote, my claim, my row
// reaches every member, not only the one I sent it to. So the whole-list rule
// over the group's members (the list's members) decides, as for a task invite.
// Moments, their hearts and comments, and meal suggestions are bound to their
// author and never passed on: per recipient. Only MY rows lose their name —
// another member's name in the same state is his, sent as I know it.

/** My page devices (this one and the roster's): a profile's rows keep its nickname. */
function pageMine(): Set<string> {
  return ownRosterDeviceIds();
}

function blankRows<R>(rows: R[] | undefined, mine: Set<string>, idOf: (r: R) => string | undefined, field: keyof R): R[] | undefined {
  if (!rows?.some((r) => mine.has(idOf(r) ?? "") && r[field])) return rows;
  return rows.map((r) => (mine.has(idOf(r) ?? "") && r[field] ? { ...r, [field]: NO_NAME } : r));
}

/**
 * The people a group's state reaches: its members, else (members unknown here)
 * the recipients. An item meant for only some members (its `audience`, 4115t)
 * reaches only those — so only they decide whether my name may go along.
 */
export function groupAudience(memberIds: readonly string[], recipientIds: readonly string[], audience?: readonly string[] | null): string[] {
  if (audience && audience.length > 0) {
    const keep = new Set(audience);
    const members = memberIds.filter((m) => keep.has(m));
    return members.length > 0 ? members : recipientIds.filter((d) => keep.has(d));
  }
  return memberIds.length > 0 ? [...memberIds] : [...recipientIds];
}

/** Pinboard entry: the author's name. */
export function pinboardEntryWithOwnNameGated(entry: PinboardEntry, people: readonly string[]): PinboardEntry {
  const mine = pageMine();
  if (!entry.authorName || !mine.has(entry.authorDeviceId) || ownNameMayReach(people)) return entry;
  return { ...entry, authorName: NO_NAME };
}

/** Poll: my vote's name. */
export function pollWithOwnNameGated(poll: Poll, people: readonly string[]): Poll {
  if (ownNameMayReach(people)) return poll;
  const votes = blankRows(poll.votes, pageMine(), (v) => v.voterDeviceId, "voterName");
  return votes === poll.votes ? poll : { ...poll, votes: votes! };
}

/** „Wer bringt was": my claims' names. */
export function bringListWithOwnNameGated(list: BringList, people: readonly string[]): BringList {
  if (ownNameMayReach(people)) return list;
  const items = blankRows(list.items, pageMine(), (i) => i.claimedByDeviceId, "claimedByName");
  return items === list.items ? list : { ...list, items: items! };
}

/** „Essen": my name as author, as cook, as eater. */
export function foodOfferWithOwnNameGated(offer: FoodOffer, people: readonly string[]): FoodOffer {
  if (ownNameMayReach(people)) return offer;
  const mine = pageMine();
  const eaters = blankRows(offer.eaters, mine, (e) => e.deviceId, "name");
  const cook = !!offer.cookName && mine.has(offer.cookDeviceId ?? "");
  const author = !!offer.createdByName && mine.has(offer.createdBy);
  if (eaters === offer.eaters && !cook && !author) return offer;
  return {
    ...offer,
    eaters: eaters!,
    ...(cook ? { cookName: NO_NAME } : {}),
    ...(author ? { createdByName: NO_NAME } : {}),
  };
}

/** Cost item: my name as payer / participant (expense) or as debtor / creditor (settlement). */
export function costItemWithOwnNameGated<T extends Expense | Settlement>(item: T, people: readonly string[]): T {
  if (ownNameMayReach(people)) return item;
  const mine = pageMine();
  if ("payerDeviceId" in item) {
    const participants = blankRows(item.participants, mine, (p) => p.deviceId, "name");
    const payer = !!item.payerName && mine.has(item.payerDeviceId);
    if (participants === item.participants && !payer) return item;
    return { ...item, participants: participants!, ...(payer ? { payerName: NO_NAME } : {}) };
  }
  const s = item as Settlement;
  const from = !!s.fromName && mine.has(s.fromDeviceId);
  const to = !!s.toName && mine.has(s.toDeviceId);
  if (!from && !to) return item;
  return { ...item, ...(from ? { fromName: NO_NAME } : {}), ...(to ? { toName: NO_NAME } : {}) };
}

/**
 * Shopping list: the roster spreads itself to every member (5.62), so my row
 * and my „gekauft" marks follow the strictest of the list's members.
 */
export function shoppingPayloadWithOwnNameGated(payload: ShoppingListPayload, people: readonly string[]): ShoppingListPayload {
  if (ownNameMayReach(people)) return payload;
  const mine = pageMine();
  const members = blankRows(payload.members, mine, (m) => m.deviceId, "name");
  let itemsHit = false;
  const items = payload.items.map((it) => {
    const boughtBy = blankRows(it.boughtBy, mine, (b) => b.deviceId, "name");
    if (boughtBy === it.boughtBy) return it;
    itemsHit = true;
    return { ...it, boughtBy: boughtBy! };
  });
  if (members === payload.members && !itemsHit) return payload;
  return { items: itemsHit ? items : payload.items, members: members! };
}

/** Moment post for one recipient: the author's name, my hearts and comments, my recipient row. */
export function momentWithOwnNameGated<M extends Moment | MomentWire>(moment: M, recipientIds: readonly string[], speakerDeviceId?: string | null): M {
  if (ownNameMayReach(recipientIds, speakerDeviceId)) return moment;
  const mine = mineSet(speakerDeviceId);
  const m = moment as Moment;
  const author = !!m.authorName && mine.has(m.authorDeviceId);
  const hearts = blankRows(m.hearts, mine, (h) => h.deviceId, "name");
  const comments = blankRows(m.comments, mine, (c) => c.authorDeviceId, "authorName");
  const recipients = blankRows(m.recipients, mine, (r) => r.deviceId, "name");
  if (!author && hearts === m.hearts && comments === m.comments && recipients === m.recipients) return moment;
  return {
    ...moment,
    ...(author ? { authorName: NO_NAME } : {}),
    ...(hearts !== m.hearts ? { hearts } : {}),
    ...(comments !== m.comments ? { comments } : {}),
    ...(recipients !== m.recipients ? { recipients } : {}),
  };
}

/** `moment_comment` for one recipient. */
export function momentCommentWithOwnNameGated(msg: MomentCommentMessage, recipientIds: readonly string[]): MomentCommentMessage {
  if (!msg.comment.authorName || ownNameMayReach(recipientIds, msg.comment.authorDeviceId)) return msg;
  return { ...msg, comment: { ...msg.comment, authorName: NO_NAME } };
}

/** `moment_revoke` by a moderator for one recipient: the remover's name. */
export function momentRevokeWithOwnNameGated(msg: MomentRevokeMessage, recipientIds: readonly string[], speakerDeviceId?: string | null): MomentRevokeMessage {
  if (!msg.removedBy?.name || ownNameMayReach(recipientIds, speakerDeviceId)) return msg;
  return { ...msg, removedBy: { ...msg.removedBy, name: NO_NAME } };
}

/**
 * My name to people I do not know yet — whoever holds a Haus invite code. They
 * get what a contact without a category sees (`NEW_CONTACT_CATEGORIES`, as
 * `createSharePayload`). A profile's nickname passes.
 */
export function ownNameToNewContacts(name: ShareableName, speakerDeviceId?: string | null): ShareableName {
  if (!name) return NO_NAME;
  if (furtherIdentityOfDevice(speakerDeviceId)) return name;
  return isFieldVisibleTo("personal", NEW_CONTACT_CATEGORIES) ? name : NO_NAME;
}

/**
 * My name on what goes to a whole Haus (posts, comments, chat messages — the
 * Haus state and its channels reach every member and are passed on). A
 * profile's nickname passes (3301); the page's name only if every member may
 * see „Persönliche Daten" — mostly they are not my contacts, then the
 * new-contact categories decide for them.
 */
export function ownNameToHaus(name: ShareableName, members: readonly { deviceId: string }[] | undefined, speakerDeviceId?: string | null): ShareableName {
  return ownNameTo(name, (members ?? []).map((m) => m.deviceId), speakerDeviceId);
}
