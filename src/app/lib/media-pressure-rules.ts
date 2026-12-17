/**
 * 5988b (card 0 §0.134.8): what `media-mirror-reduce.ts` decided by itself —
 * asked of the core (card 10 part `offload`, `core/src/cards/cloud/media_pressure.rs`,
 * cards module):
 * - `mirrorOrigins` — the chat origins and their cloud categories;
 * - `mirrorStart` / `mirrorDevice` — a preview device reduces only with the
 *   user's leave (940) and only when the device list names it as `mirror`;
 * - `sourceWanted` — a source without own cloud copies is not listed;
 * - `reducePick` — which held medium may be reduced (never the only copy);
 * - `cacheStep` — the cloud file cache's eviction, coldest first;
 * - `pressureNext` — the storage-pressure plan: estimate, cache, parts of
 *   transfers, then (with leave) the coldest originals, else the notice;
 * - `noticeGate` — whether a full device is told.
 * What stays with the callers: the lists, the cloud and Nest lookups, the
 * reductions themselves, the toast.
 */
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

export type ChatOrigin = "direct" | "space";
export type ReduceWay = "mirror" | "pressure";
export type ReduceFrom = "chat" | "diary" | "nest";
export type CacheStep = "stop" | "skip" | "check" | "drop";
export type PressureAt = "start" | "estimated" | "cache" | "parts" | "reduce";
export type PressureThen = "stop" | "estimate" | "cache" | "parts" | "notice" | "reduce" | "next";
export interface PressureFacts {
  limitSet?: boolean; near?: boolean; limit?: number | null; usage?: number | null;
  toFree?: number; freed?: number; allowed?: boolean;
}

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { offload: q });

export type ChatCategory = "chatMedia" | "spaceChatMedia";
let origins: Array<{ origin: ChatOrigin; category: ChatCategory }> | null = null;

/** The chat origins a reduction walks, with the cloud category of each. */
export function mirrorOrigins(): Array<{ origin: ChatOrigin; category: ChatCategory }> {
  const known = origins ?? (origins = ask<Array<{ origin: ChatOrigin; category: ChatCategory }>>({ q: "mirrorOrigins" }));
  return known.map((o) => ({ origin: o.origin, category: o.category }));
}

/** 940: without the user's leave a preview device reduces nothing. */
export function mirrorStart(allowed: boolean): boolean {
  return ask({ q: "mirrorStart", allowed: !!allowed });
}

/** A device reduces as a preview device only when the device list loaded, names it, and says `mirror`. */
export function mirrorDevice(f: { identity: boolean; listed: boolean; found: boolean; mode: string | null }): boolean {
  return ask({ q: "mirrorDevice", identity: !!f.identity, listed: !!f.listed, found: !!f.found, mode: f.mode ?? null });
}

/** A source is listed only when the cloud holds own copies of it (`own`: how many). */
export function sourceWanted(own: number): boolean {
  return ask({ q: "sourceWanted", own });
}

/** May this held medium be reduced (only with its original safe elsewhere)? */
export function reducePick(
  way: ReduceWay, from: ReduceFrom, f: { kind?: string; own?: boolean; photo?: boolean; local?: boolean; preview?: boolean },
): boolean {
  return ask({
    q: "reducePick", way, from, kind: typeof f.kind === "string" ? f.kind : null,
    own: !!f.own, photo: !!f.photo, local: !!f.local, preview: !!f.preview,
  });
}

/** The cache eviction's next move for one entry (`confirmed`: the cloud's answer, once asked). */
export function cacheStep(f: { toFree: number; freed: number; owner: boolean; confirmed?: boolean | null }): CacheStep {
  return ask({ q: "cacheStep", toFree: f.toFree, freed: f.freed, owner: !!f.owner, confirmed: f.confirmed ?? null });
}

/** The storage-pressure plan's next move from `at`, and what is still to free. */
export function pressureNext(at: PressureAt, f: PressureFacts): { then: PressureThen; toFree?: number } {
  const r = ask<{ then: PressureThen; toFree?: number | null }>({
    q: "pressureNext", at, limitSet: !!f.limitSet, near: !!f.near,
    limit: f.limit ?? null, usage: f.usage ?? null, toFree: f.toFree ?? null, freed: f.freed ?? null, allowed: !!f.allowed,
  });
  if (r.toFree === undefined) return { then: r.then };
  return { then: r.then, toFree: r.toFree === null ? NaN : r.toFree };
}

/** 940/2941h: a full device is told unless the app may clean up itself (with the cloud on). */
export function noticeGate(cloudOff: boolean, allowed: boolean): boolean {
  return ask({ q: "noticeGate", cloudOff: !!cloudOff, allowed: !!allowed });
}
