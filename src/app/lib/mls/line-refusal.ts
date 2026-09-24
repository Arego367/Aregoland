// 2107b: which houses refused this device's MLS line because their room is full.
//
// The MLS line (`space-mls:<house>`) is where the commits arrive. A device the
// server turns away there misses every commit, and after the next add or
// remove it can no longer read the house — while the house looks exactly as it
// did. Up to 2107 the refusal was a bare `1008`, retried for ever, and nothing
// told the person (P14, P16).
//
// The server now names the reason (`join_rejected`, `reason: 'full'`), and only
// to a proven member of that house — the gate in front of it answers everybody
// else with the same `4001` as before, so this is no existence detector (the
// reasoning stands at the `join` branch in `signaling-server/server.js`).
//
// This is the one place the refusal is kept. It stands until the server takes
// a line of that house (`joined` for the room) or the house's MLS line is torn
// down for good — not until the next attempt merely opened, since a refused
// line opens too. Set and ended in `commit-broadcast.ts`, which knows both the
// house and the line. In memory only: a restart tries again, and if the room
// is still full, the server says so again.

const full = new Set<string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) {
    try { fn(); } catch { /* one listener must not silence the others */ }
  }
}

export function markMlsLineFull(spaceId: string): void {
  if (!spaceId || full.has(spaceId)) return;
  full.add(spaceId);
  notify();
}

export function clearMlsLineFull(spaceId: string): void {
  if (!full.delete(spaceId)) return;
  notify();
}

export function isMlsLineFull(spaceId: string | null | undefined): boolean {
  return !!spaceId && full.has(spaceId);
}

export function subscribeMlsLineFull(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
