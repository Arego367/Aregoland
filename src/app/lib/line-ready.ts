/**
 * Is there a line to this pair room that takes a packet right now (open and
 * with its keys)? The P2P manager answers; the delivery door and the senders
 * beside it only ask (7063).
 *
 * WHY THEY ASK. Without a ready line a packet goes to the recipient's Nest or
 * the relay mailbox, and those take only a packet that names what its receipt
 * clears (`_ob`). Whether the other side acknowledges a kind is known only
 * once it introduced itself on a line — after a restart that is „no" for
 * everybody, and the packet went nowhere. So without a line it carries the id
 * its waiting entry is parked under; on a line it carries it only towards a
 * device that acknowledges, as before.
 */
let ask: ((roomId: string) => boolean) | null = null;

export function registerLineReady(fn: (roomId: string) => boolean): void {
  ask = fn;
}

/** Nobody to ask (no manager yet): the line's form counts. */
export function lineReady(roomId: string): boolean {
  return ask ? ask(roomId) : true;
}

/** The receipt id a packet goes out with: `ack` as the line wants it, else — without a line — the one its entry waits under. */
export function idWithoutLine(roomId: string, ack: string | null, parkedAs: string | null | undefined): string | null {
  return ack ?? (parkedAs && !lineReady(roomId) ? parkedAs : null);
}

/**
 * Several packets that answer ONE order. On a line they go under its receipt
 * id, and the first one not taken stops the run (the next run starts over).
 * Without a line every one is handed to the Nest under an id of its own
 * ({@link partOf}) — the first alone never completes anything there. A line
 * that opens or breaks in between ends the run; the order then waits for the
 * next one, because parts never handed are never acknowledged.
 * `true` only when the line took them all.
 */
export async function sendAllOfOne<T>(roomId: string, packets: readonly T[], send: (packet: T, idx: number) => Promise<boolean>): Promise<boolean> {
  const line = lineReady(roomId);
  for (let idx = 0; idx < packets.length; idx++) {
    if (lineReady(roomId) !== line) return false;
    if (!(await send(packets[idx], idx)) && line) return false;
  }
  return line;
}

/**
 * The parts handed over without a line and still unacknowledged, per order.
 * In memory only: after a restart nothing here vouches for them any more, so
 * their late receipts clear nothing and the order goes out whole on the next line.
 */
const partsOut = new Map<string, Set<number>>();
const PART = /^(.+)#(\d+)\/(\d+)$/;

/**
 * The receipt id of ONE of several packets handed over without a line. A Nest
 * signs a receipt for each packet by itself, and one of them must not clear
 * the order while others are still missing.
 */
export function partOf(roomId: string, ob: string, idx: number, total: number): string {
  const key = `${roomId}|${ob}`;
  if (!partsOut.has(key)) partsOut.set(key, new Set(Array.from({ length: total }, (_, i) => i)));
  return `${ob}#${idx}/${total}`;
}

/** What these receipts clear: a part's own id becomes its order's id with the LAST part still out, and nothing before. */
export function receiptsOfOrders(roomId: string, ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const m = typeof id === "string" ? PART.exec(id) : null;
    if (!m) { out.push(id); continue; }
    const key = `${roomId}|${m[1]}`;
    const open = partsOut.get(key);
    if (!open?.delete(Number(m[2])) || open.size > 0) continue;
    partsOut.delete(key);
    out.push(m[1]);
  }
  return out;
}
