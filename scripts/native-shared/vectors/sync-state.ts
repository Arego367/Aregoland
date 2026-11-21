/**
 * The state this device hands its siblings and the Nest (4928e, card 4 part
 * `sync`): written by the web's own `sync-engine.ts` —
 *
 *   * the full state: every pot in its order, an entry without id kept but
 *     without a change time, a pot the caller filters out or the Nest holds
 *     back left out, a hidden identity's entry (by id or content) left out,
 *     the reconnect choice (an unticked group before its time, a period) left
 *     out, the change times as the history knows them, the travelling notes;
 *   * the delta since a sequence: the history's rows newer than it, each with
 *     its pot's first entry of that id, or — when the entry is not here — a
 *     removal only with evidence (a note, or the row's own deletion time),
 *     the notes of the pots looked at; before the horizon the full state;
 *   * the Nest's export: the same choice as explicit rows with the writer's
 *     name; „since never" with the notes per pot;
 *   * the reconnect offer: per pot the count, the rough bytes and the span of
 *     its stamps.
 *
 * Since 4928e the choice of rows is the core's; the committed file is the
 * web's behaviour from before (`core/tests/vectors_sync_state.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const D = 24 * 60 * 60 * 1000;
const T0 = FIXED_NOW;
const iso = (t: number) => new Date(t).toISOString();
const HIDDEN = 'hiddendev0001';

type Item = { id: unknown; updatedAt?: string; [k: string]: unknown };

export async function build() {
  const env = installEnv('sync-state-vectors-4928');
  const g = globalThis as unknown as { Date: DateConstructor };
  const RealDate = Date;
  let clock = T0;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length === 0) super(clock); else super(...(a as [number])); }
    static now(): number { return clock; }
  }
  const realError = console.error;
  const realWarn = console.warn;
  try {
    g.Date = ClockDate as DateConstructor;
    console.error = () => {};
    console.warn = () => {};
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'aa11bb22cc33', displayName: 'Ich' }));
    const engine = await import('../../../src/app/lib/sync-engine');
    const lists: Record<string, Item[]> = { cal_vx: [], vx: [], vxn: [], vxh: [] };
    for (const pot of Object.keys(lists)) {
      engine.registerSyncPot<Item>({
        pot: pot as never,
        idOf: (i) => (pot === 'vxn' ? (i.id as string) : String(i.id ?? '')),
        updatedAtOf: (i) => String(i.updatedAt ?? ''),
        applyUpsert(item) { lists[pot] = [...lists[pot].filter((x) => x.id !== item.id), item]; return true; },
        applyRemove(id) { const n = lists[pot].length; lists[pot] = lists[pot].filter((x) => x.id !== id); return lists[pot].length !== n; },
        readState: () => lists[pot],
      });
    }
    // The Nest holds `vxh` back on this device (`only-this`).
    engine.setPotEmitFilter((pot) => pot === 'vxh');
    const put = (pot: string, item: Item) => { lists[pot] = [...lists[pot].filter((x) => x.id !== item.id), item]; engine.syncUpsert(pot as never, item as never); };

    lists.cal_vx = [{ id: 'c0', updatedAt: iso(T0 - 90 * D) }, { id: '', updatedAt: iso(T0) }];
    put('cal_vx', { id: 'c1', updatedAt: iso(T0 - 60 * D), title: 'alt' });
    clock = T0 + 10;
    put('cal_vx', { id: 'c2', updatedAt: iso(T0), title: 'neu' });
    put('vx', { id: 'v1', updatedAt: iso(T0) });
    put('vx', { id: 'v2', updatedAt: iso(T0), who: `${HIDDEN} hier` });
    put('vx', { id: `${HIDDEN}-x`, updatedAt: iso(T0) });
    put('vxn', { id: 5 as unknown as string, updatedAt: iso(T0) });
    put('vxn', { id: '7', updatedAt: iso(T0) });
    put('vxh', { id: 'h1', updatedAt: iso(T0) });
    // A second entry with the same id: the first one counts.
    lists.vx.push({ id: 'v1', updatedAt: iso(T0 + 5), copy: true });
    clock = T0 + 20;
    await engine.applySyncState({ type: 'sync_state', full: false, maxSeq: 3, origin: 'Tablet', pots: { vx: [{ id: 'v3', updatedAt: iso(T0 + 15) }], cal_vx: [{ id: 'c5', updatedAt: iso(T0 - 50 * D) }] }, changedAt: { vx: { v3: T0 - 40 * D }, cal_vx: { c5: T0 - 50 * D } } } as never, 'dev1');
    clock = T0 + 30;
    // Removed with a note; gone without one (a refused write, a capped read: no evidence).
    lists.vx = lists.vx.filter((x) => x.id !== 'v3');
    engine.syncRemove('vx' as never, 'v3', T0 + 30);
    clock = T0 + 40;
    put('cal_vx', { id: 'c9', updatedAt: iso(T0 + 40) });
    lists.cal_vx = lists.cal_vx.filter((x) => x.id !== 'c9');
    const seqAfterSetup = engine.exportChangesSince(null).maxSeq;
    // The stand every run starts from, as it lies in the store (for the replay).
    engine.flushSyncHistory();
    const setup = {
      history: localStorage.getItem('aregoland_sync_history_v1'),
      condensed: localStorage.getItem('aregoland_sync_history_condensed'),
      tombstones: localStorage.getItem('aregoland_sync_tombstones'),
      lists: JSON.stringify(Object.entries(lists)),
      held: ['vxh'],
      marker: HIDDEN,
    };
    const hidden = () => localStorage.setItem('aregoland_identities', JSON.stringify([{ id: 'hid-identity-0001', deviceIds: [HIDDEN], nickname: 'Versteckt', hidden: true }]));
    const shown = () => localStorage.removeItem('aregoland_identities');
    const strip = (ev: unknown) => ev;
    const runs: { args: string; out: unknown }[] = [];
    const run = (args: Record<string, unknown>, f: () => unknown) => { runs.push({ args: JSON.stringify(args), out: strip(f()) }); };

    clock = T0 + 100;
    for (const mode of ['shown', 'hidden']) {
      if (mode === 'hidden') hidden(); else shown();
      // A number as id throws in the hidden matcher (`text.includes`) — on HEAD too; reported apart (4928e).
      const numeric = lists.vxn.filter((x) => typeof x.id === 'number');
      if (mode === 'hidden') lists.vxn = lists.vxn.filter((x) => typeof x.id !== 'number');
      run({ op: 'full', mode }, () => engine.buildFullState());
      run({ op: 'full', mode, filter: 'cal_' }, () => engine.buildFullState((p) => p.startsWith('cal_')));
      run({ op: 'full', mode, restore: 'unticked' }, () => engine.buildFullState(undefined, { unticked: ['calendar'], untickedBeforeMs: T0 - 30 * D }));
      run({ op: 'full', mode, restore: 'period' }, () => engine.buildFullState(undefined, { minChangedAtMs: T0 - 10 * D }));
      run({ op: 'offer', mode }, () => engine.buildRestoreOffer());
      for (const since of [null, -1, T0 + 5, T0 + 15, seqAfterSetup - 1, seqAfterSetup, Number.MAX_SAFE_INTEGER]) {
        run({ op: 'export', mode, since }, () => engine.exportChangesSince(since));
        run({ op: 'delta', mode, since }, () => engine.buildStateSince(since, null));
      }
      run({ op: 'delta', mode, since: -1, restore: 'period' }, () => engine.buildStateSince(-1, { minChangedAtMs: T0 - 10 * D }));
      if (mode === 'hidden') lists.vxn = [...numeric, ...lists.vxn];
    }
    shown();
    return { about: 'the state this device hands its siblings and the Nest (4928e, card 4 part `sync`)', seqAfterSetup, setup, runs };
  } finally {
    g.Date = RealDate;
    console.error = realError;
    console.warn = realWarn;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const text = JSON.stringify(doc.runs);
  if (!text.includes('"op":"remove"')) bad.push('sync-state: no removal was exported');
  if (doc.runs.filter((r) => r.args.includes('"hidden"')).every((r) => JSON.stringify(r.out).includes(HIDDEN))) bad.push('sync-state: the hidden identity was never left out');
  return bad;
}
