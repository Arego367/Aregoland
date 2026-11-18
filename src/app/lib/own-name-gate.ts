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
 *
 * 4458f: the rules run in the core (card 4, part `ownName`,
 * `core/src/cards/people/own_name.rs`, start module): the reach, whom a
 * packet reaches, which of my rows and fields lose the name, the group
 * audience, new contacts. Only facts cross (ids, whether a row is named — a
 * moment may carry its photo inline); the core answers a plan and this file
 * builds the wire copy from it, every other member as it was. The core asks
 * here who may see my personal data (`memberListMayCarryMyName`, the
 * new-contact categories) and whether a device is a further identity's.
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
import { peopleAsk } from "@/app/lib/core/people-core";

type Need = { need: "further"; speaker?: string } | { need: "carry"; ids: string[] } | { need: "personalNew" };

/** Ask the core, answering what it needs of other cards. */
function gateAsk<T>(q: string, args: Record<string, unknown>): T {
  const answers: Record<string, unknown> = {};
  for (let round = 0; round < 4; round++) {
    const r = peopleAsk<T | Need>("ownName", { q, ...args, answers: JSON.stringify(answers) });
    const n = r as Need;
    if (!r || typeof r !== "object" || !("need" in n)) return r as T;
    if (n.need === "further") answers.further = !!furtherIdentityOfDevice(n.speaker);
    else if (n.need === "carry") answers.carry = memberListMayCarryMyName(n.ids);
    else answers.personalNew = isFieldVisibleTo("personal", NEW_CONTACT_CATEGORIES);
  }
  throw new Error("own-name gate: the core kept asking");
}

/** A row as it crosses: its id and whether it carries a name. */
type Row = [string, boolean];
const row = (id: string | undefined | null, name: unknown): Row => [id ?? "", !!name];
type RowsPlan = { gate: false } | { gate: true; sets: Record<string, number[] | null>; fields: Record<string, boolean> };

function rowsPlan(people: readonly string[], speaker: string | null | undefined, sets: Record<string, Row[] | undefined>, fields: Record<string, [string | null | undefined, unknown, boolean?]>): RowsPlan {
  const own = [...ownRosterDeviceIds()];
  const f = Object.fromEntries(Object.entries(fields).map(([k, [id, name, mineOnly]]) => [k, [id ?? "", !!name, mineOnly ?? true]]));
  return gateAsk<RowsPlan>("rows", { facts: JSON.stringify({ people: [...people], speaker: speaker ?? null, own, sets, fields: f }) });
}

/** The rows at `hit` with their name blanked (`{...r, [field]: NO_NAME}`). */
function blankAt<R>(rows: R[] | undefined, hit: number[] | null | undefined, field: keyof R): R[] | undefined {
  if (!rows || !hit) return rows;
  const at = new Set(hit);
  return rows.map((r, i) => (at.has(i) ? { ...r, [field]: NO_NAME } : r));
}

/** May my name (sent as `speakerDeviceId`) reach every one of `recipientIds`? */
export function ownNameMayReach(recipientIds: readonly string[], speakerDeviceId?: string | null): boolean {
  return gateAsk<boolean>("reach", { ids: [...recipientIds], speaker: speakerDeviceId ?? null });
}

/** `name` if it may reach all of `recipientIds`, else {@link NO_NAME}. */
export function ownNameTo(
  name: ShareableName,
  recipientIds: readonly string[],
  speakerDeviceId?: string | null,
): ShareableName {
  const p = rowsPlan(recipientIds, speakerDeviceId, {}, { name: [null, name, false] });
  return p.gate && p.fields.name ? NO_NAME : name;
}

/** A packet whose own name sits in `field`, gated for `recipientIds`. */
export function withOwnNameField<T, K extends keyof T>(
  msg: T,
  field: K,
  recipientIds: readonly string[],
  speakerDeviceId?: string | null,
): T {
  const p = rowsPlan(recipientIds, speakerDeviceId, {}, { name: [null, msg[field], false] });
  return p.gate && p.fields.name ? { ...msg, [field]: NO_NAME } : msg;
}

type TaskPlan = { rows: number[] | null; marks: string[] | null };

function taskFacts(task: Task): unknown {
  return {
    rows: task.invitedMembers?.map((m) => row(m.deviceId, m.name)) ?? null,
    invitedBy: task.invitedBy ?? null,
    marks: task.cancelMarks ? Object.entries(task.cancelMarks).map(([k, m]) => [k, m.by ?? "", !!m.name]) : null,
  };
}

/** My member rows and my call-offs in `task` without a name, as the core planned. */
function blankMineInTask(task: Task, plan: TaskPlan): Task {
  if (!plan.rows && !plan.marks) return task;
  const rows = new Set(plan.rows ?? []);
  const marks = new Set(plan.marks ?? []);
  return {
    ...task,
    ...(plan.rows ? { invitedMembers: task.invitedMembers!.map((m, i) => (rows.has(i) ? { ...m, name: NO_NAME } : m)) } : {}),
    ...(plan.marks ? {
      cancelMarks: Object.fromEntries(Object.entries(task.cancelMarks!).map(([k, m]) => [k, marks.has(k) ? { ...m, name: NO_NAME } : m])),
    } : {}),
  };
}

