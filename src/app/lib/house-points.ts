/**
 * Points of a house (Vision#124, card 6.142): what {@link points.ts} keeps,
 * between the members ({@link shared-points.ts}).
 *
 * WHY NOT IN THE HOUSE SYNC: it goes whole to every device with each change,
 * and a year of a family is 2 MB of entries. So each record travels on its
 * own (`house_points`), device to device as a room task does; the house's
 * node keeps what everybody may read for who is away (`node-house-points.ts`).
 *
 * WHO I AM is my MEMBER, not this device: two devices of mine book the same
 * task under the same id. A guest of the house takes no part and gets nothing.
 *
 * WHICH TASKS GAVE POINTS: a single task is reconciled (`housePointsFinished`),
 * whoever ticked it. A series keeps no trace of a finished day, so whoever
 * finishes one tells the others who have the task (`done`), and each books
 * their own.
 *
 * A NEW MEMBER asks who may switch the house's areas, and the manager; the
 * manager gives them everything.
 *
 * THE OLD POINTS OF A CHILD (`rewardAwards`, 6.34f) are not carried over: in a
 * ranking that starts at 0 for everybody, whoever starts with points would be
 * known as a child (3404f).
 */
import { houseResend } from "@/app/lib/house-closed";
import { announceCirclePending, flushReceiptQueue, receiptQueue, type ReceiptQueueOps } from "@/app/lib/circle-receipts";
import { mayDeliverCircleItem } from "@/app/lib/circle-pot";
import { registerAskSource } from "@/app/lib/delivery-ask";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { resendFromQueue } from "@/app/lib/delivery-resend";
import type { SendRoom } from "@/app/lib/send-room";
import { actsForOwnDevices, houseSide, type HouseSide } from "@/app/lib/booking-devices";
import { toDateStr } from "@/app/lib/calendar-grid";
import { whenCards } from "@/app/lib/core/app-core";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { forgetNodeHousePoints, handPointsToNodes } from "@/app/lib/node-house-points";
import {
  initPointsSync, owedPoints, pointsSystem, settlePoints, POINTS_EVENT, type PointsBundle, type PointsDone, type PointsScope, type PointsStanding,
} from "@/app/lib/points";
import { pointsQueue, sharedPoints, type PointsPacket, type Received } from "@/app/lib/shared-points";
import { isSpaceDead } from "@/app/lib/space-death";
import { canSeeContent, canToggleFeature, loadSpaces, memberRoleList, type SpaceMember } from "@/app/lib/spaces-domain";
import { SPACES_CHANGED_EVENT } from "@/app/lib/spaces-events";

export const SEND_HOUSE_POINTS_EVENT = "aregoland-send-house-points";
const TASKS_EVENT = "aregoland:room-tasks-changed";

/** `done`: an occurrence of a series was finished. `ask`: what is here? */
export interface PendingHousePoints extends Omit<PointsPacket, "kind"> {
  spaceId: string;
  kind: PointsPacket["kind"] | "done" | "ask";
}

export interface SendHousePoints {
  packet: PendingHousePoints;
  recipientDeviceIds: string[];
  /** Delivered without waking anyone. */
  silent: boolean;
}

/** What waits for a member's device that is offline. */
export const housePointsQueue = pointsQueue<PendingHousePoints>("house-points", "house-points", () => announceCirclePending());

// Built on first use: the receipt rules ask the door's tables, and this module
// is loaded inside the door's import cycle.
let ops: ReceiptQueueOps<PendingHousePoints> | null = null;
export const housePointsReceipts = (): ReceiptQueueOps<PendingHousePoints> => (ops ??= receiptQueue<PendingHousePoints>("house-points", {
  load: housePointsQueue.load,
  write: housePointsQueue.write,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "house-points"),
}));

/** A receipt came back on this line. */
export function removeHousePointsByAckIds(roomId: string, ackIds: readonly string[]): number {
  return ackIds.length && targetOfRoom(roomId) ? housePointsReceipts().removeByAckIds(roomId, ackIds) : 0;
}

registerAskSource("house-points", (roomId) =>
  targetOfRoom(roomId) ? housePointsReceipts().askIds(roomId).map((id) => ({ kind: "house-points" as const, id })) : [],
);

/** One waiting record on the wire; its receipt marks stay here. */
export const housePointsWire = ({ spaceId, kind, id, item, relay }: PendingHousePoints, ob: string | null) =>
  ({ _t: "house_points" as const, spaceId, kind, id, item, ...(relay ? { relay } : {}), ...(ob ? { _ob: ob } : {}) });

