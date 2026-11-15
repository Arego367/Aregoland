/**
 * Stand-in for `src/app/lib/core/line-core.ts` in the extension (3724, see
 * README.md). Since 4454c `signaling-mux.ts` asks the core (card 0, part
 * `line`, questions `mux*`) for the line's policy; the extension carries no
 * core (no WebAssembly). This answers the `mux*` questions with the rules and
 * tables of `core/src/cards/app/line_mux.rs` and `core/src/transport/line`;
 * any other question is refused. Answers are the parsed values `lineAsk` gives.
 */

const RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 15_000, 30_000];
const HEARTBEAT_INTERVAL_MS = 15_000;
const PONG_TIMEOUT_MS = 10_000;
const CONNECT_TIMEOUT_MS = 10_000;
const JOIN_RETRY_DELAYS_MS = [10_000, 20_000, 40_000, 60_000];
const FULL_RETRY_DELAYS_MS = [10_000, 20_000, 40_000, 60_000, 90_000];
const LINE_IDLE_RELEASE_MS = 5_000;
const SIGNING_STUCK_MS = 30_000;
const TRANSIENT_REJECTIONS = ["full"];

function jitter(base: number, random: number): number {
  const r = Number.isNaN(random) ? 1 : Math.min(1, Math.max(0, random));
  return base / 2 + r * (base / 2);
}

function step(table: readonly number[], attempts: number): number {
  return table[Math.trunc(Math.min(Math.max(attempts, 0), table.length - 1))];
}

const transient = (reason: string | null | undefined): boolean => !!reason && TRANSIENT_REJECTIONS.includes(reason);

interface OccasionRoom { room: string; joined: boolean; pending: boolean; signingAt: number | null; reason: string | null; mayJoin: boolean }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function answer(o: any): unknown {
  switch (o.q) {
    case "muxNames":
      return {
        reconnectDelaysMs: RECONNECT_DELAYS_MS, heartbeatMs: HEARTBEAT_INTERVAL_MS, pongMs: PONG_TIMEOUT_MS,
        connectTimeoutMs: CONNECT_TIMEOUT_MS, idleReleaseMs: LINE_IDLE_RELEASE_MS, joinRetryDelaysMs: JOIN_RETRY_DELAYS_MS,
        fullRetryDelaysMs: FULL_RETRY_DELAYS_MS, signingStuckMs: SIGNING_STUCK_MS, transient: TRANSIENT_REJECTIONS,
      };
    case "muxReconnect":
      return { attempts: o.attempts + 1, delayMs: jitter(step(RECONNECT_DELAYS_MS, o.attempts), o.random) };
    case "muxJoinWait":
      return jitter(step(JOIN_RETRY_DELAYS_MS, o.attempts), o.random);
    case "muxFullRetry": {
      const delays: number[] = o.delays;
      if (Number.isNaN(o.attempts) || o.attempts >= delays.length) return null;
      return { attempts: o.attempts + 1, delayMs: jitter(delays[Math.trunc(Math.max(o.attempts, 0))], o.random) };
    }
    case "muxRejected": {
      const reason: string = o.reason ?? "rejected";
      const reprove = reason === "proof_required" && o.room && !o.reproved;
      const keep = !reprove && o.room && o.registered;
      return { reason, reprove, keep, followUp: keep && transient(reason) };
    }
    case "muxRetryRejected":
      return !o.destroyed && o.registered && !o.joined && transient(o.reason) && !o.pending && !o.retrying && o.lineOpen;
    case "muxUnproven": {
      if (o.destroyed || !o.lineOpen) return [];
      const out: Array<{ room: string; reprove: boolean; ev: string; detail: string }> = [];
      for (const r of o.rooms as OccasionRoom[]) {
        if (r.joined || r.pending) continue;
        if (r.signingAt != null && o.now - r.signingAt < SIGNING_STUCK_MS) continue;
        if (r.reason === "proof_required") {
          out.push({ room: r.room, reprove: true, ev: "mux join ohne Nachweis — neu anmelden", detail: `room=${r.room} anlass=${o.occasion}` });
          continue;
        }
        if (r.reason != null || !r.mayJoin) continue;
        const signing = r.signingAt != null ? " unterschrift hängt" : "";
        out.push({ room: r.room, reprove: false, ev: "mux join hängt — neu anmelden", detail: `room=${r.room} anlass=${o.occasion}${signing}` });
      }
      return out;
    }
    case "muxOccasionNote": {
      const rooms = o.rooms as Array<{ joined: boolean; reason: string | null }>;
      if (rooms.length === 0) return null;
      const line = o.suspended ? "ausgesetzt" : o.readyState === 1 ? "offen" : o.readyState === 0 ? "verbindet" : o.reconnectPlanned ? "zu, Neuaufbau geplant" : "zu";
      const joined = rooms.filter((r) => r.joined).length;
      if (line === "offen" && joined === rooms.length) return null;
      const reasons = new Map<string, number>();
      for (const r of rooms) if (r.reason && !r.joined) reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
      const refused = reasons.size === 0 ? "0" : [...reasons].map(([k, n]) => `${k}=${n}`).join(",");
      const lock = o.lock ? ` sperre=${o.lock.state}${o.lock.asked ? ",angefragt" : ""}` : "";
      const listen = o.listening ? "" : " zuhören=wartet";
      return `anlass=${o.occasion} leitung=${line} räume=${rooms.length} drin=${joined} abgelehnt=${refused} unterwegs=${o.pending} unterschreibt=${o.signing}${lock}${listen}`;
    }
    case "muxJoinState":
      if (o.joined) return "drin";
      if (o.reason) return `abgelehnt (${o.reason})`;
      if (o.pending) return "tritt bei";
      return o.registered ? "angemeldet, nicht drin" : "nicht angemeldet";
    case "muxRoute":
      return typeof o.room === "string" && o.room !== "" ? "name" : o.count === 1 ? "only" : "none";
    default:
      throw new Error(`extension line stand-in: question ${String(o.q)} not here`);
  }
}

/** One question to the part; the answer as the core's JSON text parses. */
export function lineAsk<T>(question: Record<string, unknown>): T {
  return answer(question) as T;
}

/** A JavaScript number for the border: JSON has no Infinity or NaN, so those travel as their names. */
export function lineNum(n: number): number | string {
  return Number.isFinite(n) ? n : String(n);
}
