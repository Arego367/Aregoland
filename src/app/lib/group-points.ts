/**
 * Points of a Circle group (Vision#124, card 11.78): what {@link points.ts}
 * keeps, between the members.
 *
 * Every record goes out in the form its reader may have (`pointsFor`): what
 * points were given for reaches only the person and the manager, a redemption
 * travels only between those two. So one record leaves as one Sendung per
 * form, never as one for all. A Sendung wakes only whom it is about — the
 * manager with a request, the person with the answer and with points given or
 * taken; a finished task wakes nobody.
 *
 * WHICH TASKS GAVE POINTS is reconciled, not hooked in: whenever tasks or
 * points change, `settlePoints` compares my finished tasks of the group with
 * what is booked. It does not matter where or by whose yes one became done.
 *
 * THE MANAGER IS GONE: the group's owner follows — every device names the same
 * one, so a receiver can check it. My waiting requests go to the new manager.
 *
 * Who I am in a group's points is my ENTRY in the member list, not this
 * device: two devices of mine book the same task under the same id.
 */
import type { AckId } from "@/app/lib/delivery-pipeline";
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleQueueRooms, loadCircleQueue, writeCircleQueue } from "@/app/lib/circle-pot";
import { circleSending } from "@/app/lib/sending-ledger";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { groupMembershipEnded, isMyGroupEntry } from "@/app/lib/group-membership-ended";
import { kreisDeviceId } from "@/app/lib/identities/kreis-identity";
import { loadGroupMembers, subscribeGroupMembersChanged } from "@/app/lib/menschen-group-members";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { finishedInGroup } from "@/app/lib/task-rewards";
import { loadTasks } from "@/app/lib/tasks";
import {
  decideRedemption, dropPoints, initPointsSync, movePoints, owedPoints, pointsFor, pointsRecords, pointsSystem,
  receivePoints, settlePoints, takeOverPoints, tidyPoints, waitingRedemptions,
  POINTS_EVENT, type PointsDone, type PointsEntry, type PointsItem, type PointsKind, type PointsRedemption, type PointsScope,
} from "@/app/lib/points";

export const SEND_POINTS_EVENT = "aregoland-send-points-item";

/** One record as it goes to a member; a system's id is its scope. */
export interface PendingPointsItem {
  groupId: string;
  kind: PointsKind;
  id: string;
  item: unknown;
  /** Somebody else's, passed on to a member who asked. */
  relay?: boolean;
}

export interface SendPoints extends PendingPointsItem {
  recipientDeviceIds: string[];
  /** Delivered without waking anyone. */
  silent?: boolean;
}

export const groupPoints = (groupId: string): PointsScope => `group:${groupId}`;

const memberIds = (groupId: string): string[] => loadGroupMembers(groupId).map((m) => m.deviceId);
const isDevice = (a: string, b: string): boolean => a === b || isSenderAccountProven(a, b);

/** My entry in the member list; `null` when this device does not speak there. */
export function myPointsId(groupId: string): string | null {
  const me = kreisDeviceId(groupId);
  if (!me) return null;
  const members = memberIds(groupId);
  // The first of mine: a list that names two of my devices still counts me once.
  return members.find((m) => m === me || isMyGroupEntry(m, me)) ?? me;
}

const idOf = (i: PointsItem): string => (i.kind === "system" ? i.item.scope : i.item.id);

/** Whom a record is news for. */
function wakes(i: PointsItem, to: string): boolean {
  if (i.kind === "redemption") return true;
  return i.kind === "entry" && (i.item.kind === "given" || i.item.kind === "taken") && isDevice(i.item.member, to);
}

/**
 * Send what a change left to the other members, each in their form. My own
 * devices have it by the pots already.
 */
export function announceGroupPoints(groupId: string, items: PointsItem[]): void {
  const me = myPointsId(groupId);
  if (!me) return;
  const others = memberIds(groupId).filter((m) => m !== me);
  for (const i of items) send(groupId, i, others);
}

function send(groupId: string, i: PointsItem, to: string[], relay = false): void {
  const id = idOf(i);
  const forms = new Map<string, SendPoints>();
  for (const m of to) {
    const item = pointsFor(i.kind, id, m);
    if (!item) continue;
    const silent = relay || !wakes(i, m);
    const form = `${silent}:${JSON.stringify(item)}`;
    const known = forms.get(form);
    if (known) known.recipientDeviceIds.push(m);
    else forms.set(form, { groupId, kind: i.kind, id, item, recipientDeviceIds: [m], ...(silent ? { silent } : {}), ...(relay ? { relay } : {}) });
  }
  if (typeof window === "undefined") return;
  for (const detail of forms.values()) window.dispatchEvent(new CustomEvent(SEND_POINTS_EVENT, { detail }));
}