const flushing = new Map<string, Promise<void>>();
/** Send what waits on this line; one run per line at a time. */
export function flushHousePoints(send: (room: SendRoom, msg: ReturnType<typeof housePointsWire>) => Promise<boolean>, roomId: string): Promise<void> {
  const running = flushing.get(roomId);
  if (running) return running;
  const run = (async () => {
    if (!housePointsQueue.load(roomId).length) return;
    housePointsReceipts().ensureDeadlines(roomId);
    await flushReceiptQueue({
      roomId,
      ops: housePointsReceipts(),
      peerAcknowledges: true,
      items: housePointsQueue.load(roomId),
      send: (item, ob, marks) => houseResend(item.spaceId, roomId, () => { housePointsQueue.remove(roomId, item); }, () => resendFromQueue(
        { kind: "house-points", roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: "queue" },
        (room) => send(room, housePointsWire(item, ob)),
      )),
      clearOnSendOk: (item) => { housePointsQueue.remove(roomId, item); },
    });
  })().finally(() => { flushing.delete(roomId); });
  flushing.set(roomId, run);
  return run;
}

const takesPart = (m: SpaceMember): boolean => canSeeContent(memberRoleList(m), {});
const partsOf = (side: HouseSide | null): SpaceMember[] => side?.members.filter(takesPart) ?? [];

/** My member id in the house's points; `null`: no member, or a guest. */
export function myHousePointsId(spaceId: string): string | null {
  const side = houseSide(spaceId);
  return partsOf(side).some((m) => m.deviceId === side?.me) ? side!.me : null;
}

/** Who takes part, in the order of the member list. */
export const housePointsMembers = (spaceId: string): SpaceMember[] => partsOf(houseSide(spaceId));

/** Who may set points up: whoever may switch the house's areas on and off. */
export function maySetUpHousePoints(spaceId: string, memberId: string | null): boolean {
  const space = loadSpaces().find((s) => s.id === spaceId);
  const member = space?.members.find((m) => m.deviceId === memberId);
  return !!space && !!member && canToggleFeature(space, member);
}

function send(spaceId: string, packet: Omit<PendingHousePoints, "spaceId">, to: readonly string[], silent = true): void {
  const side = houseSide(spaceId);
  if (!side || typeof window === "undefined") return;
  const members = new Set(to);
  const recipientDeviceIds = Object.keys(side.memberOf).filter((d) => side.memberOf[d] !== side.me && members.has(side.memberOf[d]));
  if (recipientDeviceIds.length === 0) return;
  const detail: SendHousePoints = { packet: { spaceId, ...packet }, recipientDeviceIds, silent };
  window.dispatchEvent(new CustomEvent(SEND_HOUSE_POINTS_EVENT, { detail }));
}

const shared = sharedPoints<PendingHousePoints & PointsPacket>({
  prefix: "house:",
  me: myHousePointsId,
  members: (spaceId) => housePointsMembers(spaceId).map((m) => m.deviceId),
  same: (a, b) => a === b,
  over: isSpaceDead,
  heirOf: (spaceId, manager) => {
    const side = houseSide(spaceId);
    const founder = loadSpaces().find((s) => s.id === spaceId)?.founderId;
    if (!side || !founder || side.members.some((m) => m.deviceId === manager)) return undefined;
    return side.memberOf[founder] ?? founder;
  },
  mayCreate: maySetUpHousePoints,
  keep: (spaceId, items) => { void handPointsToNodes(spaceId, items).catch(() => {}); },
  send,
  waitsFor: (p, spaceId) => p.spaceId === spaceId,
  // What only asks or tells names no system: the shared rules pass it over.
  queue: housePointsQueue as unknown as { rooms: () => string[]; load: (r: string) => (PendingHousePoints & PointsPacket)[]; write: (r: string, i: (PendingHousePoints & PointsPacket)[]) => boolean },
});

export const housePoints = (spaceId: string): PointsScope => shared.scopeOf(spaceId);

/** Do something in a house's points; the members and the house's node hear of it. */
export const inHousePoints = shared.act;

// ── Finished tasks ──────────────────────────────────────────────────────────

type FinishedRow = Omit<PointsStanding["finished"][number], "day"> & { at?: string };

const localDay = (at: string | undefined): string => {
  const d = new Date(at ?? NaN);
  return Number.isNaN(d.getTime()) ? "" : toDateStr(d);
};

