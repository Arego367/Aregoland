/**
 * House relay queue vectors (4460cu; card 6 6.11, 6.12, 4350a): the waiting
 * line of a Haus's booking and absence messages, written by the web app's
 * own `house-relay-pending.ts` through its two instances (`bookingQueue`,
 * `absenceQueue`) on a real pair room —
 *
 *   * a message queued: every entry with another key stays, the newer one
 *     replaces the older one of the same action (appended, stamped);
 *   * a message taken off: the entry with that key, and when a message is
 *     named only exactly that one (a newer one queued meanwhile stays);
 *     nothing written when nothing went.
 *
 * Each step is the question of the part (`bookings` or `absence`) with the
 * argument text as the adapter sends it (`day-core.ts` marks: the entries as
 * the pot held them, the key, the message) and the answer: for a queued
 * message what stayed before the new entry, for a removal the list written or
 * `null` when the web wrote nothing. The pot's random receipt ids are written
 * as `c-<n>` in order of appearance.
 *
 * Since 4460cu these rules are the core's (`core/src/cards/day/relay_queue.rs`,
 * `core/tests/vectors_house_relay_queue.rs`).
 */
import { installEnv } from './env';

type Rec = Record<string, unknown>;
interface Step { part: string; q: string; a: string; r: string }
interface Scenario { name: string; steps: Step[] }