/** Do something in a group's points and tell the members. */
export function inGroupPoints(groupId: string, act: (scope: PointsScope, me: string) => PointsDone): PointsDone {
  const me = myPointsId(groupId);
  if (!me || groupMembershipEnded(groupId)) return { ok: false, why: "none" };
  const done = act(groupPoints(groupId), me);
  if (done.ok) announceGroupPoints(groupId, done.items);
  return done;
}

/** A member who joined asks for what is here (`group-catch-up.ts`): answers how many records went. */
export function answerGroupPoints(groupId: string, askerDeviceId: string): number {
  const me = myPointsId(groupId);
  const scope = groupPoints(groupId);
  if (!me || !pointsSystem(scope)) return 0;
  const owed = owedPoints(scope, me, askerDeviceId, memberIds(groupId));
  const entries = new Map(pointsRecords("entry", scope).map((e) => [e.id, e]));
  for (const { kind, id, relay } of owed) {
    const item = kind === "system" ? pointsSystem(scope) : entries.get(id);
    if (item) send(groupId, { kind, item } as PointsItem, [askerDeviceId], relay);
  }
  return owed.length;
}

// ── Receiving ───────────────────────────────────────────────────────────────

/** Who follows a manager who is no member any more: the group's owner. */
function heirOf(groupId: string, manager: string): string | undefined {
  const members = loadGroupMembers(groupId);
  if (members.length === 0 || members.some((m) => isDevice(m.deviceId, manager))) return undefined;
  return (members.find((m) => m.role === "owner") ?? members[0]).deviceId;
}

/**
 * Records that came too soon: their system is not here yet (a new member hears
 * everybody at once), or a new manager speaks before this device knows that
 * the old one left. In memory: each comes again.
 */
const early = new Map<string, Array<{ msg: PendingPointsItem; sender: string }>>();
const EARLY_MAX = 1000;

function takeEarly(groupId: string): void {
  const held = early.get(groupId);
  early.delete(groupId);
  for (const h of held ?? []) receiveGroupPoints(h.msg, h.sender);
}

/** `news`: the person should hear of it. */
export function receiveGroupPoints(msg: PendingPointsItem, sender: string): { done: PointsDone; news: boolean } {
  const { groupId, kind, item } = msg;
  const scope = groupPoints(groupId);
  const me = myPointsId(groupId);
  if (!me) return { done: { ok: false, why: "early" }, news: false };
  if ((item as { scope?: unknown } | null)?.scope !== scope) return { done: { ok: false, why: "shape" }, news: false };
  const before = pointsSystem(scope);
  const done = receivePoints(kind, item, {
    sender, me, relay: msg.relay === true, mayCreate: true, heir: before ? heirOf(groupId, before.manager) : undefined,
  });
  if (!done.ok) {
    if (done.why === "early" || done.why === "sender") {
      const held = (early.get(groupId) ?? []).filter((h) => h.msg.kind !== kind || h.msg.id !== msg.id || h.sender !== sender);
      if (held.length < EARLY_MAX) early.set(groupId, [...held, { msg, sender }]);
    }
    return { done, news: false };
  }
  if (kind === "system") {
    const now = pointsSystem(scope);
    if (before && before.id !== now?.id) forgetSystem(groupId, before.id);
    if (before && now && before.id === now.id && before.manager !== now.manager) managerChanged(groupId, me);
    takeEarly(groupId);
  }
  return { done, news: done.items.some((i) => isNews(i, me)) };
}

function isNews(i: PointsItem, me: string): boolean {
  if (i.kind === "redemption") return true;
  return i.kind === "entry" && i.item.member === me && (i.item.kind === "given" || i.item.kind === "taken");
}

// ── The manager changed or left ─────────────────────────────────────────────

/** Requests of others go where they no longer belong; mine go to whoever manages now. */
function managerChanged(groupId: string, me: string): void {
  const scope = groupPoints(groupId);
  tidyPoints(scope, me, memberIds(groupId));
  const manages = pointsSystem(scope)?.manager === me;
  for (const item of waitingRedemptions(scope, me)) {
    // I manage now: my own request needs nobody else.
    if (manages) decideRedemption(scope, me, item.id, true);
    else announceGroupPoints(groupId, [{ kind: "redemption", item }]);
  }
}

/** Somebody joined or left. */
function tendManager(groupId: string): void {
  takeEarly(groupId);
  const scope = groupPoints(groupId);
  const system = pointsSystem(scope);
  const me = myPointsId(groupId);
  if (!system || !me || groupMembershipEnded(groupId)) return;
  const heir = heirOf(groupId, system.manager);
  if (heir && isMyGroupEntry(heir, me)) {
    const done = takeOverPoints(scope, me, heir);
    if (done.ok) {
      announceGroupPoints(groupId, done.items);
      managerChanged(groupId, me);
    }
    return;
  }
  tidyPoints(scope, me, memberIds(groupId));
}

