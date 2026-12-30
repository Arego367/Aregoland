/**
 * 7218: which chat sendings of mine were taken back in this run — the one
 * question every send step asks before it lets a message go. A leaf without
 * imports, so the queue, the lines and the deposits can all ask it.
 *
 * In memory only: after a restart a taken-back message has no order left, and
 * without an order nothing sends it. What it catches is the send that is
 * under way at the moment of deleting (a fan-out over many members, a file
 * still being read, a deposit waiting for its next try).
 */
const taken = new Set<string>();

export function markTakenBack(msgIds: readonly string[]): void {
  for (const id of msgIds) if (id) taken.add(id);
}

export function isTakenBack(msgId: string | null | undefined): boolean {
  return !!msgId && taken.has(msgId);
}

/** Inside a running file transfer: ends it between two pieces. */
export function stopIfTakenBack(msgId: string): void {
  if (taken.has(msgId)) throw new Error("taken_back");
}

let awaiting: ((msgId: string) => boolean) | null = null;

/** The P2P manager answers: did a line take this message, with its receipt still out? */
export function registerAwaitingReceipt(fn: (msgId: string) => boolean): void {
  awaiting = fn;
}

export function awaitingReceipt(msgId: string): boolean {
  return awaiting ? awaiting(msgId) : false;
}
