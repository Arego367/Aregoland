/**
 * Points between people (Vision#124): what a group's (`group-points.ts`) and a
 * house's points (`house-points.ts`) have in common — how a record leaves, how
 * one comes in, and what happens when the manager changes.
 *
 * Every record goes out in the form its reader may have (`pointsFor`): what
 * points were given for reaches only the person and the manager, a redemption
 * travels only between those two. So one record leaves as one Sendung per
 * form, never as one for all. A Sendung wakes only whom it is about — the
 * manager with a request, the person with the answer and with points given or
 * taken; a finished task wakes nobody.
 *
 * What a new member is given travels in bundles: a year of a family is some
 * thousand entries.
 *
 * THE MANAGER IS GONE: every device names the same one who follows
 * ({@link PointsPlace.heirOf}), so a receiver can check it. My waiting
 * requests go to the new manager.
 */
import { stampReceipt } from "@/app/lib/circle-receipts";
import { loadCircleQueue, writeCircleQueue, circleQueueRooms, type CirclePotQueue } from "@/app/lib/circle-pot";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import type { AckId } from "@/app/lib/delivery-pipeline";
import {
  decideRedemption, dropPoints, movePoints, owedPoints, pointsFor, pointsRecords, pointsSystem, receivePoints, receivePointsBundle,
  takeOverPoints, tidyPoints, waitingRedemptions,
  type PointsBundle, type PointsDone, type PointsEntry, type PointsItem, type PointsKind, type PointsRedemption, type PointsScope,
} from "@/app/lib/points";

/** One record as it goes to a member; a system's id is its scope. `bundle`: many entries at once. */
export interface PointsPacket {
  kind: PointsKind | "bundle";
  id: string;
  item: unknown;
  /** Somebody else's, passed on to a member who asked. */
  relay?: boolean;
}

export const POINTS_PACKET_KINDS: readonly string[] = ["system", "entry", "redemption", "bundle"];

/** A group or a house, by its id. People are named as they stand in its points. */
export interface PointsPlace<P extends PointsPacket> {
  prefix: "group:" | "house:";
  /** Me; `null`: this device does not speak there. */
  me: (id: string) => string | null;
  members: (id: string) => string[];
  /** Two ids of one person (two of their devices). */
  same: (a: string, b: string) => boolean;
  /** No member any more: it stays readable, nothing is done. */
  over: (id: string) => boolean;
  /** Who follows this manager, when they are no member any more. */
  heirOf: (id: string, manager: string) => string | undefined;
  mayCreate: (id: string, sender: string) => boolean;
  send: (id: string, packet: PointsPacket, to: string[], silent: boolean) => void;
  /** Somebody else keeps it for who is away (a house's node). */
  keep?: (id: string, items: PointsItem[]) => void;
  /** Is this waiting packet one of this place? */
  waitsFor: (p: P, id: string) => boolean;
  queue: PointsQueue<P>;
}

export interface PointsQueue<P> {
  rooms: () => string[];
  load: (roomId: string) => P[];
  write: (roomId: string, items: P[]) => boolean;
}

/** The entries of one bundle. */
const BUNDLE_MAX = 100;
/** Packets held in memory that came before what they need; each comes again. */
const EARLY_MAX = 1000;

const idOf = (i: PointsItem): string => (i.kind === "system" ? i.item.scope : i.item.id);

export type Received = { done: PointsDone; news: boolean };