// ── My finished tasks ───────────────────────────────────────────────────────

function groupsWithPoints(): string[] {
  return pointsRecords("system").filter((s) => !s.deleted && s.scope.startsWith("group:")).map((s) => s.scope.slice("group:".length));
}

function settleAll(): void {
  const groups = groupsWithPoints();
  if (groups.length === 0) return;
  const tasks = loadTasks();
  for (const g of groups) inGroupPoints(g, (scope, me) => settlePoints(scope, me, finishedInGroup(tasks, g, me)));
}

let wired = false;
/** App start: the pots, and from here on my points follow my tasks. */
export function initGroupPointsSync(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  initPointsSync();
  void whenCards().then(() => {
    let due: ReturnType<typeof setTimeout> | null = null;
    // A burst of changes (a list synced, my own booking) is one look.
    const soon = () => {
      due ??= setTimeout(() => { due = null; settleAll(); }, 300);
    };
    window.addEventListener("aregoland-tasks-changed", soon);
    window.addEventListener(POINTS_EVENT, soon);
    subscribeGroupMembersChanged((groupId) => { for (const g of groupId ? [groupId] : groupsWithPoints()) tendManager(g); });
    for (const g of groupsWithPoints()) tendManager(g);
    soon();
  });
}

// ── What waits for a member who is offline ──────────────────────────────────

const QUEUE = "points" as const;
const PENDING_CAP_PER_ROOM = 500;

/** The queue keeps one entry per record: a newer state replaces the waiting one. */
export const pointsSendingKey = (p: Pick<PendingPointsItem, "kind" | "id">): string => `${p.kind}:${p.id}`;

export const loadPointsPending = (roomId: string): PendingPointsItem[] => loadCircleQueue<PendingPointsItem>(roomId, QUEUE);
export const listPointsPendingRooms = (): string[] => circleQueueRooms(QUEUE);

/** `false`: it does not lie in the queue, the send stays open. A full line refuses the new one. */
export function addPointsPending(roomId: string, item: PendingPointsItem, ack: AckId = null): boolean {
  const queue = loadPointsPending(roomId).filter((p) => pointsSendingKey(p) !== pointsSendingKey(item));
  if (queue.length >= PENDING_CAP_PER_ROOM) return false;
  const stamped = stampReceipt(item, "group-area", ack, circleSending("points", pointsSendingKey(item)));
  queue.push(stamped);
  const stored = writeCircleQueue(roomId, QUEUE, "group-area", queue);
  if (stored) noteCircleParked(roomId, stamped);
  return stored;
}

export function writePointsPending(roomId: string, items: PendingPointsItem[]): boolean {
  const stored = writeCircleQueue(roomId, QUEUE, "group-area", items);
  announceCirclePending();
  return stored;
}

export const removePointsPending = (roomId: string, item: PendingPointsItem): boolean =>
  writePointsPending(roomId, loadPointsPending(roomId).filter((p) => pointsSendingKey(p) !== pointsSendingKey(item)));

/** `null` drops the waiting record. */
function rewritePending(change: (p: PendingPointsItem) => PendingPointsItem | null): void {
  for (const roomId of listPointsPendingRooms()) {
    const queue = loadPointsPending(roomId);
    const next = queue.map(change);
    if (next.some((p, i) => p !== queue[i])) writePointsPending(roomId, next.filter((p) => p !== null));
  }
}

/** Another system stands in this group: nothing of the old one still goes out. */
function forgetSystem(groupId: string, system: string): void {
  rewritePending((p) => {
    const of = p.item as { id?: string } & Partial<PointsEntry & PointsRedemption>;
    return p.groupId === groupId && (p.kind === "system" ? of.id : of.system) === system ? null : p;
  });
}

// ── The group is gone from here, or has another id ──────────────────────────

function afterCards(what: string, act: () => void): void {
  if (cardsReady()) act();
  else void whenCards().then(act).catch((err: unknown) => console.warn(`[points] ${what} failed`, err));
}

export function removeGroupPointsLocal(groupId: string): void {
  early.delete(groupId);
  afterCards("group clean-up", () => { dropPoints(groupPoints(groupId)); });
  rewritePending((p) => (p.groupId === groupId ? null : p));
}

export function moveGroupPointsLocal(from: string, to: string): void {
  if (!from || !to || from === to) return;
  const scope = groupPoints(to);
  afterCards("group move", () => { movePoints(groupPoints(from), scope); });
  rewritePending((p) => (p.groupId !== from ? p : { ...p, groupId: to, id: p.kind === "system" ? scope : p.id, item: { ...(p.item as object), scope } }));
}
