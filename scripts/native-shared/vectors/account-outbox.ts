/**
 * Own-device sync outbox vectors (N2, 3642o, card 2 rest part 7b, 3996d): the
 * outbox `aregoland_device_sync_outbox` as the web app runs it between two
 * writes — written by the web app's own `src/app/lib/device-sync-outbox.ts`:
 *
 *   * the first change into an empty outbox is written at once; later ones
 *     wait in memory (3718) and go in one write when the timer fires or the
 *     page goes away (`flushDeviceSyncOutbox`);
 *   * every read sees the waiting list; a store changed from outside while a
 *     write waits (emptied, rewritten) wins and the waiting list goes;
 *   * the parse cache of 3660 (a read parses only a changed text);
 *   * transient events, the dedupe key, the 200 cap, removal, broken stored lists.
 *
 * After every step: the answer, the stored text as it stands (NOT flushed —
 * the waiting is the point), how many times the key was written, and whether
 * the step armed the two-second timer. `device-sync-store.json` (3642l) keeps
 * the flushed view. Built in a process of its own (`isolated.ts`). Since 3996d
 * the rules are an adapter over the core's account card (part `sync`, start
 * module): the committed file is the web app's behaviour from before the
 * switch, which the core must keep (`core/tests/vectors_account_outbox.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

const KEY = 'aregoland_device_sync_outbox';
const T0 = Date.UTC(2026, 9, 29, 20, 0, 0);

const change = (id: string, extra: Record<string, unknown> = {}) => ({ type: 'sync_change', pot: 'contacts', op: 'upsert', id, item: { id, name: `Name ${id}` }, ...extra });

const STEPS: Step[] = [
  { op: 'load' },
  // An empty outbox takes its first change at once.
  { op: 'enqueue', event: change('c1'), id: 'o1', at: T0 },
  { op: 'enqueue', event: change('c2'), id: 'o2', at: T0 + 1 },
  { op: 'enqueue', event: change('c3'), id: 'o3', at: T0 + 2 },
  { op: 'load' },
  // The same entity again replaces its older entry (dedupe key).
  { op: 'enqueue', event: change('c2', { item: { id: 'c2', name: 'neu' } }), id: 'o4', at: T0 + 3 },
  { op: 'load' },
  { op: 'timer' },
  { op: 'load' }, { op: 'timer' },
  // Transient events never wait.
  { op: 'enqueue', event: { type: 'sync_state', pot: 'contacts' }, id: 'o5', at: T0 + 4 },
  { op: 'enqueue', event: { type: 'sync_change', pot: 'chats', id: 'm1', vol: true }, id: 'o6', at: T0 + 5 },
  { op: 'enqueue', event: { type: 'call_handled', callerDeviceId: 'X' }, id: 'o7', at: T0 + 6 },
  { op: 'enqueue', event: { type: 'restore_offer' }, id: 'o8', at: T0 + 7 },
  // Other kinds: keyed by fileId, then callerDeviceId.
  { op: 'enqueue', event: { type: 'file_meta', fileId: 'f1' }, id: 'o9', at: T0 + 8 },
  { op: 'enqueue', event: { type: 'file_meta', fileId: 'f1', v: 2 }, id: 'o10', at: T0 + 9 },
  { op: 'enqueue', event: { type: 'ring', callerDeviceId: 'D1' }, id: 'o11', at: T0 + 10 },
  { op: 'enqueue', event: { type: 'other' }, id: 'o12', at: T0 + 11 },
  { op: 'remove', id: 'o3' }, { op: 'remove', id: 'nope' },
  { op: 'load' },
  // The page goes away: written at once.
  { op: 'flush' }, { op: 'flush' },
  // A store changed from outside while a write waits wins.
  { op: 'enqueue', event: change('c9'), id: 'o13', at: T0 + 12 },
  { op: 'raw', value: '[{"id":"x1","key":"sync_change:contacts:x","event":{"type":"sync_change"},"queuedAt":5}]' },
  { op: 'load' }, { op: 'timer' }, { op: 'load' },
  { op: 'enqueue', event: change('c10'), id: 'o14', at: T0 + 13 },
  { op: 'raw', value: null },
  { op: 'timer' }, { op: 'load' },
  // An emptied store takes the next change at once again.
  { op: 'enqueue', event: change('c11'), id: 'o15', at: T0 + 14 },
  { op: 'remove', id: 'o15' }, { op: 'timer' }, { op: 'load' },
  // Broken stored lists: read as their good entries.
  ...['kaputt', '{}', '5', 'null', '[]', '[1,null,{"id":"a"},{"id":"b","key":"k"},{"id":"c","key":"k","event":0},{"id":"d","key":"k","event":{"t":1},"queuedAt":"x"},{"id":5,"key":"k","event":{}},{"id":"e","key":"k","event":true,"z":1}]'].flatMap((value) => [
    { op: 'raw', value }, { op: 'load' },
  ]),
  { op: 'enqueue', event: change('c12'), id: 'o16', at: T0 + 15 },
  { op: 'load' }, { op: 'flush' },
  // The cap: 205 entries keep the last 200.
  { op: 'raw', value: null },
  { op: 'many', count: 205 }, { op: 'flush' }, { op: 'load' },
];

export async function build() {
  const env = installEnv('account-outbox-vectors-3996d');
  const g = globalThis as Record<string, unknown>;
  // The two-second timer is the web's (it stays there): armed calls are held,
  // a `timer` step fires the newest one.
  const realTimeout = g.setTimeout;
  const realClear = g.clearTimeout;
  const timers = new Map<number, () => void>();
  let armed = 0;
  let nextId = 1;
  g.setTimeout = ((fn: () => void, ms?: number) => {
    if (ms === 2000) { armed++; const id = nextId++; timers.set(id, fn); return { id, unref() {} }; }
    return (realTimeout as typeof setTimeout)(fn, ms);
  }) as unknown as typeof setTimeout;
  g.clearTimeout = ((t: unknown) => {
    if (t && typeof t === 'object' && 'id' in t) { timers.delete((t as { id: number }).id); return; }
    (realClear as typeof clearTimeout)(t as never);
  }) as unknown as typeof clearTimeout;
  const storage = localStorage as Storage & { setItem: (k: string, v: string) => void };
  const realSet = storage.setItem.bind(storage);
  let writes = 0;
  Object.defineProperty(storage, 'setItem', { configurable: true, writable: true, value: (k: string, v: string) => { if (k === KEY) writes++; realSet(k, v); } });
  try {
    const O = await import('../../../src/app/lib/device-sync-outbox');
    localStorage.clear();
    const out: unknown[] = [];
    for (const step of STEPS) {
      let ret: unknown;
      let error: string | null = null;
      const w0 = writes;
      const a0 = armed;
      try {
        switch (step.op) {
          case 'load': ret = O.loadDeviceSyncOutbox(); break;
          case 'enqueue': ret = O.enqueueDeviceSyncOutbox(step.event as never, step.id as string, step.at as number); break;
          case 'many': for (let i = 0; i < (step.count as number); i++) O.enqueueDeviceSyncOutbox(change(`m${i}`) as never, `om${i}`, T0 + 100 + i); break;
          case 'remove': O.removeDeviceSyncOutbox(step.id as string); break;
          case 'flush': O.flushDeviceSyncOutbox(); break;
          case 'timer': {
            const last = [...timers.entries()].pop();
            if (last) { timers.delete(last[0]); last[1](); }
            break;
          }
          case 'raw':
            if (step.value === null) localStorage.removeItem(KEY);
            else realSet(KEY, step.value as string);
            break;
          default: throw new Error(`outbox vectors: no op ${step.op}`);
        }
      } catch {
        error = 'threw';
      }
      out.push({ ...step, ...(step.event ? { eventText: JSON.stringify(step.event) } : {}), ret: ret === undefined ? null : ret, error, stored: localStorage.getItem(KEY), writes: writes - w0, armed: armed - a0, waiting: timers.size });
    }
    O.flushDeviceSyncOutbox();
    localStorage.clear();
    return { about: 'the own-device sync outbox between two writes (card 2, 3996d)', steps: out };
  } finally {
    Object.defineProperty(storage, 'setItem', { configurable: true, writable: true, value: realSet });
    g.setTimeout = realTimeout;
    g.clearTimeout = realClear;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; writes: number; armed: number; error: string | null }>;
  if (steps.some((s) => s.error)) problems.push('account-outbox: a step threw');
  if (!steps.some((s) => s.op === 'enqueue' && s.writes === 0 && s.armed === 1)) problems.push('account-outbox: no waiting write');
  if (!steps.some((s) => s.op === 'enqueue' && s.writes === 1)) problems.push('account-outbox: no write at once');
  return problems;
}
