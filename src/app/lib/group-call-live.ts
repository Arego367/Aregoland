/**
 * 5042 (11.12): a running group call, seen by the group's members who are
 * not in it — „Anruf läuft" / „Videoanruf läuft" with „Beitreten" in the
 * group window, the group chat and the Kreis list.
 *
 * The participants tell: one of them (the core picks the lowest device id)
 * sends `group_call_live` over the sealed 1:1 lines to the devices on the
 * call's allowlist that are not in it, every 20 s while the call runs and at
 * once when someone comes or goes; the last one out says `ended`. The notice
 * carries ids only — the names come from this device's own member list and
 * contacts. Nothing is stored: the records live in this module's memory, a
 * record nobody repeated for 60 s is gone, and the server only ever relays
 * the sealed packets (iron rule of 11.12).
 *
 * The rules — what a notice must be, who tells whom, full, stale, which
 * sentence names who is in it — are the core's
 * (`core/src/cards/house/call_ring.rs`, part `roles`). The records, the
 * timers and the subscribers stay here.
 */
import { useEffect, useState } from "react";
import { houseRoles, houseText } from "@/app/lib/core/house-core";
import type { GroupCallLiveMessage } from "@/app/lib/p2p-manager";

function ask<T>(op: string, args: Record<string, unknown>): T {
  return houseRoles<T>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])));
}

/** A running group call as this device knows it. */
export interface GroupCallLive {
  groupId: string;
  callSpaceId: string;
  callType: "audio" | "video";
  senderDeviceId: string;
  /** The devices in the call (the teller among them). */
  participantDeviceIds: string[];
  /** The call's allowlist — handed to the join of a late joiner. */
  memberDeviceIds: string[];
  ended: boolean;
  /** When this device filed it (ms). */
  at: number;
}

interface LiveTimes { repeatMs: number; staleMs: number; max: number }
let times: LiveTimes | null = null;
/** The core's numbers: how often the teller repeats, when a record is stale, the cap. */
export function groupCallLiveTimes(): LiveTimes {
  if (!times) times = ask<LiveTimes>("groupCallLiveTimes", {});
  return times;
}

/** A received notice as its record, or `null` when it does not pass. */
export function readGroupCallLive(msg: unknown, myDeviceId: string, now = Date.now()): GroupCallLive | null {
  const ts = msg && typeof msg === "object" ? (msg as { ts?: unknown }).ts : undefined;
  const ageMs = typeof ts === "string" ? now - Date.parse(ts) : NaN;
  return ask<GroupCallLive | null>("groupCallLiveOf", { msg, ageMs: Number.isFinite(ageMs) ? ageMs : null, now, myDeviceId });
}

/** Do I tell the others — am I the lowest id of those in the call? */
export function groupCallLiveTeller(myDeviceId: string, participantDeviceIds: string[]): boolean {
  return ask<boolean>("groupCallLiveTeller", { myDeviceId, participantDeviceIds });
}

/** The devices among `targets` the notice goes to: allowlisted, not in the call, not me. */
export function groupCallLiveSendTo(targets: string[], memberDeviceIds: string[], participantDeviceIds: string[], myDeviceId: string): string[] {
  return ask<string[]>("groupCallLiveSendTo", { targets, memberDeviceIds, participantDeviceIds, myDeviceId });
}

/** Is a call with this many people in it full? */
export function groupCallLiveFull(count: number): boolean {
  return ask<boolean>("groupCallLiveFull", { count });
}

export type GroupCallWho =
  | { key: "none" }
  | { key: "one"; a: string }
  | { key: "two"; a: string; b: string }
  | { key: "more"; a: string; b: string; count: number };

/** Which sentence names who is in the call, from the people's names in order. */
export function groupCallLiveWho(names: string[]): GroupCallWho {
  return ask<GroupCallWho>("groupCallLiveWho", { names });
}

// ── 5984i: the records' own rules ──────────────────────────────────────────

/** When the sweep looks next: just after the oldest record goes stale, never sooner than a second. */
export function groupCallLiveSweepMs(ats: number[], now: number): number {
  return ask<number>("groupCallLiveSweepMs", { ats, now });
}

/**
 * What a filed notice does: an `ended` one takes away the group's record only
 * when it is of that call (else it is ignored); a running one stands in for
 * the group's earlier record.
 */
export function groupCallLiveFile(s: { ended: boolean; current: string | null; call: string }): "drop" | "ignore" | "set" {
  return ask("groupCallLiveFile", { s });
}