/**
 * `task_invite`: the task (its member list, its call-offs) reaches every
 * member, so the whole-list rule over recipients, members and originator
 * decides — for `senderName`, my rows in `task` and in `members`.
 */
export function taskInviteWithOwnNameGated(msg: TaskInviteMessage, recipientIds: readonly string[]): TaskInviteMessage {
  const plan = gateAsk<{ gate: false } | { gate: true; task: TaskPlan; members: number[] }>("task", {
    facts: JSON.stringify({ recipients: [...recipientIds], speaker: msg.senderDeviceId, own: [...ownRosterDeviceIds()], task: taskFacts(msg.task), members: msg.members.map((m) => row(m.deviceId, m.name)) }),
  });
  if (!plan.gate) return msg;
  const members = new Set(plan.members);
  return {
    ...msg,
    senderName: NO_NAME,
    task: blankMineInTask(msg.task, plan.task),
    members: msg.members.map((m, i) => (members.has(i) ? { ...m, name: NO_NAME } : m)),
  };
}

/** `task_list_invite`: the list, its members and its items reach every list member. */
export function taskListInviteWithOwnNameGated(msg: TaskListInviteMessage, recipientIds: readonly string[]): TaskListInviteMessage {
  const list: TaskList = msg.list;
  const plan = gateAsk<{ gate: false } | { gate: true; members: number[] | null; items: TaskPlan[] | null }>("taskList", {
    facts: JSON.stringify({
      recipients: [...recipientIds], speaker: msg.senderDeviceId, own: [...ownRosterDeviceIds()],
      invitedMembers: list.invitedMembers?.map((m) => row(m.deviceId, m.name)) ?? null,
      invitedBy: list.invitedBy ?? null,
      items: list.items?.map(taskFacts) ?? null,
    }),
  });
  if (!plan.gate) return msg;
  const members = new Set(plan.members ?? []);
  return {
    ...msg,
    senderName: NO_NAME,
    list: {
      ...list,
      ...(list.invitedMembers ? {
        invitedMembers: list.invitedMembers.map((m, i) => (members.has(i) ? { ...m, name: NO_NAME } : m)),
      } : {}),
      ...(list.items ? { items: list.items.map((t, i) => blankMineInTask(t, plan.items![i])) } : {}),
    },
  };
}

// ── 3005ai: Kreis area content, moments, meal suggestions, Häuser ──────────
//
// The Kreis areas (pinboard, polls, „Wer bringt was", „Essen", costs) and the
// shared shopping list travel as WHOLE state, and every member who changes
// something sends that state on to all the others — so the whole-list rule
// over the group's members decides, as for a task invite. Moments, their
// hearts and comments, and meal suggestions are bound to their author and
// never passed on: per recipient. Only MY rows lose their name (the page's
// devices; a profile's rows keep its nickname).

/**
 * The people a group's state reaches: its members, else (members unknown here)
 * the recipients. An item meant for only some members (its `audience`, 4115t)
 * reaches only those — so only they decide whether my name may go along.
 */
export function groupAudience(memberIds: readonly string[], recipientIds: readonly string[], audience?: readonly string[] | null): string[] {
  return peopleAsk<string[]>("ownName", { q: "audience", members: [...memberIds], recipients: [...recipientIds], audience: audience ? [...audience] : null });
}

/** Pinboard entry: the author's name. */
export function pinboardEntryWithOwnNameGated(entry: PinboardEntry, people: readonly string[]): PinboardEntry {
  const p = rowsPlan(people, null, {}, { author: [entry.authorDeviceId, entry.authorName] });
  return p.gate && p.fields.author ? { ...entry, authorName: NO_NAME } : entry;
}

/** Poll: my vote's name. */
export function pollWithOwnNameGated(poll: Poll, people: readonly string[]): Poll {
  const p = rowsPlan(people, null, { votes: poll.votes?.map((v) => row(v.voterDeviceId, v.voterName)) }, {});
  if (!p.gate || !p.sets.votes) return poll;
  return { ...poll, votes: blankAt(poll.votes, p.sets.votes, "voterName")! };
}

/** „Wer bringt was": my claims' names. */
export function bringListWithOwnNameGated(list: BringList, people: readonly string[]): BringList {
  const p = rowsPlan(people, null, { items: list.items?.map((i) => row(i.claimedByDeviceId, i.claimedByName)) }, {});
  if (!p.gate || !p.sets.items) return list;
  return { ...list, items: blankAt(list.items, p.sets.items, "claimedByName")! };
}

