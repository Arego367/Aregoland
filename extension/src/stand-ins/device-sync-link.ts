/**
 * Stand-in for `src/app/lib/device-sync-link.ts` in the extension (3724, 6785,
 * see README.md): the rules of one link of the own-device mesh. The app's file
 * asks the core; the extension carries no core (no WebAssembly) and answers here
 * with the same rules as `core/src/transport/sync/mesh.rs` (`attempt`, `whole`,
 * `gap`, `split`, `Pieces::take`). Whoever changes one there changes it here.
 */

import type { AttemptPlan } from "@/app/lib/device-sync-link";

const CHUNK_SIZE = 48_000;
const MAX_CHUNKS = 4_000;
const MAX_INFLIGHT_FRAMES = 32;
const CHUNK_STALE_MS = 60_000;
const DIRECT_RETRY_INTERVAL_MS = 10_000;
const HANDSHAKE_STALL_MS = 2 * DIRECT_RETRY_INTERVAL_MS;
const RELAY_AFTER_ATTEMPTS = 2;
const RELAY_LONG_FRAME_CHUNKS = 64;
const RELAY_CHUNK_GAP_MS = 25;
const RELAY_CHUNK_GAP_LONG_MS = 60;

interface Partial {
  parts: (string | undefined)[];
  got: number;
  at: number;
}

/** Per pair room: the unfinished frames, oldest first (Map keeps insertion order). */
const pieces = new Map<string, Map<string, Partial>>();

export function meshPieces(raw: string, id: string): string[] | null {
  if (raw.length <= CHUNK_SIZE) return null;
  const total = Math.ceil(raw.length / CHUNK_SIZE);
  const out: string[] = [];
  for (let i = 0; i < total; i++) {
    out.push(JSON.stringify({ __dsc: id, i, n: total, d: raw.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE) }));
  }
  return out;
}

export function meshTake(room: string, data: string): { held?: true; dropped?: true; frame?: string } | null {
  let p: { __dsc: string; i: number; n: number; d: string } | null = null;
  if (data.length <= CHUNK_SIZE + 256 && data.includes('"__dsc"')) {
    try {
      const v = JSON.parse(data);
      if (v && typeof v === "object" && !Array.isArray(v) && typeof v.__dsc === "string" && typeof v.i === "number" && typeof v.n === "number" && typeof v.d === "string") p = v;
    } catch { /* no piece */ }
  }
  if (!p) return null;
  const { __dsc: id, i, n, d } = p;
  if (!Number.isInteger(n) || !Number.isInteger(i) || n <= 0 || n > MAX_CHUNKS || i < 0 || i >= n) return { dropped: true };
  let buf = pieces.get(room);
  if (!buf) pieces.set(room, (buf = new Map()));
  const now = Date.now();
  for (const [fid, e] of buf) if (now - e.at > CHUNK_STALE_MS) buf.delete(fid);
  let e = buf.get(id);
  if (e) {
    if (e.parts.length !== n) return { dropped: true };
  } else {
    while (buf.size >= MAX_INFLIGHT_FRAMES) {
      const oldest = buf.keys().next().value;
      if (oldest === undefined) break;
      buf.delete(oldest);
    }
    e = { parts: new Array<string | undefined>(n).fill(undefined), got: 0, at: now };
    buf.set(id, e);
  }
  if (e.parts[i] === undefined) {
    e.parts[i] = d;
    e.got++;
    e.at = now;
  }
  if (e.got === e.parts.length) {
    buf.delete(id);
    return { frame: e.parts.join("") };
  }
  return { held: true };
}

export function meshDrop(room: string): void {
  pieces.delete(room);
}

export function meshAttempt(cs: string | null, waited: number, attempts: number, connected: boolean, own: string, peer: string): AttemptPlan {
  if (cs === "connecting" || (cs === "new" && !(waited >= HANDSHAKE_STALL_MS))) return { wait: true };
  const n = attempts + 1;
  return { wait: false, attempts: n, initiator: own < peer, relay: !connected && n >= RELAY_AFTER_ATTEMPTS };
}

export function meshWhole(len: number): boolean {
  return len <= CHUNK_SIZE;
}

export function meshGap(total: number): number {
  return total > RELAY_LONG_FRAME_CHUNKS ? RELAY_CHUNK_GAP_LONG_MS : RELAY_CHUNK_GAP_MS;
}

export function meshRetryMs(): number {
  return DIRECT_RETRY_INTERVAL_MS;
}