/**
 * Whether the group's record stands as a card: not ended, not stale, not the
 * call this device is in, and none of my own devices in it.
 */
export function groupCallLiveShown(s: { ended: boolean; stale: boolean; own: boolean; mine: boolean }): boolean {
  return ask<boolean>("groupCallLiveShown", { s });
}

// ── the records ───────────────────────────────────────────────────────────

const live = new Map<string, GroupCallLive>();
const listeners = new Set<() => void>();
let ownCallSpaceId: string | null = null;
let sweep: ReturnType<typeof setTimeout> | null = null;

function changed(): void {
  for (const l of listeners) l();
}

function stale(rec: GroupCallLive, now: number): boolean {
  return ask<boolean>("groupCallLiveStale", { at: rec.at, now });
}

function armSweep(): void {
  if (sweep) clearTimeout(sweep);
  sweep = null;
  if (live.size === 0) return;
  const delay = groupCallLiveSweepMs([...live.values()].map((r) => r.at), Date.now());
  sweep = setTimeout(() => {
    sweep = null;
    const now = Date.now();
    let gone = false;
    for (const [g, rec] of live) if (stale(rec, now)) { live.delete(g); gone = true; }
    if (gone) changed();
    armSweep();
  }, delay);
}

/**
 * File a record that passed (the receive handler checked the sender). An
 * `ended` record takes away the group's call of that id; a running one stands
 * in for the group's earlier record.
 */
export function fileGroupCallLive(rec: GroupCallLive): void {
  const step = groupCallLiveFile({ ended: !!rec.ended, current: live.get(rec.groupId)?.callSpaceId ?? null, call: rec.callSpaceId });
  if (step === "ignore") return;
  if (step === "drop") live.delete(rec.groupId);
  else live.set(rec.groupId, rec);
  armSweep();
  changed();
}

/** The call this device itself is in (`null`: none) — its card does not stand here. */
export function setOwnGroupCallSpace(callSpaceId: string | null): void {
  if (ownCallSpaceId === callSpaceId) return;
  const left = ownCallSpaceId;
  ownCallSpaceId = callSpaceId;
  // 5092o: what this device knew of the call it just left is from before or
  // during its stay — the last one out tells nobody else, so no `ended`
  // reaches it, and the old record would bring the card back. Forget it; if
  // others are still inside, their next notice (someone went, or the repeat)
  // files it anew.
  if (left) {
    for (const [g, rec] of live) if (rec.callSpaceId === left) live.delete(g);
    armSweep();
  }
  changed();
}

/** The call this device is in as the cards know it (the test mode restores it). */
export function ownGroupCallSpace(): string | null {
  return ownCallSpaceId;
}

/** The group's running call as the card shows it — `null` when none, stale, or I am in it. */
export function groupCallLiveOf(groupId: string, ownDevices: ReadonlySet<string> = new Set(), now = Date.now()): GroupCallLive | null {
  const rec = live.get(groupId);
  if (!rec) return null;
  const shown = groupCallLiveShown({
    ended: !!rec.ended, stale: stale(rec, now), own: ownCallSpaceId === rec.callSpaceId,
    mine: rec.participantDeviceIds.some((id) => ownDevices.has(id)),
  });
  return shown ? rec : null;
}

/** Test seam: forget every record. */
export function clearGroupCallLive(): void {
  live.clear();
  ownCallSpaceId = null;
  armSweep();
  changed();
}

export function subscribeGroupCallLive(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Re-render on every change of the records. */
export function useGroupCallLiveVersion(): number {
  const [v, setV] = useState(0);
  useEffect(() => subscribeGroupCallLive(() => setV((n) => n + 1)), []);
  return v;
}

/** The outgoing notice, as the teller sends it. */
export function groupCallLiveMessage(args: { groupId: string; callSpaceId: string; callType: "audio" | "video"; senderDeviceId: string; participantDeviceIds: string[]; memberDeviceIds: string[]; ended?: boolean }): GroupCallLiveMessage {
  return {
    _t: "group_call_live",
    groupId: args.groupId,
    callSpaceId: args.callSpaceId,
    callType: args.callType,
    senderDeviceId: args.senderDeviceId,
    participantDeviceIds: args.participantDeviceIds,
    memberDeviceIds: args.memberDeviceIds,
    ...(args.ended ? { ended: true as const } : {}),
    ts: new Date().toISOString(),
  };
}
