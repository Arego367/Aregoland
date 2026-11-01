/**
 * 4247: the page's own count of its WebSockets, and who opened them.
 *
 * The elternteil iPhone had hours in which no new line to the server came up
 * (10 s, while plain HTTP answered 200) and a page restart ended it at once
 * (4029, 4242, 4247) — a state the page builds up over its life. Whether lines
 * pile up in the page, and whose, nothing measured. The network gate
 * (`installDeviceLockNetworkGate`) is the one door every socket passes; it
 * notes each real socket here, and the test mode reads the count: in the
 * figures every minute and in the text of a line that did not open.
 *
 * Holds no content: a socket's opening place is a code location (file, line,
 * column of the bundle), never what went over the line. No imports on purpose
 * — the gate runs before anything else (3421).
 */

interface Entry {
  ws: WebSocket;
  origin: string;
}

const live = new Set<Entry>();
let made = 0;

/** The code location that called `new WebSocket` — the third frame: here, the gate, its caller. */
export function originOf(stack: string | undefined): string {
  if (!stack) return '?';
  const frames = stack.split('\n').filter((l) => /:\d+:\d+\)?\s*$/.test(l));
  const frame = frames[2] ?? frames[frames.length - 1];
  if (!frame) return '?';
  const m = /([^/\s(@]+?):(\d+):(\d+)\)?\s*$/.exec(frame);
  return m ? `${m[1]}:${m[2]}:${m[3]}` : '?';
}

/** Called by the network gate for every real socket it hands out. */
export function noteSocket(ws: WebSocket, stack: string | undefined = new Error().stack): void {
  made += 1;
  const entry: Entry = { ws, origin: originOf(stack) };
  live.add(entry);
  try {
    ws.addEventListener('close', () => { live.delete(entry); }, { once: true });
  } catch { /* not a real socket: nothing to follow */ }
}

export interface SocketCount {
  /** Open now. */
  open: number;
  /** Still connecting. */
  connecting: number;
  /** Closing, not closed yet. */
  closing: number;
  /** Sockets this page made since its start. */
  made: number;
}

export function socketCount(): SocketCount {
  const c: SocketCount = { open: 0, connecting: 0, closing: 0, made };
  for (const e of [...live]) {
    const s = e.ws.readyState;
    if (s === 0) c.connecting += 1;
    else if (s === 1) c.open += 1;
    else if (s === 2) c.closing += 1;
    else live.delete(e); // closed without the event reaching us
  }
  return c;
}

/**
 * One line of words for a report: the count, then the not-closed sockets by
 * where they were opened, most first (at most `top`).
 */
export function socketCensus(top = 5): string {
  const c = socketCount();
  const by = new Map<string, number>();
  for (const e of live) by.set(e.origin, (by.get(e.origin) ?? 0) + 1);
  const places = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([o, n]) => `${o} ×${n}`);
  return `Leitungen der Seite: ${c.open} offen, ${c.connecting} im Aufbau, ${c.closing} schließend, ${c.made} seit Start`
    + (places.length ? ` (${places.join(', ')})` : '');
}

/** Only for tests. */
export function resetSocketCensus(): void {
  live.clear();
  made = 0;
}