/** „Essen": my name as author, as cook, as eater. */
export function foodOfferWithOwnNameGated(offer: FoodOffer, people: readonly string[]): FoodOffer {
  const p = rowsPlan(people, null, { eaters: offer.eaters?.map((e) => row(e.deviceId, e.name)) }, {
    cook: [offer.cookDeviceId, offer.cookName], author: [offer.createdBy, offer.createdByName],
  });
  if (!p.gate) return offer;
  const eaters = blankAt(offer.eaters, p.sets.eaters, "name");
  const { cook, author } = p.fields;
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
  if ("payerDeviceId" in item) {
    const p = rowsPlan(people, null, { participants: item.participants?.map((x) => row(x.deviceId, x.name)) }, { payer: [item.payerDeviceId, item.payerName] });
    if (!p.gate) return item;
    const participants = blankAt(item.participants, p.sets.participants, "name");
    const payer = p.fields.payer;
    if (participants === item.participants && !payer) return item;
    return { ...item, participants: participants!, ...(payer ? { payerName: NO_NAME } : {}) };
  }
  const s = item as Settlement;
  const p = rowsPlan(people, null, {}, { from: [s.fromDeviceId, s.fromName], to: [s.toDeviceId, s.toName] });
  if (!p.gate) return item;
  const { from, to } = p.fields;
  if (!from && !to) return item;
  return { ...item, ...(from ? { fromName: NO_NAME } : {}), ...(to ? { toName: NO_NAME } : {}) };
}

/**
 * Shopping list: the roster spreads itself to every member (5.62), so my row
 * and my „gekauft" marks follow the strictest of the list's members.
 */
export function shoppingPayloadWithOwnNameGated(payload: ShoppingListPayload, people: readonly string[]): ShoppingListPayload {
  const sets: Record<string, Row[] | undefined> = { members: payload.members?.map((m) => row(m.deviceId, m.name)) };
  payload.items.forEach((it, i) => { sets[`item${i}`] = it.boughtBy?.map((b) => row(b.deviceId, b.name)); });
  const p = rowsPlan(people, null, sets, {});
  if (!p.gate) return payload;
  const members = blankAt(payload.members, p.sets.members, "name");
  let itemsHit = false;
  const items = payload.items.map((it, i) => {
    const boughtBy = blankAt(it.boughtBy, p.sets[`item${i}`], "name");
    if (boughtBy === it.boughtBy) return it;
    itemsHit = true;
    return { ...it, boughtBy: boughtBy! };
  });
  if (members === payload.members && !itemsHit) return payload;
  return { items: itemsHit ? items : payload.items, members: members! };
}

/** Moment post for one recipient: the author's name, my hearts and comments, my recipient row. */
export function momentWithOwnNameGated<M extends Moment | MomentWire>(moment: M, recipientIds: readonly string[], speakerDeviceId?: string | null): M {
  const m = moment as Moment;
  const p = rowsPlan(recipientIds, speakerDeviceId, {
    hearts: m.hearts?.map((h) => row(h.deviceId, h.name)),
    comments: m.comments?.map((c) => row(c.authorDeviceId, c.authorName)),
    recipients: m.recipients?.map((r) => row(r.deviceId, r.name)),
  }, { author: [m.authorDeviceId, m.authorName] });
  if (!p.gate) return moment;
  const author = p.fields.author;
  const hearts = blankAt(m.hearts, p.sets.hearts, "name");
  const comments = blankAt(m.comments, p.sets.comments, "authorName");
  const recipients = blankAt(m.recipients, p.sets.recipients, "name");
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
  const p = rowsPlan(recipientIds, msg.comment.authorDeviceId, {}, { author: [null, msg.comment.authorName, false] });
  return p.gate && p.fields.author ? { ...msg, comment: { ...msg.comment, authorName: NO_NAME } } : msg;
}

/** `moment_revoke` by a moderator for one recipient: the remover's name. */
export function momentRevokeWithOwnNameGated(msg: MomentRevokeMessage, recipientIds: readonly string[], speakerDeviceId?: string | null): MomentRevokeMessage {
  const p = rowsPlan(recipientIds, speakerDeviceId, {}, { removed: [null, msg.removedBy?.name, false] });
  return p.gate && p.fields.removed ? { ...msg, removedBy: { ...msg.removedBy!, name: NO_NAME } } : msg;
}

/**
 * My name to people I do not know yet — whoever holds a Haus invite code. They
 * get what a contact without a category sees (`NEW_CONTACT_CATEGORIES`, as
 * `createSharePayload`). A profile's nickname passes.
 */
export function ownNameToNewContacts(name: ShareableName, speakerDeviceId?: string | null): ShareableName {
  return gateAsk<boolean>("newContacts", { named: !!name, speaker: speakerDeviceId ?? null }) ? name : NO_NAME;
}

/**
 * My name on what goes to a whole Haus (posts, comments, chat messages — the
 * Haus state and its channels reach every member and are passed on). A
 * profile's nickname passes (3301); the page's name only if every member may
 * see „Persönliche Daten".
 */
export function ownNameToHaus(name: ShareableName, members: readonly { deviceId: string }[] | undefined, speakerDeviceId?: string | null): ShareableName {
  return ownNameTo(name, (members ?? []).map((m) => m.deviceId), speakerDeviceId);
}
