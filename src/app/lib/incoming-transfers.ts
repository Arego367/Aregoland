/**
 * 3522 (card 0.1.111): the files on their way into a chat.
 *
 * From the moment a file's head arrives (`file_start` / `group_file_start`)
 * until the finished message stands in the chat, the chat shows a bubble of
 * the sender with the file's name and how much has arrived. This is that
 * list — in memory only: nothing of a transfer is stored, and after a restart
 * the sender's resend brings its head (and the bubble) again.
 *
 * One entry per file, keyed by the chat's history room and the message id the
 * finished file will carry (`chunkId` = `msgId`). Entries are added by the
 * receive handler (use-p2p-handlers), which alone knows which chat a line
 * belongs to and whether the sender may write there.
 */

import { formatBytes } from "@/app/lib/storage-limit";

/** Seconds without a new piece until the bubble says „Angehalten" (designer's value). */
export const TRANSFER_STALL_MS = 20_000;

/** How often the screen hears about progress at most. */
const NOTIFY_GAP_MS = 250;

export interface IncomingTransfer {
  /** The history room of the chat (1:1 canonical room, or the circle id). */
  chatRoomId: string;
  /** The id the finished message will carry. */
  msgId: string;
  /** The line it comes on (`${transportRoom}|${chunkId}` in the manager). */
  lineKey: string;
  kind: "image" | "video" | "voice" | "file";
  /** The file name from the head (shown for `file`). */
  fileName: string;
  /** Who sends it, as the chat names them. */
  senderName: string;
  /** Size in bytes, or null when the head carries none (older sender). */
  size: number | null;
  totalChunks: number;
  received: number;
  /** When the last piece (or the head) arrived. */
  lastAt: number;
  /** Order of the heads. */
  seq: number;
}

const byLine = new Map<string, IncomingTransfer>();
const listeners = new Set<() => void>();
let seq = 0;
let notifyTimer: ReturnType<typeof setTimeout> | null = null;

function notifyNow(): void {
  if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = null; }
  for (const l of [...listeners]) {
    try { l(); } catch { /* one screen's error does not stop the others */ }
  }
}

function notifySoon(): void {
  if (notifyTimer) return;
  notifyTimer = setTimeout(notifyNow, NOTIFY_GAP_MS);
}

/** The kind a head announces — as the finished message will be shown. */
export function transferKind(fileMime: string | undefined, fileName: string | undefined): IncomingTransfer["kind"] {
  const mime = fileMime ?? "";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/") || /^voice\./i.test(fileName ?? "")) return "voice";
  if (mime.startsWith("video/")) return "video";
  return "file";
}

/**
 * A head arrived. A second head for the same file (a resend, a resume) keeps
 * the bubble where it stands and takes the new starting point.
 */
export function startTransfer(
  t: Omit<IncomingTransfer, "lastAt" | "seq" | "received"> & { received?: number },
  now = Date.now(),
): void {
  const had = byLine.get(t.lineKey);
  const same = [...byLine.values()].find((x) => x.chatRoomId === t.chatRoomId && x.msgId === t.msgId && x.lineKey !== t.lineKey);
  // The same file from another of the sender's devices: one bubble.
  if (same) byLine.delete(same.lineKey);
  byLine.set(t.lineKey, {
    ...t,
    received: Math.max(t.received ?? 0, had?.received ?? 0, same?.received ?? 0),
    lastAt: now,
    seq: had?.seq ?? same?.seq ?? ++seq,
  });
  notifyNow();
}

/** A piece arrived: `received` of `totalChunks` are there. */
export function progressTransfer(lineKey: string, received: number, now = Date.now()): void {
  const t = byLine.get(lineKey);
  if (!t) return;
  t.received = Math.min(t.totalChunks, Math.max(t.received, received));
  t.lastAt = now;
  notifySoon();
}

/** The file was handed over (filed, or refused for good) — its bubble goes. */
export function endTransfer(lineKey: string): void {
  if (!byLine.delete(lineKey)) return;
  notifyNow();
}

/** The files on their way into one chat, in the order their heads came. */
export function transfersFor(chatRoomId: string): IncomingTransfer[] {
  return [...byLine.values()].filter((t) => t.chatRoomId === chatRoomId).sort((a, b) => a.seq - b.seq);
}

export function subscribeTransfers(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function isTransferStalled(t: IncomingTransfer, now = Date.now()): boolean {
  return now - t.lastAt >= TRANSFER_STALL_MS;
}

/** Bytes arrived so far, or null without a size in the head. */
export function transferredBytes(t: IncomingTransfer): number | null {
  if (t.size === null) return null;
  if (t.totalChunks <= 0) return t.size;
  return Math.round((t.size * t.received) / t.totalChunks);
}

export function transferPercent(t: IncomingTransfer): number {
  if (t.totalChunks <= 0) return 100;
  return Math.min(100, Math.round((t.received / t.totalChunks) * 100));
}

/** The text a bubble's bar carries — running, or stopped after 20 s without a piece. */
export function transferLabel(t: (k: string, o?: Record<string, unknown>) => string, tr: IncomingTransfer, now: number): string {
  const stalled = isTransferStalled(tr, now);
  const bytes = transferredBytes(tr);
  if (bytes !== null && tr.size !== null) {
    const done = formatBytes(bytes);
    const total = formatBytes(tr.size);
    return stalled ? t("chat.transit.stalled", { done, total }) : t("kreis.momentMediaTransferring", { done, total });
  }
  const percent = transferPercent(tr);
  return stalled ? t("chat.transit.stalledPercent", { percent }) : t("kreis.momentMediaTransferringPercent", { percent });
}

/** Test seam: forget everything. */
export function resetTransfersForTest(): void {
  byLine.clear();
  listeners.clear();
  if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = null; }
  seq = 0;
}
