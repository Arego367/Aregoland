/**
 * 4518: what the native store's calls cost the page, for the page-load
 * measure (`testmode/page-load.ts`).
 *
 * On Android every `app_storage_*` call is an IPC call that holds the page
 * until the shell took it; kind's page stayed 50–90 % blocked under
 * `import.then → vorstart` (the store's invoke) after 4488 and 4518b, and
 * which page key's mirror writes held it, nothing said. `app-storage.ts` adds
 * the time each call held the page; the mirror books that time and the bytes
 * per page key. Only numbers and key names — never a value.
 *
 * No imports on purpose: the page-load measure starts before the app (3421).
 */

export interface StoreCallCount {
  /** Calls (a mirror write of a key: its puts and deletes). */
  n: number;
  /** Bytes handed to the store. */
  bytes: number;
  /** Time the calls held the page, ms. */
  heldMs: number;
}

const total: StoreCallCount = { n: 0, bytes: 0, heldMs: 0 };
const byKey = new Map<string, StoreCallCount>();

/** One native store call: how long it held the page and how many bytes it carried. */
export function noteStoreCall(heldMs: number, bytes: number): void {
  total.n += 1;
  total.bytes += bytes;
  total.heldMs += heldMs;
}

/** The store time held so far (ms) — the mirror reads it before and after a write. */
export function storeHeldMs(): number {
  return total.heldMs;
}

/** One mirror write of a page key (`name`): what it cost. */
export function noteMirrorWrite(name: string, bytes: number, heldMs: number): void {
  const c = byKey.get(name);
  if (c) { c.n += 1; c.bytes += bytes; c.heldMs += heldMs; } else byKey.set(name, { n: 1, bytes, heldMs });
}

/** A copy of everything so far — the measure keeps the last one and reports the difference. */
export function storeCallSnapshot(): { total: StoreCallCount; byKey: Map<string, StoreCallCount> } {
  return { total: { ...total }, byKey: new Map([...byKey].map(([k, v]) => [k, { ...v }])) };
}

/** What happened between two snapshots, keys by held time, most first. */
export function storeCallDiff(
  before: ReturnType<typeof storeCallSnapshot>,
  after: ReturnType<typeof storeCallSnapshot>,
): { total: StoreCallCount; keys: [string, StoreCallCount][] } {
  const keys: [string, StoreCallCount][] = [];
  for (const [k, a] of after.byKey) {
    const b = before.byKey.get(k) ?? { n: 0, bytes: 0, heldMs: 0 };
    if (a.n > b.n) keys.push([k, { n: a.n - b.n, bytes: a.bytes - b.bytes, heldMs: a.heldMs - b.heldMs }]);
  }
  keys.sort((x, y) => y[1].heldMs - x[1].heldMs || y[1].bytes - x[1].bytes);
  return {
    total: { n: after.total.n - before.total.n, bytes: after.total.bytes - before.total.bytes, heldMs: after.total.heldMs - before.total.heldMs },
    keys,
  };
}

/** Only for tests. */
export function resetStoreCallStats(): void {
  total.n = 0; total.bytes = 0; total.heldMs = 0;
  byKey.clear();
}
