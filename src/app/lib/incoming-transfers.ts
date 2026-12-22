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
 *
 * 4933d: the rules — the kind, the 20-s stall, bytes and percent, a piece
 * never running back, a second head keeping the furthest point, the bar's
 * text — are the core's (card App part `incoming`, card 0 0.134.8 Part 9c);
 * since 5988e also which bubble a second device's head takes over and whose
 * place in the order it keeps (`incomingHead`). The list and the listeners
 * stay here. Numbers cross as
 * `String(n)`.
 */

import { CoreCard, queryCard } from "@/app/lib/core/app-core";
import { formatBytes } from "@/app/lib/storage-limit";
import { incomingHead } from "@/app/lib/storage-transfer-rules";

function ask<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { incoming: { q, a: JSON.stringify(a) } });
}

/** `String(n)`, null stays null. */
function num(n: number | null | undefined): string | null {
  return n === null || n === undefined ? null : String(n);
}

/** The numbers: 20 s without a piece until „Angehalten" (designer's value), progress heard at most every 250 ms. */
export function transferNumbers(): { stallMs: number; notifyGapMs: number } {
  const n = ask<{ stallMs: string; notifyGapMs: string }>("numbers", {});
  return { stallMs: Number(n.stallMs), notifyGapMs: Number(n.notifyGapMs) };
}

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
  notifyTimer = setTimeout(notifyNow, transferNumbers().notifyGapMs);
}

/** The kind a head announces — as the finished message will be shown. */
export function transferKind(fileMime: string | undefined, fileName: string | undefined): IncomingTransfer["kind"] {
  return ask<IncomingTransfer["kind"]>("kind", { mime: fileMime ?? null, name: fileName ?? null });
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
  // The same file from another of the sender's devices: one bubble (the core's `head`).
  const list = [...byLine.values()];
  const merge = incomingHead(t, had !== undefined, list);
  const same = merge.same === null ? undefined : list[merge.same];
  if (same) byLine.delete(same.lineKey);
  byLine.set(t.lineKey, {
    ...t,
    received: Number(ask<string>("startReceived", { received: num(t.received), had: num(had?.received), same: num(same?.received) })),
    lastAt: now,
    seq: merge.keep === "had" && had ? had.seq : merge.keep === "same" && same ? same.seq : ++seq,
  });
  notifyNow();
}

/** A piece arrived: `received` of `totalChunks` are there. */
export function progressTransfer(lineKey: string, received: number, now = Date.now()): void {
  const t = byLine.get(lineKey);
  if (!t) return;
  t.received = Number(ask<string>("progress", { had: String(t.received), received: String(received), totalChunks: String(t.totalChunks) }));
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
  return ask<boolean>("stalled", { lastAt: String(t.lastAt), now: String(now) });
}

/** Bytes arrived so far, or null without a size in the head. */
export function transferredBytes(t: IncomingTransfer): number | null {
  const b = ask<string | null>("bytes", { size: num(t.size), received: String(t.received), totalChunks: String(t.totalChunks) });
  return b === null ? null : Number(b);
}

export function transferPercent(t: IncomingTransfer): number {
  return Number(ask<string>("percent", { received: String(t.received), totalChunks: String(t.totalChunks) }));
}

/** The text a bubble's bar carries — running, or stopped after 20 s without a piece. */
export function transferLabel(t: (k: string, o?: Record<string, unknown>) => string, tr: IncomingTransfer, now: number): string {
  const l = ask<{ key: string; done?: string; total?: string; percent?: string }>("label", {
    size: num(tr.size), received: String(tr.received), totalChunks: String(tr.totalChunks), lastAt: String(tr.lastAt), now: String(now),
  });
  if (l.done !== undefined && l.total !== undefined) {
    const done = formatBytes(Number(l.done));
    const total = formatBytes(Number(l.total));
    return t(l.key, { done, total });
  }
  return t(l.key, { percent: Number(l.percent) });
}

/** Test seam: forget everything. */
export function resetTransfersForTest(): void {
  byLine.clear();
  listeners.clear();
  if (notifyTimer) { clearTimeout(notifyTimer); notifyTimer = null; }
  seq = 0;
}
