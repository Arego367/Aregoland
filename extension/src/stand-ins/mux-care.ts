/**
 * Stand-in for `src/app/lib/mux-care.ts` in the extension (3724, 6785, see
 * README.md): the shared signaling line's policy and gates. The app's file asks
 * the core; the extension carries no core (no WebAssembly) and answers here with
 * the rules and tables of `core/src/cards/app/line_mux.rs` and
 * `core/src/transport/line`. Whoever changes one there changes it here.
 */

import type { MuxOccasionRoom } from "@/app/lib/mux-care";

type ReadyState = number | null;

const RECONNECT_DELAYS_MS = [1_000, 2_000, 5_000, 15_000, 30_000];
const JOIN_RETRY_DELAYS_MS = [10_000, 20_000, 40_000, 60_000];
const FULL_RETRY_DELAYS_MS = [10_000, 20_000, 40_000, 60_000, 90_000];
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

export function muxWake(s: { destroyed: boolean; rooms: number; readyState: ReadyState }): 'none' | 'probe' | 'boot' {
  if (s.destroyed || s.rooms === 0 || s.readyState === 0) return 'none';
  return s.readyState === 1 ? 'probe' : 'boot';
}

export function muxEnsure(s: { destroyed: boolean; readyState: ReadyState; planned: boolean }): boolean {
  return !s.destroyed && s.readyState !== 0 && s.readyState !== 1 && !s.planned;
}

export function muxBoot(s: { destroyed: boolean; suspended: boolean; rooms: number; listening: boolean; lock: boolean; held: boolean }): 'stop' | 'latch' | 'askLock' | 'open' {
  if (s.destroyed || s.suspended || s.rooms === 0) return 'stop';
  if (!s.listening) return 'latch';
  return s.lock && !s.held ? 'askLock' : 'open';
}

export function muxResets(at: string): boolean {
  return at === 'joined' || at === 'closeLine' || at === 'kill';
}

export function muxResume(s: { suspended: boolean; why: 'occasion' | 'pageshow'; visible?: boolean; persisted?: boolean }): boolean {
  return s.suspended && (s.why === 'pageshow' ? s.persisted === true : s.visible !== false);
}

export function muxAskLock(s: { destroyed: boolean; suspended: boolean; asked: boolean; lock: boolean }): boolean {
  return !s.destroyed && !s.suspended && !s.asked && s.lock;
}

export function muxDropLock(s: { destroyed: boolean; lock: boolean; rooms: number }): boolean {
  return !s.destroyed && s.lock && s.rooms === 0;
}

export function muxStale(s: { hold?: number; current: number }): boolean {
  return s.hold !== undefined && s.hold !== s.current;
}

export function muxReconnectGate(s: { destroyed: boolean; rooms: number }): boolean {
  return !s.destroyed && s.rooms > 0;
}

export function muxProbe(s: { destroyed: boolean; readyState: ReadyState; pongPending: boolean }): boolean {
  return !s.destroyed && s.readyState === 1 && !s.pongPending;
}

export function muxConnectDrop(s: { destroyed: boolean; same: boolean; readyState: ReadyState }): boolean {
  return !s.destroyed && s.same && s.readyState === 0;
}

export function muxFullRetryDelays(): number[] {
  return [...FULL_RETRY_DELAYS_MS];
}

export function muxReconnect(s: { attempts: number; random: number }): { attempts: number; delayMs: number } {
  return { attempts: s.attempts + 1, delayMs: jitter(step(RECONNECT_DELAYS_MS, s.attempts), s.random) };
}

export function muxJoinWait(s: { attempts: number; random: number }): number {
  return jitter(step(JOIN_RETRY_DELAYS_MS, s.attempts), s.random);
}

export function muxFullRetry(s: { attempts: number; delays: number[]; random: number }): { attempts: number; delayMs: number } | null {
  if (Number.isNaN(s.attempts) || s.attempts >= s.delays.length) return null;
  return { attempts: s.attempts + 1, delayMs: jitter(s.delays[Math.trunc(Math.max(s.attempts, 0))], s.random) };
}

