/**
 * „Zuletzt gesehen" and the running state of my Nest (cover 4220, Stage 1
 * part 6) — the data source the Nest card and the device list show.
 *
 * WHAT COUNTS AS SEEN. Every answer the Nest gives this device: any HTTP
 * status through the one door to it (`nestFetch` in `nest-auth.ts`), on its
 * address or over the direct line. A refusal is an answer too — the Nest runs
 * and said no. A request that found neither address nor line is not.
 *
 * WHERE IT LIES. The stamp goes into the device's own „zuletzt gesehen"
 * notebook (`device-last-seen.ts`, card 941), under the Nest's device id —
 * the same entry the device list already reads, observed only by this device,
 * never shared and never asked from the server. „Running" is this run's own
 * observation: an answer within {@link NEST_RUNNING_MS}. The Nest sync bridge
 * asks every minute while the app is in front, so a running Nest is never
 * older than that.
 *
 * Which device id stands behind an address, the byte transport says (it holds
 * the endpoint list): {@link setNestIdResolver}.
 */

import { markDeviceSeen, getDeviceLastSeen } from "@/app/lib/device-last-seen";

/** An answer within this time = the Nest runs (two rounds of the sync bridge). */
export const NEST_RUNNING_MS = 150_000;

/** Fired on `window` when a Nest's state may have changed. Detail: `{ nestId }`. */
export const NEST_SEEN_EVENT = "aregoland-nest-seen";

export interface NestSeenState {
  /** ISO time of the last answer this device saw — `null` when never. */
  lastSeen: string | null;
  /** Did it answer within {@link NEST_RUNNING_MS}, in this run of the app? */
  running: boolean;
}

type Resolver = (origin: string) => string | null;
let resolver: Resolver | null = null;
const answeredAt = new Map<string, number>();

/** The byte transport says which Nest device id stands behind an origin. */
export function setNestIdResolver(fn: Resolver | null): void {
  resolver = fn;
}

/** A Nest answered at `url` (called by `nestFetch` for every HTTP answer). */
export function noteNestAnswer(url: string, now: number = Date.now()): void {
  let origin: string;
  try { origin = new URL(url).origin; } catch { return; }
  const nestId = resolver?.(origin) ?? null;
  if (!nestId) return;
  const before = answeredAt.get(nestId);
  answeredAt.set(nestId, now);
  markDeviceSeen(nestId, new Date(now).toISOString());
  const wasRunning = before !== undefined && now - before < NEST_RUNNING_MS;
  if (!wasRunning && typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
    window.dispatchEvent(new CustomEvent(NEST_SEEN_EVENT, { detail: { nestId } }));
  }
}

/** „Zuletzt gesehen" and running state of the Nest with this device id. */
export function nestLastSeen(nestId: string, now: number = Date.now()): NestSeenState {
  if (!nestId) return { lastSeen: null, running: false };
  const at = answeredAt.get(nestId);
  return {
    lastSeen: getDeviceLastSeen(nestId),
    running: at !== undefined && now - at < NEST_RUNNING_MS,
  };
}
