/**
 * Stand-in for `src/app/lib/core/app-core.ts` in the extension (3724, see
 * README.md). Since 4092a `device-sync-mesh.ts` asks the core (card 2, part
 * `sync`) for a frame's pieces and their reassembly; the extension carries no
 * core (no WebAssembly). This answers exactly those three calls — `pieces`,
 * `piece`, `dropPieces` — with the same rules as `core/src/transport/sync/mesh.rs`
 * (`split`, `Pieces::take`); any other card or question is refused.
 */

export const CoreCard = {
  App: 0,
  Account: 2,
  Dashboard: 3,
  People: 4,
  Day: 5,
  House: 6,
  World: 7,
  Discover: 8,
  Money: 9,
  Cloud: 10,
  Circle: 11,
  Diary: 12,
  Passwords: 13,
  Cooking: 14,
} as const;
export type CoreCard = (typeof CoreCard)[keyof typeof CoreCard];

const CHUNK_SIZE = 48_000;
const MAX_CHUNKS = 4_000;
const MAX_INFLIGHT_FRAMES = 32;
const CHUNK_STALE_MS = 60_000;

interface Partial {
  parts: (string | undefined)[];
  got: number;
  at: number;
}

/** Per pair room: the unfinished frames, oldest first (Map keeps insertion order). */
const pieces = new Map<string, Map<string, Partial>>();

function split(raw: string, id: string): string[] | null {
  if (raw.length <= CHUNK_SIZE) return null;
  const total = Math.ceil(raw.length / CHUNK_SIZE);
  const out: string[] = [];
  for (let i = 0; i < total; i++) {
    out.push(JSON.stringify({ __dsc: id, i, n: total, d: raw.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE) }));
  }
  return out;
}

function take(room: string, data: string): { held?: true; dropped?: true; frame?: string } | null {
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

function syncPart(card: CoreCard, msg: unknown): Record<string, unknown> {
  const sync = card === CoreCard.Account && msg && typeof msg === "object" ? (msg as { sync?: unknown }).sync : undefined;
  if (!sync || typeof sync !== "object") throw new Error(`extension core stand-in: card ${card} not here`);
  return sync as Record<string, unknown>;
}

export function queryCard<T>(card: CoreCard, question: unknown): T {
  const q = syncPart(card, question);
  if (q.q === "pieces" && typeof q.raw === "string" && typeof q.id === "string") return split(q.raw, q.id) as T;
  throw new Error(`extension core stand-in: sync question ${String(q.q)} not here`);
}

export function actCard<T = null>(card: CoreCard, action: unknown): T {
  const a = syncPart(card, action);
  if (a.op === "piece" && typeof a.room === "string" && typeof a.data === "string") return take(a.room, a.data) as T;
  if (a.op === "dropPieces" && typeof a.room === "string") {
    pieces.delete(a.room);
    return null as T;
  }
  throw new Error(`extension core stand-in: sync action ${String(a.op)} not here`);
}