export function sharedPoints<P extends PointsPacket>(place: PointsPlace<P>) {
  const scopeOf = (id: string): PointsScope => `${place.prefix}${id}`;
  /** Whom a record is news for. */
  const wakes = (i: PointsItem, to: string): boolean =>
    i.kind === "redemption" || (i.kind === "entry" && (i.item.kind === "given" || i.item.kind === "taken") && place.same(i.item.member, to));
  const early = new Map<string, Array<{ packet: PointsPacket; sender: string }>>();

  /** Send what a change left to the other members, each in their form. My own devices have it by the pots already. */
  function announce(id: string, items: PointsItem[]): void {
    const me = place.me(id);
    if (!me || items.length === 0) return;
    place.keep?.(id, items);
    const others = place.members(id).filter((m) => m !== me);
    if (others.length === 0) return;
    for (const i of items) {
      const key = idOf(i);
      const forms = new Map<string, { item: unknown; silent: boolean; to: string[] }>();
      pointsFor(i.kind, key, others).forEach((item, k) => {
        if (!item) return;
        const silent = !wakes(i, others[k]);
        const form = `${silent}:${JSON.stringify(item)}`;
        const known = forms.get(form);
        if (known) known.to.push(others[k]);
        else forms.set(form, { item, silent, to: [others[k]] });
      });
      for (const { item, silent, to } of forms.values()) place.send(id, { kind: i.kind, id: key, item }, to, silent);
    }
  }

  /** Do something in these points and tell the members. */
  function act(id: string, what: (scope: PointsScope, me: string) => PointsDone): PointsDone {
    const me = place.me(id);
    if (!me || place.over(id)) return { ok: false, why: "none" };
    const done = what(scopeOf(id), me);
    if (done.ok) announce(id, done.items);
    return done;
  }

  /** A member asks for what is here: answers how many records went. */
  function answer(id: string, asker: string): number {
    const me = place.me(id);
    if (!me || !pointsSystem(scopeOf(id))) return 0;
    const owed = owedPoints(scopeOf(id), me, asker, place.members(id));
    const entries: PointsBundle = [];
    for (const { kind, item, relay } of owed) {
      if (kind === "system") place.send(id, { kind, id: item.scope, item, ...(relay ? { relay } : {}) }, [asker], true);
      else entries.push({ item, relay });
    }
    const stamp = `${id}:${Date.now().toString(36)}`;
    for (let n = 0; n < entries.length; n += BUNDLE_MAX) {
      place.send(id, { kind: "bundle", id: `${stamp}-${n / BUNDLE_MAX}`, item: entries.slice(n, n + BUNDLE_MAX) }, [asker], true);
    }
    return owed.length;
  }

  function hold(id: string, packet: PointsPacket, sender: string): void {
    const held = (early.get(id) ?? []).filter((h) => h.packet.kind !== packet.kind || h.packet.id !== packet.id || h.sender !== sender);
    if (held.length < EARLY_MAX) early.set(id, [...held, { packet, sender }]);
  }

  /** What came too soon, once more. */
  function takeEarly(id: string): void {
    const held = early.get(id);
    early.delete(id);
    for (const h of held ?? []) receive(id, h.packet, h.sender);
  }

  function receiveBundle(id: string, packet: PointsPacket, sender: string): PointsDone {
    const list = (Array.isArray(packet.item) ? packet.item.slice(0, BUNDLE_MAX) : []) as PointsBundle;
    const items = list.filter((b) => (b?.item as { scope?: unknown } | null | undefined)?.scope === scopeOf(id)).map((b) => ({ item: b.item, relay: b.relay === true }));
    if (items.length === 0) return { ok: false, why: "shape" };
    const done = receivePointsBundle(items, sender);
    if (!done.ok || !done.refused?.length) return done;
    // The rest waits: its system or a change of manager is still on its way.
    hold(id, { ...packet, item: done.refused.map((r) => items[r.at]) }, sender);
    return { ok: false, why: done.refused[0].why };
  }

  /** One packet of a proven member. `news`: the person should hear of it. */
  function receive(id: string, packet: PointsPacket, sender: string): Received {
    const scope = scopeOf(id);
    const me = place.me(id);
    if (!me) return { done: { ok: false, why: "early" }, news: false };
    if (packet.kind === "bundle") return { done: receiveBundle(id, packet, sender), news: false };
    const { kind, item } = packet;
    if ((item as { scope?: unknown } | null)?.scope !== scope) return { done: { ok: false, why: "shape" }, news: false };
    const before = pointsSystem(scope);
    const done = receivePoints(kind, item, {
      sender, me, relay: packet.relay === true, mayCreate: place.mayCreate(id, sender), heir: before ? place.heirOf(id, before.manager) : undefined,
    });
    if (!done.ok) {
      // `manager`: whoever stands for this system has not spoken yet.
      if (done.why === "early" || done.why === "sender" || done.why === "manager") hold(id, packet, sender);
      return { done, news: false };
    }
    if (kind === "system") {
      const now = pointsSystem(scope);
      if (before && before.id !== now?.id) forgetSystem(id, before.id);
      if (before && now && before.id === now.id && before.manager !== now.manager) managerChanged(id, me);
      takeEarly(id);
    }
    return { done, news: done.items.some((i) => wakes(i, me)) };
  }

  /** Requests of others go where they no longer belong; mine go to whoever manages now. */
  function managerChanged(id: string, me: string): void {
    const scope = scopeOf(id);
    tidyPoints(scope, me, place.members(id));
    const manages = pointsSystem(scope)?.manager === me;
    for (const item of waitingRedemptions(scope, me)) {
      // I manage now: my own request needs nobody else.
      if (manages) decideRedemption(scope, me, item.id, true);
      else announce(id, [{ kind: "redemption", item }]);
    }
  }

  /** Somebody joined or left. */
  function tend(id: string): void {
    takeEarly(id);
    const scope = scopeOf(id);
    const system = pointsSystem(scope);
    const me = place.me(id);
    if (!system || !me || place.over(id)) return;
    const heir = place.heirOf(id, system.manager);
    if (heir && place.same(heir, me)) {
      const done = takeOverPoints(scope, me, heir);
      if (done.ok) {
        announce(id, done.items);
        managerChanged(id, me);
      }
      return;
    }
    tidyPoints(scope, me, place.members(id));
  }

  /** The places of this kind that have points. */
  const withPoints = (): string[] =>
    pointsRecords("system").filter((s) => !s.deleted && s.scope.startsWith(place.prefix)).map((s) => s.scope.slice(place.prefix.length));

  /** `null` drops the waiting packet. */
  function rewritePending(change: (p: P) => P | null): void {
    for (const roomId of place.queue.rooms()) {
      const queue = place.queue.load(roomId);
      const next = queue.map(change);
      if (next.some((p, i) => p !== queue[i])) place.queue.write(roomId, next.filter((p) => p !== null));
    }
  }

  /** Another system stands here: nothing of the old one still goes out but the word of its end. */
  function forgetSystem(id: string, system: string): void {
    const of = (kind: string, item: unknown): boolean => {
      const x = item as { id?: string; deleted?: boolean } & Partial<PointsEntry & PointsRedemption>;
      if (kind === "system" && x?.deleted === true) return false;
      return (kind === "system" ? x?.id : x?.system) === system;
    };
    rewritePending((p) => {
      if (!place.waitsFor(p, id)) return p;
      const gone = p.kind === "bundle" ? (p.item as PointsBundle).some((b) => of("entry", b.item)) : of(p.kind, p.item);
      return gone ? null : p;
    });
  }

  function afterCards(what: string, then: () => void): void {
    if (cardsReady()) then();
    else void whenCards().then(then).catch((err: unknown) => console.warn(`[points] ${what} failed`, err));
  }

  /** The group or house is gone from here. */
  function removeLocal(id: string): void {
    early.delete(id);
    afterCards("clean-up", () => { dropPoints(scopeOf(id)); });
    rewritePending((p) => (place.waitsFor(p, id) ? null : p));
  }

  function moveLocal(from: string, to: string, rename: (p: P) => P): void {
    afterCards("move", () => { movePoints(scopeOf(from), scopeOf(to)); });
    const scoped = (item: unknown) => ({ ...(item as object), scope: scopeOf(to) });
    rewritePending((p) => {
      if (!place.waitsFor(p, from)) return p;
      const item = p.kind === "bundle" ? (p.item as PointsBundle).map((b) => ({ ...b, item: scoped(b.item) })) : scoped(p.item);
      return { ...rename(p), id: p.kind === "system" ? scopeOf(to) : p.id, item };
    });
  }

  return { scopeOf, act, announce, answer, receive, tend, withPoints, removeLocal, moveLocal };
}

