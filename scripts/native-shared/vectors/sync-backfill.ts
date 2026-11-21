/**
 * The one-time backfill of a pot's stand (4928h, card 4 part `sync`):
 * written by the web's own `sync-backfill.ts` —
 *
 *   * no marker: the pot's stand is read and its first entries (the cap,
 *     300 unless the caller names another) are announced, then the marker is
 *     written with the time;
 *   * a marker: the stand is not even read;
 *   * a marker only on the store's shelf (refused) does not count — the run
 *     goes again (harmless: the engine dedupes by id); a refused marker
 *     write means the run goes again next start;
 *   * a cap below zero counts from the end (`slice`), an unregistered pot
 *     announces nothing and is marked all the same.
 *
 * Each step records what was announced, whether the stand was read and the
 * marker as stored. Since 4928h the decisions are the core's; the committed
 * file is the web's behaviour from before (`core/tests/vectors_sync_backfill.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const T0 = FIXED_NOW;
const iso = (t: number) => new Date(t).toISOString();

type Item = { id: string; updatedAt: string };
type Step = { op: string; now: number; [k: string]: unknown };

export async function build() {
  const env = installEnv('sync-backfill-vectors-4928');
  const g = globalThis as unknown as { Date: DateConstructor };
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realError = console.error;
  const realWarn = console.warn;
  const realSet = Storage.prototype.setItem;
  const refused = new Set<string>();
  Storage.prototype.setItem = function (k: string, v: string) {
    if (refused.has(k)) throw new DOMException('full', 'QuotaExceededError');
    return realSet.call(this, k, v);
  };
  try {
    g.Date = ClockDate as DateConstructor;
    console.error = () => {};
    console.warn = () => {};
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'aa11bb22cc33', displayName: 'Ich' }));
    const engine = await import('../../../src/app/lib/sync-engine');
    const { syncBackfillOnce } = await import('../../../src/app/lib/sync-backfill');
    const ds = await import('../../../src/app/lib/device-sync');
    const sent: string[] = [];
    (ds.getDeviceSync() as unknown as { broadcast: (e: { id?: string }) => Promise<void> }).broadcast = async (e) => { sent.push(String(e.id)); };
    const lists: Record<string, Item[]> = {};
    const many = (n: number, p: string) => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, updatedAt: iso(T0 - i) }));
    for (const pot of ['ba', 'bb', 'bc', 'bd', 'be']) {
      lists[pot] = [];
      engine.registerSyncPot<Item>({
        pot: pot as never,
        idOf: (i) => i.id,
        updatedAtOf: (i) => i.updatedAt,
        applyUpsert: () => true,
        applyRemove: () => true,
        readState: () => lists[pot],
      });
    }
    lists.ba = many(305, 'a');
    lists.bb = many(5, 'b');
    lists.bc = many(2, 'c');
    lists.bd = many(2, 'd');
    lists.be = many(1, 'e');
    const STEPS: Step[] = [
      { op: 'run', now: T0, pot: 'ba' },
      { op: 'run', now: T0 + 1, pot: 'ba' },
      { op: 'run', now: T0 + 2, pot: 'bb', cap: 2 },
      { op: 'run', now: T0 + 3, pot: 'bb', cap: 2 },
      { op: 'run', now: T0 + 4, pot: 'bc', cap: 0 },
      { op: 'refuse', now: T0 + 5, keys: ['aregoland_sync_backfill_bd'] },
      { op: 'run', now: T0 + 6, pot: 'bd' },
      { op: 'run', now: T0 + 7, pot: 'bd' },
      { op: 'refuse', now: T0 + 8, keys: [] },
      { op: 'run', now: T0 + 9, pot: 'bd' },
      { op: 'run', now: T0 + 10, pot: 'bd' },
      { op: 'run', now: T0 + 14, pot: 'be', cap: -1 },
      { op: 'run', now: T0 + 15, pot: 'nope' },
    ];
    const steps = [];
    for (const s of STEPS) {
      clock = s.now;
      sent.length = 0;
      let read = 0;
      const a = s as unknown as { pot: string; cap?: number; keys: string[] };
      switch (s.op) {
        case 'run': {
          const items = () => { read++; return lists[a.pot] ?? []; };
          if (a.cap === undefined) syncBackfillOnce(a.pot as never, items); else syncBackfillOnce(a.pot as never, items, a.cap);
          break;
        }
        case 'refuse': refused.clear(); for (const k of a.keys) refused.add(k); break;
        default: throw new Error(`sync-backfill: unknown op ${s.op}`);
      }
      const marker = s.op === 'run' ? localStorage.getItem(`aregoland_sync_backfill_${a.pot}`) : null;
      steps.push({ args: JSON.stringify(s), sent: [...sent], read, marker });
    }
    return { about: 'the one-time backfill of a pot\'s stand (4928h, card 4 part `sync`)', steps };
  } finally {
    Storage.prototype.setItem = realSet;
    g.Date = RealDate;
    console.error = realError;
    console.warn = realWarn;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.steps.some((s) => s.sent.length === 300)) bad.push('sync-backfill: the cap of 300 never cut');
  if (!doc.steps.some((s) => s.args.includes('"run"') && s.read === 0 && s.marker)) bad.push('sync-backfill: a marker never held the read back');
  return bad;
}