const ME = 'a2a2a2a2a2a2a2a2a2a2a2a2';
const PEER = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const ROOM = [ME, PEER].sort().join(':');
const SPACE = 'sp-haus-1';
const j = (v: unknown) => JSON.stringify(v);

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = process.env.TZ || 'Europe/Berlin';
  const env = installEnv('house-relay-queue-vectors');
  const g = globalThis as Rec;
  let writes = 0;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  Object.defineProperty(g, 'dispatchEvent', {
    value: (e: Event) => { if (e.type === 'aregoland-circle-pending-changed') writes++; return true; },
    configurable: true, writable: true,
  });
  const hadWindow = Object.getOwnPropertyDescriptor(g, 'window');
  if (!hadWindow) Object.defineProperty(g, 'window', { value: g, configurable: true, writable: true });
  const quiet = [console.error, console.warn, console.info] as const;
  console.error = () => {};
  console.warn = () => {};
  console.info = () => {};
  try {
    localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Anna' }));
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { dayText } = await import('../../../src/app/lib/day-core');
    const LS = await import('../../../src/app/lib/local-store');
    const { bookingQueue } = await import('../../../src/app/lib/booking-pending');
    const { absenceQueue } = await import('../../../src/app/lib/absence-pending');

    // The pot's random receipt ids, written as c-<n> in order of appearance.
    const ids = new Map<string, string>();
    const mask = (t: string) => t.replace(/c-[0-9a-f]{32}/g, (m) => {
      if (!ids.has(m)) ids.set(m, `c-${ids.size + 1}`);
      return ids.get(m)!;
    });

    const scenarios: Scenario[] = [];
    let cur: Scenario;
    const scenario = (name: string) => {
      localStorage.clear();
      LS.resetLocalWriteState();
      localStorage.setItem('aregoland_identity', j({ deviceId: ME, displayName: 'Anna' }));
      ids.clear();
      cur = { name, steps: [] };
      scenarios.push(cur);
    };
    const push = (part: string, q: string, args: Rec, r: unknown) => {
      cur.steps.push({ part, q, a: mask(dayText(args)), r: mask(dayText({ v: r })) });
    };

    type Q = typeof bookingQueue;
    const add = (queue: Q, part: string, msg: Rec) => {
      const items = queue.load(ROOM);
      const key = queue.keyOf(msg as never);
      if (!queue.add(ROOM, msg as never)) throw new Error(`not stored: ${j(msg)}`);
      const after = queue.load(ROOM);
      if ((after[after.length - 1] as unknown as Rec).key !== key) throw new Error('the new entry is not last');
      push(part, 'pendingRest', { items, key }, after.slice(0, -1));
    };
    const remove = (queue: Q, part: string, key: string, msg?: Rec) => {
      const items = queue.load(ROOM);
      const before = writes;
      queue.remove(ROOM, key, msg as never);
      const wrote = writes !== before;
      push(part, 'pendingDrop', { items, key, msg }, wrote ? queue.load(ROOM) : null);
    };

    // ── bookings ────────────────────────────────────────────────────────────
    const book = (slotId: string, more: Rec = {}): Rec => ({ kind: 'book_slot', spaceId: SPACE, templateId: 't1', slotId, memberId: ME, ...more });
    const sync = (n: number): Rec => ({ kind: 'sync', spaceId: SPACE, senderId: ME, templates: [], requests: [], n });
    scenario('bookings: one entry per action');
    add(bookingQueue, 'bookings', book('s1'));
    add(bookingQueue, 'bookings', book('s2'));
    add(bookingQueue, 'bookings', sync(1));
    add(bookingQueue, 'bookings', book('s1', { note: 'neuer' }));
    add(bookingQueue, 'bookings', sync(2));
    add(bookingQueue, 'bookings', { kind: 'cancel_slot', spaceId: SPACE, templateId: 't1', slotId: 's2' });

    scenario('bookings: taken off');
    add(bookingQueue, 'bookings', book('s1'));
    add(bookingQueue, 'bookings', book('s2'));
    add(bookingQueue, 'bookings', sync(1));
    const k1 = bookingQueue.keyOf(book('s1') as never);
    remove(bookingQueue, 'bookings', k1, book('s1', { note: 'alt' }));
    remove(bookingQueue, 'bookings', 'book_slot:t9:s9');
    remove(bookingQueue, 'bookings', k1, book('s1'));
    remove(bookingQueue, 'bookings', k1);
    remove(bookingQueue, 'bookings', bookingQueue.keyOf(sync(1) as never));
    remove(bookingQueue, 'bookings', '');
    add(bookingQueue, 'bookings', sync(3));
    remove(bookingQueue, 'bookings', bookingQueue.keyOf(sync(3) as never), sync(2));
    remove(bookingQueue, 'bookings', bookingQueue.keyOf(sync(3) as never), sync(3));

    // ── absences ────────────────────────────────────────────────────────────
    const report = (id: string, more: Rec = {}): Rec => ({ kind: 'report', spaceId: SPACE, absence: { id, from: '2026-10-20', to: '2026-10-22', ...more } });
    scenario('absences: one entry per action, taken off');
    add(absenceQueue as unknown as Q, 'absence', report('a1'));
    add(absenceQueue as unknown as Q, 'absence', { kind: 'withdraw', spaceId: SPACE, absenceId: 'a2' });
    add(absenceQueue as unknown as Q, 'absence', report('a1', { note: 'krank' }));
    add(absenceQueue as unknown as Q, 'absence', { kind: 'request_sync', spaceId: SPACE });
    const ka = absenceQueue.keyOf(report('a1') as never);
    remove(absenceQueue as unknown as Q, 'absence', ka, report('a1'));
    remove(absenceQueue as unknown as Q, 'absence', ka, report('a1', { note: 'krank' }));
    remove(absenceQueue as unknown as Q, 'absence', 'withdraw:a2');
    remove(absenceQueue as unknown as Q, 'absence', 'withdraw:a2');

    return {
      note: 'Card 6 house relay queue (4460cu): each step is the question of part bookings or absence (pendingRest: what stays before a queued message is appended; pendingDrop: what a removal writes, null = nothing written), the argument text a (day-core.ts marks) and the answer r ({"v":…}); the pot\'s receipt ids written c-<n>.',
      sources: ['src/app/lib/house-relay-pending.ts', 'src/app/lib/booking-pending.ts', 'src/app/lib/absence-pending.ts'],
      scenarios,
    };
  } finally {
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (!hadWindow) delete g.window;
    [console.error, console.warn, console.info] = quiet;
    env.restore();
    if (hadTz === undefined) delete process.env.TZ;
    else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  for (const part of ['bookings', 'absence']) {
    for (const q of ['pendingRest', 'pendingDrop']) if (!steps.some((st) => st.part === part && st.q === q)) problems.push(`house-relay-queue: no ${part} ${q}`);
  }
  if (!steps.some((st) => st.q === 'pendingDrop' && st.r === '{"v":null}')) problems.push('house-relay-queue: no removal that wrote nothing');
  if (!steps.some((st) => st.q === 'pendingRest' && st.r !== '{"v":[]}' && st.a.includes('"key"'))) problems.push('house-relay-queue: no queue with entries kept');
  if (steps.length < 25) problems.push(`house-relay-queue: only ${steps.length} steps`);
  return problems;
}
