/**
 * 3534e — how often this device still used the Signal port.
 *
 * The Signal port goes (3534g) only when no live device needs it any more
 * (the legacy rule: the live bundle sends Olm AND nobody is counted using the
 * old format). The server cannot count it: a data-channel frame never reaches
 * it, and the inbox envelopes are opaque to it. So the device counts — every
 * Signal envelope it sends or reads, per path — and says so in the
 * `connection` probe's recording (diagnostics.ts), at most once per
 * {@link SUMMARY_EVERY_MS}, as one line „legacy Signal envelopes". That
 * recording reaches us with the daily diagnose of the development phase
 * (diagnostics-auto-send.ts), so 3534g reads the diagnoses: no such line from
 * a device on the live bundle for a while → the port can go.
 *
 * In memory only; nothing is stored, nothing new travels. No content, no ids
 * beyond the shortened peer ids the probe already uses.
 */
import { logDiag, shortId } from "@/app/lib/diagnostics";

export type LegacyPath = "p2p" | "space-sync" | "sender-key";

/** One summary line at most this often. */
export const SUMMARY_EVERY_MS = 10 * 60_000;

const counts = new Map<string, { sent: number; received: number }>();
const peers = new Set<string>();
// The first summary waits its interval too, like every later one.
let lastSummaryAt = Date.now();
let timer: ReturnType<typeof setTimeout> | null = null;

/** Counts one Signal envelope; the summary goes into the recording later. */
export function noteLegacySignal(direction: "sent" | "received", path: LegacyPath, peer: string | null): void {
  const c = counts.get(path) ?? { sent: 0, received: 0 };
  c[direction]++;
  counts.set(path, c);
  if (peer) peers.add(shortId(peer));
  if (timer) return;
  const wait = Math.max(0, lastSummaryAt + SUMMARY_EVERY_MS - Date.now());
  timer = setTimeout(flushLegacySignalSummary, wait);
  // Under node (the smokes) a pending summary must not hold the process open.
  (timer as { unref?: () => void }).unref?.();
}

/** Writes the summary line now (also the test seam) and starts counting afresh. */
export function flushLegacySignalSummary(): string | null {
  if (timer) { clearTimeout(timer); timer = null; }
  if (counts.size === 0) return null;
  const parts = [...counts.entries()].map(([path, c]) => `${path} sent=${c.sent} received=${c.received}`);
  const line = `${parts.join("; ")}; peers=${[...peers].join(",")}`;
  logDiag("connection", "legacy Signal envelopes", line);
  counts.clear();
  peers.clear();
  lastSummaryAt = Date.now();
  return line;
}