function settle(spaceId: string): void {
  inHousePoints(spaceId, (scope, me) => {
    const { finished, standing } = houseRoles<{ finished: FinishedRow[]; standing: PointsStanding["standing"] }>("housePointsFinished", { spaceId: T(spaceId), me: T(me) });
    return settlePoints(scope, me, { finished: finished.map(({ at, ...f }) => ({ ...f, day: localDay(at) })).filter((f) => f.day), standing });
  });
}

/** A task of mine changed here; several at once are one look. */
export function housePointsFollow(spaceId: string): void {
  if (!wired || due.has(spaceId)) return;
  due.set(spaceId, setTimeout(() => {
    due.delete(spaceId);
    if (pointsSystem(housePoints(spaceId))) settle(spaceId);
  }, 300));
}
const due = new Map<string, ReturnType<typeof setTimeout>>();

/** `null`: it does not count (yet). */
function occurrence(spaceId: string, taskId: unknown, day: unknown, me: string, sender?: string): { row: Omit<FinishedRow, "at"> | null; others: string[] } | null {
  return houseRoles("housePointsOccurrence", { spaceId: T(spaceId), taskId: T(taskId), day: T(day), me: T(me), sender: sender === undefined ? undefined : T(sender) });
}

const book = (spaceId: string, row: Omit<FinishedRow, "at">, at: string): PointsDone =>
  inHousePoints(spaceId, (scope, me) => settlePoints(scope, me, { finished: [{ ...row, day: localDay(at) }], standing: [] }));

/** I finished the occurrence `day` of a series: my points, and word to the others who have the task. */
export function houseOccurrenceFinished(spaceId: string, taskId: string, day: string): void {
  void whenCards().then(() => {
    const me = myHousePointsId(spaceId);
    if (!me || !pointsSystem(housePoints(spaceId))) return;
    const found = occurrence(spaceId, taskId, day, me);
    if (!found) return;
    const at = new Date().toISOString();
    if (found.row) book(spaceId, found.row, at);
    send(spaceId, { kind: "done", id: `${taskId}:${day}`, item: { task: taskId, day, at } }, found.others);
  }).catch((err: unknown) => console.warn("[points] house occurrence failed", err));
}

/** Told of occurrences whose series has not come yet; each comes again. */
const untold = new Map<string, { item: unknown; sender: string }[]>();
const UNTOLD_MAX = 200;

function receiveDone(spaceId: string, item: unknown, sender: string): PointsDone {
  const { task, day, at } = (item ?? {}) as { task?: unknown; day?: unknown; at?: unknown };
  const me = myHousePointsId(spaceId);
  if (typeof task !== "string" || typeof day !== "string" || typeof at !== "string" || !localDay(at)) return { ok: false, why: "shape" };
  if (!me || !pointsSystem(housePoints(spaceId))) return { ok: false, why: "early" };
  const found = occurrence(spaceId, task, day, me, sender);
  if (!found) {
    const held = untold.get(spaceId) ?? [];
    if (held.length < UNTOLD_MAX) untold.set(spaceId, [...held, { item, sender }]);
    return { ok: false, why: "early" };
  }
  if (!found.row) return { ok: false, why: "known" };
  return book(spaceId, found.row, at > new Date().toISOString() ? new Date().toISOString() : at);
}

function takeUntold(spaceId: string): void {
  const held = untold.get(spaceId);
  untold.delete(spaceId);
  for (const h of held ?? []) receiveDone(spaceId, h.item, h.sender);
}

// ── Asking for what is here already ─────────────────────────────────────────

const ASKED_KEY = localKey("aregoland_house_points_asked", {
  stays: "marker",
  why: "6791g: welche Mitglieder dieses Gerät je Haus schon nach den Punkten gefragt hat. Reine Buchführung dieses Geräts; die Punkte selbst reisen über ihre Töpfe.",
});