export function muxRejected(s: { reason: string | null; room: boolean; registered: boolean; reproved: boolean }): { reason: string; reprove: boolean; keep: boolean; followUp: boolean } {
  const reason = s.reason ?? 'rejected';
  const reprove = reason === 'proof_required' && s.room && !s.reproved;
  const keep = !reprove && s.room && s.registered;
  return { reason, reprove, keep, followUp: keep && transient(reason) };
}

export function muxRetryRejected(s: { destroyed: boolean; registered: boolean; joined: boolean; reason: string | null; pending: boolean; retrying: boolean; lineOpen: boolean }): boolean {
  return !s.destroyed && s.registered && !s.joined && transient(s.reason) && !s.pending && !s.retrying && s.lineOpen;
}

export function muxUnproven(s: { destroyed: boolean; lineOpen: boolean; now: number; occasion: string; rooms: MuxOccasionRoom[] }): Array<{ room: string; reprove: boolean; ev: string; detail: string }> {
  if (s.destroyed || !s.lineOpen) return [];
  const out: Array<{ room: string; reprove: boolean; ev: string; detail: string }> = [];
  for (const r of s.rooms) {
    if (r.joined || r.pending) continue;
    if (r.signingAt != null && s.now - r.signingAt < SIGNING_STUCK_MS) continue;
    if (r.reason === "proof_required") {
      out.push({ room: r.room, reprove: true, ev: "mux join ohne Nachweis — neu anmelden", detail: `room=${r.room} anlass=${s.occasion}` });
      continue;
    }
    if (r.reason != null || !r.mayJoin) continue;
    const signing = r.signingAt != null ? " unterschrift hängt" : "";
    out.push({ room: r.room, reprove: false, ev: "mux join hängt — neu anmelden", detail: `room=${r.room} anlass=${s.occasion}${signing}` });
  }
  return out;
}

export function muxOccasionNote(s: {
  occasion: string; suspended: boolean; readyState: ReadyState; reconnectPlanned: boolean; rooms: Array<{ joined: boolean; reason: string | null }>;
  pending: number; signing: number; lock: { state: string; asked: boolean } | null; listening: boolean;
}): string | null {
  const { rooms } = s;
  if (rooms.length === 0) return null;
  const line = s.suspended ? "ausgesetzt" : s.readyState === 1 ? "offen" : s.readyState === 0 ? "verbindet" : s.reconnectPlanned ? "zu, Neuaufbau geplant" : "zu";
  const joined = rooms.filter((r) => r.joined).length;
  if (line === "offen" && joined === rooms.length) return null;
  const reasons = new Map<string, number>();
  for (const r of rooms) if (r.reason && !r.joined) reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
  const refused = reasons.size === 0 ? "0" : [...reasons].map(([k, n]) => `${k}=${n}`).join(",");
  const lock = s.lock ? ` sperre=${s.lock.state}${s.lock.asked ? ",angefragt" : ""}` : "";
  const listen = s.listening ? "" : " zuhören=wartet";
  return `anlass=${s.occasion} leitung=${line} räume=${rooms.length} drin=${joined} abgelehnt=${refused} unterwegs=${s.pending} unterschreibt=${s.signing}${lock}${listen}`;
}

export function muxJoinState(s: { joined: boolean; reason: string | null; pending: boolean; registered: boolean }): string {
  if (s.joined) return 'drin';
  if (s.reason) return `abgelehnt (${s.reason})`;
  if (s.pending) return 'tritt bei';
  return s.registered ? 'angemeldet, nicht drin' : 'nicht angemeldet';
}

export function muxRoute(s: { room: string | null; count: number }): 'name' | 'only' | 'none' {
  if (s.room) return 'name';
  return s.count === 1 ? 'only' : 'none';
}
