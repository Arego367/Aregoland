/**
 * What becomes of a sibling's change (4928s, card 4 part `sync`): written by
 * the web's own `sync-engine.ts` over answers a sibling sends
 * (`applySyncState`) —
 *
 *   * entries: an unknown pot (missed, „unbekannter Topf"), no id, a deletion
 *     note newer than the stamp, the pot's check saying no, the own stand
 *     newer or equal (declined), the pot deferring it (missed,
 *     „zurückgestellt"), a store refusing the write (missed, „Speicher
 *     abgelehnt"), taken (its note cleared, its history row with the
 *     sender's name and change time);
 *   * removals: no id, an unknown pot, a local edit newer than the removal
 *     (2912x), not here, a refused write, taken (the note marked, the row
 *     with the deletion time);
 *   * a full state whose travelling notes cover local entries (pruned, the
 *     pot told what was removed);
 *   * the line the diagnostics get when something was missed (by pot and
 *     reason), and the watermark that stays then.
 *
 * Each step records the pot's stored list, the deletion notes, the history
 * rows the export reads, the watermarks, what the pots' hooks were told and
 * the sync probe's lines. Since 4928s the decisions are the core's; the
 * committed file is the web's behaviour from before
 * (`core/tests/vectors_sync_incoming.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const T0 = FIXED_NOW;
const H = 60 * 60 * 1000;
const POT = 'inc';
const STORE = 'aregoland_vi_inc';
const DEFER = 'incd';
const TOMBS = 'aregoland_sync_tombstones';
const PEERS = 'aregoland_sync_peer_seq';
const iso = (t: number) => new Date(t).toISOString();

type Item = { id: string; updatedAt?: string; bad?: boolean; defer?: boolean };
type Step = { op: string; now: number; [k: string]: unknown };

export async function build() {
  const env = installEnv('sync-incoming-vectors-4928');
  const g = globalThis as unknown as { Date: DateConstructor };
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realError = console.error;
  const realWarn = console.warn;
  // The sync probe's lines, as they reach the core's diagnostics part.
  const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
  const proto = (wasm as unknown as { AppCore: { prototype: { act: (card: unknown, action: string) => string } } }).AppCore.prototype;
  const realAct = proto.act;
  let lines: string[] = [];
  proto.act = function (card: unknown, action: string) {
    try {
      const a = JSON.parse(action) as { diag?: { op?: string; probe?: string; ev?: string; detail?: string } };
      if (a.diag?.op === 'log' && a.diag.probe === 'sync') lines.push(`${a.diag.ev} | ${a.diag.detail ?? ''}`);
    } catch { /* not ours */ }
    return realAct.call(this, card, action);
  };
  // A store that refuses the pot's writes while `full` is set.
  const realSet = Storage.prototype.setItem;
  let full = false;
  Storage.prototype.setItem = function (k: string, v: string) {
    if (full && k === STORE) throw new DOMException('full', 'QuotaExceededError');
    return realSet.call(this, k, v);
  };
  try {
    g.Date = ClockDate as DateConstructor;
    console.error = () => {};
    console.warn = () => {};
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'aa11bb22cc33', displayName: 'Ich' }));
    const engine = await import('../../../src/app/lib/sync-engine');
    const told: unknown[] = [];
    engine.registerJsonArrayPot<Item>({
      pot: POT as never,
      storageKey: STORE as never,
      accept: (item) => !item.bad,
      afterApply: (applied, removed) => { told.push({ pot: POT, applied: applied.map((i) => i.id), removed }); },
    });
    // A pot that says „not yet" for some entries (1730t).
    let deferred: Item[] = [];
    engine.registerSyncPot<Item>({
      pot: DEFER as never,
      idOf: (i) => String(i.id ?? ''),
      updatedAtOf: (i) => String(i.updatedAt ?? ''),
      applyUpsert(item) {
        if (item.defer) { engine.deferIncomingEntry(); return false; }
        deferred = [...deferred.filter((x) => x.id !== item.id), item];
        return true;
      },
      applyRemove(id) {
        const n = deferred.length;
        deferred = deferred.filter((x) => x.id !== id);
        return deferred.length !== n;
      },
      readState: () => deferred,
    });
    const items = (): Item[] => JSON.parse(localStorage.getItem(STORE) ?? '[]');
    const local = (list: Item[]) => realSet.call(localStorage, STORE, JSON.stringify(list));

    const STEPS: Step[] = [
      { op: 'local', now: T0, list: [{ id: 'd', updatedAt: iso(T0) }, { id: 'y', updatedAt: iso(T0 - 5 * H) }, { id: 'z', updatedAt: iso(T0 + 1000) }, { id: 'q', updatedAt: iso(T0 - H) }] },
      {
        op: 'state', now: T0 + 1, from: 'dev1', event: {
          type: 'sync_state', full: false, maxSeq: 100, origin: 'Tablet',
          pots: {
            [POT]: [{ id: 'a', updatedAt: iso(T0 - H) }, { id: 'b', updatedAt: iso(T0 - H), bad: true }, { id: '', updatedAt: iso(T0) }, { id: 'd', updatedAt: iso(T0 - H) }, { id: 'q', updatedAt: iso(T0 - H) }, { id: 'n' }],
            [DEFER]: [{ id: 'e1', updatedAt: iso(T0), defer: true }, { id: 'e2', updatedAt: iso(T0) }],
            zzz: [{ id: 'u1' }, { id: 'u2' }],
          },
          changedAt: { [POT]: { a: T0 - 2 * H } },
          removes: { [POT]: [{ id: 'x', at: T0 }, { id: 'y', at: T0 }, { id: 'z', at: T0 }, { at: T0 }, { id: 5, at: T0 }, null], zzz: [{ id: 'u9', at: T0 }] },
        },
      },
      { op: 'remove', now: T0 + 100, id: 'r' },
      { op: 'state', now: T0 + 200, from: 'dev1', event: { type: 'sync_state', full: false, maxSeq: 110, pots: { [POT]: [{ id: 'r', updatedAt: iso(T0 + 50) }] } } },
      { op: 'state', now: T0 + 300, from: 'dev1', event: { type: 'sync_state', full: false, maxSeq: 120, origin: 'Tablet', pots: { [POT]: [{ id: 'r', updatedAt: iso(T0 + 150) }] } } },
      { op: 'full', now: T0 + 400, value: true },
      { op: 'state', now: T0 + 401, from: 'dev2', event: { type: 'sync_state', full: false, maxSeq: 7, origin: 'Laptop', pots: { [POT]: [{ id: 'f', updatedAt: iso(T0) }] }, removes: { [POT]: [{ id: 'a', at: T0 + 400 }] } } },
      { op: 'full', now: T0 + 402, value: false },
      { op: 'state', now: T0 + 500, from: 'dev2', event: { type: 'sync_state', full: false, maxSeq: 8, origin: 'Laptop', pots: { [POT]: [{ id: 'f', updatedAt: iso(T0) }] }, removes: { [POT]: [{ id: 'a', at: 'not a number' }] } } },
      // A full state whose notes cover local entries.
      { op: 'local', now: T0 + 600, list: [{ id: 'p1', updatedAt: iso(T0) }, { id: 'p2', updatedAt: iso(T0 + 700) }, { id: 'p3', updatedAt: iso(T0 - H) }] },
      { op: 'state', now: T0 + 800, from: 'dev1', event: { type: 'sync_state', full: true, maxSeq: 200, origin: 'Tablet', pots: { [POT]: [{ id: 'g', updatedAt: iso(T0) }] }, tombstones: { [POT]: { p1: T0 + 650, p2: T0 + 650, p3: T0 + 650 } } } },
      { op: 'state', now: T0 + 900, from: 'nest', event: { type: 'sync_state', full: false, maxSeq: 5, pots: { [POT]: [{ id: 'h', updatedAt: iso(T0) }], [DEFER]: [{ id: 'e3', updatedAt: iso(T0), defer: true }] } } },
      { op: 'state', now: T0 + 1000, from: 'cloud', event: { type: 'sync_state', full: false, pots: { [POT]: [{ id: 'c1', updatedAt: iso(T0) }] }, removes: { [POT]: [{ id: 'h', at: T0 + 2 * H }] } } },
    ];

    const steps = [];
    for (const s of STEPS) {
      clock = s.now;
      lines = [];
      told.length = 0;
      const a = s as unknown as { id: string; list: Item[]; value: boolean; from: string; event: Parameters<typeof engine.applySyncState>[0] };
      switch (s.op) {
        case 'local': local(a.list); break;
        case 'remove': {
          local(items().filter((i) => i.id !== a.id));
          engine.syncRemove(POT as never, a.id, s.now);
          break;
        }
        case 'full': full = a.value; break;
        case 'state': await engine.applySyncState(a.event, a.from); break;
        default: throw new Error(`sync-incoming: unknown op ${s.op}`);
      }
      const rows = engine.exportChangesSince(T0 - 1);
      steps.push({
        args: JSON.stringify(s),
        stored: localStorage.getItem(STORE),
        deferred: JSON.stringify(deferred),
        tombstones: localStorage.getItem(TOMBS),
        rows: rows.changes.map(({ item, ...c }) => { void item; return c; }),
        peers: localStorage.getItem(PEERS),
        told: [...told],
        lines: [...lines],
      });
    }
    return { about: 'what becomes of a sibling\'s change (4928s, card 4 part `sync`)', steps };
  } finally {
    proto.act = realAct;
    Storage.prototype.setItem = realSet;
    g.Date = RealDate;
    console.error = realError;
    console.warn = realWarn;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const all = doc.steps.flatMap((s) => s.lines).join('\n');
  for (const why of ['unbekannter Topf', 'zurückgestellt', 'Speicher abgelehnt']) if (!all.includes(why)) bad.push(`sync-incoming: no entry missed for „${why}"`);
  if (!doc.steps.some((s) => s.told.some((t) => (t as { removed: string[] }).removed.length > 0))) bad.push('sync-incoming: nothing was pruned or removed');
  return bad;
}