function asked(): Record<string, string[]> {
  try {
    const v = JSON.parse(readLocal(ASKED_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string[]>) : {};
  } catch { return {}; }
}

/** Once each: who may set points up, and who manages them. */
function askWhoKnows(spaceId: string): void {
  const side = houseSide(spaceId);
  const me = myHousePointsId(spaceId);
  if (!side || !me || !actsForOwnDevices(side.device)) return;
  const manager = pointsSystem(housePoints(spaceId))?.manager;
  const all = asked();
  const before = all[spaceId] ?? [];
  const now = housePointsMembers(spaceId).map((m) => m.deviceId)
    .filter((id) => id !== me && !before.includes(id) && (id === manager || maySetUpHousePoints(spaceId, id)));
  if (now.length === 0) return;
  writeLocal(ASKED_KEY, JSON.stringify({ ...all, [spaceId]: [...before, ...now] }));
  send(spaceId, { kind: "ask", id: `ask:${spaceId}`, item: {} }, now);
}

// ── Receiving ───────────────────────────────────────────────────────────────

/** One packet from a device of the house; `news`: the person should hear of it. */
export function receiveHousePoints({ spaceId, kind, ...packet }: PendingHousePoints, senderDevice: string): Received {
  const side = houseSide(spaceId);
  const sender = side?.memberOf[senderDevice];
  // Not a member here yet, or no longer: the roster may still be on its way.
  if (!side || !sender || !partsOf(side).some((m) => m.deviceId === sender)) return { done: { ok: false, why: "early" }, news: false };
  if (kind === "ask") {
    if (actsForOwnDevices(side.device)) shared.answer(spaceId, sender);
    return { done: { ok: true, items: [] }, news: false };
  }
  if (kind === "done") return { done: receiveDone(spaceId, packet.item, sender), news: false };
  const got = shared.receive(spaceId, { kind, ...packet }, sender);
  // Their manager may be somebody I have not asked.
  if (kind === "system" && got.done.ok) askWhoKnows(spaceId);
  return got;
}

/**
 * What the house's node kept (`node-house-points.ts`), each row with the
 * member who handed it in. `false`: something still waits for its system.
 */
export function receiveHousePointsFromNode(spaceId: string, rows: unknown[]): boolean {
  const members = new Set(housePointsMembers(spaceId).map((m) => m.deviceId));
  let placed = true;
  const bySender = new Map<string, { item: unknown; relay: boolean }[]>();
  const take = (packet: PointsPacket, sender: string) => {
    const { done } = shared.receive(spaceId, packet, sender);
    if (!done.ok && done.why === "early") placed = false;
  };
  for (const row of rows as { kind?: unknown; item?: unknown; by?: unknown; relay?: unknown }[]) {
    if (typeof row?.by !== "string" || !members.has(row.by) || !row.item) continue;
    if (row.kind === "system") take({ kind: "system", id: housePoints(spaceId), item: row.item }, row.by);
    else if (row.kind === "entry") bySender.set(row.by, [...(bySender.get(row.by) ?? []), { item: row.item, relay: row.relay === true }]);
  }
  for (const [sender, item] of bySender) take({ kind: "bundle", id: "node", item }, sender);
  return placed;
}

/** Everything for a node that begins anew; `null` when I am not the manager. */
export function housePointsForNode(spaceId: string): { system: unknown; entries: PointsBundle } | null {
  const me = myHousePointsId(spaceId);
  const scope = housePoints(spaceId);
  if (!me || pointsSystem(scope)?.manager !== me) return null;
  const owed = owedPoints(scope, me, "", housePointsMembers(spaceId).map((m) => m.deviceId));
  return {
    system: owed.find((o) => o.kind === "system")?.item,
    entries: owed.filter((o) => o.kind === "entry").map(({ item, relay }) => ({ item, relay })),
  };
}

// ── The house is gone from here ─────────────────────────────────────────────

export function removeHousePointsLocal(spaceId: string): void {
  const { [spaceId]: gone, ...rest } = asked();
  if (gone) writeLocal(ASKED_KEY, JSON.stringify(rest));
  untold.delete(spaceId);
  forgetNodeHousePoints(spaceId);
  shared.removeLocal(spaceId);
}

let wired = false;
/** App start: from here on my points follow my house tasks. */
export function initHousePointsSync(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  initPointsSync();
  void whenCards().then(() => {
    // A burst of changes (a house synced, my own booking) is one look.
    const soon = (name: string, look: () => void) => {
      if (!due.has(name)) due.set(name, setTimeout(() => { due.delete(name); look(); }, 300));
    };
    const settleAll = () => { for (const id of shared.withPoints()) settle(id); };
    const tendAll = () => {
      for (const id of shared.withPoints()) shared.tend(id);
      for (const s of loadSpaces()) if (!isSpaceDead(s.id)) askWhoKnows(s.id);
    };
    window.addEventListener(TASKS_EVENT, () => soon("tasks", () => {
      for (const id of [...untold.keys()]) takeUntold(id);
      settleAll();
    }));
    window.addEventListener(POINTS_EVENT, () => soon("points", settleAll));
    window.addEventListener(SPACES_CHANGED_EVENT, () => soon("houses", tendAll));
    soon("houses", tendAll);
    soon("points", settleAll);
  });
}