/** The queue keeps one entry per record: a newer state replaces the waiting one. */
export const pointsSendingKey = (p: Pick<PointsPacket, "id"> & { kind: string }): string => `${p.kind}:${p.id}`;

const PENDING_CAP_PER_ROOM = 500;

/** One line's waiting records in the travelling pot. */
export function pointsQueue<P extends PointsPacket | { kind: string; id: string }>(
  name: CirclePotQueue,
  row: Parameters<typeof stampReceipt>[1],
  /** After a write: `parked` when one was laid in. */
  told: (roomId: string, parked?: P) => void,
  sending?: (p: P) => string,
) {
  const load = (roomId: string): P[] => loadCircleQueue<P>(roomId, name);
  const write = (roomId: string, items: P[]): boolean => {
    const stored = writeCircleQueue(roomId, name, row, items as object[]);
    told(roomId);
    return stored;
  };
  return {
    load,
    write,
    rooms: (): string[] => circleQueueRooms(name),
    /** `false`: it does not lie in the queue, the send stays open. A full line refuses the new one. */
    add(roomId: string, item: P, ack: AckId = null): boolean {
      const queue = load(roomId).filter((p) => pointsSendingKey(p) !== pointsSendingKey(item));
      if (queue.length >= PENDING_CAP_PER_ROOM) return false;
      const stamped = stampReceipt(item as object, row, ack, sending?.(item)) as unknown as P;
      const stored = writeCircleQueue(roomId, name, row, [...queue, stamped] as object[]);
      if (stored) told(roomId, stamped);
      return stored;
    },
    remove: (roomId: string, item: P): boolean => write(roomId, load(roomId).filter((p) => pointsSendingKey(p) !== pointsSendingKey(item))),
  };
}
